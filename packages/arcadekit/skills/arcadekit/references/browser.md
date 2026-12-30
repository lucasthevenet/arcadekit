# Browser input, drawing and cleanup

## Draw each node

A node of the page draws itself. To draw a node of a game, write one that **follows** it. Its `make` gets the data and the signals that the game node offers. What could change the game is not there: functions, an Effect without an answer, and an answer with functions in it. It comes and goes with that node, stays where that node is, and survives a rollback.

| Form | What it makes |
| --- | --- |
| `Draw2D.Circle.add("Hull", { x, y, radius, fill })` | One shape, around the origin of the node that adds it. Each value is plain or an Effect. `Rect`, `Text`, `Image`, `Sprite`, `AnimatedSprite`, `Particles` and `Camera` work the same way. `Draw3D` of `@arcadekit/three` has those in space. |
| `Canvas.paint(h => shapes)` | Many shapes from one list, asked for before each displayed frame. `Pixi` and `Three` from their own packages have a `paint` with the shapes of their library. |
| `Node.follow(Boat, BoatView)` | A `BoatView` for every boat below the followed node. The page says which game: `Node.follow(Run, RunView, { in: run })`. |
| `Browser.surface(Voyage, { size: [320, 180] })` | The canvas with everything that a voyage and the nodes below it draw. `size: "fill"` follows the element. |
| `Browser.node(Voyage, (h, voyage) => ...)` | HTML. `h.div`, `h.button` and the other elements come from Effect UI. |

What is added or followed later is in front.

```ts
// src/run/run-view.ts
import { Effect } from "effect"
import { Node } from "arcadekit"
import { Draw2D } from "arcadekit/browser"
import { Beacon } from "./beacon.ts"
import { Boat } from "./boat.ts"
import type { Run } from "./run.ts"

class BoatView extends Node.Service<BoatView>()("BoatView", {
  make: ({ x }: Node.Observed<typeof Boat>) =>
    Draw2D.Circle.add("Hull", { x: Node.between(x), y: 110, radius: 6, fill: "#7cedcf" })
}) {}

class BeaconView extends Node.Service<BeaconView>()("BeaconView", {
  make: ({ x, lit }: Node.Observed<typeof Beacon>) => Draw2D.Circle.add("Lamp", {
    x, y: 80, radius: 4, fill: Effect.map(lit, lit => lit ? "#ffd166" : "#527692")
  })
}) {}

export class RunView extends Node.Service<RunView>()("RunView", {
  make: Effect.fn(function*(run: Node.Observed<typeof Run>) {
    yield* Node.follow(Beacon, BeaconView)
    yield* Node.follow(Boat, BoatView)
    const hint = Effect.gen(function*() {
      const next = yield* run.target, x = yield* run.boat
      return !next ? "" : next.inReach ? "Light the beacon" : next.x > x ? "Steer right" : "Steer left"
    })
    yield* Draw2D.Text.add("Hint", { x: 16, y: 26, font: "16px sans-serif", fill: "#fff", value: hint })
  })
}) {}
```

```ts
// src/harbor/traffic-view.ts
import { Effect } from "effect"
import { Node } from "arcadekit"
import { Canvas } from "arcadekit/browser"
import type { Traffic } from "./traffic.ts"

export class TrafficView extends Node.Service<TrafficView>()("TrafficView", {
  make: ({ ferries }: Node.Observed<typeof Traffic>) => Canvas.paint(Effect.fn(function*(h) {
    return (yield* ferries).map(({ position }, i) =>
      h.rect(`ferry-${i}`, { x: position.x, y: 4 + i * 4, width: 8, height: 2, fill: "#c1d6e8" }))
  }))
}) {}
```

The [harbor and the voyage](./page.md) follow their game with these. HTML shows the page around the pictures.

```ts
// src/web/views.ts
import { Effect } from "effect"
import { Browser } from "arcadekit/browser"
import { CampaignPage } from "../game/page.ts"
import { PauseMenu } from "../game/pause-menu.ts"
import { Results } from "../game/results.ts"
import { Voyage } from "../game/voyage.ts"
import { Harbor } from "../harbor/harbor.ts"
import { Menu } from "../run/controls.ts"

const sea = Browser.surface(Voyage, {
  size: [320, 180], label: "Steer with the arrow keys and light beacons with Space"
})
const bay = Browser.surface(Harbor, { size: [320, 60] })

const PauseView = Browser.node(PauseMenu, h =>
  h.div.attrs({ role: "dialog", "aria-label": "Paused" }).children(h.button.on("click", Menu.Confirm).children("Sail on")))

const VoyageView = Browser.node(Voyage, h => h.section(h.viewport(sea), ...h.nodes(PauseView)))

const HarborView = Browser.node(Harbor, Effect.fn(function*(h, { course }) {
  return h.section(
    h.viewport(bay),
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

| In a node that draws | Use |
| --- | --- |
| `Node.between(boat.x)` | A number between the last two ticks, for smooth motion. What follows a node with a place moves with it and needs none. It blends the state of a page as well. What a click or `Node.frame` sets between two ticks is there at once. |
| `Node.between(car.facing, Quat.slerp)` | The same for what is not one number. The function gets the previous value, the value now and the share between them. `Scalar.lerpAngle`, `Vec2.lerp`, `Vec3.lerp` and `Quat.slerp` fit. |
| `Node2D.pose`, `Node2D.poseOf(ref)` | Where this node or another one is drawn. `Node3D` has the same. |
| `Node2D.toLocal(point)` | Where a point is as this node has to draw it, such as the end of a beam, in any scale. A game can ask it too, and so can `Node2D.bind`, to turn a gun to its target. |
| `Node.confirmed(run.lit)` | The same question about the last tick every machine agrees on. See [Multiplayer](./multiplayer.md). |
| `Draw2D.Camera.add("Camera", { zoom, limits, smoothing: "200 millis", drag: 0.2 })` | Look at the place of the node that adds it. In the view of a car it goes with the car. `zoom: "fit"` shows all of `limits`, for a map. |
| `camera.snap`, `camera.makeCurrent` | Cut to the node after a teleport, and see the picture through this camera. For a shake, bind `offset` to `Noise.simplex(1, { size: 3 }, tick)` for x and seed 2 for y, times a value that dies away |
| `Draw2D.viewport({ x, y, width, height })` | Make this node a picture in a part of the surface, with a camera of its own. For a split screen or a small map |
| `Draw2D.item({ visible, opacity })` | Hide this node with all below it, or let what is behind them through. Opacities of nodes in each other multiply. |
| `Draw2D.item({ scale, pivot })` | Draw this node with all below it larger, squashed as `{ x: 1.3, y: 0.7 }` or mirrored as `{ x: -1, y: 1 }`, about `pivot`. The game and its bodies never have a scale. Bind a flip without `Node.between`. A control takes `scale` as a prop. |
| `Draw2D.Rect.add("Card", { ..., radius, stroke: { color, width } })` | Round the corners, and draw a line inside the edge |
| `Draw2D.Sprite.add("Body", { ..., shader })` | A white flash, an outline or a dissolve. Define `const White = Draw2D.shader({ name: "White", uniforms: { amount: "float" }, fragment })` outside of the nodes, and bind `shader` to `White({ amount })`, or to `undefined` while there is nothing to see. `fragment` is GLSL with `vec4 shade(vec2 at)`, which has `picture(at)`, `size` and the uniforms. Colors are multiplied by their alpha, so white is `vec3(c.a)`. An outline needs `reach`. It works with every renderer. Read [Write a shader for a sprite](https://arcadekit.dev/guides/sprites/#write-a-shader-for-a-sprite). |
| `Draw2D.layer`, `Draw3D.layer` | Make this node a picture of its own over all others, such as a HUD or a held weapon |
| `Draw2D.bounds(box)`, `Draw3D.bounds(box)` | Say in which box this node and all below it stay. Nodes out of view are left out without it, from the sizes of their shapes. Text, particles, `paint`, `Draw3D.Instances` and `joints` have no size, so a crowd that has them, or a bound size, needs bounds. `"everywhere"` always draws the node. |
| `Draw2D.onScreen(box)`, `Draw3D.onScreen(box)` | `{ now, entered, left }`: whether a camera shows some of the box. `Node.active(screen.now)` lets particles and animations rest. Only for a node of the page. In a game, use `Node.active(Spatial2D.within(Hero, 1600))`. |
| `Draw3D.range({ from: 0, to: 40 })` | Draw this node only this far from the camera. Give a detailed model and a simple one ranges that meet, each in a `Node.box`. |
| `Browser.screen` | The `size` of the surface now, and the `cost` and `gpuCost` of an earlier draw in milliseconds. Feed `quality.sample(Math.max(cost, gpuCost ?? 0))` to `Quality.adaptive` in `Node.frame`. |
| `Browser.visible`, `Browser.focused` | Whether the player sees the page, and whether it has the focus. Only for a node of the page. To pause, use [`Browser.away`](./page.md). |

| In HTML | Use |
| --- | --- |
| `h.viewport(sea)` | Show a surface of this node |
| `...h.nodes(HarborView, VoyageView)` | Show the nearest nodes below this one that have a view in the list, in tree order |
| `h.session(match, RunHud)` | Show the root of a game in HTML. Nothing, while there is no match. |

A click does what the player could do with a key, so `.on("click", Helm.Lamp)` presses the lamp and `.on("click", new Buy({ item }))` sends a message to the game. On the page it can also run an Effect the node offers, such as `.on("click", door.toggle)`. A function such as `({ value }) => settings.rename(value)` reads the element first.

What draws cannot change the game, and an attempt fails the frame. A frame can be skipped or drawn twice. Handle `Renderer.Unavailable` when a GPU renderer may not start.

The hint on the screen asks the run for the same `target` that the lamp uses, so the two never disagree.

Read [GPU renderers](https://arcadekit.dev/guides/renderers/) and [HUDs](https://arcadekit.dev/guides/ui/).

## Lay out a HUD

Controls from `arcadekit/ui` are nodes of the page with a size. The same renderer draws them. Prefer them for HUDs, menus and forms, and HTML for pages with much text.

```ts
// src/web/run-status.ts
import { Effect } from "effect"
import { Node } from "arcadekit"
import { UI } from "arcadekit/ui"

/** Lies at the lower left of the surface, over the sea. */
export class RunStatus extends Node.Service<RunStatus>()("RunStatus", {
  make: Effect.fn(function*({ lit, beacons }: { readonly lit: Node.Reading<number>; readonly beacons: number }) {
    yield* UI.column({ align: { x: "start", y: "end" }, margin: 8, gap: 2 })
    yield* UI.Label.add("Text", { text: Effect.map(lit, lit => `${lit} of ${beacons} lit`), style: { font: "10px sans-serif" } })
    yield* UI.ProgressBar.add("Bar", { label: "Beacons lit", value: lit, max: beacons, minWidth: 80, maxHeight: 6 })
  })
}) {}
```

| Need | Use |
| --- | --- |
| This node arranges what is below it | `yield* UI.column({ gap })`, `UI.row`, `UI.grid({ columns })`, `UI.stack` |
| A part of this node does | `yield* UI.Row.add("Buttons", { gap }, inside)`. What `inside` declares is still of this node. |
| Say how a control lies in its cell | `align: { x, y }` with `"fill"`, `"start"`, `"center"` or `"end"`, then `margin`, `grow` and `minWidth` and the like |
| Something over a unit | A control below a node with a `Node2D` place, or one that follows it, is at that point |
| A menu over the whole surface | `Draw2D.layer` and `UI.column({ align, skin: "panel" })` on the same node |
| A button | `const { pressed } = yield* UI.Button.add("Resume", { label: "Go on" })`, then `Node.connect(pressed, () => …)`. An icon goes inside, as the third argument. |
| A button that lasts, such as a brake | `UI.Button.add("Brake", { label: "Brake", hold: Pad.Brake })`. It is held until the pointer lifts. `UI.control({ role: "image", label, hold: Pad.Steer, size })` holds an axis. |
| A setting | `UI.Slider.add("Volume", { label, value: state, min, max, step })`, where `value` is a `Node.state` or any `{ get, set }` |
| A text field | `const field = yield* UI.TextField.add("Name", { label, value: state })`, where `value` is a `Node.state("")`. `Node.connect(field.submitted, ...)` hears Enter. |
| HTML on the canvas | `UI.Html.add("Article", { grow: 1 }, h => h.p("..."))`. Give it a size. Only for links, long text and pickers: controls work with screen readers without it. |
| A list | `UI.Scroll.add("List", { label }, UI.Column.add("Rows", {}, Node.each("Row", Row, items, item => item.id)))`. `Row` gets a `Node.Reading` of its item as props. For some hundreds of rows. |
| Gamepad and keys in a menu | `Input.layer(UI.DefaultKeys)` for the page, and `Seat.anyone.capture("all")` in the menu. The focus stays in it. |
| A menu in HTML | `const menu = yield* UI.cursor(["play", ["reset", "done"]])` in `make`, and `h.button.attrs(h.item(menu, "play"))` in the view. See below. |
| A control of your own | `const { size } = yield* UI.control({ role, label, size })`, then draw from 0, 0 to `size` |
| Another look for a part of the page | `Effect.provideServiceEffect(UI.Theme, Effect.map(UI.Theme, theme => ({ ...theme, gap: 4 })))` around `add` |
| Test it | `story.ui(view, { size }).find("progressbar", "Beacons lit")` gives its `rect` and `value`, and its `tap` presses it |

For a menu in HTML never keep an index in a state or connect arrows yourself. `UI.cursor(rows, { start })` is one cursor for keys, a gamepad, a mouse, touch, Tab and a screen reader. An item by itself is a row, and a list is a row of several. Give `UI.DefaultKeys` to `Input.layer`. Hear `menu.chosen` with `{ id, by }`, `menu.moved` with the id, and `menu.turned` with `{ id, way }` for Left and Right on a row of one. Do not put `.on("click", …)` on an item, because a key does not click. Every id needs an element with `h.item(menu, id)`, and `{ click: "go" }` there keeps a mouse that passes a long list from moving the cursor. Style `[data-cursor]`. The node has one cursor and holds back all of `UI.Keys`, so connect `Seat.anyone.pressed(UI.Keys.Cancel)` in that same node. Test it with `story.press(0, UI.Keys.Down)` and `story.look(Title, title => title.menu.at)`. Read [Build a menu](https://arcadekit.dev/guides/ui/#build-a-menu).

## Bind devices to player intent

`Input.bind` is [the table of a group](./nodes.md), so the rules and the view never name a key.

| Source | For |
| --- | --- |
| `Input.keys(negative, positive)`, `Input.key(code)` | Physical key codes, such as `KeyW` |
| `Input.padAxis(name)`, `Input.pad(name)` | A gamepad stick or button |
| `Input.pointerDown("Left", { device })` | A mouse button, a pen or a finger that is down on the canvas |
| `Input.pointer(axis)` | Where the pointer is on the canvas, from −1 to 1. A mouse keeps its last place there while it is over HTML. |
| `Input.wheel(axis)` | The notches the mouse wheel turned over the canvas since the last tick, from −1 to 1 |

A pointer belongs to what it goes down on, until it lifts. HTML keeps its own clicks and wheel turns, so a HUD button with `.on("click", Pad.Boost)` and `Input.pointerDown()` on the same action press once. Give a HUD that covers the canvas `pointer-events: none` and its buttons `auto`. A page without a canvas uses `.on("click", …)`, because `Input.pointerDown()` hears nothing there.

For a touch button or a wheel in HTML write `h.button.attrs(h.hold(Pad.Brake))` or `h.div.attrs(h.hold(Pad.Steer))`. It lasts from when a pointer goes down on the element until it lifts. An axis is 0 in the middle of the element and 1 at its right edge, or at the lower one with `h.hold(Pad.Lift, { along: "y" })`. A stick is `h.div.attrs(h.hold(Walk.Move))` of an `Input.vector`, which points from the middle of the element to the finger. Never write the place of a control on the screen a second time in the input, and never keep `pointerdown` and `pointerup` in a state. `.on("click", …)` is for what happens once.

The strongest source wins, so a keyboard and a pad can both be plugged in. Give a second local player their own keys with [`Input.layerSeats`](./multiplayer.md). Add `{ repeat: { delay, interval } }` to a button for menu movement. Pass `{ steps }` to an axis to round it, which keeps network frames small.

A wheel says how far it turned, and every other axis source says where it is. Add up a wheel axis in `Node.process`. An online session counts every notch once. In a frame built by hand, name the axis in `turned` as well as in `actions`: `{ actions: { [Lens.Zoom.id]: 1 }, turned: { [Lens.Zoom.id]: 0 }, groups: [] }`.

When the camera turns, turn the stick before the session gets it. `yield* Input.map(group, change)` does that in the [branch of a seat](./page.md), such as a camera that `Seat.each` adds. `change` gets the values of the group and returns an Effect of the axes to change. Rotate with `Vec2.rotate` from `arcadekit/math`. If the rules need to know where the player looks, map the angle onto an axis that has `Look: []` in its table, and rotate in the node. Keep `Math.sin` and `Math.cos` of such input out of an online game, because browsers round them differently. Read [Turn a stick by the camera](https://arcadekit.dev/guides/input/#turn-a-stick-by-the-camera).

Give the tables of all groups to the page with `Input.layer(...)`. An action without one does not compile. Draw controls that show where to touch. Focus the game for keyboard input. Losing focus releases every control. `yield* Input.bindings` in the [branch of a seat](./page.md) lets a player change keys, and `Input.layerStore({ key })` keeps their choices. `keys.slots(action)` has one entry for each key, gamepad button, stick and end of an axis. `keys.listen(slot)` exchanges that one for the next key pressed, and the others stay. Offer a button with `keys.cancel` while `slot.listening`. `keys.change(action, from, to)` does it without waiting, `keys.use(Letters)` takes another table for the group, as a preset, and `keys.reset(action?)` restores the table of the layer.

Read [Input and local players](https://arcadekit.dev/guides/input/).

## Draw a readable frame

- Give every shape in a paint a key unique within it. For a changing list, use the identity of the entity so that reordering keeps the intended object.
- Decide with the state and move with `Node.between`. Snap across teleports. Do not keep a previous value yourself: `Node.between` already starts from what the last tick showed, also after a rollback.
- For picking, ask `Browser.pointer` in a handler and then the camera: `camera.screenToWorld(at)` in the plane, and `camera.ray(at)` for a raycast in space. Both answer for the picture the player saw. Send the point of the world to the game. Never write the math of a camera yourself.
- To leave out what is not in sight, use `camera.visible` in the plane and `camera.frustum` in space. Use `arcadekit/quality` to scale the resolution.
- Play the clips of a sprite sheet with `Animation.add("Body", Bird)` from `arcadekit/animation`, where `Bird` comes from `Animation.sprites`. Put it in the game when the rules listen to `body.markers` or `body.ended`, or on the page when it is only seen. Draw `body.pose` with `Draw2D.AnimatedSprite`. Do not count frames yourself. Read [Clips and animation](https://arcadekit.dev/guides/animation/).
- Use `Tween.make` and `Timeline.make` from `arcadekit/timeline` in a node for values that move over time. They are smooth between ticks without `Node.between`. Use `arcadekit/particles` for bounded effects with their own randomness.
- To animate a glTF model in Three, play an `Animation.model` in the game and pass `clips: Node.between(hiker.legs, Animation.mix)` to `Draw3D.Model`. A list of your own works too, each clip with a `time` that comes from the state of the game. Do not run an `AnimationMixer` of your own. Read [Animate a model](https://arcadekit.dev/guides/renderers/#animate-a-model).
- To turn a head to a target, hold something or pose a whole character from code, give `Draw3D.Model` the `joints` of `Three.joints(model, clips)` in place of `model` and `clips`. Read a joint with `at`, move some with `put` and `turn`, and fade with `Three.mixJoints`. Do not turn bones in `beforeRender`. Read [Pose the joints of a model](https://arcadekit.dev/guides/renderers/#pose-the-joints-of-a-model).
- Show the goal, the available controls and the outcome of the last interaction. `arcadekit/accessibility` supports preferences, localized messages and captions. Provide feedback beyond color and sound.

Read [Sprites](https://arcadekit.dev/guides/sprites/), [Cameras](https://arcadekit.dev/guides/camera/) and [Accessibility](https://arcadekit.dev/guides/accessibility/).

## Own the mount for its entire lifetime

`Browser.run(view, element, options)` owns the page until it is interrupted or fails. It needs a scope, so wrap it in `Effect.scoped`. Give it an empty element once that element exists. Keep the fiber, observe its errors and interrupt it with `Fiber.interrupt` on disposal or hot reload. The [entry](./layout.md) does this.

For a page that is one game and nothing else, `Browser.game(RunGame, RunView, { size, props })` makes the root view. Write a node for the page once there is a menu or a pause.

`Browser.attach(view, element, options)` mounts the same page without a clock. Its handle has `tick` and `draw`, for a test or a host that keeps its own time. Nothing moves until you call them. Closing the scope unmounts the page.

Read [Run a game](https://arcadekit.dev/guides/game/).

## Load art and play sounds

Declare reusable `Asset` references from `arcadekit/assets` once. Load one in the node that draws it, as `const hull = yield* Node.load(Art.hull)`, and give `hull` to a `Draw2D.Image`. The shape is not drawn before it is loaded. The node holds the asset for as long as it lives. Provide `Asset.layer()` at the entry.

Sound is a part of the page, and never of the game. Import `Audio` from `arcadekit/audio`:

- **What happens** is a cue: `yield* Audio.cue(match.heard(Boosted), Sounds.boost, { bus: effects })` in the `make` of a node. Give it `match.heard(…)`, the `confirmed` of a signal of a followed node, or a press for what has to follow the finger. A function in place of the options says how each shot sounds from what was told.
- **What goes on** is a node: `yield* Audio.Sound.add("Music", { clip, loop: true, bus: music, fade: "1 second" })`. It is heard while its node is there, so give each mode its own track and they crossfade. Bind `gain`, `rate`, `lowpass` and `pan` to state for an engine or wind. A frozen match does not hold its sounds, so bind `playing` too.
- **Where it is**: `from: Audio.point2D()` or `Audio.point3D({ near, far })` lets a sound come from where its node is. The camera hears. Do not compute a pan or a distance yourself.
- **Buses** are constants, as `const music = Audio.bus("music", { gain: 0.8 })`, with `compressor`, `reverb` and `sends`. Change one with `Audio.mix(music, { lowpass: 500, fade: "250 millis" })` in the node that wants it, such as a pause menu. It is undone when that node goes. Mute everything with a mix of `Audio.master`.
- **Layers of adaptive music** go below a node that says `yield* Audio.inStep()`. They start on the same sample and stay there. Fade them with `gain`.
- **What goes by a sound**, such as a subtitle, a mouth or the notes of a rhythm game, asks `song.position()` of `const song = yield* Audio.Sound.add(…)`. It is the second of the clip that the player hears. Judge a press with `song.position(ago)`, and do not subtract `ago` yourself. A match cannot ask, so send it what was heard in a message.
- **Audio nodes of the game**, such as a synthesiser or a voice chat, go to `yield* input(bus)` of `yield* WebAudio.Device`, and never to `context.destination`. Keep them in a service with a silent stand-in, because `Audio.silent` has no `WebAudio.Device`. Its `heard(ago)` is the second of `context` that the player hears. Play a clip with `Audio.cue` or `Audio.Sound` instead.

Provide `Layer.provide(WebAudio.layer(), Asset.layer())` at the entry, or `Layer.provideMerge` when nodes load art too. The layer unlocks the device with the first gesture and stands still while the page is hidden, so write no code for that. In a headless test provide `Audio.silent({ trace })`, whose `Start` events say what was heard.

Read [Load assets](https://arcadekit.dev/guides/assets/) and [Play sounds](https://arcadekit.dev/guides/audio/).
