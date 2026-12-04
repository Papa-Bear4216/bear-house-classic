/** Uniform random value in [0, 1), with 53 bits of Web Crypto randomness. */
export function randomUnit(): number {
  const [high, low] = globalThis.crypto.getRandomValues(new Uint32Array(2));
  return ((high & 0x1f_ffff) * 0x1_0000_0000 + low) / 0x20_0000_0000_0000;
}
