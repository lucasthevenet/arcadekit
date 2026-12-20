import { strict as assert } from "node:assert"
import { it } from "@effect/vitest"
import { Effect, Schema } from "effect"
import { Input, Scene, Tick } from "arcadekit"
import { Multiplayer } from "arcadekit/multiplayer"
import { Replay } from "arcadekit/replay"

const Pilot = Input.layout({ move: Input.vector({ steps: 127 }), throttle: Input.axis({ steps: 4 }), brake: Input.button() })

it("completes partial input and keeps bounded vectors stable across the wire", () => {
  assert.deepEqual(Input.sample(Pilot), { move: { x: 0, y: 0 }, throttle: 0, brake: false })
  assert.equal(Input.sample(Pilot, { throttle: 0.48 }).throttle, 0.5)
  assert.equal(Input.sample(Pilot, { throttle: -2 }).throttle, -1)
  assert.throws(() => Input.sample(Pilot, { throttle: NaN }), TypeError)
  assert.throws(() => Input.sample(Pilot, { move: { x: Infinity, y: 0 } }), TypeError)
  assert.throws(() => Input.sample(Pilot, { unknown: true } as never), TypeError)
  for (const steps of [undefined, 1, 2, 7, 127, 65536]) {
    const layout = Input.layout({ move: Input.vector(steps ? { steps } : {}) })
    const encode = Schema.encodeSync(layout.schema), decode = Schema.decodeUnknownSync(layout.schema)
    for (const x of [-0, -1, 0.4, 7, Number.MAX_VALUE]) {
      for (const y of [-0, -1, 0.99, 8, Number.MAX_VALUE]) {
        const value = Input.sample(layout, { move: { x, y } })
        assert.ok(Math.hypot(value.move.x, value.move.y) <= 1)
        assert.ok(!Object.is(value.move.x, -0) && !Object.is(value.move.y, -0))
        assert.deepEqual(decode(encode(value)), value)
        assert.deepEqual(Input.sample(layout, value), value)
      }
    }
  }
})

it("applies a radial dead zone and bounds keyboard diagonals", () => {
  const reader = Input.controller(Pilot, { bindings: { move: Input.wasd } })
  reader.key("KeyW", true)
  reader.key("KeyD", true)
  assert.deepEqual(reader.sample().input, Input.sample(Pilot, { move: { x: 1, y: -1 } }))
  const stick = Input.controller(Pilot, { bindings: { move: Input.analog(Input.stick("Left"), { deadZone: 0.5 }) } })
  const read = (axis: number) => stick.sample([{ axes: [axis, axis], buttons: [] }]).input.move
  assert.deepEqual(read(0.3), { x: 0, y: 0 })
  assert.ok(read(0.4).x > 0)
})

it.effect("uses integer vector packets and the same sample for prediction, rollback and replay", () =>
  Effect.gen(function*() {
    const scene = Scene.define({
      name: "Pilot", model: Schema.Struct({ x: Schema.Finite }), clock: Tick.fixed(60), input: Pilot
    }).logic({ init: () => ({ x: 0 }), step: $ => ({ x: $.model.x + $.input.move.x }) })
    const rules = Multiplayer.bind(Multiplayer.define(scene, { maxPlayers: 1 }), ["red"])
    const host = yield* Multiplayer.host(rules, {}, { match: "race", seed: 1 })
    const client = yield* Multiplayer.client(rules, "red", yield* host.snapshot("red"))
    const tape = yield* Replay.record(host)
    const { packet, frame } = yield* client.step({ move: { x: 3, y: 4 }, throttle: -0.7 })
    assert.deepEqual(JSON.parse(packet).input, { move: [76, 101], throttle: -3, brake: false })
    const invalid = JSON.parse(packet)
    invalid.input.move[0] = 0.5
    yield* Effect.flip(host.receive("red", JSON.stringify(invalid)))
    yield* host.step()
    assert.equal((yield* host.receive("red", packet)).rollback?.from, 1)
    yield* client.receive(yield* host.confirm())
    assert.deepEqual(yield* host.read(s => s.confirmed.model), frame.state.model)
    assert.equal(yield* client.checkpoint, yield* host.checkpoint)
    assert.equal((yield* Replay.verify(scene, yield* tape.stop)).checkpoint, yield* host.checkpoint)
  }))
