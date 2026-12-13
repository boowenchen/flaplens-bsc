import { describe, expect, it } from 'vitest';
import { IMPLEMENTATION_SLOT, SELECTORS, ZERO_ADDRESS } from '../src/abi';
import { PORTAL, REGISTRY, WBNB } from '../src/constants';
import { inspect, NoContractError } from '../src/inspect';
import { selectMarket } from '../src/market';
import { RpcClient, RpcUnavailableError } from '../src/rpc';

const target = '0xab00000000000000000000000000000000007777';
const pairId = '0x1122334455667788990011223344556677889900';
const template = '024f18294970b5c76c0691b87f138a0317156422';
const word = (n: bigint | number) => BigInt(n).toString(16).padStart(64, '0');
const tuple = (data: (bigint | number)[]) => '0x' + data.map(word).join('');
const now = Date.UTC(2026, 11, 13);
const pair = { chainId: 'bsc', dexId: 'pancakeswap', labels: ['v2'], baseToken: { address: target, symbol: 'TCC' },
  quoteToken: { address: WBNB, symbol: 'WBNB' }, liquidity: { usd: 20_000 }, volume: { h24: 132 },
  pairAddress: pairId, priceUsd: '0.054', priceNative: '0.00012', pairCreatedAt: now - 100 * 3_600_000 };

describe('DEX enrichment', () => {
  it('selects the deepest matching BSC pair and its observed venue and age', () => {
    const report = selectMarket({ pairs: [
      { ...pair, chainId: 'ethereum', liquidity: { usd: 20_000_000 } },
      { ...pair, baseToken: { address: ZERO_ADDRESS }, liquidity: { usd: 500_000 } },
      { ...pair, labels: ['V3'], liquidity: { usd: 300 } }, pair,
    ] }, target, now);
    expect(report).toMatchObject({ status: 'found', venue: 'PancakeSwap V2', pairCount: 2, pairAgeHours: 100,
      priceUsd: 0.054, liquidityUsd: 20_000, volume24hUsd: 132, url: 'https://dexscreener.com/bsc/' + pairId });
  });

  it('converts a quote-side token price and preserves a singleton pool ID', () => {
    const singleton = '0x' + '12'.repeat(32);
    const market = selectMarket({ pairs: [{ ...pair, labels: ['Infinity CL'], pairAddress: singleton }] }, WBNB, now);
    expect(market).toMatchObject({ tokenSide: 'quote', venue: 'PancakeSwap Infinity', pairAddress: singleton });
    expect(market.priceUsd).toBeCloseTo(450);
    expect(selectMarket({ pairs: [{ ...pair, priceNative: '0' }] }, WBNB).priceUsd).toBeNull();
  });

  it('keeps an empty market, unavailable feed, unknown venue version and zero activity distinct', () => {
    expect(selectMarket({ pairs: null }, target).status).toBe('no-pair');
    expect(selectMarket({ pairs: [] }, target).status).toBe('no-pair');
    expect(selectMarket({ error: true }, target).status).toBe('unavailable');
    expect(selectMarket({ pairs: [{}] }, target).status).toBe('unavailable');
    expect(selectMarket({ pairs: [{ ...pair, pairAddress: 'invalid' }] }, target).status).toBe('unavailable');
    expect(selectMarket({ pairs: [{ ...pair, labels: null, volume: { h24: 0 }, liquidity: {}, pairCreatedAt: now + 1 }] }, target, now))
      .toMatchObject({ status: 'found', venue: 'PancakeSwap', volume24hUsd: 0, liquidityUsd: null, pairAgeHours: null });
  });
});

type Answer = string | 'REVERT' | 'OFFLINE';
function fixture(overrides: Record<string, Answer> = {}, marketStatus = 200) {
  const helper = Array<bigint | number>(20).fill(0);
  helper[14] = BigInt(pairId);
  const answers: Record<string, Answer> = {
    eth_getCode: '0x363d3d373d3d3d363d73' + template + '5af43d82803e903d91602b57fd5bf3',
    eth_getStorageAt: tuple([0]), [SELECTORS.name]: '0x' + '5465737420546f6b656e'.padEnd(64, '0'),
    [SELECTORS.symbol]: '0x' + '544343'.padEnd(64, '0'), [SELECTORS.decimals]: tuple([18]),
    [SELECTORS.totalSupply]: tuple([10n ** 27n]), [SELECTORS.owner]: tuple([0]),
    [SELECTORS.taxRate]: tuple([200]), [SELECTORS.buyTaxRate]: tuple([150]), [SELECTORS.sellTaxRate]: tuple([200]),
    [SELECTORS.getTokenV8Safe]: tuple([4,0,0,0,6,0,0,0,0,0,0,0,150,200,BigInt(pairId),0,0,0]),
    [SELECTORS.getTokenV2]: tuple([4,0,0,0,5,0,0]), [SELECTORS.getTaxTokenInfoV2]: tuple(helper),
    ...overrides,
  };
  const reads: { method: string; params: unknown[] }[] = [];
  const fetcher: typeof fetch = async (url, init) => {
    if (String(url).includes('api.dexscreener.com')) return Response.json({ pairs: [pair] }, { status: marketStatus });
    const envelopes = JSON.parse(String(init?.body));
    const replies = envelopes.map(({ method, params, id }: { method: string; params: unknown[]; id: number }) => {
      reads.push({ method, params });
      const data = (params[0] as { data?: string } | undefined)?.data;
      const value = method === 'eth_chainId' ? '0x38' : method === 'eth_blockNumber' ? '0xc0de'
        : answers[data ? data.slice(2, 10) : method] ?? 'REVERT';
      if (value === 'REVERT') return { jsonrpc: '2.0', id, error: { code: 3, message: 'execution reverted' } };
      if (value === 'OFFLINE') return { jsonrpc: '2.0', id, error: { code: -32005, message: 'rate limited' } };
      return { jsonrpc: '2.0', id, result: value };
    });
    return Response.json(replies);
  };
  return { report: () => inspect(target, new RpcClient(fetcher), fetcher), reads };
}

describe('live inspector with deterministic RPC', () => {
  it('pins code, storage, ABI reads to one block and uses V8Safe ahead of the legacy version', async () => {
    const { report, reads } = fixture();
    const result = await report();
    expect(result).toMatchObject({
      address: target, chainId: 56, blockNumber: 0xc0de,
      token: { name: 'Test Token', symbol: 'TCC', decimals: 18, totalSupply: (10n ** 27n).toString(), totalSupplyFormatted: '1000000000' },
      contract: { codeBytes: 45, vanity7777: true, owner: ZERO_ADDRESS, proxyKind: 'erc1167', taxFingerprint: 'FlapTaxTokenV3', implementation: '0x' + template, eip1967Implementation: null },
      tax: { status: 'verified', portal: PORTAL, portalSource: 'Portal.getTokenV8Safe', rateBps: 200, buyTaxBps: 150,
        sellTaxBps: 200, beneficiary: null, marketingReceiver: pairId, declaredPortal: null,
        getTokenV2: { tokenVersion: 5 }, getTokenV8Safe: { tokenVersion: 6 } },
      observations: { beneficiary: 'reverted', declaredPortal: 'reverted', getLaunchToken: 'reverted', taxHelper: 'ok' },
      risk: { score: 85 }, market: { venue: 'PancakeSwap V2' },
    });
    const pinned = reads.filter(r => ['eth_getCode', 'eth_getStorageAt', 'eth_call'].includes(r.method));
    expect(pinned.length).toBeGreaterThan(10);
    expect(pinned.every(r => r.params.at(-1) === '0xc0de')).toBe(true);
    expect(pinned.find(r => r.method === 'eth_getStorageAt')?.params[1]).toBe(IMPLEMENTATION_SLOT);
  });

  it('keeps a valid zero tax, a revert, an invalid uint and rate-limited field distinct', async () => {
    const { report } = fixture({ [SELECTORS.taxRate]: tuple([0]), [SELECTORS.getTokenV8Safe]: 'REVERT',
      [SELECTORS.buyTaxRate]: 'OFFLINE', [SELECTORS.sellTaxRate]: '0x01', [SELECTORS.beneficiary]: '0x' }, 429);
    expect(await report()).toMatchObject({ tax: { rateBps: 0, buyTaxBps: null, sellTaxBps: null }, market: { status: 'unavailable' },
      observations: { taxRate: 'ok', buyTaxRate: 'unavailable', sellTaxRate: 'invalid', beneficiary: 'empty' }, risk: { score: null } });
  });

  it('does not authenticate a suffix, clone template or self-reported portal from an empty official record', async () => {
    const { report } = fixture({ [SELECTORS.getTokenV2]: tuple(Array(7).fill(0)), [SELECTORS.getTokenV8Safe]: tuple(Array(18).fill(0)),
      [SELECTORS.portal]: tuple([BigInt(PORTAL)]), [SELECTORS.taxRate]: tuple([200]) });
    expect(await report()).toMatchObject({ contract: { vanity7777: true, taxFingerprint: 'FlapTaxTokenV3' },
      tax: { status: 'unconfirmed', portal: null, declaredPortal: PORTAL.toLowerCase(), marketingReceiver: null } });
  });

  it('interprets Pool Launch records independently of the bonding-curve Portal', async () => {
    const launch = tuple([32,0,0,0,0,0,0,4,100,0,BigInt(pairId),0,416,100,0]);
    const { report } = fixture({ [SELECTORS.getTokenV2]: 'REVERT', [SELECTORS.getTokenV8Safe]: 'REVERT',
      [SELECTORS.getLaunchToken]: launch, eth_getStorageAt: tuple([BigInt(pairId)]), eth_getCode: '0x601122' });
    expect(await report()).toMatchObject({ tax: { status: 'verified', portal: REGISTRY, portalSource: 'PoolLaunch.getLaunchToken', getLaunchToken: { pool: pairId } },
      contract: { proxyKind: 'eip1967', implementation: pairId, taxFingerprint: null } });
  });

  it('does not certify conflicting rates', async () => {
    const { report } = fixture({ [SELECTORS.buyTaxRate]: tuple([999]) });
    expect((await report()).tax.status).toBe('unconfirmed');
  });

  it('distinguishes no bytecode from unreachable RPC', async () => {
    await expect(fixture({ eth_getCode: '0x' }).report()).rejects.toBeInstanceOf(NoContractError);
    await expect(fixture({ eth_getCode: 'OFFLINE' }).report()).rejects.toBeInstanceOf(RpcUnavailableError);
  });
});
