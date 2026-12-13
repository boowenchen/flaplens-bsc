import { ZERO_ADDRESS } from './abi';
import type { Market } from './market';

type Signal = 'pass' | 'watch' | 'unknown';
export type TaxStatus = 'verified' | 'non-tax' | 'unconfirmed' | 'unknown';

export type RiskInputs = {
  vanity7777: boolean;
  taxStatus: TaxStatus;
  taxEvidence: string;
  owner: string | null;
  slotRead: boolean;
  eip1967Implementation: string | null;
  market: Pick<Market, 'status' | 'liquidityUsd' | 'pairCount'>;
};

export type RiskCheck = {
  id: string;
  label: string;
  status: Signal;
  detail: string;
  points: number;
  maxPoints: number;
};

export function scoreRisk(inputs: RiskInputs) {
  const checks: RiskCheck[] = [];
  function add(id: string, label: string, status: Signal, detail: string, points: number, maxPoints: number) {
    checks.push({ id, label, status, detail, points, maxPoints });
  }

  add('suffix', 'Vanity suffix', inputs.vanity7777 ? 'pass' : 'watch',
    inputs.vanity7777 ? 'Address ends in 7777, a Flap tax-token convention.' : 'Address does not end in 7777.',
    inputs.vanity7777 ? 5 : 0, 5);

  const { market } = inputs;
  const depth = market.liquidityUsd;
  if (market.status === 'no-pair') {
    add('liquidity', 'Liquidity depth', 'watch', 'No indexed BSC pair supplies a liquidity observation.', 0, 30);
  } else if (depth === null) {
    add('liquidity', 'Liquidity depth', 'unknown', 'USD liquidity is unavailable for the selected market.', 0, 30);
  } else if (depth >= 100_000) {
    add('liquidity', 'Liquidity depth', 'pass', 'Selected pool holds at least $100,000 in reported USD liquidity.', 30, 30);
  } else if (depth >= 10_000) {
    add('liquidity', 'Liquidity depth', 'watch', 'Selected pool holds $10,000 to under $100,000 in reported USD liquidity.', 15, 30);
  } else {
    add('liquidity', 'Liquidity depth', 'watch', 'Selected pool holds under $10,000 in reported USD liquidity.', 0, 30);
  }

  const taxConfirmed = inputs.taxStatus === 'verified' || inputs.taxStatus === 'non-tax';
  add('tax', 'Tax contract verification', taxConfirmed ? 'pass' : inputs.taxStatus === 'unknown' ? 'unknown' : 'watch',
    inputs.taxEvidence, taxConfirmed ? 35 : 0, 35);

  if (inputs.eip1967Implementation) {
    add('control', 'Proxy and owner', 'watch', 'The EIP-1967 implementation slot points to an implementation contract.', 0, 20);
  } else if (inputs.owner && inputs.owner !== ZERO_ADDRESS) {
    add('control', 'Proxy and owner', 'watch', 'owner() reports a nonzero account with a possible control role.', 0, 20);
  } else if (!inputs.slotRead || inputs.owner === null) {
    add('control', 'Proxy and owner', 'unknown', 'The implementation slot or owner() could not be established.', 0, 20);
  } else {
    add('control', 'Proxy and owner', 'pass', 'owner() and the EIP-1967 implementation slot both returned zero.', 20, 20);
  }

  if (market.status === 'found') {
    add('pair', 'DEX pair status', 'pass', 'DEX Screener returned a matching BSC pair.', 10, 10);
  } else if (market.status === 'no-pair') {
    add('pair', 'DEX pair status', 'watch', 'DEX Screener returned no matching BSC pair.', 0, 10);
  } else {
    add('pair', 'DEX pair status', 'unknown', 'DEX Screener could not supply a result.', 0, 10);
  }
  const observedPoints = checks.reduce((sum, check) => sum + check.points, 0);
  const unknownChecks = checks.filter(check => check.status === 'unknown').length;
  return {
    score: unknownChecks ? null : observedPoints, maxScore: 100, observedPoints, unknownChecks, checks,
    methodology: 'Readiness measures observed contract and market signals. Each row shows its weight. An unknown check leaves the total unrated.',
  };
}
