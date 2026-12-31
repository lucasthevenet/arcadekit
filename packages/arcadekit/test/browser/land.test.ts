import { expect, test } from "vitest"
import { expected, found } from "../land.browser.ts"

test("a land that is calculated, dug, stored or drawn is the same one in a browser as in Node", async () => {
  expect(await found()).toEqual(expected)
})
