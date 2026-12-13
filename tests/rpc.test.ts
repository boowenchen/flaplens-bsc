import { describe, expect, it, vi } from 'vitest';
import { RpcClient, RpcUnavailableError } from '../src/rpc';

type RequestItem = { id: number; method: string; params: unknown[] };
const answer = (id: number, result: unknown) => ({ jsonrpc: '2.0', id, result });
const fail = (id: number, code: number, message: string) => ({ jsonrpc: '2.0', id, error: { code, message } });
const readPayload = (init?: RequestInit): RequestItem[] => JSON.parse(String(init?.body));

describe('BSC transport', () => {
  it('tries all designated nodes after rate limiting or a wrong chain and reuses the observed head', async () => {
    const fetcher = vi.fn()
      .mockResolvedValueOnce(new Response(null, { status: 429 }))
      .mockResolvedValueOnce(Response.json([answer(0, '0x1'), answer(1, '0xff')]))
      .mockResolvedValueOnce(Response.json([answer(1, '0x64'), answer(0, '0x38')]));
    const rpc = new RpcClient(fetcher);
    expect(await rpc.head()).toEqual({ blockNumber: 100, blockTag: '0x64' });
    expect(await rpc.head()).toEqual({ blockNumber: 100, blockTag: '0x64' });
    expect(fetcher.mock.calls.map(([url]) => new URL(url).hostname)).toEqual([
      'bsc-dataseed.binance.org', 'bsc-dataseed1.defibit.io', 'bsc-rpc.publicnode.com',
    ]);
    expect(rpc.providers).toEqual(['bsc-rpc.publicnode.com']);
  });

  it('retains a real revert, matches out-of-order IDs and retries only missing or invalid results', async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(Response.json([
      answer(4, 'not hex'), fail(2, 3, 'execution reverted'), answer(1, '0xab'), answer(0, '0x38'),
    ])).mockImplementationOnce(async (_, init) => {
      const payload = readPayload(init);
      expect(payload.map(r => r.id)).toEqual([0, 3, 4]);
      return Response.json([answer(3, '0xcd'), answer(4, '0x'), answer(0, '0x38')]);
    });
    const result = await new RpcClient(fetcher).batch(Array.from({ length: 4 }, () => ({ method: 'eth_call', params: [] })));
    expect(result).toEqual([
      { ok: true, value: '0xab' }, { ok: false, reason: 'reverted' }, { ok: true, value: '0xcd' }, { ok: true, value: '0x' },
    ]);
  });

  it('treats malformed bodies, timeouts and provider errors as unavailable', async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(new Response('error'))
      .mockRejectedValueOnce(new Error('timeout'))
      .mockResolvedValueOnce(Response.json([answer(0, '0x38'), fail(1, -32005, 'limit exceeded')]));
    await expect(new RpcClient(fetcher).head()).rejects.toThrow(RpcUnavailableError);
    expect(fetcher).toHaveBeenCalledTimes(3);
  });

  it('sends bounded batches and returns code in input order', async () => {
    const sizes: number[] = [];
    const rpc = new RpcClient(async (_, init) => {
      const payload = readPayload(init);
      sizes.push(payload.length - 1);
      return Response.json(payload.map(q => q.id === 0 ? answer(0, '0x38') : answer(q.id, q.params[0])).reverse());
    });
    const hex = Array.from({ length: 43 }, (_, idx) => '0x' + idx.toString(16).padStart(2, '0'));
    expect(await rpc.batch(hex.map(v => ({ method: 'eth_getCode', params: [v] })))).toEqual(hex.map(value => ({ ok: true, value })));
    expect(sizes).toEqual([20, 20, 3]);
  });
});
