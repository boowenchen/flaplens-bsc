import { describe, expect, it } from 'vitest';
import {
  decodeAddress, decodeBoundedUint, decodeText, decodeUint, encodeCall, formatUnits, isAddress,
  SELECTORS, ZERO_ADDRESS, cloneImplementation,
} from '../src/abi';
import { scoreRisk, type RiskInputs } from '../src/risk';

const address = '0x5dca35e149721d7fa598fdb6f239f5e3e4227777';
const word = (n: bigint | number) => BigInt(n).toString(16).padStart(64, '0');

describe('Solidity ABI', () => {
  it('accepts only a 20-byte hexadecimal address with the full prefix', () => {
    expect(isAddress(address)).toBe(true);
    expect(isAddress('0x' + address.slice(2).toUpperCase())).toBe(true);
    expect(isAddress(ZERO_ADDRESS)).toBe(true);
    for (const bad of [null, 1, {}, address.slice(2), address.slice(0, -1), address + '0', address + '\n',
      ' ' + address, '0x' + 'g'.repeat(40), '0x' + '０'.repeat(40)]) expect(isAddress(bad)).toBe(false);
  });

  it('encodes the static Portal getter calldata', () => {
    expect(encodeCall(SELECTORS.symbol)).toBe('0x95d89b41');
    expect(encodeCall(SELECTORS.getTokenV2, address)).toBe('0xdc3fcdc1' + '0'.repeat(24) + address.slice(2));
    expect(encodeCall(SELECTORS.getTokenV8Safe, address).slice(0, 10)).toBe('0x62fafcca');
    expect(() => encodeCall('dead', address)).toThrow();
    expect(() => encodeCall(SELECTORS.getTokenV2, '0x42')).toThrow();
  });

  it('preserves uint256 precision, bounds uint8 and validates canonical address padding', () => {
    expect(decodeUint('0x' + 'f'.repeat(64))).toBe(2n ** 256n - 1n);
    expect(decodeUint('0x' + word(0))).toBe(0n);
    expect(decodeUint('0x')).toBeNull();
    expect(decodeBoundedUint('0x' + word(256), 255)).toBeNull();
    expect(decodeAddress('0x' + '0'.repeat(24) + address.slice(2))).toBe(address);
    expect(decodeAddress('0x' + 'f'.repeat(24) + address.slice(2))).toBeNull();
    expect(formatUnits(1000000000000000000000000001n, 18)).toBe('1000000000.000000000000000001');
    expect(formatUnits(1000n, 3)).toBe('1');
    expect(formatUnits(0n, 255)).toBe('0');
    expect(formatUnits(42n, 0)).toBe('42');
  });

  it('decodes dynamic UTF-8 and legacy bytes32, rejecting truncated or invalid metadata', () => {
    const utf8 = [...new TextEncoder().encode('光🦋')].map(byte => byte.toString(16).padStart(2, '0')).join('');
    expect(decodeText('0x' + word(32) + word(utf8.length / 2) + utf8.padEnd(64, '0'))).toBe('光🦋');
    expect(decodeText('0x' + '544343'.padEnd(64, '0'))).toBe('TCC');
    expect(decodeText('0x' + word(32) + word(0))).toBe('');
    expect(decodeText('0x' + word(64) + word(0))).toBeNull();
    expect(decodeText('0x' + word(32) + word(33) + word(0))).toBeNull();
    expect(decodeText('0x' + word(32) + 'f'.repeat(64))).toBeNull();
    expect(decodeText('0x' + 'ff'.padEnd(64, '0'))).toBeNull();
    expect(decodeText('0x' + '410042'.padEnd(64, '0'))).toBeNull();
  });

  it('extracts only an exact ERC-1167 runtime match', () => {
    const clone = '0x363d3d373d3d3d363d73' + address.slice(2) + '5af43d82803e903d91602b57fd5bf3';
    expect(cloneImplementation(clone)).toBe(address);
    expect(cloneImplementation(clone + '00')).toBeNull();
    expect(cloneImplementation('0x60' + address.slice(2))).toBeNull();
  });
});

const complete: RiskInputs = {
  vanity7777: true, taxStatus: 'verified', taxEvidence: 'Confirmed by Portal', owner: ZERO_ADDRESS,
  slotRead: true, eip1967Implementation: null, market: { status: 'found', liquidityUsd: 100_000, pairCount: 1 },
};

describe('readiness breakdown', () => {
  it.each([[100_000, 100], [99_999, 85], [10_000, 85], [9_999, 70], [0, 70]])(
    'exposes exact liquidity thresholds at %d USD', (liquidityUsd, expected) => {
      const score = scoreRisk({ ...complete, market: { ...complete.market, liquidityUsd } });
      expect(score.score).toBe(expected);
      expect(score.checks.reduce((sum, c) => sum + c.maxPoints, 0)).toBe(100);
      expect(score.checks.reduce((sum, c) => sum + c.points, 0)).toBe(expected);
    });

  it('withholds a score for unavailable evidence and differentiates a confirmed empty market', () => {
    const missing = scoreRisk({ ...complete, market: { status: 'unavailable', liquidityUsd: null, pairCount: null } });
    expect(missing).toMatchObject({ score: null, observedPoints: 60, unknownChecks: 2 });
    const empty = scoreRisk({ ...complete, market: { status: 'no-pair', liquidityUsd: null, pairCount: 0 } });
    expect(empty).toMatchObject({ score: 60, unknownChecks: 0 });
    expect(scoreRisk({ ...complete, owner: null }).score).toBeNull();
    expect(scoreRisk({ ...complete, slotRead: false }).score).toBeNull();
  });

  it('treats a nonzero owner or EIP-1967 target as an observed control flag', () => {
    expect(scoreRisk({ ...complete, eip1967Implementation: address }).score).toBe(80);
    expect(scoreRisk({ ...complete, owner: address }).score).toBe(80);
    expect(scoreRisk({ ...complete, taxStatus: 'unconfirmed', vanity7777: true }).checks.find(c => c.id === 'tax')?.points).toBe(0);
  });
});
