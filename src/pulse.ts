import { abiWords, decodeAddress, decodeBoundedUint, decodeText, decodeUint, encodeCall, isAddress, isHexData, SELECTORS, ZERO_ADDRESS } from './abi';
import { CHAIN_ID, PORTAL } from './constants';
import type { RpcCall, RpcClient, RpcResult } from './rpc';

// Keccak-256 of the canonical, unindexed event signatures in Flap's bonding-curve indexer guide.
const CREATED = '0x504e7f360b2e5fe33cbaaae4c593bc55305328341bf79009e43e0e3b7f699603';
const MIGRATED = '0x6e4f47630b8745b8cacbd44f42a8a33e7eea7cc08ef22fc7630f4f385784ff7d';
const TAX_SENT = '0x94d400e2b2f0030dfd4795c238b520a1a9e2b6f32579af88b97b84e8ebf83ff5';
const TRIGGERED = '0x100af3712ae7cb7a705a66503cc9aee6a4d6a66eb4f5fa4626cb4e0f32dd2fd6';
const BATCH_TRIGGER = '0xeb91d9ed63a060077d51678248ae11dc784ab735';
// This receipt identifies historical V1 tokens and the trigger. All candidate token/splitter bindings
// are verified against the canonical Portal and the token itself again at the end of the scan.
const EXAMPLE_RECEIPT = 'https://bscscan.com/tx/0x584dee032ec7fba78644478c34473d10ccb38aa24dbbfed3c31c51e2ca478625';
const WATCHED_V1 = ['0x19c8c608e1c9ada8ebefe72f524f8af6b9f27777', '0xd9cada41a8ac76f0c868f0068171580119827777'];
const WINDOW = 128;
const SHORT_WINDOW = 32;
const HEAD_LAG = 4;
const MAX_DISCOVERED = 6;
const MAX_EVENTS = 60;

type Status = 'ok' | 'partial' | 'unavailable';
type Filter = { address: string | string[]; topics: (string | string[])[] };
type Log = { address: string; topics: string[]; data: string; blockNumber: number; logIndex: number; transactionHash: string };
type Scan = { status: Status; fromBlock: number | null; toBlock: number | null; logs: Log[] };
type PulseEvent = {
  name: 'TokenCreated' | 'LaunchedToDEX' | 'TaxSentToBeneficiary';
  blockNumber: number; logIndex: number; transactionHash: string; explorer: string; emitter: string; token: string;
  symbol?: string | null; tokenName?: string | null; creator?: string; pool?: string; beneficiary?: string; amountRaw?: string;
};

function quantity(value: unknown): number | null {
  if (typeof value !== 'string' || !/^0x[0-9a-f]+$/i.test(value)) return null;
  const n = Number(value);
  return Number.isSafeInteger(n) ? n : null;
}

function parseLog(raw: unknown, from: number, to: number): Log | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const row = raw as Record<string, unknown>;
  const blockNumber = quantity(row.blockNumber), logIndex = quantity(row.logIndex);
  if (row.removed === true || blockNumber === null || blockNumber < from || blockNumber > to || logIndex === null
    || !isAddress(row.address) || !isHexData(row.data) || !Array.isArray(row.topics)
    || !row.topics.every(t => typeof t === 'string' && /^0x[0-9a-f]{64}$/i.test(t))
    || typeof row.transactionHash !== 'string' || !/^0x[0-9a-f]{64}$/i.test(row.transactionHash)) return null;
  return { address: row.address.toLowerCase(), data: row.data, topics: row.topics.map(t => t.toLowerCase()),
    blockNumber, logIndex, transactionHash: row.transactionHash.toLowerCase() };
}

const hex = (n: number) => '0x' + n.toString(16);
const missing = (): Scan => ({ status: 'unavailable', fromBlock: null, toBlock: null, logs: [] });

// Each filter is independent. Only rejected filters are retried, over at most the final 32 blocks.
async function scan(rpc: RpcClient, filters: Filter[], from: number, to: number): Promise<Scan[]> {
  const request = (filter: Filter, start: number): RpcCall => ({
    method: 'eth_getLogs', params: [{ ...filter, fromBlock: hex(start), toBlock: hex(to) }],
  });
  const parse = (reply: RpcResult | undefined, start: number): Scan => {
    if (!reply?.ok || !Array.isArray(reply.value)) return missing();
    const logs = reply.value.map(raw => parseLog(raw, start, to)).filter((log): log is Log => log !== null);
    return { status: start === from && logs.length === reply.value.length ? 'ok' : 'partial', fromBlock: start, toBlock: to, logs };
  };
  const answers = await rpc.batch(filters.map(filter => request(filter, from))).catch(() => []);
  const scans = filters.map((_, i) => parse(answers[i], from));
  const retryFrom = Math.max(from, to - SHORT_WINDOW + 1);
  const retryIndices = filters.map((_, i) => i).filter(i => scans[i].status === 'unavailable');
  if (retryIndices.length && retryFrom > from) {
    const retry = await rpc.batch(retryIndices.map(i => request(filters[i], retryFrom))).catch(() => []);
    retryIndices.forEach((index, i) => { scans[index] = parse(retry[i], retryFrom); });
  }
  return scans;
}

function dataWord(data: string, index: number): string {
  const start = 2 + 64 * index;
  return '0x' + data.slice(start, start + 64);
}

function eventString(data: string, position: number): string | null {
  const offset = decodeBoundedUint(dataWord(data, position), (data.length - 2) / 2 - 32);
  if (offset === null || offset < 7 * 32 || offset % 32) return null;
  const body = data.slice(2 + 2 * offset);
  const length = decodeBoundedUint('0x' + body.slice(0, 64), 1024);
  if (length === null) return null;
  return decodeText('0x' + '20'.padStart(64, '0') + body.slice(0, 64 + Math.ceil(length / 32) * 64));
}

function baseEvent(log: Log) {
  return { blockNumber: log.blockNumber, logIndex: log.logIndex, transactionHash: log.transactionHash,
    emitter: log.address, explorer: 'https://bscscan.com/tx/' + log.transactionHash + '#eventlog' };
}

function portalEvent(log: Log): PulseEvent | null {
  if (log.address !== PORTAL.toLowerCase() || log.topics.length !== 1) return null;
  if (log.topics[0] === CREATED && log.data.length >= 2 + 7 * 64) {
    const token = decodeAddress(dataWord(log.data, 3)), creator = decodeAddress(dataWord(log.data, 1));
    if (token && creator) return { ...baseEvent(log), name: 'TokenCreated', token, creator,
      tokenName: eventString(log.data, 4), symbol: eventString(log.data, 5) };
  }
  if (log.topics[0] === MIGRATED && log.data.length === 2 + 4 * 64) {
    const token = decodeAddress(dataWord(log.data, 0)), pool = decodeAddress(dataWord(log.data, 1));
    if (token && pool) return { ...baseEvent(log), name: 'LaunchedToDEX', token, pool };
  }
  return null;
}

function taxEvent(log: Log, splitters: Map<string, string>): PulseEvent | null {
  const token = splitters.get(log.address);
  if (!token || log.topics.length !== 1 || log.topics[0] !== TAX_SENT || log.data.length !== 2 + 2 * 64) return null;
  const beneficiary = decodeAddress(dataWord(log.data, 0)), amount = decodeUint(dataWord(log.data, 1));
  return beneficiary && amount !== null ? { ...baseEvent(log), name: 'TaxSentToBeneficiary', token, beneficiary,
    amountRaw: amount.toString() } : null;
}

function newest(a: { blockNumber: number; logIndex: number }, b: { blockNumber: number; logIndex: number }) {
  return b.blockNumber - a.blockNumber || b.logIndex - a.logIndex;
}

async function observeTax(rpc: RpcClient, triggerScan: Scan, from: number, to: number) {
  const candidates = new Set(WATCHED_V1);
  for (const log of triggerScan.logs.sort(newest)) {
    if (log.address !== BATCH_TRIGGER || log.topics[0] !== TRIGGERED || log.topics.length !== 2) continue;
    const token = decodeAddress(log.topics[1]);
    if (token && token !== ZERO_ADDRESS) candidates.add(token);
    if (candidates.size >= WATCHED_V1.length + MAX_DISCOVERED) break;
  }
  const tokens = [...candidates];
  const calls = tokens.flatMap(token => [
    { method: 'eth_call', params: [{ to: PORTAL, data: encodeCall(SELECTORS.getTokenV2, token) }, hex(to)] },
    { method: 'eth_call', params: [{ to: token, data: '0x40c3c819' }, hex(to)] }, // taxSplitter()
  ]);
  const result = await rpc.batch(calls).catch(() => []);
  const splitters = new Map<string, string>();
  let unresolved = 0;
  for (const [i, token] of tokens.entries()) {
    const state = result[2 * i], address = result[2 * i + 1];
    const words = state?.ok ? abiWords(state.value, 7) : null;
    const status = words ? decodeBoundedUint(words[0], 5) : null;
    const splitter = address?.ok ? decodeAddress(address.value) : null;
    if (status === null || !address || (!address.ok && address.reason === 'unavailable') || (address.ok && splitter === null)) {
      unresolved++;
    } else if (status > 0 && status < 5 && splitter && splitter !== ZERO_ADDRESS) {
      splitters.set(splitter, token);
    }
  }
  const [tax] = splitters.size ? await scan(rpc, [{ address: [...splitters.keys()], topics: [TAX_SENT] }], from, to) : [missing()];
  const events = tax.logs.map(log => taxEvent(log, splitters)).filter((event): event is PulseEvent => event !== null);
  const status: Status = tax.status === 'unavailable' ? 'unavailable'
    : tax.status === 'partial' || triggerScan.status !== 'ok' || unresolved || events.length !== tax.logs.length ? 'partial' : 'ok';
  return {
    events, coverage: {
      status, fromBlock: tax.fromBlock, toBlock: tax.toBlock, discoveryStatus: triggerScan.status,
      discoveryFromBlock: triggerScan.fromBlock, candidateCount: candidates.size, unresolved,
      splitters: [...splitters].map(([address, token]) => ({ address, token })),
    },
  };
}

export async function recent(rpc: RpcClient) {
  const head = await rpc.head().catch(() => null);
  const end = head ? Math.max(0, head.blockNumber - HEAD_LAG) : null;
  const start = end === null ? null : Math.max(0, end - WINDOW + 1);
  const [portal, trigger] = start !== null && end !== null ? await scan(rpc, [
    { address: PORTAL, topics: [[CREATED, MIGRATED]] }, { address: BATCH_TRIGGER, topics: [TRIGGERED] },
  ], start, end) : [missing(), missing()];
  const portalEvents = portal.logs.map(portalEvent).filter((event): event is PulseEvent => event !== null);
  const portalStatus = portalEvents.length < portal.logs.length ? 'partial' : portal.status;
  const tax = start !== null && end !== null ? await observeTax(rpc, trigger, start, end) : {
    events: [], coverage: { status: 'unavailable' as const, fromBlock: null, toBlock: null, discoveryStatus: 'unavailable',
      discoveryFromBlock: null, candidateCount: 0, unresolved: 0, splitters: [] },
  };
  const events = [...new Map([...portalEvents, ...tax.events].map(log => [log.transactionHash + ':' + log.logIndex, log])).values()].sort(newest);
  const status = portalStatus === 'ok' && tax.coverage.status === 'ok' ? 'ok'
    : portalStatus === 'unavailable' && tax.coverage.status === 'unavailable' ? 'unavailable' : 'partial';
  return {
    chainId: CHAIN_ID, blockNumber: head?.blockNumber ?? null, requestedFromBlock: start, requestedToBlock: end,
    fromBlock: portal.fromBlock, toBlock: portal.toBlock, asOf: new Date().toISOString(), status, providers: rpc.providers,
    events: events.slice(0, MAX_EVENTS), matchedEvents: events.length, truncated: events.length > MAX_EVENTS,
    coverage: {
      portal: { status: portalStatus, address: PORTAL, fromBlock: portal.fromBlock, toBlock: portal.toBlock, events: ['TokenCreated', 'LaunchedToDEX'] },
      tax: tax.coverage, headLag: HEAD_LAG,
      note: 'Portal covers creations and migrations. Tax payouts cover the listed V1 splitters, checked against their tokens and Portal. Discovery samples up to six recently triggered tokens plus two historical V1 tokens.',
    },
    sources: { portal: 'https://docs.flap.sh/en/flap/v2/developers/bonding-curve/build-an-indexer',
      tax: 'https://docs.flap.sh/en/flap/developers/basic-and-mechanism/flap-tax-token/tax-token-v1', receipt: EXAMPLE_RECEIPT },
  };
}
