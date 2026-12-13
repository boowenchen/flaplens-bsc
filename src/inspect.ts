import {
  SELECTORS, IMPLEMENTATION_SLOT, ZERO_ADDRESS, abiWords, cloneImplementation, decodeAddress,
  decodeBoundedUint, decodeText, decodeUint, encodeCall, formatUnits, isAddress, isHexData,
} from './abi';
import { PORTAL, REGISTRY } from './constants';
import { readMarket } from './market';
import { scoreRisk, type TaxStatus } from './risk';
import { RpcUnavailableError, type RpcCall, type RpcClient, type RpcResult } from './rpc';

// BSC mainnet addresses from Flap's deployed-contract directory.
const TAX_HELPER = '0x53841c73217735F37BC1775538b03b23feFD8346';
const TAX_TEMPLATES: Record<string, string> = {
  '0x024f18294970b5c76c0691b87f138a0317156422': 'FlapTaxTokenV3',
  '0x7777c57ff7dc441c1715b2e36fa581c48b782222': 'FlapDirectTaxToken',
};
const SOURCES = {
  contracts: 'https://docs.flap.sh/en/flap/v2/developers/deployed-contract-addresses',
  curve: 'https://docs.flap.sh/en/flap/v2/developers/bonding-curve/build-an-indexer',
  poolLaunch: 'https://docs.flap.sh/en/flap/v2/developers/pool-launch/build-an-indexer',
};

export class NoContractError extends Error {
  constructor() { super('No bytecode at this address on BSC.'); }
}

type Observation<T> = { status: 'ok' | 'empty' | 'invalid' | 'reverted' | 'unavailable'; value: T | null };

function observation<T>(result: RpcResult, decode: (value: unknown) => T | null): Observation<T> {
  if (!result.ok) return { status: result.reason, value: null };
  if (result.value === '0x') return { status: 'empty', value: null };
  const value = decode(result.value);
  return { status: value === null ? 'invalid' : 'ok', value };
}

const small = (value: unknown) => decodeBoundedUint(value, 255);
const bps = (value: unknown) => decodeBoundedUint(value, 10_000);

function curveState(raw: unknown, version: 'v2' | 'v8') {
  const words = abiWords(raw, version === 'v2' ? 7 : 18);
  if (!words) return null;
  const status = small(words[0]), tokenVersion = small(words[4]);
  if (status === null || tokenVersion === null) return null;
  if (version === 'v2') return { status, tokenVersion, buyTaxBps: null, sellTaxBps: null, pool: null };
  const buyTaxBps = bps(words[12]), sellTaxBps = bps(words[13]), pool = decodeAddress(words[14]);
  if (buyTaxBps === null || sellTaxBps === null || pool === null) return null;
  return { status, tokenVersion, buyTaxBps, sellTaxBps, pool };
}

function poolState(raw: unknown) {
  // getLaunchToken returns one dynamic tuple because venueData is bytes.
  const words = abiWords(raw, 15);
  if (!words || decodeUint(words[0]) !== 32n) return null;
  const kind = small(words[1]), tokenVersion = small(words[2]), status = small(words[7]);
  const pool = decodeAddress(words[10]), offset = decodeBoundedUint(words[12], (words.length - 2) * 32);
  if (kind === null || tokenVersion === null || status === null || pool === null ||
      offset === null || offset < 13 * 32 || offset % 32 !== 0) return null;
  const tail = 1 + offset / 32;
  if (decodeBoundedUint(words[tail], (words.length - tail - 1) * 32) === null) return null;
  return { status, kind, tokenVersion, pool };
}

function inspectChainReads(address: string, blockTag: string) {
  function call(getter: keyof typeof SELECTORS, to = address, argument?: string): RpcCall {
    return { method: 'eth_call', params: [{ to, data: encodeCall(SELECTORS[getter], argument) }, blockTag] };
  }
  return {
    code: { method: 'eth_getCode', params: [address, blockTag] } as RpcCall,
    implementationSlot: { method: 'eth_getStorageAt', params: [address, IMPLEMENTATION_SLOT, blockTag] } as RpcCall,
    name: call('name'), symbol: call('symbol'), decimals: call('decimals'), totalSupply: call('totalSupply'),
    owner: call('owner'), taxRate: call('taxRate'), buyTaxRate: call('buyTaxRate'), sellTaxRate: call('sellTaxRate'),
    beneficiary: call('beneficiary'), declaredPortal: call('portal'),
    getTokenV2: call('getTokenV2', PORTAL, address), getTokenV8Safe: call('getTokenV8Safe', PORTAL, address),
    getLaunchToken: call('getLaunchToken', REGISTRY, address), taxHelper: call('getTaxTokenInfoV2', TAX_HELPER, address),
  };
}

async function readChain(address: string, rpc: RpcClient) {
  const { blockNumber, blockTag } = await rpc.head();
  const calls = inspectChainReads(address, blockTag);
  const results = await rpc.batch(Object.values(calls));
  const fields = Object.fromEntries(Object.keys(calls).map((key, i) => [key, results[i]])) as Record<keyof typeof calls, RpcResult>;
  const codeResult = fields.code;
  if (!codeResult?.ok || !isHexData(codeResult.value)) throw new RpcUnavailableError('BSC bytecode could not be verified.');
  if (codeResult.value === '0x') throw new NoContractError();
  const code = codeResult.value;
  const reads = {
    name: observation(fields.name, decodeText), symbol: observation(fields.symbol, decodeText),
    decimals: observation(fields.decimals, small), totalSupply: observation(fields.totalSupply, decodeUint),
    owner: observation(fields.owner, decodeAddress), implementationSlot: observation(fields.implementationSlot, decodeAddress),
    taxRate: observation(fields.taxRate, bps), buyTaxRate: observation(fields.buyTaxRate, bps),
    sellTaxRate: observation(fields.sellTaxRate, bps), beneficiary: observation(fields.beneficiary, decodeAddress),
    declaredPortal: observation(fields.declaredPortal, decodeAddress),
    getTokenV2: observation(fields.getTokenV2, raw => curveState(raw, 'v2')),
    getTokenV8Safe: observation(fields.getTokenV8Safe, raw => curveState(raw, 'v8')),
    getLaunchToken: observation(fields.getLaunchToken, poolState),
    taxHelper: observation(fields.taxHelper, raw => {
      const words = abiWords(raw, 20);
      return words ? decodeAddress(words[14]) : null;
    }),
  };

  const implementationSlot = reads.implementationSlot.value;
  const eip1967Implementation = implementationSlot === ZERO_ADDRESS ? null : implementationSlot;
  const clone = cloneImplementation(code);
  const proxyKind = clone ? 'erc1167' : eip1967Implementation ? 'eip1967' : implementationSlot ? 'unobserved' : 'unknown';
  const taxFingerprint = clone ? TAX_TEMPLATES[clone] ?? null : null;
  const curve = reads.getTokenV8Safe.value ?? reads.getTokenV2.value;
  const pool = reads.getLaunchToken.value;
  const onCurve = curve !== null && [1, 2, 3, 4].includes(curve.status);
  const onPool = pool !== null && [4, 6].includes(pool.status);
  const origin = onCurve ? PORTAL : onPool ? REGISTRY : null;
  const curveMethod = reads.getTokenV8Safe.value ? 'getTokenV8Safe' : 'getTokenV2';
  const portalSource = onCurve ? 'Portal.' + curveMethod : onPool ? 'PoolLaunch.getLaunchToken' : null;
  const buyTaxBps = reads.buyTaxRate.value ?? (onCurve ? curve.buyTaxBps : null);
  const sellTaxBps = reads.sellTaxRate.value ?? (onCurve ? curve.sellTaxBps : null);
  const bothRates = buyTaxBps !== null && sellTaxBps !== null;
  const rateBps = reads.taxRate.value ?? (bothRates ? Math.max(buyTaxBps, sellTaxBps) : null);
  const taxClass = (onCurve && [4, 5, 6].includes(curve.tokenVersion)) || (onPool && pool.kind === 0 && pool.tokenVersion === 0);
  const nonTaxClass = onCurve && [0, 1, 2, 7].includes(curve.tokenVersion);
  const canonicalRateConflict = onCurve && (
    (curve.buyTaxBps !== null && reads.buyTaxRate.value !== null && curve.buyTaxBps !== reads.buyTaxRate.value) ||
    (curve.sellTaxBps !== null && reads.sellTaxRate.value !== null && curve.sellTaxBps !== reads.sellTaxRate.value)
  );
  let status: TaxStatus = 'unconfirmed';
  let evidence = 'The official portals did not confirm a supported tax token version.';
  if (canonicalRateConflict || (bothRates && reads.taxRate.value !== null && rateBps !== Math.max(buyTaxBps, sellTaxBps))) {
    evidence = 'The tax rate readings disagree. Inspect the individual getter and Portal observations.';
  } else if (taxClass && rateBps !== null) {
    status = 'verified';
    evidence = 'An official Flap Portal records this tax token version and a rate was readable.';
  } else if (nonTaxClass && (rateBps === 0 || rateBps === null)) {
    status = 'non-tax';
    evidence = 'The Flap bonding-curve Portal records a standard token version.';
  } else if (taxClass || [reads.getTokenV2, reads.getTokenV8Safe, reads.getLaunchToken].some(r => r.status === 'unavailable' || r.status === 'invalid')) {
    status = 'unknown';
    evidence = 'Available reads do not establish both the token class and the tax configuration.';
  }

  const rawSupply = reads.totalSupply.value, decimals = reads.decimals.value;
  const tax = {
    status, evidence, rateBps, buyTaxBps, sellTaxBps,
    rateSource: reads.taxRate.value !== null ? 'token.taxRate' : bothRates ? 'max(buyTaxBps,sellTaxBps)' : null,
    buyRateSource: reads.buyTaxRate.value !== null ? 'token.buyTaxRate' : buyTaxBps !== null ? portalSource : null,
    sellRateSource: reads.sellTaxRate.value !== null ? 'token.sellTaxRate' : sellTaxBps !== null ? portalSource : null,
    beneficiary: reads.beneficiary.value,
    beneficiarySource: reads.beneficiary.value !== null ? 'token.beneficiary' : null,
    marketingReceiver: origin ? reads.taxHelper.value : null,
    marketingReceiverSource: origin && reads.taxHelper.value ? 'TaxTokenHelper.getTaxTokenInfoV2.vaultInfo.addr' : null,
    portal: origin, portalSource, declaredPortal: reads.declaredPortal.value,
    getTokenV2: reads.getTokenV2.value, getTokenV8Safe: reads.getTokenV8Safe.value, getLaunchToken: pool,
  };
  return {
    blockNumber,
    token: { name: reads.name.value, symbol: reads.symbol.value, decimals, totalSupply: rawSupply?.toString() ?? null,
      totalSupplyFormatted: rawSupply !== null && decimals !== null ? formatUnits(rawSupply, decimals) : null },
    contract: { codeBytes: (code.length - 2) / 2, vanity7777: address.endsWith('7777'), owner: reads.owner.value,
      proxyKind, implementation: clone ?? eip1967Implementation, eip1967Implementation, taxFingerprint,
      slotReadable: reads.implementationSlot.status === 'ok' },
    tax,
    observations: Object.fromEntries(Object.entries(reads).map(([key, read]) => [key, read.status])),
  };
}

export async function inspect(token: string, rpc: RpcClient, fetcher: typeof fetch) {
  if (!isAddress(token)) throw new TypeError('Expected a 20-byte BSC address.');
  const address = token.toLowerCase();
  const [chain, market] = await Promise.all([readChain(address, rpc), readMarket(address, fetcher)]);
  const { contract, tax } = chain;
  const risk = scoreRisk({ vanity7777: contract.vanity7777, taxStatus: tax.status, taxEvidence: tax.evidence,
    owner: contract.owner, slotRead: contract.slotReadable, eip1967Implementation: contract.eip1967Implementation, market });
  return {
    chainId: 56, asOf: new Date().toISOString(), address, ...chain, market, risk,
    sources: { rpc: rpc.providers, docs: SOURCES, taxHelper: TAX_HELPER,
      bscscan: 'https://bscscan.com/address/' + address, market: 'https://api.dexscreener.com/latest/dex/tokens/' + address },
  };
}
