import { afterAll, beforeAll, expect, it } from 'vitest';
import { createTestHarness } from 'wrangler';
import { RPC_ENDPOINTS, TCC } from '../src/constants';

// Dispatch through workerd with the checked-in compatibility date. No RPC or market fixtures.
const server = createTestHarness({ workers: [{ configPath: './wrangler.jsonc' }] });
beforeAll(async () => { await server.listen(); }, 60_000);
afterAll(async () => { await server.close(); }, 30_000);

async function referenceRead(block: number) {
  const tag = '0x' + block.toString(16);
  const query = [
    { id: 0, method: 'eth_chainId', params: [] },
    { id: 1, method: 'eth_getCode', params: [TCC, tag] },
    { id: 2, method: 'eth_call', params: [{ to: TCC, data: '0x18160ddd' }, tag] },
  ].map(q => ({ ...q, jsonrpc: '2.0' }));
  // Try an independent node first and require the very same block as the UI API.
  for (const endpoint of [RPC_ENDPOINTS[1], RPC_ENDPOINTS[2], RPC_ENDPOINTS[0]]) {
    try {
      const response = await fetch(endpoint, {
        method: 'POST', body: JSON.stringify(query), headers: { 'content-type': 'application/json' },
        signal: AbortSignal.timeout(7000),
      });
      if (!response.ok) continue;
      const rows = await response.json();
      if (!Array.isArray(rows)) continue;
      const values = new Map(rows.map(q => [q.id, q.result]));
      if (Number(values.get(0)) !== 56 || !values.get(1) || !values.get(2)) continue;
      return { provider: new URL(endpoint).hostname, codeBytes: (values.get(1).length - 2) / 2,
        supply: BigInt(values.get(2)).toString() };
    } catch { /* Another endpoint may have the observed block. */ }
  }
  throw new Error('Independent BSC reference read failed');
}

it('reads real TCC in workerd and matches runtime size and uint256 supply at the same BSC block', async () => {
  const response = await server.fetch('/api/inspect?token=' + TCC);
  expect(response.status).toBe(200);
  const data = await response.json();
  expect(data.stale).not.toBe(true);
  expect(data).toMatchObject({ chainId: 56, address: TCC, token: { symbol: 'TCC', name: 'Trading Card Coin', decimals: 18 } });
  expect(data.blockNumber).toBeGreaterThan(0);
  const independent = await referenceRead(data.blockNumber);
  expect(data.contract.codeBytes).toBe(independent.codeBytes);
  expect(data.token.totalSupply).toBe(independent.supply);
  expect(data.sources.rpc.length).toBeGreaterThan(0);
  expect(data.tax.portal?.toLowerCase()).toBe('0xe2ce6ab80874fa9fa2aae65d277dd6b8e65c9de0');
  expect(['found', 'no-pair']).toContain(data.market.status);
  console.info('Live BSC proof', JSON.stringify({
    block: data.blockNumber, symbol: data.token.symbol, totalSupply: data.token.totalSupply,
    codeBytes: data.contract.codeBytes, taxBps: data.tax.rateBps, market: data.market.status,
    providers: data.sources.rpc, reference: independent.provider, asOf: data.asOf,
  }));
}, 55_000);
