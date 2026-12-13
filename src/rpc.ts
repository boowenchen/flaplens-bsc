import { CHAIN_ID, RPC_ENDPOINTS } from './constants';

export type RpcCall = { method: string; params: unknown[] };
export type RpcResult = { ok: true; value: unknown } | { ok: false; reason: 'reverted' | 'unavailable' };
type Reply = { jsonrpc?: string; id?: number; result?: unknown; error?: { code?: number; message?: string } };

const unavailable: RpcResult = { ok: false, reason: 'unavailable' };
const BATCH_SIZE = 20;
const HEX_DATA = /^0x(?:[0-9a-f]{2})*$/i;
const QUANTITY = /^0x[0-9a-f]+$/i;

export class RpcUnavailableError extends Error {}

function resultFor(method: string, reply?: Reply): RpcResult {
  if (!reply || reply.jsonrpc !== '2.0') return unavailable;
  if (reply.error) {
    const reverted = method === 'eth_call' &&
      (reply.error.code === 3 || /\brevert(?:ed)?\b/i.test(reply.error.message ?? ''));
    return reverted ? { ok: false, reason: 'reverted' } : unavailable;
  }
  const value = reply.result;
  if (value == null) return unavailable;
  if ((method === 'eth_call' || method === 'eth_getCode' || method === 'eth_getStorageAt') &&
      (typeof value !== 'string' || !HEX_DATA.test(value))) return unavailable;
  if ((method === 'eth_chainId' || method === 'eth_blockNumber') &&
      (typeof value !== 'string' || !QUANTITY.test(value))) return unavailable;
  if (method === 'eth_getLogs' && !Array.isArray(value)) return unavailable;
  return { ok: true, value };
}

/** Request-scoped client. Every batch must identify BSC mainnet, including on failover. */
export class RpcClient {
  readonly providers: string[] = [];
  private readonly deadline = Date.now() + 16_000;
  private headRequest?: Promise<{ blockNumber: number; blockTag: string }>;

  constructor(private readonly fetcher: typeof fetch = fetch) {}

  head() {
    this.headRequest ??= this.read<string>('eth_blockNumber', []).then(blockTag => {
      const blockNumber = Number(blockTag);
      if (!Number.isSafeInteger(blockNumber) || blockNumber <= 0) throw new RpcUnavailableError('Invalid BSC block');
      return { blockNumber, blockTag };
    });
    return this.headRequest;
  }

  async read<T = unknown>(method: string, params: unknown[]): Promise<T> {
    const [result] = await this.batch([{ method, params }]);
    if (!result.ok) {
      if (result.reason === 'reverted') throw new Error('Contract call reverted');
      throw new RpcUnavailableError('BSC RPC unavailable');
    }
    return result.value as T;
  }

  async batch(calls: RpcCall[]): Promise<RpcResult[]> {
    const groups: Promise<RpcResult[]>[] = [];
    for (let i = 0; i < calls.length; i += BATCH_SIZE) {
      groups.push(this.fetchGroup(calls.slice(i, i + BATCH_SIZE)));
    }
    return (await Promise.all(groups)).flat();
  }

  private async fetchGroup(calls: RpcCall[]): Promise<RpcResult[]> {
    const results = calls.map(() => unavailable);
    let pending = calls.map((_, i) => i);
    // PublicNode supports logs. Some official seeds disable eth_getLogs.
    const endpoints = calls.some(call => call.method === 'eth_getLogs')
      ? [RPC_ENDPOINTS[2], RPC_ENDPOINTS[0], RPC_ENDPOINTS[1]]
      : RPC_ENDPOINTS;
    for (const endpoint of endpoints) {
      const timeLeft = this.deadline - Date.now();
      if (timeLeft <= 0) break;
      const payload = [
        { jsonrpc: '2.0', id: 0, method: 'eth_chainId', params: [] },
        ...pending.map(i => ({ jsonrpc: '2.0', id: i + 1, ...calls[i] })),
      ];
      try {
        // workerd's native fetch requires a global or undefined receiver.
        const fetcher = this.fetcher;
        const response = await fetcher(endpoint, {
          method: 'POST',
          headers: { 'content-type': 'application/json', accept: 'application/json' },
          body: JSON.stringify(payload),
          signal: AbortSignal.timeout(Math.min(5000, timeLeft)),
          redirect: 'manual',
        });
        if (!response.ok) {
          await response.body?.cancel();
          continue;
        }
        const replies: unknown = await response.json();
        if (!Array.isArray(replies)) continue;
        const byId = new Map<number, Reply>();
        for (const reply of replies) {
          if (reply && Number.isInteger(reply.id)) byId.set(reply.id, reply);
        }
        const chain = resultFor('eth_chainId', byId.get(0));
        if (!chain.ok || Number(chain.value) !== CHAIN_ID) continue;
        const remaining: number[] = [];
        for (const i of pending) {
          const outcome = resultFor(calls[i].method, byId.get(i + 1));
          if (!outcome.ok && outcome.reason === 'unavailable') remaining.push(i);
          else results[i] = outcome;
        }
        if (remaining.length < pending.length) {
          const host = new URL(endpoint).hostname;
          if (!this.providers.includes(host)) this.providers.push(host);
        }
        pending = remaining;
        if (pending.length === 0) break;
      } catch {
        // A timeout, invalid JSON or interrupted body leaves these IDs for the next node.
      }
    }
    return results;
  }
}
