import { expect, test } from "vitest"
import { expected, found } from "../noise.browser.ts"

test("noise has the same bits in a browser as in Node", () => {
  expect(found()).toEqual(expected)
})
