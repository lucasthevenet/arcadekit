import { createHash } from "node:crypto"
import { expect, it } from "vitest"
import { sha256 } from "../dist/internal/sha256.js"

const bytes = (words: ArrayLike<number>) => {
  const out = Buffer.alloc(words.length * 4)
  Array.from(words).forEach((word, i) => out.writeInt32BE(word | 0, i * 4))
  return out
}
/** Words that are the same in every run. */
const words = (length: number, salt: number) => Array.from({ length }, (_, i) => Math.imul(i * 31 + salt, 0x9e37_79b1) >>> 0)

it("SHA-256 says what the one of Node says, for every length around a block", () => {
  for (let length = 0; length <= 70; length++) for (const salt of [1, 7]) {
    const message = words(length, salt)
    expect(bytes(sha256(message)).toString("hex")).toBe(createHash("sha256").update(bytes(message)).digest("hex"))
  }
})
