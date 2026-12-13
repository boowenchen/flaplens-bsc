import { describe, expect, it, vi } from 'vitest';
import { PORTAL, REGISTRY } from '../src/constants';
import { factories, recent } from '../src/ecosystem';
import type { RpcCall, RpcClient, RpcResult } from '../src/rpc';

const word = (n: number | bigint) => BigInt(n).toString(16).padStart(64, '0');
const asWord = (address: string) => address.slice(2).padStart(64, '0');
const textTail = (s: string) => word(s.length) + Buffer.from(s).toString('hex').padEnd(64, '0');
const textAbi = (s: string) => '0x' + word(32) + textTail(s);
const ok = (value: unknown): RpcResult => ({ ok: true, value });
const offline: RpcResult = { ok: false, reason: 'unavailable' };
const noGetter: RpcResult = { ok: false, reason: 'reverted' };
const token = '0x19c8c608e1c9ada8ebefe72f524f8af6b9f27777';
const splitter = '0x0149b43460bb0e8f45f23c80ba38a4c452033f90';
const wallet = '0x' + '45'.repeat(20);
const disabled = '0xcfe8742d47aa4d81bd45217ab415b6c6509dabdc';
const created = '0x504e7f360b2e5fe33cbaaae4c593bc55305328341bf79009e43e0e3b7f699603';
const migrated = '0x6e4f47630b8745b8cacbd44f42a8a33e7eea7cc08ef22fc7630f4f385784ff7d';
const tax = '0x94d400e2b2f0030dfd4795c238b520a1a9e2b6f32579af88b97b84e8ebf83ff5';
const tip = 1000;
const tipTag = '0x3e8';

function mockRpc(respond: (call: RpcCall) => RpcResult, head = true) {
  return {
    head: head ? vi.fn().mockResolvedValue({ blockNumber: tip, blockTag: tipTag }) : vi.fn().mockRejectedValue(new Error('offline')),
    batch: vi.fn(async (calls: RpcCall[]) => calls.map(respond)),
    providers: head ? ['test.invalid'] : [],
  } as unknown as RpcClient;
}

describe('factory directory', () => {
  it('decodes the full uint16 range of a liquidity multiplier independently of the enabled flag', async () => {
    const rpc = mockRpc(({ method, params }) => {
      if (method === 'eth_getCode') return ok('0xab');
      const call = params[0] as { data: string };
      return call.data.startsWith('0xa42ee793') ? ok('0x' + word(1) + word(15_000)) : noGetter;
    });
    expect((await factories(rpc)).apps[0].contracts[0].registration)
      .toEqual({ enabled: true, floorMultiplierBps: 15_000 });
  });
  it('checks the pinned block for all 17 addresses and preserves a disabled deployed factory', async () => {
    const rpc = mockRpc(({ method, params }) => {
      expect(params[1]).toBe(tipTag);
      if (method === 'eth_getCode') return ok('0x608080');
      const call = params[0] as { to: string; data: string };
      if (call.data === '0x54fd4d50') return ok(textAbi('v1.3.1'));
      if (call.data === '0xa7b32ef0') return ok(textAbi('lf-v1'));
      if (call.data === '0xbc778a25') return ok('0x' + word(5000000000000000n));
      expect(call.to).toBe(REGISTRY);
      expect(call.data.startsWith('0xa42ee793')).toBe(true);
      return ok('0x' + word(call.data.endsWith(disabled.slice(2)) ? 0 : 1) + word(8000));
    });
    const snapshot = await factories(rpc);
    expect(snapshot.status).toBe('ok');
    expect(snapshot.core).toHaveLength(2);
    expect(snapshot.core[1]).toMatchObject({ saltLockFeeBnb: '0.005', version: 'v1.3.1' });
    expect(snapshot.apps).toHaveLength(11);
    const all = snapshot.apps.flatMap(app => app.contracts);
    expect(new Set(all.map(c => c.address)).size).toBe(15);
    expect(all.find(c => c.address === disabled)).toMatchObject({
      status: 'deployed', codeBytes: 3, specVersion: 'lf-v1', registration: { enabled: false, floorMultiplierBps: 8000 },
    });
  });

  it('distinguishes empty code, malformed registry answers, and transport unavailability', async () => {
    const rpc = mockRpc(({ method, params }) => {
      if (method === 'eth_getCode') return params[0] === disabled ? ok('0x') : offline;
      return ok('0x' + word(2) + word(8000));
    });
    const snapshot = await factories(rpc);
    expect(snapshot.status).toBe('partial');
    const item = snapshot.apps.flatMap(app => app.contracts).find(c => c.address === disabled);
    expect(item).toMatchObject({ status: 'no-code', codeBytes: 0, registration: { enabled: null, floorMultiplierBps: null } });
    expect(snapshot.core[0]).toMatchObject({ status: 'unavailable', codeBytes: null, version: null });
  });

  it('keeps the curated address directory readable when there is no BSC head', async () => {
    const rpc = mockRpc(() => offline, false);
    const response = await factories(rpc);
    expect(response).toMatchObject({ chainId: 56, blockNumber: null, status: 'unavailable' });
    expect(response.apps[0].contracts[0]).toMatchObject({ status: 'unavailable', specVersion: null });
    expect(rpc.batch).not.toHaveBeenCalled();
  });
});

function log(address: string, topic: string, data: string, index: number) {
  return { address, topics: [topic], data, transactionHash: '0x' + 'ac'.repeat(32), logIndex: '0x' + index.toString(16), blockNumber: '0x3e2' };
}

type Filter = { address: string | string[]; topics: unknown[]; fromBlock: string; toBlock: string };
function pulseRpc(answer: (filter: Filter) => RpcResult, verifyToken = true) {
  return mockRpc(({ method, params }) => {
    if (method === 'eth_getLogs') return answer(params[0] as Filter);
    const call = params[0] as { to: string; data: string };
    expect(params[1]).toBe('0x3e4');
    if (call.to === PORTAL) {
      const eligible = verifyToken && call.data.endsWith(token.slice(2));
      return ok('0x' + word(eligible ? 4 : 0) + word(0).repeat(3) + word(4) + word(0).repeat(2));
    }
    return call.to === token ? ok('0x' + asWord(splitter)) : noGetter;
  });
}

describe('recent pulse', () => {
  it('decodes Portal data, deduplicates logs, and reads tax events only from verified splitters', async () => {
    const createdData = '0x' + word(1) + asWord(wallet) + word(2) + asWord(token)
      + word(224) + word(288) + word(352) + textTail('Example') + textTail('EXM') + textTail('cid');
    const creation = log(PORTAL, created, createdData, 5);
    const graduation = log(PORTAL, migrated, '0x' + asWord(token) + asWord(wallet) + word(90) + word(12), 6);
    const payment = log(splitter, tax, '0x' + asWord(wallet) + word(98765), 7);
    const rpc = pulseRpc(filter => {
      expect(Number(filter.toBlock) - Number(filter.fromBlock) + 1).toBe(128);
      if (filter.address === PORTAL) return ok([creation, graduation, graduation]);
      if (Array.isArray(filter.address)) {
        expect(filter.address).toEqual([splitter]);
        return ok([payment]);
      }
      return ok([]);
    });
    const response = await recent(rpc);
    expect(response).toMatchObject({ status: 'ok', blockNumber: 1000, fromBlock: 869, toBlock: 996, matchedEvents: 3 });
    expect(response.events.map(e => e.name)).toEqual(['TaxSentToBeneficiary', 'LaunchedToDEX', 'TokenCreated']);
    expect(response.events[0]).toMatchObject({ token, emitter: splitter, beneficiary: wallet, amountRaw: '98765' });
    expect(response.events[1]).toMatchObject({ token, pool: wallet });
    expect(response.events[2]).toMatchObject({ token, creator: wallet, tokenName: 'Example', symbol: 'EXM' });
  });

  it('keeps a successful Portal scan if splitter discovery or its log scan is restricted', async () => {
    const response = await recent(pulseRpc(filter => filter.address === PORTAL ? ok([]) : offline));
    expect(response.status).toBe('partial');
    expect(response.coverage.portal).toMatchObject({ status: 'ok', fromBlock: 869, toBlock: 996 });
    expect(response.coverage.tax).toMatchObject({ status: 'unavailable', fromBlock: null, toBlock: null });
  });

  it('discovers a token from a trigger but uses the token-confirmed splitter, rejecting unrelated emitters', async () => {
    const trigger = '0xeb91d9ed63a060077d51678248ae11dc784ab735';
    const triggerTopic = '0x100af3712ae7cb7a705a66503cc9aee6a4d6a66eb4f5fa4626cb4e0f32dd2fd6';
    const other = '0x' + '67'.repeat(20);
    const rpc = mockRpc(({ method, params }) => {
      const filter = params[0] as Filter;
      if (method === 'eth_getLogs') {
        if (filter.address === PORTAL) return ok([]);
        if (filter.address === trigger) return ok([{
          ...log(trigger, triggerTopic, '0x' + asWord(other), 4), topics: [triggerTopic, '0x' + asWord(wallet)],
        }]);
        expect(filter.address).toEqual([splitter]);
        const data = '0x' + asWord(other) + word(4321);
        return ok([log(splitter, tax, data, 5), log(other, tax, data, 6)]);
      }
      const call = params[0] as { to: string; data: string };
      if (call.to === PORTAL) return ok('0x' + word(call.data.endsWith(wallet.slice(2)) ? 1 : 0) + word(0).repeat(6));
      return call.to === wallet ? ok('0x' + asWord(splitter)) : noGetter;
    });
    const response = await recent(rpc);
    expect(response.coverage.tax).toMatchObject({ status: 'partial', candidateCount: 3, splitters: [{ address: splitter, token: wallet }] });
    expect(response.events).toHaveLength(1);
    expect(response.events[0]).toMatchObject({ name: 'TaxSentToBeneficiary', emitter: splitter, token: wallet, amountRaw: '4321' });
  });

  it('reports the narrower actual range when a provider restricts the requested window', async () => {
    const response = await recent(pulseRpc(filter =>
      filter.address === PORTAL && Number(filter.fromBlock) === 869 ? offline : ok([])));
    expect(response).toMatchObject({ status: 'partial', requestedFromBlock: 869, fromBlock: 965, toBlock: 996, matchedEvents: 0 });
    expect(response.coverage.tax.status).toBe('ok');
  });

  it('does not fetch tax logs solely on a token-reported splitter when the Portal does not recognize the token', async () => {
    const response = await recent(pulseRpc(filter => {
      expect(Array.isArray(filter.address)).toBe(false);
      return ok([]);
    }, false));
    expect(response.coverage.tax).toMatchObject({ status: 'unavailable', splitters: [] });
    expect(response.coverage.portal.status).toBe('ok');
  });

  it('returns explicit coverage when public nodes cannot provide a block', async () => {
    const rpc = mockRpc(() => offline, false);
    const response = await recent(rpc);
    expect(response).toMatchObject({ status: 'unavailable', blockNumber: null, fromBlock: null, toBlock: null, events: [] });
    expect(response.coverage.portal.status).toBe('unavailable');
    expect(rpc.batch).not.toHaveBeenCalled();
  });
});
