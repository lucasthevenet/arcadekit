/** Virtual hardware: the same sampler a page runs, driven by scheduled events instead of a DOM. */
import assert from "node:assert/strict"
import { Effect } from "effect"
import { test } from "vitest"
import { Input } from "arcadekit"
import { TestDevices } from "arcadekit/testing"

const values = (frame: Input.Frame | undefined) => frame!.actions

test("scheduled events run in order on absolute ticks, including taps between samples and repeats", () => {
  const Pad = Input.actions("Pad", {
    Move: Input.axis(),
    Zap: Input.button({ repeat: { delay: 2, interval: 2 } }),
    Jump: Input.button(),
    Go: Input.button()
  })
  const PadKeys = Input.bind(Pad, {
    Move: [Input.keys("ArrowLeft", "ArrowRight")],
    Zap: [Input.key("KeyZ")],
    Jump: [Input.key("Space")],
    Go: [Input.key("Enter")]
  })
  const devices = TestDevices.seats([{ controls: [PadKeys] }])
  devices.at(3, d => d.tap("Space").key("ArrowLeft", false))
    .at(1, d => d.key("ArrowLeft", true).key("KeyZ", true))
    .at(3, d => d.tap("Enter"))
    .at(6, d => d.key("KeyZ", false))
  const frames = devices.advance(6).map(seats => values(seats[0]))
  assert.deepEqual(frames.map(f => f["Pad.Move"] ?? 0), [-1, -1, 0, 0, 0, 0])
  const pressed = frames.map(f =>
    Object.entries(f).flatMap(([id, value]) => typeof value === "object" && "pressed" in value && value.pressed ? [id] : []).sort())
  assert.deepEqual(pressed, [["Pad.Zap"], [], ["Pad.Go", "Pad.Jump", "Pad.Zap"], [], ["Pad.Zap"], []])
  assert.equal(devices.tick, 6)
  assert.throws(() => devices.at(6, () => {}), RangeError)
  assert.throws(() => devices.advance(-1), RangeError)
})

test("a finger steers from where it is, the next one takes over when it is cancelled, and the wheel nudges one tick", () => {
  const Board = Input.actions("Board", {
    Move: Input.axis(),
    Held: Input.button(),
    Zoom: Input.axis()
  })
  const BoardKeys = Input.bind(Board, {
    Move: [Input.pointer("x")],
    Held: [Input.pointerDown()],
    Zoom: [Input.wheel("y")]
  })
  const devices = TestDevices.seats([{ controls: [BoardKeys] }])
  const [frame] = devices.touch(1, "down", 0.25, 0.5).touch(2, "down", 0.75, 0.5).wheel(0, -35).sample()
  assert.deepEqual(values(frame), {
    "Board.Move": -0.5, "Board.Held": { held: true, pressed: true }, "Board.Zoom": values(frame)["Board.Zoom"]
  })
  assert.ok((values(frame)["Board.Zoom"] as number) < 0)
  // The second finger still holds the button, and that is not another press.
  const [next] = devices.touch(1, "cancel", 0.25, 0.5).touch(2, "move", 1, 0.5).sample()
  assert.deepEqual(values(next), { "Board.Move": 1, "Board.Held": { held: true, pressed: false } })
  assert.deepEqual(values(devices.blur().sample()[0]), {})
})

test("pads are copied, a seat owns its slot, and an unplugged or blurred pad lets go", () => {
  const Ship = Input.actions("Ship", { X: Input.axis(), Fire: Input.button() })
  const ShipKeys = Input.bind(Ship, { X: [Input.padAxis("RightX")], Fire: [Input.pad("South")] })
  const devices = TestDevices.seats([{ controls: [ShipKeys], pad: 0 }, { controls: [ShipKeys], pad: 1 }])
  const axes = [0, 0, -0.8]
  devices.pad(1, { axes, buttons: [] }).button(0, "South", true)
  axes[2] = 0.2
  const [first, second] = devices.sample()
  assert.deepEqual(values(first), { "Ship.Fire": { held: true, pressed: true } })
  assert.ok(Math.abs((values(second)["Ship.X"] as number) + 0.8) < 0.1)
  // A button held through a lost focus has to be let go before it counts again.
  assert.deepEqual(values(devices.blur().sample()[0]), {})
  assert.deepEqual(values(devices.sample()[0]), {})
  devices.button(0, "South", false).sample()
  assert.deepEqual(values(devices.button(0, "South", true).sample()[0]), { "Ship.Fire": { held: true, pressed: true } })
  assert.deepEqual(values(devices.pad(0, null).sample()[0]), {})
  assert.throws(() => devices.axis(0, 0, 1.1), RangeError)
  assert.throws(() => devices.button(0, 0, -1), RangeError)
  assert.throws(() => devices.wheel(0, Infinity), RangeError)
  assert.throws(() => TestDevices.seats([]), RangeError)
})

test("the host service hands a listener the same events as the rig, until it stops listening", async () => {
  const Host = Input.actions("Host", { Fire: Input.button() })
  const controls = [Input.bind(Host, { Fire: [Input.pad("South"), Input.key("KeyF")] })]
  const rig = TestDevices.seats([{ controls }])
  const expected = rig.button(0, "South", true).button(0, "South", false).tap("KeyF").sample()[0]!
  assert.deepEqual(values(expected), { "Host.Fire": { held: false, pressed: true } })
  await Effect.runPromise(Effect.gen(function*() {
    const bus = yield* Input.Devices
    const reader = Input.sampler({ controls })
    const detach = bus.listen(reader)
    const again = Effect.gen(function*() {
      yield* TestDevices.button(0, "South", true)
      yield* TestDevices.button(0, "South", false)
      yield* TestDevices.tap("KeyF")
      return reader.sample(bus.gamepads())
    })
    assert.deepEqual(yield* again, expected)
    detach()
    assert.deepEqual(values(yield* again), {})
  }).pipe(Effect.provide(TestDevices.layer)))
})
