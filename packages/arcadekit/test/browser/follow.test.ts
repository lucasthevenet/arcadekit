import { expect, test } from "vitest"
import { expected, found } from "../follow.browser.ts"

test("damp, smoothDamp and spring give the same bits in a browser as in Node", () => {
  expect(found()).toEqual(expected)
})
