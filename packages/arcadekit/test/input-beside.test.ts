/** What a tool and the devices of a person do for one seat in the same tick: `beside` of `packages/arcadekit/src/internal/input.ts`. */
import { expect, it } from "@effect/vitest"
import type { Input } from "arcadekit"
import { beside } from "../dist/internal/input.js"

const frame = (actions: Input.Frame["actions"], turned?: Input.Frame["turned"]): Input.Frame =>
  ({ actions, ...(turned && { turned }), groups: [] })
const down = { held: true, pressed: false }, press = { held: true, pressed: true }

it("takes the stronger axis, whoever moves it", () => {
  expect(beside(frame({ x: 0.5, y: -1 }), frame({ x: -0.8, y: 0.2, z: 1 })).actions).toEqual({ x: -0.8, y: -1, z: 1 })
})

it("presses a button once when both hold it", () => {
  expect(beside(frame({ a: down }), frame({ a: press })).actions).toEqual({ a: down })
  expect(beside(frame({}), frame({ a: press })).actions).toEqual({ a: press })
  expect(beside(frame({ a: press }), frame({ a: down })).actions).toEqual({ a: press })
  // A tap of a person is a press of its own, and the button is down for the tool after it.
  expect(beside(frame({ a: { held: false, pressed: true } }), frame({ a: down })).actions).toEqual({ a: press })
})

it("leaves an axis that a wheel moved where the tool holds it", () => {
  expect(beside(frame({ x: 1 }, { x: 0 }), frame({ x: 0.5 }))).toEqual(frame({ x: 1 }, { x: 0.5 }))
  expect(beside(frame({ x: 0.2 }, { x: 0 }), frame({ x: 0.5 }))).toEqual(frame({ x: 0.5 }))
})

it("keeps the messages and the press groups of the devices", () => {
  const own: Input.Frame = { actions: { "Chat.Say": [{ text: "hi" }] }, groups: [["a", "b"]] }
  expect(beside(own, frame({ x: 1 }))).toEqual({ actions: { "Chat.Say": [{ text: "hi" }], x: 1 }, groups: [["a", "b"]] })
})
