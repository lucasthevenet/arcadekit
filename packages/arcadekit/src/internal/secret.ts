/**
 * Numbers that nobody can work out from the numbers they have seen. A game with `authority: "server"` takes its random
 * draws and the numbers of its nodes from here, so what a player is shown says nothing about what they are not shown.
 *
 * Each number is the HMAC-SHA256 of what it is for, with the secret of the match as the key. Web Crypto has it too, but
 * answers later, and a tick cannot wait. The secret decides nothing about how long this takes: no branch and no lookup
 * depends on it.
 */
import * as Schema from "effect/Schema"
import { randomId } from "./randomId.js"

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

/** HMAC-SHA256 with a key of up to 16 words. What only depends on the key is worked out once. */
export function hmac(key: ArrayLike<number>): (words: ArrayLike<number>) => Int32Array {
  const [inner, outer] = [0x3636_3636, 0x5c5c_5c5c].map(pad => {
    const state = start.slice()
    for (let i = 0; i < 16; i++) schedule[i] = (key[i] ?? 0) ^ pad
    mix(state)
    return state
  }) as [Int32Array, Int32Array]
  return words => finish(outer, 1, finish(inner, 1, words))
}

/** What a match begins with: a number that anybody may know, or 64 hexadecimal digits that nobody may. */
export type Seed = number | string
export const SeedCodec: Schema.Codec<Seed> = Schema.Union([
  Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 0xffff_ffff })), Schema.String.check(Schema.isPattern(/^[0-9a-f]{64}$/))
])
/** The secret of a new match. */
export const fresh = (): string => randomId() + randomId()

/** What a number is for. Two uses never get the same number, whatever else is the same. */
export const Use = {
  /** The number of a child that `make` adds: its parent, and which child it is. */
  child: 1,
  /** The number of a node that joins a group: the group, the tick, who adds it, and how many it added there before. */
  member: 2,
  /** What a node draws in a tick. */
  tick: 3,
  /** What the systems of a world draw in a tick, for each key. */
  world: 4
} as const
type Use = typeof Use[keyof typeof Use]

export interface Secret {
  /** A whole number from 0 to 2 ** 53 - 1 for this use. */
  readonly number: (use: Use, ...of: number[]) => number
  /** Draws from 0 up to 1 for this use. Each call of `draws` begins with the same ones. */
  readonly draws: (use: Use, of: readonly number[], text?: string) => () => number
}

const wide = (high: number, low: number) => (high >>> 0) * 2 ** 21 + (low >>> 11)
/** A text as words. Its length comes first, so no two texts with something behind them are the same. */
const wordsOf = (text: string) => {
  const words = [text.length]
  for (let i = 0; i < text.length; i++) words.push(text.charCodeAt(i))
  return words
}
/** What a number is for, as words. How many numbers follow is one of them, for the same reason. */
const wordsFor = (use: Use, of: readonly number[]) => {
  const words = [use, of.length]
  for (const n of of) words.push(Math.floor(n / 2 ** 32), n >>> 0)
  return words
}

export function secretOf(game: string, seed: Seed): Secret {
  const mac = hmac(sha256([...wordsOf(game), ...wordsOf(String(seed))]))
  return {
    number(use, ...of) {
      const made = mac(wordsFor(use, of))
      return wide(made[0]!, made[1]!)
    },
    draws(use, of, text = "") {
      const key = [...wordsFor(use, of), ...wordsOf(text), 0], last = key.length - 1
      // One of them is enough for four draws.
      let made: Int32Array | undefined, count = 0
      return () => {
        const at = count % 4
        if (!made || at === 0) {
          key[last] = count / 4
          made = mac(key)
        }
        count++
        return wide(made[at * 2]!, made[at * 2 + 1]!) / 2 ** 53
      }
    }
  }
}
