# Browser input, drawing and cleanup

Complete scene logic with `Browser.scene(logic).make({ view: (h, model) => ... })`. Use Effect UI for HTML and actions. Build a renderer once with `Canvas.scene(logic).make({ size, view })` or another adapter such as Three. Place the screen with `h.viewport(Board)`. For immediate Canvas drawing return `h.paint("board", ctx => draw(ctx, model, h))` from the Canvas view.

Place a bound child's renderer and HUD as siblings with `h.children.arena(Track)` and `h.children.arena(ArenaHud)`. Both must use the arena's compiled logic. Changing the renderer replaces its canvas. Changing the child binding controls the lifetime of the game instance. Keep one interactive viewport per instance. Use `{ input: false }` for other cameras, and provide distinct keys when repeating a renderer. Use `onMount: ({ canvas, input, send, resize }) => ...` for scoped listeners and picking.

Start the browser scene with `BrowserHost.run(screen, props, element)` or use `BrowserHost.mountEffect` to get its handle. With a caller-owned session, use `BrowserHost.attach(screen, session, element)` in a child scope. The attachment forwards discrete actions. The external driver samples held controls. Observe `awaitExit` for failures.

## Custom rendering loops

For a replaceable foreground, use `BrowserHost.view(canvas, options)` with `Game.viewport`. Mount the renderer in `options.mount` and draw the published session on each frame. Input switches at a repaint and clears old edges. `Session.start` and `ClientHost.join` each own their clock. Keep tick calls out of this rendering loop.

## Connect the scene to a screen

Import `BrowserHost` and `Canvas` from `arcadekit/browser`. The scene owns the rules. The screen defines logical size, input bindings and the view.

Use `Canvas.scene(logic).make({ size, view })` for both a leaf and a tree. Pipe policies and preparations onto the logic before passing it to the renderer. Use `view(h, model)` on a parent or leaf. Return graphical nodes and `h.children` placements together in paint order. Return `null` for gaps. Use `active`, `status`, `hosted` and `pending` on a named child to choose its presentation. A graphical surface accepts one placement per child. Keep the view pure because the host may evaluate it while preparing an incoming scene. Each child borrows the root's logical size, clock and device. Only the active foreground scene receives device input.

Use the project's renderer when one is already in place. [Package choices](./layout.md) include `Pixi` from `@arcadekit/pixi`, `Three` from `@arcadekit/three` and `Vgpu` from `@arcadekit/vgpu`. They share the browser host and input vocabulary. Their node types, coordinates and GPU requirements differ. Check the adapter's types and handle `Renderer.Unavailable` when startup can fail.

Read [Scenes and rendering](https://arcadekit.dev/guides/scene/) and [GPU renderers](https://arcadekit.dev/guides/renderers/).

## Bind devices to player intent

| Interaction | Scene | Browser |
| --- | --- | --- |
| Move while held | `Input.axis()` in the layout | `bindings` with `Input.keys(negative, positive)` or an analog axis |
| Hold a brake | `Input.button()` in the layout | `bindings` with `Input.key(code)` or a combined button |
| Activate once | A declared `Action` | `onPress` by physical key code or a trigger with `Input.press` |
| Repeat a menu move | A declared `Action` | `Input.repeat` with delay and interval in ticks |

Use `Input.strongest` to combine keyboard, gamepad and touch axes. Wrap `Input.gamepadAxis` with `Input.analog` for dead zones and response curves. Use `Input.any` to combine button sources. Define `Input.touch` and `Input.touchAxis` zones as fractions of the surface. Draw controls that show where to touch and update the prompts when bindings change.

Keyboard codes are physical. A combined button fires when its overall value changes. Avoid registering the same press in both `onPress` and `triggers`. Click or tab into the canvas for keyboard and gamepad input. Blur clears held values and queued commands. Gamepads are polled once per tick. After refocus, release held buttons and center the stick before the next press or movement.

For a UI button that needs the exact refusal, send the action once from its handler. In the campaign, use `const ticket = yield* handle.player(Run).send(new LightBeacon())` and inspect `yield* ticket.awaitConfirmed`. The host advances the tick. Keep this work outside the view.

For a single scene, use `yield* handle.input.rebind(patch)`. For a composition, select the scene with `yield* handle.input(Run).rebind(patch)`. A rebind merges named bindings and replaces any supplied trigger lists or shortcut tables.

To block the run's controls temporarily, acquire `yield* handle.input(Run).context({})` in the dialog's scope. Closing that scope restores the previous profile. The clock keeps running. Set the run status to `"paused"` and show a [pause scene](./runtime.md) to freeze play. Use `BrowserInput.open` when a custom driver owns sampling.

The solo player controls both jobs. A drag on the left half steers the boat, and a tap on the right half operates the lamp. The [device test](./testing.md) imports this same profile.

```ts
// src/web/controls.ts
import { Input } from "arcadekit"
import { LightBeacon } from "../run/Run.actions.ts"

const helm = { x: 0, y: 0, width: 0.5, height: 1 }
const lamp = { ...helm, x: 0.5 }
const press = Input.any(Input.key("Space"), Input.gamepad("South"), Input.touch(lamp))

export const runControls = {
  bindings: {
    move: Input.strongest(
      Input.keys("ArrowLeft", "ArrowRight"),
      Input.analog(Input.gamepadAxis("LeftX"), { deadZone: 0.15 }),
      Input.touchAxis("x", helm)
    )
  },
  triggers: [Input.press(press, new LightBeacon())]
}
```

Read [Input and local players](https://arcadekit.dev/guides/input/).

## Draw a readable frame

- Return keyed nodes or arrays of nodes. Use stable IDs unique among siblings. For a changing entity list, use entity identity as the key so reordering preserves the intended object.
- Use the second argument `model` for the committed state and `h.lerp(select)` for smooth display between ticks. Snap across teleports. Compute hits and score in the simulation. A redraw must leave both untouched.
- Keep world, logical screen and backing pixels distinct. Resize with `yield* handle.resize([width, height])`. For picking, map the pointer through `Viewport.pointer` and the displayed `Camera2D` or `Camera3D` from `arcadekit/camera`. Use `arcadekit/quality` for resolution scaling and culling.
- Step gameplay markers from `arcadekit/animation` once per tick and sample poses for display. Use `arcadekit/timeline` for sequences and `arcadekit/particles` for bounded effects with independent randomness.
- Show the goal, available controls and the outcome of the last interaction. For a DOM HUD, use `Select` and `Ui` from `arcadekit/ui` to derive props and send actions. `arcadekit/accessibility` supports focus, preferences, localized messages and captions. Provide feedback beyond color and sound.

The [campaign](./runtime.md) selects its children from the model. Build `harborPanel`, `pausePanel` and `resultsPanel` with `Canvas.scene` for the corresponding child. Its run panel interpolates the boat for display. The lamp prompt uses [the decision's selector](./modeling.md) with the committed position. A new press can first be processed on `h.tick + 1`. Hide the prompt if the fog timer will close the course before that press is decided.

```ts
// src/web/CampaignScreen.ts
import { Canvas } from "arcadekit/browser"
import { Run } from "../run/Run.ts"
import { Campaign, PauseRun } from "../game/Campaign.ts"
import { fogTick, lampTarget } from "../run/Course.ts"
import { runControls } from "./controls.ts"
import { harborPanel, pausePanel, resultsPanel, drawCoast } from "./panels.ts"

const Track = Canvas.scene(Run).make({
  ...runControls,
  view(h, model) {
    const { props } = h
    const target = h.tick + 1 < fogTick ? lampTarget(props.course, model) : undefined
    return [
      ...drawCoast(h, props.course, model.lit),
      h.circle("boat", { x: h.lerp(m => m.x), y: 110, radius: 6, fill: "#7cedcf" }),
      h.text("hint", { x: 16, y: 26, font: "16px sans-serif", fill: "#fff",
        value: !target ? "" : target.inReach ? "Light the beacon"
          : target.x > model.x ? "Steer right" : "Steer left" })
    ]
  }
})

export const CampaignScreen = Canvas.scene(Campaign).make({
  size: [320, 180],
  view: h => [
    h.rect("sea", { x: 0, y: 0, width: h.size[0], height: h.size[1], fill: "#102a43" }),
    h.children.harbor(harborPanel),
    h.children.run(Track, { onPress: { KeyP: new PauseRun() } }),
    h.children.pause(pausePanel),
    h.children.results(resultsPanel)
  ]
})
```

Read [Sprites](https://arcadekit.dev/guides/sprites/), [Cameras](https://arcadekit.dev/guides/camera/), [HUDs](https://arcadekit.dev/guides/ui/) and [Accessibility](https://arcadekit.dev/guides/accessibility/).

## Own the mount for its entire lifetime

Choose one host per canvas. Mount after the canvas exists. Keep the mount alive for the entire screen lifetime and close it on disposal or hot reload.

- **Simple play.** `BrowserHost.run(screen, props, canvas)` owns the session until exit. If the application starts it with `Effect.runFork`, retain the fiber, observe errors and interrupt it with `Fiber.interrupt` during cleanup.
- **Access to a handle.** Acquire `yield* BrowserHost.mountEffect(screen, props, canvas)` inside an Effect scope. Inside that scope, attach any listeners and wait with `yield* handle.awaitExit`. Returning only the handle from a finished scope closes its session.
- **Layer-based apps.** `BrowserHost.mount` supplies a Layer that owns the host and logs runtime failures.
- **Local debugging.** Use `yield* Inspector.mount(handle, { open: true })` from `arcadekit/inspector` in the host scope. Keep the inspector in development builds.

In development, this driver replaces the [normal mount](./layout.md). Supply the profile store at the same application boundary.

```ts
// src/web/inspect.ts
import { Effect } from "effect"
import { BrowserHost } from "arcadekit/browser"
import { Inspector } from "arcadekit/inspector"
import { CampaignScreen } from "./CampaignScreen.ts"

export const inspect = (canvas: HTMLCanvasElement) => Effect.scoped(Effect.gen(function*() {
  const handle = yield* BrowserHost.mountEffect(CampaignScreen, {}, canvas)
  yield* Inspector.mount(handle, { open: true })
  yield* handle.awaitExit
}))
```

See [Test actual controls](./testing.md) and [Run a game](./runtime.md).

## Load art and play sounds

Declare reusable `Asset` references from `arcadekit/assets` once. Apply `.withAssets(assets)` before `.make` on the view that uses them and read `h.assets` there. Define each child view once outside the parent view so its leases survive redraws. Provide `Asset.layer()` around the host to keep leases alive.

Attach `Audio.on` from `arcadekit/audio` as a confirmed event policy. Provide `WebAudio.layer()` from `arcadekit/browser` alongside the asset layer. Register `yield* WebAudio.unlockOn(canvas.ownerDocument)` in the host scope for the first user gesture. In headless tests, replace the Web Audio layer with `Audio.silent()`. Starting a sound from a view can retrigger it on every redraw.

Read [Load assets](https://arcadekit.dev/guides/assets/) and [Play sounds](https://arcadekit.dev/guides/audio/).
