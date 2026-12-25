# Browser input, drawing and cleanup

## Give each scene a view

`Canvas.scene(logic).make({ view })` draws a scene. The view receives `h` and the scene's `model`. It returns nodes and placed children in paint order. Return `null` or `false` for gaps. Keep views pure. A frame can be skipped or drawn twice, and a view also runs once per tick without drawing, to say which children it places. Put what must happen only when it is drawn, such as moving a film on, in a callback that draws: the one of `h.paint`, `h.frame` in vgpu, or `beforeRender` of another GPU renderer. `h.frame` also runs compute and offscreen passes, with buffers, targets and pipelines from `Vgpu.resource`.

| Helper | Use |
| --- | --- |
| `h.children.run(RunView)` | Draw a child the logic selected. It draws nothing while there is none, so the view needs no condition. |
| `h.children.boats.each(BoatView)` | Draw every child of a list, in tree order. `h.children.boats(BoatView, { key })` draws one of them. |
| `h.place(Hud, { key, props })` | Add a local scene that only this view needs, such as a HUD. It lives while the view keeps placing it. |
| `h.get(Other)`, `h.all(Other)` | Read what a scene in `uses` shares. In an online match a local scene reads what is confirmed, and a view inside the match reads what is predicted, like its `model`. |
| `h.predicted.get(Other)`, `h.confirmed.get(Other)`, `h.confirmed.model` | Read the other state: `predicted` in the view of a local scene, `confirmed` in a view inside the match. See [Multiplayer](./multiplayer.md). |
| `h.props`, `h.key`, `h.tick`, `h.world` | This scene's own data |
| `h.lerp(m => m.x)` | A value between the last two ticks, for smooth motion. Renderer views only |
| `h.lerp(Other, o => o.x)`, `h.lerp(Boat, key, b => b.x)` | The same for a scene in `uses`, over what it shares. `h.predicted.lerp(Other, …)` and `h.confirmed.lerp(…)` blend the other state. It is `undefined` where `get` is. |
| `h.between(m => m.facing, Quat.slerp)` | `h.lerp` for what is not one number. The last function gets the previous value, the value now and the share between them, and returns what to draw. `Scalar.lerpAngle`, `Vec2.lerp`, `Vec3.lerp` and `Quat.slerp` fit. For a list, match its things by id there. It takes a scene and a key in front like `h.lerp`. `h.predicted.between` and `h.confirmed.between` blend the other state. |
| `h.cost` | Milliseconds of processor time the previous draw of this surface took, for `Quality.adaptive`. It is 0 when the view runs without drawing, and the controller skips a 0. |
| `h.gpuCost` | Milliseconds the graphics card needed for a recent draw of this surface, in `Pixi`, `Three`, `Gpu` and `Vgpu`. It is `undefined` where it cannot be measured, so feed `quality.sample(Math.max(h.cost, h.gpuCost ?? 0))`. |
| `h.seats` | The players of this machine. Place one HUD for each. |
| `h.viewport(Board)` | Draw this scene with a renderer inside an HTML view |

The root view sets the logical `size`: a fixed one such as `[320, 180]`, or `"fill"` to follow the element, where `h.size` is its size now in CSS pixels and the buffer has the display's own pixels. The commit reads `[0, 0]` there before the canvas is on the page, and `Story.run` always does. Children draw in the same coordinates. Use `Browser.scene(logic)` for an HTML view, where `h.div` and the other elements come from Effect UI. A click does what the player could do with a key, so `.on("click", Boat.Lamp)` presses the lamp and `.on("click", Shop.Buy({ item }))` makes a choice. A function such as `({ value }) => Settings.Name({ name: value })` reads the element first. `Pixi`, `Three` and `Vgpu` from their own packages work the same way as `Canvas`. Handle `Renderer.Unavailable` when a GPU renderer may not start.

The lamp prompt uses [the decision's selector](./modeling.md) with the committed position. The next press is decided on `h.tick + 1`, so the prompt goes away one tick before the fog closes the course.

```ts
// src/web/CampaignScreen.ts
import { Canvas } from "arcadekit/browser"
import { CampaignLogic } from "../game/Campaign.ts"
import { beacons, fogTick, lampTarget } from "../run/Course.ts"
import { RunLogic } from "../run/Run.ts"
import { HarborView, PauseView, ResultsView } from "./panels.ts"

const RunView = Canvas.scene(RunLogic).make({
  view: (h, model) => {
    const { course } = h.props
    const target = h.tick + 1 < fogTick ? lampTarget(course, model) : undefined
    return [
      ...beacons[course].map((x, i) =>
        h.circle(`beacon-${i}`, { x, y: 80, radius: 4, fill: i < model.lit ? "#ffd166" : "#527692" })),
      h.circle("boat", { x: h.lerp(m => m.x), y: 110, radius: 6, fill: "#7cedcf" }),
      h.text("hint", { x: 16, y: 26, font: "16px sans-serif", fill: "#fff",
        value: !target ? "" : target.inReach ? "Light the beacon"
          : target.x > model.x ? "Steer right" : "Steer left" })
    ]
  }
})

export const CampaignScreen = Canvas.scene(CampaignLogic).make({
  size: [320, 180],
  view: h => [
    h.rect("sea", { x: 0, y: 0, width: h.size[0], height: h.size[1], fill: "#102a43" }),
    h.children.harbor(HarborView),
    h.children.run(RunView),
    h.children.pause(PauseView),
    h.children.results(ResultsView)
  ]
})
```

A child's view looks like any other. The harbor draws its ferries from their ECS world.

```ts
// src/web/panels.ts, continued
import { ferries, TrafficLogic } from "../harbor/Traffic.ts"

const TrafficView = Canvas.scene(TrafficLogic).make({
  view: h => h.world.rows(ferries).map((row, i) =>
    h.rect(`ferry-${i}`, { x: row.position.x, y: 120 + i * 4, width: 8, height: 2, fill: "#c1d6e8" }))
})
export const HarborView = Canvas.scene(HarborLogic).make({
  view: (h, model) => [
    h.children.traffic(TrafficView),
    h.text("course", { x: 16, y: 40, font: "16px sans-serif", fill: "#fff", value: `Enter to sail the ${model.course}` })
  ]
})
```

Read [Scenes and rendering](https://arcadekit.dev/guides/scene/) and [GPU renderers](https://arcadekit.dev/guides/renderers/).

## Bind devices to player intent

Bindings live on [the action](./building-blocks.md), so the rules and the view never name a key.

| Source | For |
| --- | --- |
| `Input.keys(negative, positive)`, `Input.key(code)` | Physical key codes, such as `KeyW` |
| `Input.padAxis(name)`, `Input.pad(name)` | A gamepad stick or button |
| `Input.pointer(axis, { zone })`, `Input.press({ zone })` | Mouse and touch on the surface |
| `Input.pointer(axis, { zone, hover: false })` | A stick on the screen. It stays at 0 until a press begins in the zone. |
| `Input.wheel(axis)` | The notches the mouse wheel turned since the last tick, from −1 to 1 |

The strongest source wins, so a keyboard and a pad can both be plugged in. Give a second local player their own keys with `{ seats: { 1: [...] } }`. Add `{ repeat: { delay, interval } }` to a button for menu movement. Pass `{ steps }` to an axis to round it, which keeps network frames small.

A wheel says how far it turned, and every other axis source says where it is. Add up a wheel axis in `step`: `zoom: zoom => zoom + $.input.Zoom`. An online session counts every notch once. In a frame built by hand, name the axis in `turned` as well as in `actions`: `{ actions: { [Lens.Zoom.id]: 1 }, turned: { [Lens.Zoom.id]: 0 }, groups: [], messages: [] }`.

When the camera turns, turn the stick before the session gets it. `Input.map(group, change)` returns new values for the axes of a group, and every session takes it as the live option `input`. Rotate with `Vec2.rotate` from `arcadekit/math`. If the rules need to know where the player looks, map the angle onto an axis without sources, `Look: Input.axis([])`, and rotate in `step`. Keep `Math.sin` and `Math.cos` out of a simulation, because browsers round them differently. Read [Turn a stick by the camera](https://arcadekit.dev/guides/input/#turn-a-stick-by-the-camera).

Pass every group to `Browser.run(view, element, { actions })`. Draw controls that show where to touch. Focus the game for keyboard input. Losing focus releases every control. Provide `Input.layerBindings` to let players rebind actions and keep their choices.

Read [Input and local players](https://arcadekit.dev/guides/input/).

## Draw a readable frame

- Give every node a stable ID unique among its siblings. For a changing list, use entity identity so that reordering keeps the intended object.
- Use `model` for decisions and `h.lerp` for display. Snap across teleports. Do not keep a previous model in a view: a view also runs without drawing, and `h.lerp` already starts from what the last tick showed, also after a rollback. A redraw must leave hits and score untouched.
- For picking, map the pointer through `Viewport.pointer` and the displayed `Camera2D` or `Camera3D` from `arcadekit/camera`. Use `arcadekit/quality` for resolution scaling and culling.
- Step gameplay markers from `arcadekit/animation` once per tick and sample poses for display. Use `arcadekit/timeline` for sequences and `arcadekit/particles` for bounded effects with their own randomness.
- To animate a glTF model in Three, pass `clips` to `h.model`, each with a `time` that comes from the model, or from `h.tick` and `h.alpha`. Do not run an `AnimationMixer` of your own. Read [Animate a model](https://arcadekit.dev/guides/renderers/#animate-a-model).
- Show the goal, the available controls and the outcome of the last interaction. `arcadekit/accessibility` supports focus, preferences, localized messages and captions. Provide feedback beyond color and sound.

Read [Sprites](https://arcadekit.dev/guides/sprites/), [Cameras](https://arcadekit.dev/guides/camera/), [HUDs](https://arcadekit.dev/guides/ui/) and [Accessibility](https://arcadekit.dev/guides/accessibility/).

## Own the mount for its entire lifetime

`Browser.run(view, element, options)` owns the game until it is interrupted or fails. It needs a scope, so wrap it in `Effect.scoped`. Give it an empty element once that element exists. Keep the fiber, observe its errors and interrupt it with `Fiber.interrupt` on disposal or hot reload. The [entry](./layout.md) does this.

For a page that is one simulation and nothing else, `Browser.game(RunView, { props })` makes the root view. Write a `Scene.local` root once there is a menu or a pause.

`Browser.attach(view, element, options)` mounts the same tree without a clock. Its handle has `tick` and `draw`, for a test or a host that keeps its own time. Nothing moves until you call them. Closing the scope unmounts the game.

Read [Run a game](https://arcadekit.dev/guides/game/).

## Load art and play sounds

Declare reusable `Asset` references from `arcadekit/assets` once. Apply `.withAssets(assets)` before `.make` on the view that uses them and read `h.assets` there. Define each view once at the top of a module so its leases survive redraws. Provide `Asset.layer()` at the entry.

Start a sound from the local scene that hears what happened, with `$.run(Audio.cue(clip))` from `arcadekit/audio`. Provide `WebAudio.layer()` from `arcadekit/browser` next to the asset layer and run `const ready = yield* WebAudio.unlockOn(document)` in the same scope for the first user gesture. `ready` is an effect that waits until the device is unlocked. To start music then, fork `Effect.andThen(ready, music.transition(url))` in that scope. In headless tests, provide `Audio.silent()`. A sound started in a view would play again on every redraw.

Start the layers of adaptive music with `Audio.playTogether([{ clip, bus: "music", loop: true }, ...])`, which starts all of them on the same sample or fails without starting any. Separate `Audio.play` calls can be a few milliseconds apart.

Move a sounding voice with `voice.fade(gain, ms)`, `voice.rate(value, ms)` for speed and pitch and `voice.lowpass(hertz, ms)` for a filter of its own, for example for an engine or wind. Each call glides from the current value, so it can follow a value on every frame. A speed must be above 0 and a cutoff at least 10. A stream changes its speed at once and keeps its pitch. Start a muffled sound with the option `lowpass`.

Read [Load assets](https://arcadekit.dev/guides/assets/) and [Play sounds](https://arcadekit.dev/guides/audio/).

Describe effects in the settings of a bus, as in `WebAudio.layer({ buses: { effects: { sends: { hall: 0.3 } }, hall: { reverb: { impulse } } } })`. Run `Audio.bus("hall").prepare` once, because the reverb is silent until then. `Audio.bus("music").lowpass(500, 250)` muffles music behind a menu and `lowpass(20_000, 250)` opens it again.
