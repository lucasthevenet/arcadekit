# Browser input, drawing and cleanup

## Give each node a view

`Canvas.node(Boat, (h, boat) => shapes)` says how one class of nodes looks. The view gets the drawing helper `h` and what the node offers. It returns one shape, an array in paint order, or `null` for nothing. Write a view that reads Effects as `Effect.fnUntraced(function*(h, boat) { ... })`. It can ask for a node above with `yield* Match`, as a handler does. `Pixi`, `Three` and `Vgpu` from their own packages work the same way.

| Form | What it makes |
| --- | --- |
| `Canvas.node(Boat, view)` | Drawn on the surface of another view. The renderer puts it where the node is. |
| `Canvas.node(Run, { size: [320, 180] }, view)` | A view with a surface of its own. `size: "fill"` follows the element, and `h.size` is its size now in CSS pixels. |
| `Browser.node(Voyage, view)` | HTML. `h.div`, `h.button` and the other elements come from Effect UI. |

One view with a surface draws the nodes below it. HTML shows the page around it.

```ts
// src/web/views.ts
import { Effect } from "effect"
import { Browser, Canvas } from "arcadekit/browser"
import { CampaignPage } from "../game/page.ts"
import { PauseMenu } from "../game/pause-menu.ts"
import { Results } from "../game/results.ts"
import { Voyage } from "../game/voyage.ts"
import { Harbor } from "../harbor/harbor.ts"
import { ferries, Traffic } from "../harbor/traffic.ts"
import { Beacon } from "../run/beacon.ts"
import { Boat } from "../run/boat.ts"
import { Menu } from "../run/controls.ts"
import { Run } from "../run/run.ts"

const BoatView = Canvas.node(Boat, h =>
  h.circle("boat", { x: h.lerp(boat => boat.x), y: 110, radius: 6, fill: "#7cedcf" }))

const BeaconView = Canvas.node(Beacon, Effect.fnUntraced(function*(h, { x, lit }) {
  return h.circle("beacon", { x, y: 80, radius: 4, fill: (yield* lit) ? "#ffd166" : "#527692" })
}))

const RunView = Canvas.node(Run, { size: [320, 180] }, Effect.fnUntraced(function*(h, run) {
  const next = yield* run.target, x = yield* run.boat
  const hint = !next ? "" : next.inReach ? "Light the beacon" : next.x > x ? "Steer right" : "Steer left"
  return [
    ...h.nodes(BeaconView, BoatView),
    h.text("hint", { x: 16, y: 26, font: "16px sans-serif", fill: "#fff", value: hint })
  ]
}))

const PauseView = Browser.node(PauseMenu, h =>
  h.div.attrs({ role: "dialog", "aria-label": "Paused" }).children(h.button.on("click", Menu.Confirm).children("Sail on")))

const VoyageView = Browser.node(Voyage, (h, { run }) => h.section(
  h.session(run, RunView, { label: "Steer with the arrow keys and light beacons with Space" }),
  ...h.nodes(PauseView)
))

const TrafficView = Canvas.node(Traffic, { size: [320, 60] }, Effect.fnUntraced(function*(h, { bay }) {
  return (yield* bay).rows(ferries).map(({ position }, i) =>
    h.rect(`ferry-${i}`, { x: position.x, y: 4 + i * 4, width: 8, height: 2, fill: "#c1d6e8" }))
}))

const HarborView = Browser.node(Harbor, Effect.fnUntraced(function*(h, { course, traffic }) {
  return h.section(
    h.session(traffic, TrafficView),
    h.button.on("click", Menu.Switch).children(`Course: ${yield* course}`),
    h.button.on("click", Menu.Confirm).children("Set sail")
  )
}))

const ResultsView = Browser.node(Results, (h, { millis, cleared }) => h.section(
  h.h2(cleared ? `Cleared in ${(millis / 1000).toFixed(2)} s` : "The fog closed in"),
  h.button.on("click", Menu.Confirm).children("Back to the harbor")
))

export const CampaignScreen = Browser.node(CampaignPage, h =>
  h.main(...h.nodes(HarborView, VoyageView, ResultsView)))
```

| Helper | Use |
| --- | --- |
| `...h.nodes(BoatView, BeaconView)` | Draw every node below this one that has a view in the list, in tree order. Call it again for another layer. In HTML it shows the nearest ones on each way down. |
| `h.session(match, RunView, { label })` | Show a game with the view of its root. Nothing, while there is no match. A renderer view gives a list and takes no label: `...h.session(match, RunView)`. |
| `h.layer("hud", h.camera("flat"), …)` | In Three.js, a HUD or a held weapon with its own camera, lights and depth. Only at the top level of a view with a `size`. |
| `h.viewport(Board, { label })` | In HTML, draw this same node with a renderer view |
| `h.lerp(boat => boat.x)` | A number of this node between the last two ticks, for smooth motion. Renderer views only. |
| `h.between(car => car.facing, Quat.slerp)` | The same for what is not one number. The last function gets the previous value, the value now and the share between them. `Scalar.lerpAngle`, `Vec2.lerp`, `Vec3.lerp` and `Quat.slerp` fit. |
| `h.pose`, `h.poseOf(ref)` | Where this node or another one is, between the last two ticks. Use `h.poseOf` for a camera that follows a car. |
| `h.confirmed(run => run.lit)` | The same question about the last tick every machine agrees on. See [Multiplayer](./multiplayer.md). |
| `h.tick`, `h.alpha`, `h.seats` | The tick that is shown, where the display is between two ticks, and the players of this machine |
| `h.cost`, `h.gpuCost` | Milliseconds of processor and graphics time of an earlier draw. Feed `quality.sample(Math.max(h.cost, h.gpuCost ?? 0))` to `Quality.adaptive`. `h.gpuCost` is `undefined` where it cannot be measured. |

A click does what the player could do with a key, so `.on("click", Helm.Lamp)` presses the lamp and `.on("click", Shop.Buy({ item }))` makes a choice. On the page it can also run an Effect the node offers, such as `.on("click", door.toggle)`. A function such as `({ value }) => Settings.Name({ name: value })` reads the element first.

A view cannot change the game, and an attempt fails the frame. A frame can be skipped or drawn twice. Handle `Renderer.Unavailable` when a GPU renderer may not start.

The hint on the screen asks the run for the same `target` that the lamp uses, so the two never disagree.

Read [GPU renderers](https://arcadekit.dev/guides/renderers/) and [HUDs](https://arcadekit.dev/guides/ui/).

## Bind devices to player intent

Bindings live on [the action](./nodes.md), so the rules and the view never name a key.

| Source | For |
| --- | --- |
| `Input.keys(negative, positive)`, `Input.key(code)` | Physical key codes, such as `KeyW` |
| `Input.padAxis(name)`, `Input.pad(name)` | A gamepad stick or button |
| `Input.pointer(axis, { zone })`, `Input.press({ zone })` | Mouse and touch on the surface |
| `Input.pointer(axis, { zone, hover: false })` | A stick on the screen. It stays at 0 until a press begins in the zone. |
| `Input.wheel(axis)` | The notches the mouse wheel turned since the last tick, from −1 to 1 |

The strongest source wins, so a keyboard and a pad can both be plugged in. Give a second local player their own keys with `{ seats: { 1: [...] } }`. Add `{ repeat: { delay, interval } }` to a button for menu movement. Pass `{ steps }` to an axis to round it, which keeps network frames small.

A wheel says how far it turned, and every other axis source says where it is. Add up a wheel axis in `Node.process`. An online session counts every notch once. In a frame built by hand, name the axis in `turned` as well as in `actions`: `{ actions: { [Lens.Zoom.id]: 1 }, turned: { [Lens.Zoom.id]: 0 }, groups: [], messages: [] }`.

When the camera turns, turn the stick before the session gets it. `Input.map(group, change)` returns new values for the axes of a group, and `Session.add` takes an Effect of it as `input`. Rotate with `Vec2.rotate` from `arcadekit/math`. If the rules need to know where the player looks, map the angle onto an axis without sources, `Look: Input.axis([])`, and rotate in the node. Keep `Math.sin` and `Math.cos` of such input out of an online game, because browsers round them differently. Read [Turn a stick by the camera](https://arcadekit.dev/guides/input/#turn-a-stick-by-the-camera).

Pass every group to `Browser.run(view, element, { actions })`. Draw controls that show where to touch. Focus the game for keyboard input. Losing focus releases every control. `yield* Input.Bindings` in a node of the page lets players rebind actions, and `Input.layerBindings` keeps their choices.

Read [Input and local players](https://arcadekit.dev/guides/input/).

## Draw a readable frame

- Give every shape a key unique within its view. For a changing list, use the identity of the entity so that reordering keeps the intended object.
- Decide with the state and move with `h.lerp`. Snap across teleports. Do not keep a previous value in a view: `h.lerp` already starts from what the last tick showed, also after a rollback.
- For picking, map the pointer through `Viewport.pointer` and the displayed `Camera2D` or `Camera3D` from `arcadekit/camera`. Use `arcadekit/quality` for resolution scaling and culling.
- Step gameplay markers from `arcadekit/animation` once per tick in a node and sample poses for display. Use `arcadekit/timeline` for sequences and `arcadekit/particles` for bounded effects with their own randomness.
- To animate a glTF model in Three, pass `clips` to `h.model`, each with a `time` that comes from the node, or from `h.tick` and `h.alpha`. Do not run an `AnimationMixer` of your own. Read [Animate a model](https://arcadekit.dev/guides/renderers/#animate-a-model).
- Show the goal, the available controls and the outcome of the last interaction. `arcadekit/accessibility` supports focus, preferences, localized messages and captions. Provide feedback beyond color and sound.

Read [Sprites](https://arcadekit.dev/guides/sprites/), [Cameras](https://arcadekit.dev/guides/camera/) and [Accessibility](https://arcadekit.dev/guides/accessibility/).

## Own the mount for its entire lifetime

`Browser.run(view, element, options)` owns the page until it is interrupted or fails. It needs a scope, so wrap it in `Effect.scoped`. Give it an empty element once that element exists. Keep the fiber, observe its errors and interrupt it with `Fiber.interrupt` on disposal or hot reload. The [entry](./layout.md) does this.

For a page that is one game and nothing else, `Browser.game(RunGame, RunView, { props })` makes the root view. Write a node for the page once there is a menu or a pause.

`Browser.attach(view, element, options)` mounts the same page without a clock. Its handle has `tick` and `draw`, for a test or a host that keeps its own time. Nothing moves until you call them. Closing the scope unmounts the page.

Read [Run a game](https://arcadekit.dev/guides/game/).

## Load art and play sounds

Declare reusable `Asset` references from `arcadekit/assets` once. Pass them to the view that uses them, as `Canvas.node(Boat, { assets: { hull } }, view)`, and read `h.assets.hull` there. Nothing is drawn before they are loaded. Define each view once at the top of a module so its leases survive redraws. Provide `Asset.layer()` at the entry.

Start a sound from the node of the page that hears what happened, with `Node.fork(Audio.cue(clip))` from `arcadekit/audio`. Provide `WebAudio.layer()` from `arcadekit/browser` next to the asset layer and run `const ready = yield* WebAudio.unlockOn(document)` in the same scope for the first user gesture. `ready` is an effect that waits until the device is unlocked. To start music then, fork `Effect.andThen(ready, music.transition(url))` in that scope. In headless tests, provide `Audio.silent()`. A sound started in a view would play again on every redraw.

Start the layers of adaptive music with `Audio.playTogether([{ clip, bus: "music", loop: true }, ...])`, which starts all of them on the same sample or fails without starting any. Separate `Audio.play` calls can be a few milliseconds apart.

Move a sounding voice with `voice.fade(gain, ms)`, `voice.rate(value, ms)` for speed and pitch and `voice.lowpass(hertz, ms)` for a filter of its own, for example for an engine or wind. Each call glides from the current value, so it can follow a value on every frame. A speed must be above 0 and a cutoff at least 10. A stream changes its speed at once and keeps its pitch. Start a muffled sound with the option `lowpass`.

Describe effects in the settings of a bus, as in `WebAudio.layer({ buses: { effects: { sends: { hall: 0.3 } }, hall: { reverb: { impulse } } } })`. Run `Audio.bus("hall").prepare` once, because the reverb is silent until then. `Audio.bus("music").lowpass(500, 250)` muffles music behind a menu and `lowpass(20_000, 250)` opens it again.

Read [Load assets](https://arcadekit.dev/guides/assets/) and [Play sounds](https://arcadekit.dev/guides/audio/).
