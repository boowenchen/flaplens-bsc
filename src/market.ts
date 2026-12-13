import { isAddress } from './abi';
import { WBNB } from './constants';

export type Market = {
  status: 'found' | 'no-pair' | 'unavailable';
  source: 'DexScreener';
  asOf: string;
  pairCount: number | null;
  priceUsd: number | null;
  liquidityUsd: number | null;
  volume24hUsd: number | null;
  venue: string | null;
  pairAddress: string | null;
  pairCreatedAt: number | null;
  pairAgeHours: number | null;
  url: string | null;
  counterpart: string | null;
  counterpartSymbol: string | null;
  tokenSide: 'base' | 'quote' | null;
};

function object(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function amount(value: unknown): number | null {
  if (typeof value !== 'number' && (typeof value !== 'string' || !/^(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(value))) return null;
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? number : null;
}

function venue(id: unknown, rawLabels: unknown): string | null {
  if (typeof id !== 'string' || !/^[a-z0-9_-]{1,64}$/i.test(id)) return null;
  const labels = Array.isArray(rawLabels) ? rawLabels.filter((l): l is string => typeof l === 'string') : [];
  const tags = [id, ...labels].join(' ').toLowerCase();
  if (id.toLowerCase().includes('pancakeswap')) {
    if (tags.includes('infinity') || tags.includes('v4')) return 'PancakeSwap Infinity';
    if (tags.includes('v3')) return 'PancakeSwap V3';
    if (tags.includes('v2')) return 'PancakeSwap V2';
    return 'PancakeSwap';
  }
  const version = labels.find(label => /^v\d+$/i.test(label));
  const name = id.toLowerCase() === 'uniswap' ? 'Uniswap' : id;
  return version ? name + ' ' + version.toUpperCase() : name;
}

function baseResult(status: Market['status'], now: number): Market {
  return { status, source: 'DexScreener', asOf: new Date(now).toISOString(), pairCount: status === 'no-pair' ? 0 : null,
    priceUsd: null, liquidityUsd: null, volume24hUsd: null, venue: null, pairAddress: null, pairCreatedAt: null,
    pairAgeHours: null, url: null, counterpart: null, counterpartSymbol: null, tokenSide: null };
}

function readPair(raw: unknown, target: string) {
  const pair = object(raw);
  if (typeof pair.chainId !== 'string') return 'invalid';
  if (pair.chainId !== 'bsc') return null;
  const base = object(pair.baseToken), quote = object(pair.quoteToken);
  const pairId = pair.pairAddress;
  if (!isAddress(base.address) || !isAddress(quote.address)) return 'invalid';
  const isBase = base.address.toLowerCase() === target;
  if (!isBase && quote.address.toLowerCase() !== target) return null;
  // Modern singleton venues use a bytes32 pool ID instead of a contract address.
  if (typeof pairId !== 'string' || !/^0x(?:[a-f\d]{40}|[a-f\d]{64})$/i.test(pairId) || ![42, 66].includes(pairId.length)) return 'invalid';
  const counter = isBase ? quote : base;
  const counterpart = (isBase ? quote.address : base.address).toLowerCase();
  const baseUsd = amount(pair.priceUsd), native = amount(pair.priceNative);
  const quoteUsd = baseUsd !== null && native !== null && native > 0 ? amount(baseUsd / native) : null;
  return {
    pairAddress: pairId.toLowerCase(), counterpart,
    counterpartSymbol: typeof counter.symbol === 'string' ? counter.symbol.slice(0, 64) : null,
    tokenSide: isBase ? 'base' as const : 'quote' as const,
    priceUsd: isBase ? baseUsd : quoteUsd,
    liquidityUsd: amount(object(pair.liquidity).usd), volume24hUsd: amount(object(pair.volume).h24),
    pairCreatedAt: amount(pair.pairCreatedAt), venue: venue(pair.dexId, pair.labels),
  };
}

export function selectMarket(payload: unknown, token: string, now = Date.now()): Market {
  const { pairs } = object(payload);
  if (pairs === null) return baseResult('no-pair', now);
  if (!Array.isArray(pairs)) return baseResult('unavailable', now);
  const target = token.toLowerCase();
  const entries = pairs.map(pair => readPair(pair, target));
  const matches = entries.filter(pair => pair !== null && pair !== 'invalid');
  if (!matches.length) return baseResult(entries.includes('invalid') ? 'unavailable' : 'no-pair', now);
  const wrapped = WBNB.toLowerCase();
  matches.sort((a, b) => (b.liquidityUsd ?? -1) - (a.liquidityUsd ?? -1)
    || (b.volume24hUsd ?? -1) - (a.volume24hUsd ?? -1)
    || Number(b.counterpart === wrapped) - Number(a.counterpart === wrapped)
    || a.pairAddress.localeCompare(b.pairAddress));
  const best = matches[0];
  const created = best.pairCreatedAt;
  const validTime = created !== null && Number.isSafeInteger(created) && created > 0 && created <= now ? created : null;
  return { ...baseResult('found', now), ...best, pairCount: matches.length, pairCreatedAt: validTime,
    pairAgeHours: validTime === null ? null : Math.floor((now - validTime) / 36_000) / 100,
    url: 'https://dexscreener.com/bsc/' + best.pairAddress };
}

export async function readMarket(address: string, fetcher: typeof fetch): Promise<Market> {
  try {
    const response = await fetcher('https://api.dexscreener.com/latest/dex/tokens/' + address, {
      headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(5_000), redirect: 'manual',
    });
    if (response.ok) return selectMarket(await response.json(), address);
    await response.body?.cancel();
  } catch {
    // RPC observations remain valid when the independent market feed times out.
  }
  return baseResult('unavailable', Date.now());
}
