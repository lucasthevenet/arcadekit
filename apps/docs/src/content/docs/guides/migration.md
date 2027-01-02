---
title: "Upgrade from alpha 2"
topics: [core, browser, server]
---

In this release a game is a tree of **nodes**. Nodes replace scenes, and every game needs edits.

Saves, recordings and network packets from earlier versions are refused, so finish running matches and drop old recordings before you deploy. Checkpoints use format 10, recordings use format 15 and peers speak wire version 25.

The "before" columns hold names from `1.0.0-alpha.2` and from the snapshots of the main branch that came after it. Skip the rows you never used.

The math, navigation, particle, inventory, dialogue, quest, progression and turn modules keep their data and functions. Only the place where you keep such a value changed, from the model of a scene to the state of a node. Statecharts, timelines, tweens and abilities are [now part of a node](#modes-timelines-and-abilities), and so are [behavior trees](#behavior-trees). A spatial index [takes any list](#spatial-indexes), and `Transform2D` and `Transform3D` are [in `arcadekit/ecs`](#transforms-of-entities). The animation module changed too, and has [a node that plays clips](#animation). A camera is [a node that does everything](#cameras), and [sound is a part of the page](#sound).

## From scenes to nodes

A scene was three declarations: a contract, its logic and a view. It held one model for everything in it, and it talked to other scenes with messages.

A node is one class for one thing, such as a car, a turret or a menu. It has its own small states, adds its own children, and offers methods and signals to the nodes around it. In its handlers, `yield* Track` finds the track it is in. [Build bigger games with nodes](/guides/nodes/) teaches them from the start.

### One small game, before and after

This paddle moves up and down and turns when the player presses a button. The page around it has a pause. Before, with scenes:

```ts title="before.ts"
const Pad = Input.actions("Court", { Turn: Input.button([Input.key("Space"), Input.click()]) })
const Keys = Input.actions("Page", { Pause: Input.button([Input.key("KeyP")]) })

const Court = Scene.simulation({
  name: "Court", input: Pad, model: Schema.Struct({ y: Schema.Finite, speed: Schema.Finite })
})
const CourtLogic = Court.logic({
  init: () => ({ y: 90, speed: 120 }),
  on: { Turn: $ => $.evolve({ speed: speed => -speed }) },
  step: $ => $.evolve({ y: y => Math.max(20, Math.min(160, y + $.model.speed * $.dt)) })
})
const CourtView = Canvas.scene(CourtLogic).make({
  size: [320, 180],
  view: h => h.rect("paddle", { x: 12, y: h.lerp(m => m.y) - 20, width: 6, height: 40, fill: "teal" })
})

const Page = Scene.local({ name: "Page", input: Keys, model: Schema.Struct({ paused: Schema.Boolean }) })
const PageLogic = Page.logic({
  init: () => ({ paused: false }),
  on: { Pause: $ => $.evolve({ paused: paused => !paused }) },
  children: ({ model }) => ({ court: Session.local(CourtLogic, { frozen: model.paused }) })
})
const PageView = Browser.scene(PageLogic).make({
  view: (h, { paused }) => h.main(
    h.children.court(CourtView),
    h.button.on("click", Keys.Pause).children(paused ? "Go on" : "Pause")
  )
})
```

After, with nodes:

```ts title="after.ts"
import { Effect } from "effect"
import { Input, Node, Seat, Session } from "arcadekit"
import { Browser, Canvas, Draw2D } from "arcadekit/browser"

const Pad = Input.actions("Court", { Turn: Input.button() })
const Keys = Input.actions("Page", { Pause: Input.button() })

class Court extends Node.Service<Court>()("Court", {
  make: Effect.gen(function*() {
    const y = yield* Node.state(90), speed = yield* Node.state(120)
    yield* Node.connect(Input.pressed(Pad.Turn), () => speed.update(speed => -speed))
    yield* Node.process(Effect.gen(function*() {
      const step = (yield* speed.get) * (yield* Node.delta)
      yield* y.update(y => Math.max(20, Math.min(160, y + step)))
    }))
    return { y: y.get }
  })
}) {}
const CourtGame = Node.simulation(Court, { input: [Pad], players: 1 })
class CourtView extends Node.Service<CourtView>()("CourtView", {
  make: ({ y }: Node.Observed<typeof Court>) => Draw2D.Rect.add("Paddle", {
    x: 12, y: Effect.map(Node.between(y), y => y - 20), width: 6, height: 40, fill: "teal"
  })
}) {}

class Page extends Node.Service<Page>()("Page", {
  make: Effect.gen(function*() {
    const paused = yield* Node.state(false)
    yield* Node.connect(Seat.anyone.pressed(Keys.Pause), () => paused.update(paused => !paused))
    const match = yield* Session.add("Court", CourtGame, { frozen: paused.get })
    yield* Node.follow(Court, CourtView, { in: match })
    return { paused: paused.get }
  })
}) {}
const picture = Browser.surface(Page, { size: [320, 180] })
const PageView = Browser.node(Page, Effect.fn(function*(h, page) {
  return h.main(
    h.viewport(picture),
    h.button.on("click", Keys.Pause).children((yield* page.paused) ? "Go on" : "Pause")
  )
}))

// Which keys do what. The nodes above do not know it.
const controls = Input.layer(
  Input.bind(Pad, { Turn: [Input.key("Space"), Input.pointerDown()] }),
  Input.bind(Keys, { Pause: [Input.key("KeyP")] })
)

export const play = (element: Element) =>
  Browser.run(PageView, element).pipe(Effect.provide([Canvas.layer, controls]), Effect.scoped)
```

### Move one game

1. Take one scene and list the things in it that have a name: the car, the turret, the round. Each becomes a node with the part of the model and of the rules that is its own. Do not put the old model into one `Node.state` of one node.
2. Turn the root into a game with `Node.simulation`, and list the input it hears and the messages it announces there.
3. Replace messages between scenes with method calls and signals. Keep `Message` for what the page or a [policy](/guides/messages/#ask-a-service) has to hear.
4. Write the menus, the HUD and the pause as [nodes of the page](/guides/page/), and open the match there with `Session.add`.
5. Write a node that [draws](/guides/nodes/#draw-it) for each class of nodes, and let it follow them with `Node.follow`.
6. Move the tests to `story.read`.

### The rules of a game

| Scenes | Nodes |
| --- | --- |
| `Scene.define`, `Scene.simulation({ name, model })` and `.logic({ … })` | `class Car extends Node.Service<Car>()("Car", { make })`. The root of a game also goes into `Node.simulation(Race, { input, emits, accepts, shows })` |
| A contract in its own file, so that two scenes can know each other | `Node.Contract` and `Node.implement` |
| `model`, `$.model`, `$.set`, `$.evolve` | One `Node.state(initial)` for each value, with `get`, `set` and `update`. It takes a `schema` only for a value JSON does not hold |
| `init` | `make`, which declares the states, children and handlers |
| `step`, `$.dt` | `Node.process(effect)`, `Node.delta` |
| `$.tick` | `Node.tick` |
| `on: { Boost: $ => … }`, `$.player` | `Node.connect(Input.pressed(Pad.Boost), …)` in [the branch of a player](/guides/nodes/#give-each-player-a-branch), or `Player.anyone.pressed(Pad.Boost)`, whose value is `{ by }` |
| `$.input.Steer` | `yield* Input.read(Pad)` in `Node.process`, in the branch of a player |
| `$.seats` | `Player.all`, and `Player.of(id).read(Pad)` for each of them |
| `$.after(key, ticks, message)`, `$.every` | `Node.after`, `Node.every` and `Node.timer`, with a time such as `"250 millis"` |
| `$.random()` | `Random` of Effect |
| `children` that are always there, `Scene.child` | `yield* Turret.add("Turret", props)` in `make` |
| `children` that depend on the model, or a list with keys | `Node.group`, with `spawn` and `free` |
| `key: Player.Id` | `Player.each("Cars", Car)` |
| `uses`, `$.get(Track)`, `state.children.track` | `yield* Track` in a handler, for a node above. A child is what its `add` returned |
| `shares` | What `make` returns |
| `$.send(Track, new Hit())`, `accepts` | A method that the other node offers |
| `$.emit(new Finished())` to a scene around it | A `Node.signal()` in the node, and `Node.connect(child.finished, …)` in the node above |
| `$.emit(new Finished())` to the page or a policy, `emits`, `events` | `Node.announce(new Finished())`, listed in `emits` of `Node.simulation` |
| `accepts` for a `Message.authority` | `Node.connect(Node.told(Answer), …)`, listed in `accepts` of `Node.simulation` |
| `captures` | `yield* Input.capture([Pad.Boost])` in the branch of a player, `Player.anyone.capture("all")` for all of them, and `Seat.anyone.capture("all")` on a page |
| `world: World.define(…)` | `yield* World.add("Name", Plan, setup)`. A few things with names are better off as nodes |

### The page

| Scenes | Nodes |
| --- | --- |
| `Scene.local` | A node of the page. The root goes into `Browser.run(PageView, element, options)` |
| `children: () => ({ race: Session.local(RaceLogic, { … }) })` | `const match = yield* Session.add("Match", RaceGame, { … })` |
| `frozen` of a session | An option of `Session.add`, as an Effect that is read before every tick |
| `input` of a session | [`Input.map`](/guides/input/#turn-a-stick-by-the-camera) in the branch of a seat |
| A new `key`, to start a match over | Free the node that holds the match and spawn another. See [restart](/guides/page/#build-a-small-game) |
| `uses: [Race]`, `$.get(Race)`, `h.get(Race)` | `match.read(race => …)`, which gives an `Option` |
| `$.predicted.get(Race)`, `h.predicted.get(Race)`, and `$.get(Race)` in snapshots before those two | `match.predicted(race => …)` |
| `on: { Race: { Finished: … } }` | `Node.connect(match.heard(Finished), …)` |
| `$.checkpoint("race")` | `match.checkpoint` |
| `h.links.race` | `match.link` |
| `$.press(Pad.Boost)`, or `$.send(Race, new Boost())` to a match | `Input.press(Pad.Boost)` in [the branch of a seat](/guides/page/#give-each-person-a-part-of-the-page), or `Seat.of(seat).press(Pad.Boost)` |
| `$.run(effect)` | `Node.fork(effect)`. It is interrupted when its node ends |
| `$.watch(key, stream)`, `$.unwatch(key)`, `subscriptions` | `Node.fork(Stream.runForEach(stream, …))` in a node that lives as long as the stream should |
| `$.run(Command.latest(…)(request))` | [One node for each request](/guides/page/#decide-what-overlapping-requests-do) |
| `h.place(View)`, `h.local` | A node of the page. It draws itself, or shows HTML with `h.nodes(View)` |

### What is gone

| Gone | What to do instead |
| --- | --- |
| A handler that receives a message later in the same tick | A method runs at once, and a signal runs its handlers at once |
| `Scene.optional` | A session gives an `Option`. `Node.group` has `find` |
| `invariants` of a contract | `invariant` of [`Property.check`](/guides/advanced/#generate-and-replay-play) |
| `Story.scene`, `Story.stub` | [Wrap the node](/guides/nodes/#test-one-node-by-itself) in a root that implements what it asks for |
| `h.input`, `h.actions` in a view | Keep the value in a `Node.state` when the picture depends on it |
| `h.props`, `h.model` | What `make` returns, which a follower and an HTML view are given |
| A view inside a match that reads the page | A follower is a node of the page, so it can ask the [nodes above it](/guides/page/#draw-the-page-and-the-match-on-one-canvas) |
| `Command` and `Subscription` from `arcadekit/commands` | `Node.fork` in a node of the page, and [one node for each request](/guides/page/#decide-what-overlapping-requests-do) that may overlap. Without a page, use `FiberMap` from Effect, which interrupts the older fiber of a key |
| `Plugin` from `arcadekit/plugins` | A module that exports a node, with a [`Node.Contract`](/guides/nodes/#ask-for-a-node-above) for what it needs. Join the parts of an ECS world in `World.define`, and provide the layers where the program runs |
| `Session.at(state).model(Race)` | `session.confirmed.game.read(race => …)` |

## Input

| Before | Now |
| --- | --- |
| `Input.layout({ turn: Input.button() })` with `profiles` | `Input.actions("Court", { Turn: Input.button() })`, and [`Input.bind`](/guides/input/#say-which-keys-do-it) for the keys |
| `Action.make`, `Message.player("Play", { input: { card } })`, or `Message.make` for what a player asked | `class Play extends Message.player("Cards.Play", { card: Schema.String }) {}`, listed in `accepts` |
| `Play: Input.choice({ card })` in `Input.actions` | The same [`Message.player`](/guides/input/#send-what-carries-data). Keep the old ID as its tag, such as `"Cards.Play"`, and the recordings you have still play |
| `Input.choice` for what only the page hears | A method of the node, as in `h.button.on("click", hand.play(card))` |
| `Cards.Play({ card })` in a view | `new Play({ card })` |
| `Input.pressed`, `Player.of(id).pressed` and `Player.anyone.pressed` of a choice | `Node.told(Play)`, `Player.of(id).told(Play)` and `Player.anyone.told(Play)` |
| `Input.press` and `Seat.of(seat).press` of a choice | `Seat.tell(message)` and `Seat.of(seat).tell(message)` |
| `{ by, data }` of `Player.anyone.pressed` and `Seat.anyone.pressed` | `{ by }`. A press has no data |
| A choice in what `Input.drive` gives | `Player.drive`, which gives a list of messages |
| `Input.Choices`, `Input.DataOf`, `Input.Chosen`, `Input.Declared`, `Input.Captures` | Removed. A message class is the type of its data, and `Input.Act` is a button or a message |
| `Input.vector()` | [`Input.vector()`](/guides/input/#read-a-direction), with a list of sources for each axis in `Input.bind`: `Move: { x: [Input.keys("KeyA", "KeyD")], y: [Input.keys("KeyW", "KeyS")] }` |
| Two axes for a direction, and `Math.hypot` so that diagonals are no faster | The same `Input.vector()`. It is never longer than 1. The names change with it, `Walk.Move.x` for `Walk.MoveX`. A recording you have needs the game it was made with, and keys that a player saved for the old axes no longer count, so they start from your table again |
| `onPress`, `triggers` on a view | `Node.connect(Input.pressed(Pad.Turn), …)` in a game, `Seat.anyone.pressed` on a page |
| `Input.mouse()`, `Input.touch()` | `Input.pointerDown("Left", { device: "mouse" })`, `Input.pointerDown("Left", { device: "touch" })` |
| `Input.touchAxis(axis, zone)` for a stick on the screen | `h.hold` with a vector, as in [a stick on the screen](/guides/input/#put-a-stick-on-the-screen) |
| A click or a wheel turn anywhere in the mounted element | `Input.pointerDown()` and `Input.wheel()` hear the canvas alone. On a page without one, use `.on("click", …)` in a view. See [which clicks the game hears](/guides/input/#which-clicks-the-game-hears) |
| A zone over a button that the page draws | [`h.hold(action)`](/guides/input/#hold-an-action-with-an-element) on that element, or `hold` of `UI.Button` on a canvas |
| `pointerdown` and `pointerup` in a view that keep what is held in a node | `h.hold(action)` on the element |
| `Input.any(a, b)`, `Input.strongest(a, b)` | List both sources in the table |
| `Input.analog(source, options)` | `deadZone` and `curve` on `Input.padAxis` |
| `Input.touch(zone)`, `Input.touchAxis(axis, zone)` | [`h.hold(action)`](/guides/input/#hold-an-action-with-an-element) on the element that the player touches |
| `$.inputOf(id)`, `$.player.input` | `yield* Input.read(Pad)`, or `Player.of(id).read(Pad)`. A system lists its controls in `actions` and reads each player's from `seats`. |
| Profile selection and patches, `Input.Rebind` | `Input.bindings` in the branch of a seat. See [rebinding](/guides/input/#rebind-controls). |

Names of controls and their groups are written in PascalCase. Nothing enforces it. Stored bindings and recordings hold the old names, so they are lost when you rename a control.

## Views

| Before | Now |
| --- | --- |
| `BrowserHost.run(view, props, element)` | `Browser.run(view, element, { props })` |
| `BrowserHost.attach` | `Browser.attach`, whose handle also pauses and steps the clock |
| `Browser.scene(Logic).make({ view: (h, model) => … })` | `Browser.node(Car, (h, car) => …)`. A view that reads something is an Effect |
| `Canvas.scene(Logic).make({ size, view })`, and the same for Pixi and Three | A node that draws and follows the game, shown by a `Browser.surface` with the `size` |
| `h.children.race(Track)` | `h.session(match, TrackHud)` for HTML, `Node.follow(Track, TrackView, { in: match })` for what is drawn |
| `h.children.boats.each(Boat)` | `h.nodes(BoatRow)` for HTML, `Node.follow(Boat, BoatView)` for what is drawn |
| A child that Three.js drew over another one, with its own camera | A node with [`Draw3D.layer`](/guides/renderers/#put-a-hud-or-a-weapon-over-a-3d-world) |
| `h.viewport(Track)` inside HTML | `h.viewport(picture)`, with what `Browser.surface` returned |
| `h.lerp(m => m.x)` | `Node.between(car.x)`. What follows a node with a place moves with it |
| `h.confirmed.get(Flag)` | `Node.confirmed(flag.owner)` in a follower, `h.confirmed(flag => flag.owner)` in HTML |
| `h.viewport(Track, { input: false })` | `pointer-events: none` in CSS |

Canvas, Pixi and Three keep their drawing commands, in `Canvas.paint` and its siblings. They no longer take `profiles`. [Vgpu is gone](#from-vgpu-to-gpu).

The `open` of a custom renderer receives the size, and `present` gets one list of shapes in place of `batches`. Its device needs a `resize` only for a surface that [fills its element](/guides/renderers/#fill-the-window).

### From `Canvas.node` to nodes that draw

Snapshots of the main branch had views for canvases too: `Canvas.node`, `Pixi.node`, `Three.node` and the `node` of what `configure` returned. They are gone, and so is `Renderer.define`. `Browser.node`, the view in HTML, stays. The `CourtView` above was this:

```ts title="before.ts"
const CourtView = Canvas.node(Court, { size: [320, 180] }, h =>
  h.rect("paddle", { x: 12, y: h.lerp(court => court.y) - 20, width: 6, height: 40, fill: "teal" }))
```

1. Make each view a class of nodes. Its `make` gets the game node, which the view got as its second argument.
2. Turn each shape into a node of `Draw2D` or `Draw3D`. Keep a long list of shapes as it is, in a [`Canvas.paint`](/guides/renderers/#draw-by-hand).
3. Follow the root of the match in the node of the page that holds it, and the nodes below in the follower of the one above.
4. Move `size` to a `Browser.surface` of that page node, and show it where the view was. Provide the layer around `Browser.run`.

| In a view | In a node that draws |
| --- | --- |
| `h.nodes(CarView)` | `yield* Node.follow(Car, CarView)`. The order of these lines is the order of drawing |
| `h.session(match, RaceView)` | `yield* Node.follow(Race, RaceView, { in: match })` |
| `h.lerp(car => car.speed)`, `h.between(car => car.angle, mix)` | `Node.between(car.speed)`, `Node.between(car.angle, mix)` |
| `h.pose`, `h.poseOf(ref)` | `Node2D.pose`, `Node2D.poseOf(ref)`, and the same of `Node3D` |
| `assets: { car: Art.car }` and `h.assets.car` | [`yield* Node.load(Art.car)`](/guides/assets/#load-what-a-node-draws) |
| `h.confirmed(flag => flag.owner)` | `Node.confirmed(flag.owner)` |
| `h.size`, `h.cost`, `h.gpuCost` | `Browser.screen`. A paint has `h.size` too |
| `h.tick`, `h.seats` | `tick: Node.tick` in what the game node returns, `match.mine` |
| `h.camera(…)`, `h.layer(…)` | [`Draw2D.Camera`, `Draw3D.Camera`](#cameras) and `Draw3D.layer` |
| `size`, `label` and `crossfadeMs` of a view | Options of `Browser.surface` and `Browser.game` |
| `Pixi.configure({ … }).node` | `Effect.provide(Pixi.configure({ … }).layer)` |
| `Browser.game(RaceGame, RaceView)` | `Browser.game(RaceGame, RaceView, { size })` |
| `Renderer.define` | [A layer for `Draw2D.Renderer2D`](/guides/renderers/#draw-by-hand) |
| `Story.simulate(RaceGame)` and `story.paint(RaceView)` | `Story.run(picture)` and `story.paint(picture)`, with the layer |

The canvas is now inside a `<span data-arcadekit-surface>`, so CSS that gave `canvas` a size or a border belongs to `[data-arcadekit-surface]`.

### From Vgpu to Gpu

`@arcadekit/vgpu` is gone. [`@arcadekit/gpu`](/guides/gpu/) draws with WebGPU and needs no other library.

1. Run `pnpm add @arcadekit/gpu` and `pnpm remove @arcadekit/vgpu vgpu @vgpu/wgsl`.
2. Provide `Gpu.layer` in place of `Vgpu.layer`. The nodes of `Draw2D` stay as they are.
3. Replace what you drew by hand.

| `Vgpu` | `Gpu` |
| --- | --- |
| `Vgpu.configure({ background, pixelRatio, resolution })` | `Gpu.configure` with the same names |
| `alphaMode: "premultiplied"` without a `background` | `background: "transparent"` |
| `antialias` | Nothing. The edges of shapes are always smooth |
| `h.rect`, `h.circle`, `h.sprite` and `h.batch` | Nodes of `Draw2D`, or [a `paint` of your own](/guides/renderers/#draw-by-hand) with `h.quads` for a batch |
| `h.effect` | [`Gpu.paint`](/guides/gpu/#soften-blur-and-remember) in a picture |
| `h.draw` | [`Gpu.thing`](/guides/gpu/#a-whole-first-game) in a picture |
| A compute pass that fills a buffer to draw from | [`Gpu.rows`](/guides/gpu/#make-rows-on-the-graphics-card) |
| `h.frame`, `Vgpu.resource` and `beforeRender` | No replacement. `Gpu` makes all passes itself |
| `format` and `colorSpace` | No replacement |

`Gpu` needs the WebGPU feature `indirect-first-instance`, which `Vgpu` did not. Without it, starting the page fails with a `Renderer.Unavailable`.

### Cameras

`arcadekit/camera` is gone, with `Camera2D`, `Camera3D` and `Viewport`. `Draw2D.Camera` and `Draw3D.Camera` do all of it themselves. [Cameras](/guides/camera/) shows how. An eye that followed a rover by hand was this:

```ts title="before.ts"
class Eye extends Node.Service<Eye>()("Eye", {
  make: Effect.fn(function*({ follows }: { readonly follows: Node.Reading<Vec2.Vec2> }) {
    const view = yield* Node.state(Vec2.make(100, 240))
    yield* Node.process(Effect.gen(function*() {
      const camera = Camera2D.make({ viewport: Viewport.make(960, 480), center: yield* view.get, bounds: park })
      yield* view.set(Camera2D.follow(camera, yield* follows, { speed: 5, dt: yield* Node.delta }).center)
    }))
    yield* Node2D.bind(Node.between(view.get, Vec2.lerp))
    yield* Draw2D.Camera.add("Camera", { zoom: 1 })
  })
}) {}
```

It is this now. A camera in the node that draws the rover follows it too, and needs no `Eye`:

```ts title="after.ts"
class Eye extends Node.Service<Eye>()("Eye", {
  make: Effect.fn(function*({ follows }: { readonly follows: Node.Reading<Vec2.Vec2> }) {
    yield* Node2D.bind(Node.between(follows, Vec2.lerp))
    yield* Draw2D.Camera.add("Camera", { limits: park, smoothing: "200 millis" })
  })
}) {}
```

| Before | Now |
| --- | --- |
| `Camera2D.make({ viewport, center, zoom, rotation, bounds })` | A `Draw2D.Camera` with `zoom` and `limits`. `center` is the place of its node, and `turns: true` takes its angle |
| `Camera2D.follow(…, { speed: 5 })` | `smoothing: "200 millis"`, which is 1 divided by the speed |
| `Camera2D.follow(…, { deadZone })` | `drag`, as a part of the way from the middle to the edge. 24 of 240 units is `0.1` |
| `Camera2D.minimap(world, viewport)` | `{ limits: world, zoom: "fit" }` |
| `Camera2D.shake(ticks, …)` added to the center | The `offset` of the camera. [Shake the camera](/guides/camera/#shake-the-camera) shows how |
| `camera.visible`, `worldToScreen`, `screenToWorld` | The same on the node, as Effects: `yield* camera.visible` |
| `Camera3D.make({ eye, target, … })` | A `Draw3D.Camera` in a node with a `Node3D.place`, and `lookAt` |
| `camera.ray(point)` | `yield* camera.ray(point)`, with `origin` and `direction` |
| `camera.screenToWorld(point, depth)` of a `Camera3D` | The same, with how far in front of the camera in place of a depth from 0 to 1 |
| `camera.matrix` of a `Camera3D` | `Mat4.multiply(Mat4.perspective(fov, aspect, near, far), Mat4.lookAt(eye, target))` |
| `Viewport.split(surface, 2, 1, 6)` | [`Draw2D.viewport({ x, y, width, height })`](/guides/camera/#split-the-screen) in the node of each part |
| `Viewport.pointer(surface, rect, event)`, `Viewport.contains` | `Browser.pointer`, which is nothing outside of the picture |
| `Viewport.fit` | `zoom: "fit"` |
| `h.camera(…)` in a paint, `Canvas.withCamera` | A `Draw2D.Camera` beside the paint. It looks at what the paint draws too |
| `Visibility.visible(camera, items, boxOf)` | `items.filter(item => Bounds2.intersects(visible, boxOf(item)))` |
| `Visibility.frustum(camera)` | `yield* camera.frustum`, with `sphere` and `box` |

Until another one is made current, the first camera of a picture is current, as before.

### Animation

A node plays the clips now, so the state, the step and the signals for markers need no code of yours. [Clips and animation](/guides/animation/) shows how. `Animation.sheet` is the same.

| Before | After |
| --- | --- |
| `Animation.define({ name, sheet, initial, clips })` | `Animation.sprites({ sheet, initial, clips })`. The sheet is required, and there is no `name`. |
| `clips` with `on: { Jump: { to: "Fly", blend: 3 } }` and `Bird.send(state, "Jump")` | `body.play("Fly")` in the handler, with `blend: 3` on `Fly`. Ask `body.clip` first where only some clips let it. |
| `next: { to: "Idle", blend: 2 }` | `next: "Idle"`, with `blend: 2` on `Idle`. A blend belongs to the clip that comes in. |
| `markers: [{ tick: 6, name: "Peak" }]` | `markers: { Peak: 6 }`, or `{ Step: [15, 45] }` |
| The state in `Node.state`, `Bird.step` in `Node.process` and a signal for each marker | `const body = yield* Animation.add("Body", Bird)`, `body.markers.Peak` and `body.ended` |
| `Bird.sample(state, alpha)` and an `h.sprite` for each layer | `Draw2D.AnimatedSprite` with `pose: body.pose` |
| `Bird.initial()`, `state.clip` | `Bird.initial`, `state[0].clip` |
| `Bird.sample(state)`, layers with `clip` | `Bird.pose(state)`, layers with `name`, the newest first |
| `completed` of a step | `ended`. The last tick of a clip that starts over is a marker. |
| `Bird.finished(state)` | The signal `body.ended` |
| `Bird.signal`, `Bird.marker` | `Bird.clip`, `Bird.marker` |

The clip that fades out moves on, where it stood still before.

### Sound

A node says what is heard, so nothing holds a voice, a controller or the mixer any more. [Play sounds](/guides/audio/) shows how. A race that played music and a sound for a boost did this:

```ts title="before.ts"
class Practice extends Node.Service<Practice>()("Practice", {
  make: Effect.gen(function*() {
    const race = yield* Session.add("Race", RaceGame)
    yield* Node.connect(race.heard(Boosted), () => Node.fork(Audio.cue(boost, { bus: "effects" })))
  })
}) {}

const play = Effect.gen(function*() {
  const music = yield* Audio.music
  const ready = yield* WebAudio.unlockOn(document)
  yield* WebAudio.pauseWhileHidden(document)
  yield* Effect.forkScoped(Effect.andThen(ready, music.transition(drive, { fadeMs: 1000 })))
  return yield* Browser.run(PracticeView, element)
}).pipe(Effect.scoped, Effect.provide([Asset.layer(), WebAudio.layer({ buses: { music: { gain: 0.6 } } })]))
```

It does this now:

```ts title="after.ts"
const music = Audio.bus("music", { gain: 0.6 }), effects = Audio.bus("effects")

class Practice extends Node.Service<Practice>()("Practice", {
  make: Effect.gen(function*() {
    const race = yield* Session.add("Race", RaceGame)
    yield* Audio.Sound.add("Music", { clip: drive, loop: true, bus: music, fade: "1 second" })
    yield* Audio.cue(race.heard(Boosted), boost, { bus: effects })
  })
}) {}

const play = Browser.run(PracticeView, element).pipe(
  Effect.scoped, Effect.provide(Layer.provide(WebAudio.layer(), Asset.layer()))
)
```

| Before | Now |
| --- | --- |
| `Node.connect(signal, () => Node.fork(Audio.cue(clip, options)))` | `Audio.cue(signal, clip, options)` in `make` |
| `onError` of `Audio.cue` | `Audio.prepare`, which fails. A sound that cannot be loaded is reported in the log once |
| `Audio.play(clip, { loop: true, gain: 0.5 })` | `Audio.Sound.add(name, { clip, loop: true, gain: 0.5 })` |
| `Audio.stream(url, { bus: "music" })` | `Audio.Sound.add(name, { clip: Audio.stream(url), bus: music })` |
| `voice.fade(gain, ms)`, `voice.rate`, `voice.lowpass`, `voice.pan` | Bind `gain`, `rate`, `lowpass` and `pan`. `fade` says how long a new `gain` takes |
| `voice.spatial({ x, y, z })`, the option `position`, `Audio.listener` | `from: Audio.point2D()` or `Audio.point3D()`. The camera hears, or [another node](/guides/audio/#give-a-sound-a-place) |
| `voice.stop` | The node goes, or `playing` is false |
| `voice.awaitEnd` | The signal `ended` of a `Sound`, without a reason |
| `Audio.music` with `transition` and `stop`, `fadeMs` | A `Sound` with a `fade` [in each mode](/guides/audio/#play-what-goes-on) |
| `Audio.playTogether(parts)` | [`Audio.inStep()`](/guides/audio/#keep-layers-in-step) and a `Sound` for each part. A layer that cannot be loaded or has no voice does not hold up the others |
| `bus: "effects"`, and the bus `"effects"` of a sound without one | A constant, `const effects = Audio.bus("effects", settings)`. A sound without a bus is on `Audio.master` |
| `Audio.bus(name)` with `gain`, `fade`, `lowpass` and `send` | [`Audio.mix(music, { gain, lowpass, sends, fade })`](/guides/audio/#change-a-bus-for-a-while) in the node that wants it |
| `Audio.bus(name).mute(true)` | `Audio.mix(music, { gain: 0 })` |
| `Audio.bus(name).prepare` | Nothing. The impulse loads with the first node on the bus |
| `Audio.snapshot({ music: 0.4, effects: 1 }, 250)` | An `Audio.mix` for each bus |
| `Audio.duck("music", 0.25, 100)` | `Audio.mix(music, { gain: 0.25, fade: 100 })`. Two of them multiply, where the strongest one won |
| `Audio.prepare(clip)` | `Audio.prepare(...clips)` |
| `Audio.unlock`, `WebAudio.unlockOn(target)` | `WebAudio.layer()` does it, or `WebAudio.layer({ unlockOn: element })` |
| `Audio.suspend`, `WebAudio.pauseWhileHidden(document)` | `WebAudio.layer()` does it. For silence, `Audio.mix(Audio.master, { gain: 0 })` |
| `buses` of `WebAudio.layer` and `Audio.silent` | The constants. For `master`, `WebAudio.layer({ compressor })` and `Audio.mix(Audio.master, …)` |
| `sends: { hall: 0.3 }`, `attackMs`, `releaseMs` | `sends: [{ to: hall, gain: 0.3 }]`, `attack`, `release` |
| `lowpass: 20000` for an open filter | Leave it out, or bind `undefined` in a mix |
| `Audio.silent({ suspended, durationMs })` | `Audio.silent({ state, length })`. Its time is that of the ticks |
| `Play`, `Release`, `Fade`, `Filter`, `Pan`, `Position` in a trace | [`Start`, `Stop`, `End`, `Gain`, `Rate` and `Look`](/guides/audio/#test-what-is-heard) |
| `Effects`, `Lowpass`, `Send` and `Impulse` in a trace | `Bus`, with everything that a node asked of it |
| `maxPending`, `pending` of `Audio.stats` | Removed. A cue loads its clips with its node, and not with each shot |
| `state` of `Audio.stats` with `"suspended"` and `"interrupted"` | `"locked"` and `"hidden"` |
| `muted` of a bus in `Audio.stats` | A `gain` of 0 |
| `AudioError` with `"suspended"`, `"closed"`, `"limit"`, `"play"` and `"device"` | `"unavailable"` and `"decode"` are left. The others are no failures any more |
| `Audio.make`, `Audio.makeSilent`, `WebAudio.make` and a `Driver` of your own | Removed. `WebAudio.layer` and `Audio.silent` are the devices |

## Sessions and tests

| Before | Now |
| --- | --- |
| `Session.open(logic, props)`, `Game.open` | `yield* Session.run(RaceGame, { props })` |
| `Session.restore(logic, checkpoint)`, `Game.restore` | `yield* Session.run(RaceGame, { resume: checkpoint })` |
| `session.step(frame)` | `session.tick({ [player]: frame })` |
| `session.model(Race)` | `session.read(race => …)` |
| `session.send(player, Race, new Boost())`, `session.player.send` | `session.press(player, Pad.Boost)`, and `session.submit(message)` for a `Message.authority`. There is no receipt |
| `scene.initial()`, `scene.step(state)` | `const story = yield* Story.simulate(RaceGame)` and `story.tick()` |
| `story.model(Race)` | `story.read(race => …)`, and `story.look(Race, race => …)` in `Story.run` |
| `story.submit(player, …)`, `story.events` | `story.raise(player, Pad.Boost)`, `story.emitted` |
| `body` of an entry in `story.emitted` | `message` |
| `Replay.record`, `Replay.branch` | `record: true` on `Session.run`, then `Replay.run` with `at` and `seek` |
| `Scene.withPolicy`, `Game.withPolicy` | `policies` on `Browser.run`, `Session.run` or `Room.open` |
| `Policy.onConfirmed(Race, Finished).make(({ message, key }) => …)` | `Policy.onConfirmed(RaceGame, Finished, ({ message }) => …)`. There is no `key` |
| `post` of `Property`, later `choice` and `maxChoices` | `message` and `maxMessages`. `told` of a `Property.Turn` holds messages |
| `story.press` with a choice, on a game or a page | `story.tell(player, new Play({ card }))` |

The inspector, the profiler and the collision lines are in a package of their own. Install `@arcadekit/devtools` in the version of your `arcadekit`.

| Before | Now |
| --- | --- |
| `import { Collisions, Profiler } from "arcadekit/inspector"` | `import { Collisions, Profiler } from "@arcadekit/devtools"` |
| `Inspector.mount(handle, options)` | `Effect.provide(DevTools.layer(options))` around `Browser.run`. See [the inspector](/guides/inspector/) |

`Session.run` and `Story.simulate` are Effects, for every game and not only for one with physics. Write `yield*` before the call inside an `Effect.gen`. `story.tick()` is a plain call and `session.tick()` is an Effect.

- Turn a plain `it("...", () => { ... })` into `it.effect("...", () => Effect.gen(function*() { ... }))` from `@effect/vitest`.
- In a script with no Effect program, use `Effect.runSync(Story.simulate(RaceGame))`.
- `Session.run` fails with `Session.InvalidCheckpoint` when it cannot open `resume` or `checkpoint`. It used to throw.

[Save and resume](/guides/save/) shows the whole round trip of a checkpoint on a page.

## Physics

A node is a physics body when it calls `Body2D.make` or `Body3D.make`. The core describes the physics, and the solver is a layer that the program provides once. It is Jolt, in 2D and in 3D.

```ts
import { Effect } from "effect"
import { Node, Session } from "arcadekit"
import { Body, Body2D, Shape } from "arcadekit/physics/2d"
import { Jolt2D } from "@arcadekit/jolt/2d"

// Was: const physics = yield* Rapier2D.make({ substeps: 2 }), with the scene and its world built after it
class Ball extends Node.Service<Ball>()("Ball", {
  make: Effect.gen(function*() {
    yield* Body2D.setup({ gravity: { x: 0, y: -9.81 }, substeps: 2 })
    const body = yield* Body2D.make(Body.dynamic({ shape: Shape.circle(0.25) }), { x: 0, y: 3 })
    return { pose: body.pose.get }
  })
}) {}

export const fall = Effect.gen(function*() {
  const session = yield* Session.run(Node.simulation(Ball))
  yield* session.tick()
  return session.read(ball => ball.pose)
}).pipe(Effect.provide(Jolt2D.layer))
```

For a crowd of equal bodies, keep the [ECS world](/guides/physics2d/#hundreds-of-bodies):

1. Replace each `Rapier2D.make(options)`, `Rapier2D.define(options)` and `yield* Physics2D.Engine` with `Physics2D.define(options)`, and pass it to `World.define`.
2. Add the world to a node with `World.add`. Move the node and its views to the top of the module.
3. Provide `Jolt2D.layer` where the program runs. It takes no options.
4. Rename `"Rapier2D"` to `"Physics2D"` in the `before` and `after` of your systems.

The same steps apply to 3D, with `Jolt3D.layer` from `@arcadekit/jolt/3d`. Move from Rapier says what else changes [in 2D](/guides/physics2d/#move-from-rapier) and [in 3D](/guides/physics3d/#move-from-rapier). These names changed as well.

| Before | Now |
| --- | --- |
| `Physics2D.Integration` | `Physics2D.Definition` |
| `Physics.withContacts`, `Physics.withDiagnostics` | Removed. The core adds contacts and diagnostics to every solver. |
| A solver of your own as a set of systems | A layer that provides [`Physics2D.Engine`](/guides/physics2d/#write-a-solver) |
| `plan.capture(state)`, `plan.restore(json)`, `plan.digest(state)` | `session.checkpoint()`, and `resume` of `Session.run` and `Session.here`. |
| `Plugin.contract(plan, state)` | `story.checkpoint()` and `story.restore(checkpoint)` in a test. |
| `messages` on an ECS system | `sends` |
| `events` on an ECS system | `sends` too. The node passes them on with `Node.connect(world.heard(Finished), Node.announce)` |

## Modes, timelines and abilities

These three were values that you kept in a model and stepped on each tick. A node now makes them in `make`. It saves them, moves them on and rolls them back by itself, so the cursor in a `Node.state`, its `schema` and the call to `step` are gone.

### Statecharts

`Statechart` is gone from `arcadekit/ai`. Use [`Mode.make`](/guides/modes/) from `arcadekit`.

| Before | Now |
| --- | --- |
| `Statechart.make({ states, initial })` | `Mode.make<{ Calm: void; Chase: { readonly speed: number } }>()("Mood", "Calm", mood => ({ Calm: …, Chase: … }))` |
| `on: { Seen: "Chase" }`, `accepts` | `Node.connect(…, () => mood.go("Chase", { speed: 3 }))` in the mode that reacts to it |
| `{ target, when }` | An `if` in the handler |
| `after: { ticks: 60, target: "Calm" }` | `Node.after("1 second", mood.go("Calm"))` in the mode |
| `parent` | `Mode.make` in the body of the outer mode |
| `Chart.send`, `Chart.step`, `Chart.schema` | Nothing. The node does it |
| `state.value`, `Chart.matches(state, "Calm")` | `mood.now` |
| `exited`, `entered` | `mood.changed`, and `Mode.enter` in the mode |

Each `Mode.make` has a `now` of its own. So ask the outer one whether the sky is wet and the inner one whether it is rain or drizzle.

### Timelines and tweens

See [tweens and timelines](/guides/timeline/). Times are durations such as `"400 millis"`, not ticks.

| Before | Now |
| --- | --- |
| `Timeline.define({ initial, timeline })` | `yield* Timeline.make({ from, play })` |
| `Tween.to("x", 0, 24, "outCubic")` | `Timeline.to("x", 0, "400 millis", "outCubic")` |
| `Timeline.cue("Ready", { onSkip: true })` | `Timeline.call(ready.emit(), { onSkip: true })`, with what the cue was for |
| `Entrance.advance(state)` | Nothing. Give `autoplay: true`, or call `entrance.play` |
| `Entrance.sample(state, alpha).x` | `entrance.values.x`, which is smooth on a page by itself |
| `pause`, `resume`, `seek`, `skip` | The same on what `make` returned, without a state |
| `cancel` | `entrance.pause`, or let the node or its mode end |
| `completed` | `entrance.finished` |
| A timeline that is built again to send a value elsewhere | [`Tween.make`](/guides/timeline/#send-a-value-somewhere) |

`Tween.sample` and `Tween.curves` are as they were.

### Abilities

See [abilities](/guides/abilities/).

| Before | Now |
| --- | --- |
| `Ability.define({ resources, groups, abilities })` | `yield* Ability.make<{ Boost: void; Land: { readonly pad: number } }>()("Flight", { pools, groups }, flight => ({ Boost: …, Land: … }))` |
| `resources: { energy: 8 }` | `pools: { energy: { max: 8 } }` |
| `target: Schema.Struct({ pad })` | The data of the ability in the type |
| `windup`, `channel`, `recovery` | `cast`, a timeline with `Timeline.wait` and `Timeline.repeat` |
| A `pulse` that the node applies | `Timeline.call(…)` in the cast |
| `charges: { max: 2, recharge: 90 }` | `charges: { max: 2, every: "1500 millis" }` |
| `Flight.cast(state, request)`, a `Result` | `flight.cast("Land", { pad: 7 })`, an Effect that fails with an `Ability.Refusal` |
| `Flight.step(state)` | Nothing. The node does it |
| `Flight.cancel(state)`, with `Idle` or `Uninterruptible` | `flight.cancel`, which says whether it stopped a cast |
| `Flight.status(state, "Boost")` | `flight.refusal("Boost")` and `flight.charges("Boost")` |
| `Flight.gain`, `Flight.grant` | `flight.pools.energy.add(2)`, `flight.grant("Boost")` |
| `Flight.request` in an `Input.choice` | An `Input.button` for each ability, or a `Message.player` with the target |
| `Flight.failure` in a message | `Ability.Refusal` |

## Spatial indexes

`Spatial2D` and `Spatial3D` index any list and give back its items. Nothing needs an entity reference any more.

| Before | Now |
| --- | --- |
| `Spatial2D.grid(entries, { cellSize })` | `Spatial2D.grid(items, item => item.bounds, { cellSize })` |
| `Spatial2D.bvh(entries)` | `Spatial2D.bvh(items, item => item.bounds)` |
| `{ entity: { index, generation: 1 }, bounds }` around a thing that is no entity | The thing itself |
| References from `overlap` | The items, in the order of the list |
| `hit.entity` | `hit.item`. For a list of `{ entity, bounds }`, `hit.item.entity` |
| `world.resolve(hit.entity)` | Put the live entity into the item. To keep it for later, store `Entity.ref(entity)` |
| `exclude: entity` | `where: item => item.entity !== entity` |
| Equal distances in the order of the entity index | In the order of the list. Rows of a world come in the order of the entity index |
| `Spatial2D.Entry` | Your own type |
| `Spatial2D.Hit`, `Spatial2D.Index`, `Spatial2D.Filter` | `Spatial2D.Hit<A>`, `Spatial2D.Index<A>`, `Spatial2D.Filter<A>`, for a list of `A` |

`Spatial3D` changed in the same way. An index no longer refuses a list with the same entity twice.

## Transforms of entities

`Transform2D` and `Transform3D` are components of an ECS world, so they are in `arcadekit/ecs`. Nothing else about them changed, and saves and recordings load as before.

| Before | Now |
| --- | --- |
| `import { Transform2D, Transform3D } from "arcadekit/spatial"` | `import { Transform2D, Transform3D } from "arcadekit/ecs"` |

## Angles of a rotation

`Quat.fromEuler({ x, y, z })` turned around x first, so a y of its own could not mean where something faces. Now it takes names, in the order that games use.

| Before | Now |
| --- | --- |
| `Quat.fromEuler({ x: 0, y: angle, z: 0 })`, with one angle | `Quat.fromEuler({ yaw: angle })`, or `pitch` for x and `roll` for z |
| `Quat.fromEuler({ x, y, z })`, with several | `Quat.fromAxisAngle` for each axis, and `Quat.multiply` in the order x, y, z |

## Levels

What a map has and its definition does not is an error of the import. `Level.add` turns the objects of a map into nodes, and `Level.world` streams a world in sections. `Partition` and `Region` are gone.

| Before | Now |
| --- | --- |
| `Level.define(objects)` for a map with tiles | `Level.define(objects, { tiles: ["Room/Walls"] })`, with every tile layer of the map |
| `Level.tileAt(plan, name, point)` with any string | A name from `tiles` |
| A loop over `plan.spawns` that adds nodes | `Level.add(plan, { Coin: (item, at) => Coin.add(item.id, { at }) })`, in `make` |
| `{ at: Level.position(item) }`, which has no rotation | The `at` that a handler of `Level.add` gets |
| An ID with a slash or a leading `#` | Another ID. Such a map no longer loads |
| `Level.Plan<T, "Encoded">` | `Level.Plan<T, string, "Encoded">` |
| `Partition.make([{ id, bounds, value }])`, `Partition.make3D` | `Level.world("Land", Cave, { mine: { bounds, map } })`, flat or with volumes |
| `Partition.interest(catalog, areas)` | `around` of `Land.stream`. For anything else, `Spatial2D.bvh(entries, entry => entry.bounds)` and its `overlap` |
| A state with `Region.schema`, and a `process` that calls `Region.activate`, adds and frees | `Land.stream("Sections", Section, { around })` |
| A message with `Region.changeSchema`, sent for a later tick | `emits: [Land.Wanted]` and `accepts: [Land.Arrived]` of the game. Nobody names a tick |
| `Region.diff` and `Region.load` in a policy or a page | `policies: [Land.load(Game)]` |
| `Region.UnknownRegion` | None. An ID that the world does not have does not compile |

Checkpoints and recordings of a game that used `Region` do not load any more, because its state and its messages have another form.

## Behavior trees

The tasks of a [behavior tree](/guides/ai/#choose-what-to-do-next) are Effects of the node that has it. So a tree needs no board and no input: it uses the state of the node, and asks the nodes above.

| Before | Now |
| --- | --- |
| `Behavior.tree({ name, board, input }, b => b.priority(…))` | `yield* Behavior.make(Behavior.priority(…))` in `make` |
| `board` | One `Node.state` for each value, or what the node has already, such as its place |
| `input` | `yield* Meadow` in a task, for a node above. A child is what its `add` returned |
| `$.running()`, `$.success()`, `$.failure()` | An Effect that gives `"Running"`, `"Success"` or `"Failure"`. Without an answer it succeeded |
| `$.elapsed`, in ticks | `Behavior.action(name, elapsed => …)`, in seconds |
| `b.wait("Gather", 60)` | `Behavior.wait("Gather", "1 second")` |
| `b.condition(name, test)` | `Behavior.condition(test)` |
| `b.invert(task)` | `Effect.map` in the test or the action |
| `Node.state(Bee.initial(board))` and `Bee.step(state, input)` | Nothing. The node does it |
| `state.active`, `state.elapsed` | `mind.active`, `mind.elapsed` |
| No call of `Bee.step`, to pause a tree | [`Node.timeScale`](/guides/time-scale/) of 0 on the node. A tree has the time of its node |
| A call of `Bee.step` on some ticks only, to let it think less often | `Behavior.make(tree, { turn })`. A wait still takes as long as it says |
| `interrupted` of a step | `Behavior.ensuring(task, effect)` |
| `Component.value("Brain", Bee.schema)` in an ECS world | A node for each agent, or a system that decides for all rows |

## Multiplayer

| Before | Now |
| --- | --- |
| `Multiplayer.rollback`, `Multiplayer.define`, `ServerHost.open` | [`Room.open(RaceGame, { name, fill })`](/guides/server/) |
| `ServerHost.start` | `Room.pace(room)` |
| `Seats.make`, `server.claim`, `member.serve` | `Room.greet(link)`, then `room.admit(caller, { key })` |
| `Rooms.open` of `arcadekit/rooms`, with its lobbies, teams and invitations | Removed. Keep the lobbies in your server, and [open a room](/guides/rooms/#start-the-match) for each match that starts. `SessionAuth` stays |
| `ClientHost` in a page, `arena.join(effect)` | `Session.add` with `at: Session.room(name)`, and a `Session.Transport` layer |
| `ClientHost` without a page | [`Story.run`](/guides/multiplayer/#try-a-match-over-a-slow-link), which runs a page without a browser |
| `prediction` and `lead` on a client host | [`match.progress`](/guides/multiplayer/#show-how-the-network-is-doing) on a page |
| `join` of `Session.Transport`, with `connection`, `member` and `signature` | `connect`, which gives the link and nothing else. The library writes the first messages |
| `scene` in what `Session.Transport` passes to `join` | `game` of the caller that `Room.greet` reads |
| A message of your own that says who joins | `pass` of `Session.room`, which the server reads as `caller.pass` |
| A seat that you keep for somebody who comes back | `grace` of `Room.open`, and the same `key` in `room.admit` |
| `signature` | `version` of `Node.simulation` |
| `Player.RosterChanged`, `Roster` | `Player.joined`, `Player.left` and `Player.all` |
| `(yield* Node.players).indexOf(player)` for a lane or a side | `slot` of `Player.Me` or [`Player.all`](/guides/multiplayer/#know-who-is-in-the-match), which stays when somebody else leaves |
| `SessionHost.host(Session.online(Race, { room, seats }), { match, signature, … })` | `Room.open(Race, { name, fill, … })` |
| `host.admit()`, then `seat.serve(link)`, and `host.link` | `Room.greet(link)`, then `room.admit(caller, { key, players })` |
| `host.advance(frames)`, with players that the host plays itself | `room.advance`, and [a bot of the game](/guides/multiplayer/#play-for-whoever-is-missing) |
| `when` of `host.admit` | `room.read`, and `caller.refuse("closed")` |
| `inputBudget` and `sendCapacity` of a host | Removed. A room has [limits](/guides/server/#bound-network-work) that no honest page reaches |
| `maxPrediction` of a page | `maxPrediction` of `Room.open`. The page learns it from the room |
| A `Node.group` that spawns on `Node.joined` and frees on `Node.left` | [`Player.each`](/guides/nodes/#give-each-player-a-branch) |
| A `player` prop that goes from node to node | `yield* Player.Me` |
| `Node.input(Pad, player)`, `Node.pressed(Pad.Fire, player)` and `Node.capture([Pad], player)` in a game | `Input.read(Pad)`, `Input.pressed(Pad.Fire)` and `Input.capture([Pad])` in the branch of the player |
| `Node.pressed(Pad.Fire)` in a game, with `{ player, data }` | `Player.anyone.pressed(Pad.Fire)`, with `{ by }`, or `Input.pressed` in a game with `players: 1` |
| `Node.joined` or `Node.players` on a page, to add a HUD for each player | `Seat.each("Huds", Hud, { in: match })`, or [`Seat.follow`](/guides/page/#give-each-person-a-part-of-the-page) |
| `Node.input(Pad, player)`, `Node.pressed(Pad.Menu, player)` and `Node.press(Pad.Boost, player)` on a page | `Input.read(Pad)`, `Input.pressed(Pad.Menu)` and `Input.press(Pad.Boost)` in the branch of a seat, or `Seat.of(seat)` |
| `Node.pressed(Pad.Menu)` on a page, with `{ player, data }` | `Seat.anyone.pressed(Pad.Menu)`, with `{ by }` |
| `Node.capture("all")` on a page | `Seat.anyone.capture("all")` |
| `Input.press()` and `Input.click()` as the source of a button | `Input.pointerDown()`. A binding that a player saved still works |
| `Input.read(frame, Pad.Steer)` and `Input.pressed(frame, Pad.Boost)` | Removed. `frame.actions[Pad.Steer.id]` is a number, or `{ held, pressed }` for a button, and absent when neutral |
| `Input.Bindings`, with a seat in every call | `Input.bindings` in the branch of a seat, or `Seat.of(seat).bindings` |
| `keys.reset` | `keys.reset()`, or `keys.reset(action)` for one action |
| `keys.listen(action)`, which replaced everything that drove the action | `keys.listen(slot)` with one of `keys.slots(action)`, which [exchanges one key](/guides/input/#rebind-controls). Given a button, `listen` adds a key |
| `button: 1` in `Input.press()` for the right button of a mouse, and 2 for the middle one | `Input.pointerDown("Right")` and `Input.pointerDown("Middle")`. `"Back"` and `"Forward"` are the ones at the side |
| Sources in `Input.axis([…])` and `Input.button([…])` | [`Input.bind(Pad, { Steer: […], Boost: […] })`](/guides/input/#say-which-keys-do-it), a table beside the page. A button without sources has the line `[]` |
| `actions` and `input` of `Browser.run`, `Browser.attach` and `Story.run` | `Effect.provide(Input.layer(PadKeys, MenuKeys))` around it. An action without a table does not compile |
| `seats: { 1: […] }` of an axis or a button, `seats: 2` and `pads` of `Browser.run` | [`Input.layerSeats([{ controls: [Letters], pad: 0 }, { controls: [Arrows], pad: 1 }])`](/guides/input/#several-players-on-one-machine) |
| `{ surface: true }` of `Input.click` and `Input.pointer` | Leave it out. A pointer is always on the canvas |
| `zone` of `Input.click` and `Input.pointer`, and the type `Input.Zone` | `h.hold(action)` or `hold` of a control, where a player sees something to touch. Elsewhere read the pointer over the whole canvas and compare in the node. A saved binding with a zone is left out |
| `hover: false` of `Input.pointer` | A button with `Input.pointerDown()`, which says whether the pointer is down |
| `Input.bind(Pad.Boost, …)` for one binding | `Input.bind(Pad, { … })` for the whole group |
| `keys.rebind(Pad.Boost, […])` | `keys.change(Pad.Boost, from, to)` for one key, and [`keys.use(Arrows)`](/guides/input/#offer-a-preset) for a preset |
| `keys.sources(Pad.Boost)` | `keys.slots(Pad.Boost)`, or `keys.label(Pad.Boost)` for its text |
| `Input.layerBindings({ key })` | `Input.layerStore({ key })`. It reads what a player has saved |
| `actions` of `Input.sampler` and `TestDevices.seats` | `controls: [PadKeys]` |
| `UI.Keys` in `input` | `UI.DefaultKeys` in `Input.layer` |
| `Focus.group(root, { columns })` of `arcadekit/accessibility`, with `move` and `gamepad` | [`UI.cursor(rows)`](/guides/ui/#build-a-menu) in a node of the page, and `h.item` in its view |
| `authority` on a host or a session | Removed. What the authority says belongs to no player. |
| `messages` in a frame | Removed. `room.tell(message)` in a room, and `session.submit(message)` in `Session.run` |
| `roster` and `authority` of a recording | `players`, a list of `{ at, players: [{ id, here }] }`, and `told` of a tick |
| `Session.add("Match", Session.local(Race, { seed, fill, resume, props }))` | `Session.add("Match", Race, { at: Session.here({ seed, fill, resume }), props })` |
| `Session.add("Match", Session.online(Race, { room, props }))` | `Session.add("Match", Race, { at: Session.room(room), props })` |
| `Session.add("Match", Session.replica(View, { room, lead }))` | `Replica.watch("Match", View, { at: Session.room(room), lead })` of `arcadekit/replication` |
| `shared`, `owner` and `entity` of `Replica.define` | [`nodes`](/guides/replication/#say-what-a-page-may-know), a list of contracts as `Node.Contract<Hand>()("Hand", { cards: Schema.Array(Schema.Int) })` |
| `Replica.project(rules, View, { shared, owner, entities, … })`, and `replication` of `ServerHost.open` | `Node.implement(Hand, { make })` for the rules of each contract, and `shows: View` of `Room.open` |
| `owner` of a projection | [`Replica.owner`](/guides/replication/#say-what-a-page-may-know) around the schema of a field that only its player may know. The page gets an `Option` |
| `interest` of a projection | [`Replica.visibleTo`](/guides/replication/#hide-a-whole-node) in `make`, with the same `Interest` tests. [`Replica.perViewer`](/guides/replication/#show-only-what-is-near) has what is the same for all nodes |
| `id` of an entity | Nothing. Each viewer has numbers of their own for the nodes they are shown |
| `maxEntities` | `maxNodes` |
| `Replica.player` and `Replica.spectator`, with `next`, `latest` and `sample` | `Replica.watch` in a node of the page, and `Node.follow` for each contract. `playing: Effect.succeed([])` watches |
| `messages` on `Replica.define`, and `input` for its choices | `accepts`, with each `Message.player` a player may send |
| `model`, `view` and `views` of a replicated match | `Node.follow(Hand, HandView, { in: match })` and `Seat.follow`, or `match.all(Hand)` for the plain data |
| `player` of a `Replica.View` as an id | `{ id, slot }` |
| `seats` in the third argument of `Session.add` | `playing`, which says which seats, at home and in a room |
| `match.seats` | `match.mine`, with the `id` and the `slot` of each player |
| `match.players` as a list of ids | A list of `{ id, slot, here }` |
| `input: Effect.map(yaw.get, yaw => Input.map(Pad, …))` in the options of `Session.add` | `yield* Input.map(Pad, …)` in the branch of a seat. Its function returns an Effect, so it can read the yaw itself |
| `status: "rejected"` of `match.link` | `"refused"`, with a `reason` that is one of a few words and a `detail` in a sentence |
| `status: "lost"` for a peer of another version | `"refused"`, with the reason `"version"` or `"game"` |
| `Session.run(Session.local(Race, { seats: 2 }), { policies, record })` | `Session.run(Race, { people: 2, policies, record })` |
| `WorkerHost` | A room in the worker. See [worker simulation](/guides/worker/). |

The imports `arcadekit/multiplayer` and `arcadekit/worker` are gone. `Select` and `Ui` of `arcadekit/ui` are gone too, and that import now has [`UI`](/guides/ui/).

`SessionHost` is gone, and so is every other way to run a match that several machines share. A room is on one side and a page is on the other. For a test, [hold both in one program](/guides/multiplayer/#try-a-match-over-a-slow-link).

## What has no replacement

- Interpolation settings of a replica. Use `Node.between` with a field of the contract.
- Chords, trigger thresholds and pointer deltas as sources. Read the sampled actions and combine them in a node.
- Rebinding an axis by listening for a key. A player exchanges [one end of it at a time](/guides/input/#rebind-controls), or takes [a preset](/guides/input/#offer-a-preset).
- Deadlines on a request. A press or a message that reaches the authority late happens in the next open tick.
- Drawing from a worker onto an `OffscreenCanvas`. The worker runs the match and the page draws it.
- A sound without a page. A page can be one node.
- One subtree that stops while its siblings go on. Freeze the whole match, or skip the work in `Node.process`.

## Names only alpha 2 had

| Alpha 2 | Now |
| --- | --- |
| `clock` on the scene | `clock` on `Browser.run`, or `dt` on `Session.run`. A room runs at the `rate` of its game |
| `Event.make("Finished", { ticks })` | `Message.make("Finished", { ticks })` |
| `Message.make("Slow", { input: { ticks } })` | `Message.make("Slow", { ticks })`, and `Message.authority` alike |
| `update`, or `decide` and `evolve`, on the logic | One handler of `Node.connect` changes the state and announces what happened |
| `Rejection` | Announce a message, or leave the state as it is |
| `Scene.child(Race, { onEmit })`, `Route.on` | `Node.connect` in the node that decides |
| `Scene.replace`, `Scene.push`, `Scene.pop`, `Scene.parallel` | `Node.group`, with `spawn` and `free` |
| `status: "paused"` on a child | `frozen` in `Session.add`. See [pausing](/guides/page/#pause-a-match) |
| `Scene.withPreparation` | A node of the page that loads with `Node.fork` and passes the result as `props`. See [loading](/guides/page/#use-a-service-and-wait-for-it) |
| `$.random.for(key)` | `Random` of Effect. Systems keep the keyed form |
| `Game`, `Roster` | `Node.simulation`, and the options of a session |
