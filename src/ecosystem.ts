import { abiWords, decodeBoundedUint, decodeText, decodeUint, encodeCall, formatUnits, isHexData } from './abi';
import { CHAIN_ID, PORTAL, REGISTRY } from './constants';
import type { RpcCall, RpcClient, RpcResult } from './rpc';

export { recent } from './pulse';

const DOCS = 'https://docs.flap.sh/en/flap/v2/developers';
const APP_LIST = 'https://flap.sh/apps?lang=en';
const POOL_DOC = DOCS + '/pool-launch/build-on-pool-launch';

// Curated app names and published launch economics. Registration is read separately at request time.
const APPS = [
  {
    name: 'Corla', source: 'https://flap.sh/apps/corla?lang=en',
    feeModel: 'Each mint quotes a price per batch in its chosen asset. Its tax schedule is published separately.',
    addresses: ['0xfba753f8b890eb35caa000c427f99ed5903ea517'],
  },
  {
    name: 'ONE LaunchPad', source: 'https://flap.sh/apps/one/docs',
    feeModel: 'Scheduling fees follow the sale settings. The creator selects the quote asset and buy and sell taxes.',
    addresses: ['0x3c1fe887b92814ada10a524beda883c7cb9d2263', '0xafd73309a81c1ca2c325fc36f299d87d8013175e'],
  },
  {
    name: 'AgentRaise', source: 'https://flap.sh/apps/agent-raise',
    feeModel: 'Launcher v2 advertises a 3% success fee when a raise completes. Check the version for each raise.',
    addresses: ['0xce18f9de452c63d806a9c273efa09ed1f80b3ba3', '0xcfe8742d47aa4d81bd45217ab415b6c6509dabdc'],
  },
  {
    name: 'BAgent', source: 'https://flap.sh/apps/bagent',
    feeModel: 'The project quotes each mint stage and publishes its own buy and sell tax rates.',
    addresses: ['0x084c6940ca5aa3ad45764d0ed986d01de2d984f4'],
  },
  {
    name: 'TapeX', source: 'https://flap.sh/bnb/0xec3cd8b19c2bddadbbc22e58dbcffa2fb6957777/taxinfo',
    feeModel: 'The published TAPEX project prices its crystal presale and charges a separate miner assembly fee.',
    addresses: ['0x05d6615b77adc0e09af470bf58bf168a43439033'],
  },
  {
    name: 'Fombopad', source: 'https://flap.sh/apps/fombopad',
    feeModel: 'The factory offers curve and fixed-price raises. The chosen sale sets buy and sell taxes. An unfilled raise refunds net contributions.',
    addresses: ['0x46f79a580c051520afe9b8f218eea8eeb1ffda86'],
  },
  {
    name: 'Fxsale', source: 'https://bscscan.com/address/0x1f7da5a7aaed893f6baa9f31cc8690d047b40d79#readContract',
    feeModel: 'Creators choose a presale or an oversubscribed raise with a project-specific cap. The launcher schema does not quote a flat platform fee.',
    addresses: ['0x1f7da5a7aaed893f6baa9f31cc8690d047b40d79'],
  },
  {
    name: 'AISPARK', source: 'https://bscscan.com/address/0x4cbac9db7234581c902d67b1c2229ad53eff223f#readContract',
    feeModel: 'The factory describes a platform sale split of 85% liquidity, 3% Flap and 12% developer. User projects allocate at least 85% to liquidity and 1% to AISPARK buybacks. Trigger fees are prepaid separately.',
    addresses: ['0x4cbac9db7234581c902d67b1c2229ad53eff223f'],
  },
  {
    name: 'MINT.AI', source: APP_LIST,
    feeModel: 'NFT mints and tiered token sales carry their own prices. The launcher settings are fixed for each deployment.',
    addresses: ['0x2312de6a1f6281c723f530b7e009f18c3c204be9', '0xb1ec46526c607c95a6c7d5072f3ac22408141bfe'],
  },
  {
    name: 'MEMESwap', source: 'https://flap.sh/apps/memeswap',
    feeModel: 'The MS presale quoted a price per lot. Its listed farming and pool shares describe token allocations.',
    addresses: ['0x4347d5d53f462deafff7b254c5b50e0c49cb89cf'],
  },
  {
    name: 'RocketPad', source: 'https://flap.sh/apps/rocketpad',
    feeModel: 'Shares are priced by tier. The project page quotes the current presale or post-launch share price.',
    addresses: ['0xb961609abe93e058287bba7d77d44df0e7e6d306', '0x6e927dd129899448b390f823cf563cb2ef2e7594'],
  },
];

const CORE = [
  { name: 'Flap Portal', role: 'Bonding curve', address: PORTAL },
  { name: 'Pool Launch Registry', role: 'Pool Launch Portal', address: REGISTRY },
];

function resultValue(result?: RpcResult) {
  return result?.ok ? result.value : null;
}

function codeRecord(address: string, result?: RpcResult) {
  const code = resultValue(result);
  const codeBytes = isHexData(code) ? (code.length - 2) / 2 : null;
  const status = codeBytes === null ? 'unavailable' : codeBytes === 0 ? 'no-code' : 'deployed';
  return { address, codeBytes, status, explorer: 'https://bscscan.com/address/' + address + '#code' };
}

function registration(result?: RpcResult) {
  const words = abiWords(resultValue(result), 2);
  const flag = words?.length === 2 ? decodeBoundedUint(words[0], 1) : null;
  const floor = words?.length === 2 ? decodeBoundedUint(words[1], 0xffff) : null;
  if (flag === null || floor === null) return { enabled: null, floorMultiplierBps: null };
  return { enabled: flag === 1, floorMultiplierBps: floor };
}

export async function factories(rpc: RpcClient) {
  const head = await rpc.head().catch(() => null);
  const allAddresses = [...CORE.map(item => item.address), ...APPS.flatMap(app => app.addresses)];
  let results: RpcResult[] = [];
  if (head) {
    const read = (to: string, data: string): RpcCall => ({ method: 'eth_call', params: [{ to, data }, head.blockTag] });
    const calls = allAddresses.flatMap((address, i) => [
      { method: 'eth_getCode', params: [address, head.blockTag] },
      // version() on the two Portals; factorySpecVersion() on every launcher factory.
      read(address, i < CORE.length ? '0x54fd4d50' : '0xa7b32ef0'),
      i < CORE.length ? read(address, '0xbc778a25') : read(REGISTRY, encodeCall('a42ee793', address)),
    ]);
    results = await rpc.batch(calls).catch(() => []);
  }
  const core = CORE.map((item, i) => {
    const fee = decodeUint(resultValue(results[3 * i + 2]));
    return {
      ...item, ...codeRecord(item.address, results[3 * i]), version: decodeText(resultValue(results[3 * i + 1])),
      saltLockFeeWei: fee?.toString() ?? null, saltLockFeeBnb: fee === null ? null : formatUnits(fee, 18),
    };
  });
  const contracts = new Map(allAddresses.slice(CORE.length).map((address, index) => {
    const i = 3 * (CORE.length + index);
    return [address, {
      ...codeRecord(address, results[i]), specVersion: decodeText(resultValue(results[i + 1])),
      registration: registration(results[i + 2]),
    }] as const;
  }));
  const apps = APPS.map(({ addresses, ...app }) => ({ ...app, contracts: addresses.map(address => contracts.get(address)!) }));
  const observed = [...core, ...contracts.values()];
  const incomplete = core.some(item => item.status === 'deployed' && (item.version === null || item.saltLockFeeWei === null))
    || [...contracts.values()].some(item => item.registration.enabled === null || (item.status === 'deployed' && !item.specVersion));
  const status = observed.every(item => item.status === 'unavailable') ? 'unavailable'
    : observed.some(item => item.status === 'unavailable') || incomplete ? 'partial' : 'ok';
  return {
    chainId: CHAIN_ID, blockNumber: head?.blockNumber ?? null, asOf: new Date().toISOString(), status,
    core, apps, providers: rpc.providers,
    fees: {
      appTerms: 'Each app entry links to its published terms or catalog description. Participation prices and token taxes have different bases.',
      protocol: 'Flap documents a 1% BSC bonding-curve trading fee and a tax-token protocol rate up to 0.3% of trade volume.',
      source: DOCS + '/protocol-economics',
      saltLock: 'An optional salt reservation costs the saltLockFeeBnb read from its Portal. The charge is non-refundable.',
      floorMultiplier: 'The registry multiplier scales the liquidity needed to create or graduate a launch.',
    },
    sources: { addresses: DOCS + '/deployed-contract-addresses', registry: POOL_DOC, apps: APP_LIST },
  };
}
