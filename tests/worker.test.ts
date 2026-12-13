import { afterEach, describe, expect, it, vi } from 'vitest';
import { handleRequest } from '../src/worker';
import { TCC } from '../src/constants';

const origin = 'https://flaplens.test';
const env = { ASSETS: { fetch: async () => new Response('static asset') } };
const head = '0x123456';
const word = (v: bigint | number) => BigInt(v).toString(16).padStart(64, '0');
const stringData = (s: string) => '0x' + word(32) + word(s.length) + Buffer.from(s).toString('hex').padEnd(64, '0');

function rpcFixture(emptyCode = false): typeof fetch {
  return vi.fn(async (url, init) => {
    if (String(url).startsWith('https://api.dexscreener.com/')) return Response.json({ pairs: [] });
    const payload = JSON.parse(String(init?.body));
    return Response.json(payload.map((q: { id: number; method: string; params: unknown[] }) => {
      const result = (value: unknown) => ({ id: q.id, jsonrpc: '2.0', result: value });
      switch (q.method) {
        case 'eth_chainId': return result('0x38');
        case 'eth_blockNumber': return result(head);
        case 'eth_getCode': return result(emptyCode ? '0x' : '0x60006000');
        case 'eth_getLogs': return result([]);
        case 'eth_getStorageAt': return result('0x' + word(0));
        case 'eth_call': {
          const data = (q.params[0] as { data: string }).data;
          const calls: Record<string, string> = {
            '0x06fdde03': stringData('Fixture Coin'), '0x95d89b41': stringData('FX'),
            '0x313ce567': '0x' + word(18), '0x18160ddd': '0x' + word(10n ** 38n),
            '0x8da5cb5b': '0x' + word(0),
          };
          if (calls[data]) return result(calls[data]);
        }
      }
      return { jsonrpc: '2.0', id: q.id, error: { code: 3, message: 'execution reverted' } };
    }).reverse());
  });
}
const down = vi.fn(async () => new Response(null, { status: 429 }));
function request(path: string, fetcher = rpcFixture(), method = 'GET', cache?: Pick<Cache, 'match' | 'put'>) {
  return handleRequest(new Request(origin + path, { method }), env, undefined, fetcher, cache);
}
function memoryCache() {
  const rows = new Map<string, Response>();
  const key = (req: RequestInfo | URL) => req instanceof Request ? req.url : String(req);
  return {
    match: async (req: RequestInfo | URL) => rows.get(key(req))?.clone(),
    put: async (req: RequestInfo | URL, res: Response) => { rows.set(key(req), res.clone()); },
  };
}
afterEach(() => { vi.useRealTimers(); });

describe('public Worker routes', () => {
  it('serves liveness, the agent guide, OpenAPI and assets without calling an upstream', async () => {
    const fetcher = vi.fn();
    expect(await (await request('/api/health', fetcher)).json()).toMatchObject({ status: 'ok', chainId: 56, scope: 'worker' });
    const spec = await (await request('/api/openapi.json', fetcher)).json();
    expect(spec.openapi).toBe('3.1.0');
    expect(spec.paths['/api/inspect'].get.parameters[0].required).toBe(true);
    const guide = await request('/llms.txt', fetcher);
    expect(guide.headers.get('content-type')).toContain('text/plain');
    expect(await guide.text()).toContain(origin + '/api/openapi.json');
    expect(await (await request('/styles.css', fetcher)).text()).toBe('static asset');
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('validates missing, malformed and repeated token parameters before the first upstream request', async () => {
    const fetcher = vi.fn();
    for (const query of ['', '?token=0x123', '?token=example.com', '?token=' + TCC + '&token=' + TCC]) {
      const res = await request('/api/inspect' + query, fetcher);
      expect(res.status).toBe(400);
      expect((await res.json()).error.code).toBe('invalid_address');
    }
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('supports browser CORS, HEAD and method discovery', async () => {
    const options = await request('/api/inspect', down, 'OPTIONS');
    expect(options.status).toBe(204);
    expect(options.headers.get('access-control-allow-origin')).toBe('*');
    expect(options.headers.get('allow')).toContain('HEAD');
    const head = await request('/api/health', down, 'HEAD');
    expect(head.status).toBe(200);
    expect(await head.text()).toBe('');
    const denied = await request('/api/inspect', down, 'POST');
    expect(denied.status).toBe(405);
    expect(denied.headers.get('allow')).toContain('GET');
    expect((await request('/api/unknown')).status).toBe(404);
  });

  it('reads a contract via the real route, preserving uint256 precision and nullable evidence', async () => {
    const res = await request('/api/inspect?token=' + TCC);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      chainId: 56, blockNumber: Number(head), address: TCC,
      token: { name: 'Fixture Coin', symbol: 'FX', decimals: 18, totalSupply: (10n ** 38n).toString() },
      contract: { codeBytes: 4, vanity7777: true }, market: { status: 'no-pair' },
    });
  });

  it('distinguishes an address without code from an RPC outage', async () => {
    const empty = await request('/api/inspect?token=' + TCC, rpcFixture(true));
    expect(empty.status).toBe(404);
    expect((await empty.json()).error.code).toBe('no_contract');
    const failed = await request('/api/inspect?token=' + TCC, down);
    expect(failed.status).toBe(503);
    expect(failed.headers.get('retry-after')).toBeTruthy();
  });

  it('preserves the factory inventory and distinguishes unavailable logs from zero logs', async () => {
    const fact = await (await request('/api/factories')).json();
    expect(fact.apps).toHaveLength(11);
    expect(fact.apps.flatMap((a: { contracts: unknown[] }) => a.contracts)).toHaveLength(15);
    expect(fact.core).toHaveLength(2);
    const fresh = await request('/api/recent');
    expect(fresh.headers.get('cache-control')).toContain('max-age=');
    const pulse = await fresh.json();
    expect(pulse.blockNumber).toBe(Number(head));
    expect(pulse.events).toEqual([]);
    expect(pulse.status).not.toBe('unavailable');
    for (const path of ['/api/factories', '/api/recent']) {
      const failed = await request(path, down);
      expect(failed.status).toBe(200);
      expect(await failed.json()).toMatchObject({ blockNumber: null, status: 'unavailable' });
    }
  });

  it('normalizes cache keys and marks retained evidence stale only inside its retention window', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const cache = memoryCache(), fetcher = rpcFixture();
    const start = Date.now();
    const lower = '/api/inspect?token=' + TCC;
    const first = await request(lower, fetcher, 'GET', cache);
    const initial = await first.json();
    expect(first.headers.get('x-flaplens-cache')).toBe('MISS');
    vi.setSystemTime(start + 5_000);
    const cached = await request('/api/inspect?token=0x' + TCC.slice(2).toUpperCase() + '&utm_source=demo', down, 'GET', cache);
    expect(cached.headers.get('x-flaplens-cache')).toBe('HIT');
    expect(await cached.json()).toEqual(initial);
    vi.setSystemTime(start + 45_000);
    const aged = await request(lower, down, 'GET', cache);
    expect(aged.headers.get('x-flaplens-cache')).toBe('STALE');
    expect(await aged.json()).toMatchObject({ stale: true, staleReason: 'upstream_unavailable', blockNumber: initial.blockNumber, asOf: initial.asOf });
    vi.setSystemTime(start + 181_000);
    expect((await request(lower, down, 'GET', cache)).status).toBe(503);
  });

  it('keeps the original covered interval when serving a cached pulse during rate limiting', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const cache = memoryCache();
    const initial = await (await request('/api/recent', rpcFixture(), 'GET', cache)).json();
    const start = Date.now();
    vi.setSystemTime(start + 25_000);
    const res = await request('/api/recent', down, 'GET', cache);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(await res.json()).toMatchObject({
      stale: true, fromBlock: initial.fromBlock, toBlock: initial.toBlock, asOf: initial.asOf, coverage: initial.coverage,
    });
    vi.setSystemTime(start + 301_000);
    expect(await (await request('/api/recent', down, 'GET', cache)).json())
      .toMatchObject({ status: 'unavailable', fromBlock: null, toBlock: null });
  });
});
