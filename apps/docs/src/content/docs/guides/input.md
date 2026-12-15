---
title: "Input and local multiplayer"
topics: [core, browser]
---

Describe the data a scene reads with `Input.axis()` and `Input.button()`. Choose the devices in the view. Canvas, PixiJS, Three.js and vgpu all use the same controls. Each tick receives one complete sample with axes in `[-1, 1]` and boolean buttons. Replays store those values and the actions that ran. Changing a binding leaves old recordings playable.

```ts
import { Input } from "arcadekit"
import { Canvas } from "arcadekit/browser"
import { Rink } from "./examples/rink.ts"
import { Boost, Race } from "./examples/race.ts"

const steer = Input.strongest(
  Input.keys("KeyA", "KeyD"),
  Input.analog(Input.gamepadAxis("LeftX"), { deadZone: 0.15, curve: 1.4, quantize: 64 }),
  Input.touchAxis("x")
)
const rink = Canvas.scene(Rink).make({
  size: [320, 180], bindings: { steer },
  view: (h, f) => h.circle("skater", { x: f.model.x, y: 90, radius: 8, fill: "teal" })
})

const boost = Input.any(Input.key("Space"), Input.mouse(), Input.touch(), Input.gamepad("South"))
const run = Canvas.scene(Race).make({
  size: [320, 180], triggers: [Input.press(boost, new Boost())],
  view: (h, f) => h.circle("runner", { x: f.model.distance, y: 90, radius: 8, fill: "coral" })
})
```

Use `bindings` for held values. Use `triggers` for one-shot actions, including taps that begin and end between ticks. A combined button fires when its overall value changes. Commands preserve event order. Browser key repeats are ignored. `Input.repeat(source, action, { delay: 18, interval: 4 })` fires immediately, again 18 ticks later, then every four ticks. `Input.release` fires on the falling edge. The command queue uses `inputCapacity` (default 256) and reports `Game.InputFull` on overflow.

| Source | Behavior |
| --- | --- |
| `key(code)`, `keys(negative, positive)` | Physical keyboard codes. Opposing keys cancel. The canvas leaves Ctrl, Alt, Meta and text composition to the browser. |
| `mouse("left")`, `pointer("x")` | Mouse or pen buttons and position relative to the canvas. Left and top are −1, center is zero, right and bottom are 1. |
| `delta("x", 80)`, `wheel("y", 100)` | Accumulate motion or scroll until the next tick, divide by the scale, clamp and reset. Wheel line and page units use 16 pixels and the canvas height. |
| `touch(zone)`, `touchAxis("y", zone)` | The default zone spans the canvas. Set `{ x, y, width, height }` in fractions from the top left. The first finger that starts in a zone drives its axis, clamped to that zone even during a drag outside. |
| `gamepad("South", 1)`, `gamepadAxis("LeftX", 1)`, `gamepadValue("RightTrigger", 1)` | Read a button, stick or analog button value from slot 1. The default slot is 0. Use standard names or numeric indices. Missing devices are neutral. |
| `buttons(negative, positive)`, `threshold(axis, -0.5)` | Convert two buttons to an axis or an axis to a button. A negative threshold selects the negative direction. |
| `any(...)`, `chord(...)`, `strongest(...)` | Hold any button, hold every button, or select the largest absolute axis value. Earlier axes win ties. |
| `analog(axis, options)` | Rescale after a dead zone, apply an exponent, optionally invert and quantize. The step count is per direction. |

Click or tab into the canvas for keyboard and gamepad input. Gamepads are polled once per tick, so a tap entirely between polls can be missed. The host captures active pointers and disables browser touch gestures on the canvas while touch bindings are active. Blur, visibility changes, inspector suspension, foreground changes and rebinding clear held state and pending commands. A held gamepad button must be released before it can fire again.

## Rebind controls and open a context

```ts
const handle = yield* BrowserHost.mountEffect(rink, {}, canvas)
yield* handle.input.rebind({ bindings: { steer: Input.keys("ArrowLeft", "ArrowRight") } })
yield* Effect.scoped(Effect.gen(function*() {
  yield* handle.input.context({})
  yield* showSettings
}))
yield* handle.input.reset
```

Changes belong to one mount. A patch updates named bindings, with `null` clearing one. Supplying `triggers`, `onPress` or `onTransition` replaces that list or table. `reset` restores the original profile. For a stage, use `handle.input(Race)` to configure that panel, even while another scene is in front.

A context takes over controls for its Effect scope. Closing it restores the previous mapping, including changes made to the base while the context was open. The simulation keeps ticking. Pass `{ blockBelow: false }` as the second argument to keep lower bindings and triggers. Higher bindings override matching control names and both trigger lists run, top first.

## Local players and custom drivers

```ts
const seats = Input.seats(["coral", "mint"], { move: Input.axis() })
const bindings = seats.bindings({
  coral: { move: Input.keys("KeyA", "KeyD") },
  mint: { move: Input.gamepadAxis("LeftX", 1) }
})
const controller = Input.controller(seats.layout, { bindings })
controller.key("KeyD", true)
const { input } = controller.sample()
console.log(seats.read(input, "coral").move) // 1
```

Pass `seats.layout` as a scene's `input` and use `seats.read($.input, player)` in its rules. The layout uses flat names like `"mint.move"`. [Gate Rush](../../../../../../examples/input.ts) combines local seats with shared pointer controls. The DOM-free controller accepts virtual key, pointer and wheel events and an optional array of gamepads at `sample(pads)`.

For your own tick loop, open a scoped reader from `arcadekit/browser`. With the [multiplayer race](../../../../../../examples/multiplayer.ts), the sample is already a client submission.

```ts
import { BrowserInput } from "arcadekit/browser"
import { Race as OnlineRace } from "./examples/multiplayer.ts"

const reader = yield* BrowserInput.open(canvas, OnlineRace.input, {
  bindings: { move: Input.keys("KeyA", "KeyD") },
  triggers: [Input.press(Input.gamepad("South"), "dash")]
})
// Once per local prediction tick
const frame = yield* client.step(yield* reader.sample)
```

`BrowserHost` already owns a reader. Only open a separate one for a canvas you drive yourself. Run `pnpm run test:input` for the Chromium checks, including touch cancellation, simulated gamepads and scope cleanup.
