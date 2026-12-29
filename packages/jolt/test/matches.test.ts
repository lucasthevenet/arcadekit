import { expect, it } from "vitest"
import { heightfields, matches } from "./matches.ts"
import expected from "./matches.json" with { type: "json" }

// `test/production/jolt.mjs` compares browsers with the same file. New bytes of Jolt or the adapter need a new one.
it("gives the bytes and answers that it gives on every other machine", async () => {
  expect({ matches: await matches(), heightfields: await heightfields() }).toEqual(expected)
}, 60_000)
