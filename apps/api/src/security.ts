const hex = (bytes: ArrayBuffer): string =>
  [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, '0')).join('');

export async function sha256Hex(text: string): Promise<string> {
  return hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
}

/** Peppered hash of a bank account number. The number itself is never stored or logged. */
export async function hashBankAccount(pepper: string, account: string): Promise<string> {
  if (!pepper) throw new Error('HASH_PEPPER is not set');
  return sha256Hex(`${pepper}|${account}`);
}

export const last4 = (account: string): string => account.slice(-4);

/** Compares two secrets without leaking where they differ, by comparing their SHA-256 digests. */
export async function secretsEqual(a: string, b: string): Promise<boolean> {
  if (!a || !b) return false;
  const [ha, hb] = await Promise.all([sha256Hex(a), sha256Hex(b)]);
  let diff = 0;
  for (let i = 0; i < ha.length; i++) diff |= ha.charCodeAt(i) ^ hb.charCodeAt(i);
  return diff === 0;
}

export async function sha256HexBytes(bytes: Uint8Array): Promise<string> {
  return hex(await crypto.subtle.digest('SHA-256', bytes));
}
