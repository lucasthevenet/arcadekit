/**
 * SHA-256, which names geometry and land by their content. Web Crypto has it too, but answers later, and a tick cannot wait.
 */
/** The first 32 bits of the fractional parts of the square and the cube roots of the first primes. */
const [start, constants] = (() => {
  const primes: number[] = []
  for (let n = 2; primes.length < 64; n++) if (primes.every(p => n % p !== 0)) primes.push(n)
  // A double holds the 9 bits before the point and the 32 after it that count.
  const part = (n: number) => Math.floor((n - Math.floor(n)) * 2 ** 32) | 0
  return [Int32Array.from(primes.slice(0, 8), p => part(Math.sqrt(p))), Int32Array.from(primes, p => part(Math.cbrt(p)))]
})()

const schedule = new Int32Array(64)

/** Take the 16 words at the start of `schedule` into a state. */
function mix(state: Int32Array) {
  const w = schedule
  for (let i = 16; i < 64; i++) {
    const a = w[i - 15]!, b = w[i - 2]!
    const s = (a >>> 7 | a << 25) ^ (a >>> 18 | a << 14) ^ a >>> 3, t = (b >>> 17 | b << 15) ^ (b >>> 19 | b << 13) ^ b >>> 10
    w[i] = w[i - 16]! + s + w[i - 7]! + t
  }
  let a = state[0]!, b = state[1]!, c = state[2]!, d = state[3]!, e = state[4]!, f = state[5]!, g = state[6]!, h = state[7]!
  for (let i = 0; i < 64; i++) {
    const s = (e >>> 6 | e << 26) ^ (e >>> 11 | e << 21) ^ (e >>> 25 | e << 7)
    const one = h + s + (e & f ^ ~e & g) + constants[i]! + w[i]! | 0
    const t = (a >>> 2 | a << 30) ^ (a >>> 13 | a << 19) ^ (a >>> 22 | a << 10), two = t + (a & b ^ a & c ^ b & c) | 0
    h = g; g = f; f = e; e = d + one | 0; d = c; c = b; b = a; a = one + two | 0
  }
  state[0]! += a; state[1]! += b; state[2]! += c; state[3]! += d; state[4]! += e; state[5]! += f; state[6]! += g; state[7]! += h
}

/** Go on from a state that has taken `before` blocks of 16 words, and end with these words. */
function finish(from: Int32Array, before: number, words: ArrayLike<number>): Int32Array {
  const state = from.slice(), size = words.length, blocks = Math.floor((size + 2) / 16) + 1
  for (let block = 0; block < blocks; block++) {
    for (let i = 0; i < 16; i++) {
      const at = block * 16 + i
      schedule[i] = at < size ? words[at]! : at === size ? 0x8000_0000 : 0
    }
    // The length in bits ends the last block. Nothing here is as long as 2 ** 32 bits.
    if (block === blocks - 1) schedule[15] = (before * 16 + size) * 32
    mix(state)
  }
  return state
}

/** SHA-256 of 32-bit words, each with its highest byte first. */
export const sha256 = (words: ArrayLike<number>): Int32Array => finish(start, 0, words)

/** 128 bits of a hash in 22 characters. */
export function textOf(hash: Int32Array): string {
  const bytes = hash.subarray(0, 4).reduce((text, word) =>
    text + String.fromCharCode(word >>> 24, word >>> 16 & 255, word >>> 8 & 255, word & 255), "")
  return btoa(bytes).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "")
}
/** A name that only these 32-bit words have. */
export const nameOf = (words: ArrayLike<number>): string => textOf(sha256(words))
