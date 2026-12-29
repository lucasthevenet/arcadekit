import { expect, test } from "vitest"
import { expected, found } from "../follow.browser.ts"

test("what moves a value has the same bits in a browser as in Node", () => {
  expect(found()).toEqual(expected)
})
