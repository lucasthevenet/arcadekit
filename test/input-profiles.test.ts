import assert from "node:assert/strict"
import { it } from "@effect/vitest"
import { Schema } from "effect"
import { Input } from "arcadekit"

const layout = Input.layout({ move: Input.vector(), power: Input.axis(), fire: Input.button() })
const keys = Input.profile(layout, {
  name: "Keyboard", bindings: { move: Input.wasd, fire: Input.key("Space") }, onPress: { Space: "jump" }
})
const pad = Input.profile(layout, {
  name: "Gamepad", bindings: { power: Input.padAxis("LeftX"), fire: Input.pad("South") },
  triggers: [Input.press(Input.pad("South"), ({ gamepad }) => "pad" + gamepad)]
})
const device = (x: number, pressed: boolean) => ({ axes: [x], buttons: [{ pressed, value: Number(pressed) }] })

it("claims explicit devices and merges other sources by strength for each local seat", () => {
  const list = [keys, false, pad, Input.pair(pad, { gamepad: 0, seat: 1 })] as const
  const reader = Input.controllers(layout, list, { players: 2 })
  reader.key("KeyD", true)
  const first = reader.sample([device(-1, true), device(0.3, true), device(-0.6, false)])
  assert.deepEqual(first[0], { input: { move: { x: 1, y: 0 }, power: -0.6, fire: true }, commands: ["pad1"] })
  assert.deepEqual(first[1], { input: { move: { x: 0, y: 0 }, power: -1, fire: true }, commands: ["pad0"] })
  assert.deepEqual(reader.sample()[1]!.commands, [])
  assert.throws(() => reader.select([keys, keys]), /Duplicate profile/)
  assert.throws(() => reader.select([Input.pair(pad, { seat: 2 })]), /seat/)
  assert.throws(() => reader.select([Input.pair(pad, { gamepad: 1 }), Input.pair(pad, { seat: 1, gamepad: 1 })]), /claim/)
  assert.deepEqual(reader.sample()[0]!.input.move, { x: 1, y: 0 })
})

it("keeps unchanged bindings held and ignores existing presses after a change", () => {
  const reader = Input.controllers<typeof layout, string>(layout, [keys])
  reader.key("KeyA", true)
  reader.key("Space", true)
  reader.key("Enter", true)
  const changed = Input.rebind(keys, { fire: Input.key("Enter") })
  reader.select([changed])
  const [first] = reader.sample()
  assert.equal(first!.input.move.x, -1)
  assert.equal(first!.input.fire, false)
  assert.deepEqual(first!.commands, ["jump"])
  reader.key("Enter", false)
  reader.key("Enter", true)
  assert.equal(reader.sample()[0]!.input.fire, true)
  reader.key("Space", false)
  reader.key("Space", true)
  reader.select([])
  assert.deepEqual(reader.sample()[0], { input: layout.neutral, commands: [] })
  reader.select([keys])
  assert.equal(reader.sample()[0]!.input.fire, false)
  assert.equal(keys.bindings!.fire!._tag, "Key")
})

it("latches pad taps, drops pending commands on unplug and resolves command conflicts in list order", () => {
  const menu = Input.profile(layout, { name: "Menu", onPress: { Space: "confirm" } })
  const reader = Input.controllers<typeof layout, string>(layout, [keys, pad, menu])
  reader.poll([device(0, true)])
  reader.key("Space", true)
  reader.poll([device(0, false)])
  assert.deepEqual(reader.sample()[0]!.commands, ["pad0", "confirm"])
  assert.deepEqual(reader.sample()[0]!.commands, [])
  reader.poll([device(0, true)])
  assert.deepEqual(reader.sample([null])[0]!.commands, [])
})

it("round trips data-only binding patches and rejects mismatched controls", () => {
  const patch = Schema.Record(Schema.String, Schema.NullOr(Input.Binding))
  const codec = Schema.fromJsonString(patch)
  const move = Input.analog(Input.stick("Left"), { deadZone: 0.2 })
  assert.deepEqual(Schema.decodeUnknownSync(codec)(Schema.encodeSync(codec)({ move })), { move })
  assert.throws(() => Schema.decodeUnknownSync(codec)('{"move":{"_tag":"Keys","positive":"x"}}'))
  assert.throws(() => Input.rebind(keys, { fire: Input.wasd } as never), /Invalid binding/)
  assert.throws(() => Input.rebind(keys, { nope: null } as never), /Invalid binding/)
  assert.ok(Object.isFrozen(keys) && Object.isFrozen(keys.bindings))
})

it("shares keyboard shortcuts across pad assignments and retires queued edges when a pad is claimed", () => {
  const menu = Input.profile(layout, { name: "Menu", onPress: { Space: "confirm" } })
  const reader = Input.controllers<typeof layout, string>(layout, [
    Input.pair(keys, { gamepad: 0 }), Input.pair(menu, { gamepad: 1 }), pad
  ], { players: 2 })
  reader.key("Space", true)
  reader.key("KeyD", true)
  assert.deepEqual(reader.sample()[0]!.commands, ["confirm"])
  reader.select([keys, pad])
  assert.equal(reader.sample()[0]!.input.move.x, 1)
  reader.poll([device(0, false)])
  reader.poll([device(0, true)])
  reader.select([keys, pad, Input.pair(pad, { seat: 1, gamepad: 0 })])
  assert.deepEqual(reader.sample().map(f => f.commands), [[], []])
  reader.poll([device(0, false)])
  assert.deepEqual(reader.sample([device(0, true)]).map(f => f.commands), [[], ["pad0"]])
})
