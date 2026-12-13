export const ZERO_ADDRESS = '0x0000000000000000000000000000000000000000';
export const IMPLEMENTATION_SLOT = '0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc';

// First four bytes of Keccak-256 over the canonical Solidity signatures.
export const SELECTORS = {
  name: '06fdde03',
  symbol: '95d89b41',
  decimals: '313ce567',
  totalSupply: '18160ddd',
  owner: '8da5cb5b',
  taxRate: '771a3a1d',
  buyTaxRate: '691f224f',
  sellTaxRate: '24024efd',
  beneficiary: '38af3eed',
  portal: '6425666b',
  getTokenV2: 'dc3fcdc1',
  getTokenV8Safe: '62fafcca',
  getLaunchToken: 'bdaa780a',
  getTaxTokenInfoV2: '6c06b371',
} as const;

export function isAddress(value: unknown): value is string {
  return typeof value === 'string' && value.length === 42 && /^0x[\da-f]{40}$/i.test(value) && value.startsWith('0x');
}

export function encodeCall(selector: string, address?: string): string {
  if (!/^[\da-f]{8}$/i.test(selector) || selector.length !== 8) throw new Error('Invalid ABI selector');
  if (address === undefined) return '0x' + selector;
  if (!isAddress(address)) throw new Error('Invalid ABI address');
  return '0x' + selector + address.slice(2).toLowerCase().padStart(64, '0');
}

export function isHexData(value: unknown): value is string {
  return typeof value === 'string' && value.startsWith('0x') && value.length % 2 === 0 && !/[^a-f\d]/i.test(value.slice(2));
}

export function decodeUint(value: unknown): bigint | null {
  return isHexData(value) && value.length === 66 ? BigInt(value) : null;
}

export function decodeBoundedUint(value: unknown, maximum: number): number | null {
  const number = decodeUint(value);
  return number !== null && number <= BigInt(maximum) ? Number(number) : null;
}

export function decodeAddress(value: unknown): string | null {
  if (!isHexData(value) || value.length !== 66 || !value.startsWith('0x' + '0'.repeat(24))) return null;
  return '0x' + value.slice(26).toLowerCase();
}

export function abiWords(value: unknown, minimum: number): string[] | null {
  if (!isHexData(value) || value.length > 2 + 65_536 || value.length < 2 + minimum * 64 || (value.length - 2) % 64 !== 0) return null;
  const words: string[] = [];
  for (let index = 2; index < value.length; index += 64) words.push('0x' + value.slice(index, index + 64));
  return words;
}

// Handles ERC-20 dynamic strings and older tokens returning bytes32. Display metadata is bounded.
export function decodeText(value: unknown): string | null {
  if (!isHexData(value) || value.length > 2 + 128 + 2048 || (value.length - 2) % 64 !== 0) return null;
  let data: string;
  if (value.length === 66) {
    data = value.slice(2).replace(/(?:00)+$/, '');
  } else {
    if (value.length < 130 || BigInt('0x' + value.slice(2, 66)) !== 32n) return null;
    const size = BigInt('0x' + value.slice(66, 130));
    if (size > 1024n || value.length < 130 + Math.ceil(Number(size) / 32) * 64) return null;
    data = value.slice(130, 130 + Number(size) * 2);
  }
  if (!data.length) return '';
  const bytes = Uint8Array.from(data.match(/../g)!, byte => parseInt(byte, 16));
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    return /[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/u.test(text) ? null : text;
  } catch {
    return null;
  }
}

export function formatUnits(raw: bigint, decimals: number): string {
  if (decimals === 0) return raw.toString();
  const digits = raw.toString().padStart(decimals + 1, '0');
  const fraction = digits.slice(-decimals).replace(/0+$/, '');
  return digits.slice(0, -decimals) + (fraction ? '.' + fraction : '');
}

export function cloneImplementation(code: string): string | null {
  // Exact ERC-1167 minimal-proxy runtime. Arbitrary bytecode containing an address is insufficient.
  const match = /^0x363d3d373d3d3d363d73([a-f\d]{40})5af43d82803e903d91602b57fd5bf3$/i.exec(code);
  return match ? '0x' + match[1].toLowerCase() : null;
}
