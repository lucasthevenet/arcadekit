# Browser input, drawing and cleanup

## Connect the scene to a screen

Import `BrowserHost` and `Canvas` from `arcadekit/browser`. The scene owns the rules. The screen defines logical size, input bindings and a view of committed state.

Choose `Canvas.scene(scene).make({ size, bindings, view })` for a standalone scene. For a game with policies use `Canvas.game(game)`. For a composition, supply `{ size, views }` with one panel per registered scene name. Each panel defines its view and controls. Only the active foreground scene receives device input.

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

Use `handle.input.rebind` for per-mount changes. A scoped `handle.input.context({})` blocks controls while a dialog is open. The clock keeps running. Push a [pause scene](./runtime.md) to freeze play. Reserve `BrowserInput.open` for a custom driver that owns its own sampling.

Read [Input and local players](https://arcadekit.dev/guides/input/).

## Draw a readable frame

- Return keyed nodes or arrays of nodes. Use stable IDs unique among siblings. For a changing entity list, use entity identity as the key so reordering preserves the intended object.
- Use `frame.model` for the committed state and `frame.lerp(select)` for smooth display between ticks. Snap across teleports. Compute hits and score in the simulation. A redraw must leave both untouched.
- Keep world, logical screen and backing pixels distinct. Resize with `yield* handle.resize([width, height])`. For picking, map the pointer through `Viewport.pointer` and the displayed `Camera2D` or `Camera3D` from `arcadekit/camera`. Use `arcadekit/quality` for resolution scaling and culling.
- Step gameplay markers from `arcadekit/animation` once per tick and sample poses for display. Use `arcadekit/timeline` for sequences and `arcadekit/particles` for bounded effects with independent randomness.
- Show the goal, available controls and the outcome of the last interaction. For a DOM HUD, use `Select` and `Ui` from `arcadekit/ui` to derive props and send actions. `arcadekit/accessibility` supports focus, preferences, localized messages and captions. Provide feedback beyond color and sound.

Read [Sprites](https://arcadekit.dev/guides/sprites/), [Cameras](https://arcadekit.dev/guides/camera/), [HUDs](https://arcadekit.dev/guides/ui/) and [Accessibility](https://arcadekit.dev/guides/accessibility/).

## Own the mount for its entire lifetime

Choose one host per canvas. Mount after the canvas exists. Keep the mount alive for the entire screen lifetime and close it on disposal or hot reload.

- **Simple play.** `BrowserHost.run(screen, props, canvas)` owns the session until exit. If the application starts it with `Effect.runFork`, retain the fiber, observe errors and interrupt it with `Fiber.interrupt` during cleanup.
- **Access to a handle.** Acquire `yield* BrowserHost.mountEffect(screen, props, canvas)` inside an Effect scope. Inside that scope, attach any listeners and wait with `yield* handle.awaitExit`. Returning only the handle from a finished scope closes its session.
- **Layer-based apps.** `BrowserHost.mount` supplies a Layer that owns the host and logs runtime failures.
- **Local debugging.** Use `yield* Inspector.mount(handle, { open: true })` from `arcadekit/inspector` in the host scope. Keep the inspector in development builds.

See [Test actual controls](./testing.md) and [Run a game](./runtime.md).

## Load art and play sounds

Declare reusable `Asset` references from `arcadekit/assets` once. Apply `.withAssets(assets)` before `.make` on a single-scene builder. Read resolved assets from `frame.assets` in the view. In a composition, key assets by scene name. Provide `Asset.layer()` around the host to keep leases alive.

Attach `Audio.on` from `arcadekit/audio` as a confirmed event policy. Provide `WebAudio.layer()` from `arcadekit/browser` alongside the asset layer. Register `yield* WebAudio.unlockOn(canvas.ownerDocument)` in the host scope for the first user gesture. Use `Audio.silent` for headless tests. Starting a sound from a view can retrigger it on every redraw.

Read [Load assets](https://arcadekit.dev/guides/assets/) and [Play sounds](https://arcadekit.dev/guides/audio/).
