import apiSpec from '../public/openapi.json';
import { isAddress } from './abi';
import { CHAIN_ID, TCC } from './constants';
import { factories, recent } from './ecosystem';
import { inspect, NoContractError } from './inspect';
import { RpcClient, RpcUnavailableError } from './rpc';

type Assets = { fetch: (request: Request) => Promise<Response> };
type Context = { waitUntil: (task: Promise<unknown>) => void };
type EdgeCache = Pick<Cache, 'match' | 'put'>;
type Snapshot = { asOf: string; status?: string };
type Policy = { fresh: number; retain: number };

const policies = {
  '/api/inspect': { fresh: 30, retain: 180 },
  '/api/factories': { fresh: 300, retain: 3600 },
  '/api/recent': { fresh: 12, retain: 300 },
} satisfies Record<string, Policy>;

const common = {
  'access-control-allow-origin': '*',
  'access-control-expose-headers': 'X-FlapLens-Cache, Retry-After',
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
};
const ttl = (seconds: number) => `public, max-age=${seconds}, s-maxage=${seconds}`;

function json(value: unknown, status = 200, headers: Record<string, string> = {}) {
  return Response.json(value, { status, headers: { ...common, 'cache-control': 'no-store', ...headers } });
}
function problem(status: number, code: string, message: string, headers: Record<string, string> = {}) {
  return json({ error: { code, message } }, status, headers);
}

function llms(origin: string) {
  return `# FlapLens

> Read-only Flap.sh ecosystem observations on BNB Smart Chain mainnet (chain ID 56).

## Endpoints
- [OpenAPI 3.1](${origin}/api/openapi.json) — schemas, errors and query parameters.
- [Token inspection](${origin}/api/inspect?token=${TCC}) — replace token with a 20-byte hex address. Inspect token metadata, tax evidence, ownership, proxy implementation, the primary BSC pair and the readiness breakdown.
- [Pool Launch factory directory](${origin}/api/factories) — registry reads and runtime bytecode at one block per snapshot.
- [Recent Portal pulse](${origin}/api/recent) — covered block range, event emitters, transaction links and data availability.
- [Worker health](${origin}/api/health) — service liveness and chain ID.

## Reading results
Use GET. No account or API key is required. Check blockNumber, asOf, status and stale before using an observation. A successful bounded scan can contain zero events. Market fields and optional contract reads can be null. Read each risk check and its underlying evidence. The score measures observable signals and cannot establish contract safety or predict execution.
`;
}

async function observation(
  key: Request, policy: Policy, load: () => Promise<Snapshot>, cache?: EdgeCache, ctx?: Context,
): Promise<Response> {
  const saved = await cache?.match(key).catch(() => undefined);
  const age = saved ? Math.max(0, Math.floor((Date.now() - Number(saved.headers.get('x-saved-at'))) / 1000)) : Infinity;
  const freshness = saved ? Number(saved.headers.get('x-fresh-seconds')) : 0;
  if (saved && age < freshness) {
    return new Response(saved.body, { headers: {
      ...common, 'content-type': 'application/json', 'cache-control': ttl(freshness - age), 'x-flaplens-cache': 'HIT',
    } });
  }
  const stale = async () => json({
    ...await saved!.json(), stale: true, staleAgeSeconds: age, staleReason: 'upstream_unavailable',
  }, 200, { 'x-flaplens-cache': 'STALE' });

  let value: Snapshot;
  try {
    value = await load();
  } catch (error) {
    if (error instanceof RpcUnavailableError && saved && age < policy.retain) return stale();
    throw error;
  }
  if (value.status === 'unavailable') {
    if (saved && age < policy.retain) return stale();
    return json(value, 200, { 'cache-control': ttl(3), 'x-flaplens-cache': 'MISS' });
  }
  const fresh = value.status === 'partial' ? Math.min(8, policy.fresh) : policy.fresh;
  const response = json(value, 200, { 'cache-control': ttl(fresh), 'x-flaplens-cache': 'MISS' });
  if (cache) {
    // The Cache API expires entries itself. Retain the evidence past client freshness
    // so an outage can return its original timestamp and an explicit stale flag.
    const copy = response.clone();
    const write = cache.put(key, new Response(copy.body, { headers: {
      'content-type': 'application/json', 'cache-control': ttl(policy.retain),
      'x-saved-at': String(Date.now()), 'x-fresh-seconds': String(fresh),
    } })).catch(() => {});
    if (ctx) ctx.waitUntil(write);
    else await write;
  }
  return response;
}

async function route(
  request: Request, env: { ASSETS: Assets }, ctx: Context | undefined, fetcher: typeof fetch, cache?: EdgeCache,
) {
  const url = new URL(request.url);
  const path = url.pathname;
  if (!path.startsWith('/api/') && path !== '/llms.txt') return env.ASSETS.fetch(request);
  const allow = 'GET, HEAD, OPTIONS';
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: { ...common, allow, 'access-control-allow-methods': allow,
      'access-control-allow-headers': 'Accept, Content-Type', 'access-control-max-age': '86400' } });
  }
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return problem(405, 'method_not_allowed', 'Use GET to read this resource.', { allow });
  }
  if (path === '/llms.txt') {
    return new Response(llms(url.origin), { headers: { ...common, 'content-type': 'text/plain; charset=utf-8', 'cache-control': ttl(300) } });
  }
  if (path === '/api/openapi.json') return json(apiSpec, 200, { 'cache-control': ttl(300) });
  if (path === '/api/health') return json({
    service: 'FlapLens', version: apiSpec.info.version, status: 'ok', scope: 'worker',
    chainId: CHAIN_ID, network: 'BSC Mainnet',
  }, 200, { 'cache-control': ttl(10) });
  if (path !== '/api/inspect' && path !== '/api/recent' && path !== '/api/factories') {
    return problem(404, 'route_not_found', 'See /api/openapi.json for available endpoints.');
  }
  const token = url.searchParams.get('token') ?? '';
  if (path === '/api/inspect' && (url.searchParams.getAll('token').length !== 1 || !isAddress(token))) {
    return problem(400, 'invalid_address', 'Supply one token parameter with 0x followed by 40 hexadecimal characters.');
  }
  const canonical = new URL(path, url.origin);
  if (path === '/api/inspect') canonical.searchParams.set('token', token.toLowerCase());
  const rpc = new RpcClient(fetcher);
  const read = () => {
    if (path === '/api/inspect') return inspect(token.toLowerCase(), rpc, fetcher);
    if (path === '/api/factories') return factories(rpc);
    return recent(rpc);
  };
  return observation(new Request(canonical), policies[path], read, cache, ctx);
}

export async function handleRequest(
  request: Request, env: { ASSETS: Assets }, ctx?: Context, fetcher: typeof fetch = fetch,
  cache: EdgeCache | undefined = (globalThis.caches as (CacheStorage & { default?: Cache }) | undefined)?.default,
): Promise<Response> {
  let response: Response;
  try {
    response = await route(request, env, ctx, fetcher, cache);
  } catch (error) {
    if (error instanceof NoContractError) {
      response = problem(404, 'no_contract', 'No runtime bytecode at this BSC address in the observed block.');
    } else if (error instanceof RpcUnavailableError) {
      response = problem(503, 'rpc_unavailable', 'BSC providers could not serve a fresh token observation.', { 'retry-after': '10' });
    } else {
      console.error('FlapLens request failed', error instanceof Error ? error.name : 'UnexpectedError');
      response = problem(500, 'internal_error', 'The observation could not be completed.');
    }
  }
  return request.method === 'HEAD' ? new Response(null, { status: response.status, headers: response.headers }) : response;
}

export default { fetch: handleRequest };
