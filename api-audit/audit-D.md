# Audit D: API bypasses in examples (slice D)

Goal: list every place in this slice where example code works around a missing or awkward library feature. The operator can then fix the API. Alpha, so breaking changes are fine and removal or rework beats addition.

Slice read in full: race, circuit, lighting, turns, social, worker, audio, landing, camera, sprites, quality, timeline, accessibility, constraints, pong, outbox, players, timers, particles, animation, couriers. I also read `examples/shared/*.mjs` and `examples/assets/assets.ts`, which circuit imports.

Library paths below are relative to `/home/user/arcadekit/packages`. Example paths are relative to `/home/user/arcadekit/examples`.

Severity: **H** means recurring, or forces unsafe or internal access. **M** means one or two sites with a real gap. **L** means cosmetic.

---

## Theme 1. Renderer views cannot receive view-only state (H)

A renderer view gets only `(h, model)`. Settings that belong to the display, such as camera distance, day or night, pan position or quality mode, have no channel into it. Examples smuggle that state through a mutable closure. Then they have to build the screen inside the running Effect so the closure exists.

| Site | Code | What it bypasses |
|---|---|---|
| `lighting/lighting-view.ts:13-14,36` | `let settings = ...; const Island = island(() => settings)`, `onEmit: next => { settings = next }` | Html component state is pushed into a mutable `let` that the Three view reads |
| `lighting/lighting-three.ts:91-101` | `island(read)` builds a new `Three.configure(...).scene(Mill).make(...)` on every run so `view` and `beforeRender` can call `read()` | The screen is meant to be a static module value. Here it is a factory because the view has no props |
| `quality/quality-view.ts:18-21,47,99-102` | `let settings`, `let area = survey(...)`, `Canvas.configure({ resolution: scale })`, `onEmit: next => { if (...) area = survey(...); settings = next }` | Same smuggling, plus derived view data (`area`) cached by hand in module scope |
| `quality/quality-view.ts:84-88` | `h.paint("window", ctx => ctx.strokeRect((settings.position - 400) / 4 + 2, ...))` | Reads the mutable closure from inside a paint callback |

Library involved:
- `arcadekit/src/browser/Renderer.ts:57-59`. `Panel.view(h, model)` has no props or local-state parameter.
- `arcadekit/src/browser/viewport.ts:28-36`. `h.viewport(renderer, options)` options are `profiles | label | key | input | onMount`. Nothing passes data down.
- `arcadekit/src/ui/Presentation.ts:39-65`. `Browser.scene(logic, { model, messages })` already has screen-local state (`h.local`), but it stops at the HTML layer. Neither example uses it, because the viewport cannot see it.

API gap: `Browser.scene` local state and renderer views are two worlds. Fix by subtraction. Make the viewport's renderer view read the hosting screen's `local` model, for example `view(h, model)` with `h.local`. Then delete the `resolution: () => number` callback (`Renderer.ts:185-195`) and the per-adapter `beforeRender` hooks that exist to read closures. The examples' `Html.component` plus `onEmit` plus `let settings` then reduce to `Browser.scene(Mill, { model: Settings, messages: [...] })`.

## Theme 2. Seven examples hand-roll the frame loop and skip BrowserHost (H)

The slice has 21 examples. Seven drive `requestAnimationFrame` themselves. Four of those also step the scene by hand with `Tick.driver`. Three more reimplement the fixed-step accumulator inline.

| Site | Loop | Accumulator |
|---|---|---|
| `timeline/timeline-view.ts:8,104-110` | rAF | `Tick.driver(Tick.fixed(60))` (the clock is invented, since Timeline has no clock) |
| `timers/timers-view.ts:6,27-37` | rAF | `Tick.driver(Starfall.spec.clock)` |
| `animation/animation-view.ts:5,43-53` | rAF | `Tick.driver(Post.spec.clock)` |
| `constraints/constraints-view.ts:9,35-52` | rAF inside `Effect.gen`, plus `Effect.never` and a manual `cancelAnimationFrame` finalizer | `Tick.driver(scene.spec.clock)` |
| `worker/worker-view.ts:26-51` | `Effect.callback` around rAF | hand-written `last = Math.max(last, now - 120); while (now - last >= 1000 / 30)` |
| `sprites/sprites-view.ts:93-117` | rAF | hand-written `while (now - last >= 10)` |
| `particles/particles-view.ts:60-67` | rAF | hand-written `while (now - last >= 1000 / 60)` |
| `camera/camera-view.ts:73-116` | rAF, no fixed step (physics runs per display frame) | none |
| `accessibility/accessibility-view.ts:87-101` | rAF that polls captions and the gamepad | none |
| `outbox/outbox-view.ts:60-66` | `for (...) { yield* race.step(); position(...); yield* Effect.sleep(14) }` | sleep in place of a clock |

Each loop then re-implements pause:
- timeline `:93-97`, which calls `driver.reset()` on resume.
- timers `:38-43,53`, through `visibilitychange`.
- sprites `:94-99`.
- particles `:80-84`.
- worker `:11-14,43`.

Library involved:
- `arcadekit/src/browser/controls.ts:4-17`. The host already has `paused`, `hold`, `step`, `resume` and `afterDraw`. All of them sit behind `Symbol("arcadekit/BrowserHost")`, and only `inspector/*` imports it.
- `arcadekit/src/browser/BrowserHost.ts`. There are six entry points (`mountEffect`, `restore`, `attach`, `run`, `mount`, `view`), but none gives the caller pause or resume.
- `arcadekit/src/Tick.ts:54-82`. `Tick.driver` is public, and that is what invites the hand-rolled loops.

API gap: the host is the only correct loop, but its controls are private. The modules it should host (Timeline, Particles, Camera2D, Captions, Focus) have no place in it. Fix:
- Expose pause, resume, step and afterDraw on the public handle, and delete the `Host` symbol indirection.
- Make `Tick.driver` internal. Every example that uses it then has to move onto BrowserHost, which proves the host covers the case.
- Collapse the six BrowserHost entry points to one `run` and one `attach`.

## Theme 3. Immediate-mode Canvas exports enable the bypass (H)

Canvas exports four ways to draw outside any host: `render`, `paint`, `drawNodes` and `withCamera`. It also exports the raw `draw` vocabulary.

- `sprites/sprites-view.ts:51,60`. `const h = Canvas.draw; Canvas.drawNodes(ctx, [h.group(...)])` is called every rAF tick. It is a full retained-style view run in immediate mode.
- `camera/camera-view.ts:80,102`. `Canvas.withCamera(ctx, camera, () => { ctx.drawImage(...) ... })` mixes the library camera with raw ctx drawing.

Library: `arcadekit/src/browser/Canvas.ts:161-187` (`render`, `paint`, `withCamera`) and `:190` (`drawNodes`).

API gap: these exports exist only for off-host use, which is what Theme 2 says to remove. Delete them from the public surface and keep `drawNodes` internal.

## Theme 4. Canvas's declarative vocabulary is too thin, so `h.paint` and raw ctx take over (H)

The Canvas node set has no stroke, gradient, per-node alpha, rotation, shadow, text alignment or rounded rect. Group transforms take a raw `Mat3`. Whole views fall back to `h.paint` or raw ctx.

| Site | Raw feature needed |
|---|---|
| `pong/pong-court.ts:12,29-62` | The whole view is `h.paint`. It uses `createLinearGradient`, `strokeStyle`/`arc`/`stroke`, `globalAlpha`, `textAlign`, `roundRect` and `shadowBlur` |
| `quality/quality-view.ts:84-88` | `strokeRect` for the window outline |
| `quality/quality-view.ts:59-63` | `new Path2D(); path.arc(...)` is allocated per planet per frame, only to get a circle mask, because `Group.mask` accepts only `Path2D` |
| `camera/camera-view.ts:85-97,106-108` | `ctx.translate/rotate`, `roundRect`, `strokeRect` |
| `timeline/timeline-view.ts:5,21-87` | `c.scale(2,2)` as a hand-rolled DPR, gradients, `globalAlpha`, `translate/rotate/scale` |
| `particles/particles-view.ts:26-50` | `globalCompositeOperation`, `globalAlpha`, rotation |
| `worker/worker.ts:39-83` | gradients, strokes, quadratic curves, `ctx.scale(direction, 1)` flip |
| `sprites/sprites-view.ts:45-48,57-58` | the sky gradient is painted raw before `drawNodes` |

The same raw-paint pattern shows up outside this slice in `level/level-canvas.ts:34`, `rally/rally-track.ts:12` and `abilities/abilities-canvas.ts:149`.

Library:
- `arcadekit/src/browser/Canvas.ts:13-21`. Shapes are `x, y, fill: string` only.
- `Canvas.ts:34-41`. `Group` has `transform?: Mat3`, with no x/y/rotation/scale shorthand.
- `Canvas.ts:235-249`. Shapes are only ever `fill`ed.
- `arcadekit/src/browser/sprites.ts:6-11`. `Sprite` has no rotation, tint or alpha.

API gap: `h.paint` stands in for a missing style model. Fix with one shared `Transform` (x, y, rotation, scale, alpha) and one `Style` (fill, stroke, lineWidth, gradient) on every 2D node, then remove `Mat3` from `Group`. Keep `paint` as the single named escape hatch. It should no longer be the normal way to draw.

## Theme 5. Four unrelated 2D vocabularies for the same concepts (H)

`circuit/` draws one scene three ways, and Canvas is a fourth dialect. The same idea takes a different signature in each adapter.

| Concept | Canvas (`browser/Canvas.ts`) | Pixi (`pixi/src/Pixi.ts`) | vgpu (`vgpu/src/nodes.ts`) | Three (`three/src/Three.ts`) |
|---|---|---|---|---|
| color | `fill: string` | `fill: number` | `fill: number` | `color: number` |
| text | `text(key, { value, font, fill })` | `text(key, value, { fontSize, fontFamily, fill, anchor })` | **none** | **none** |
| group | `group(key, props /*required*/, ...children)`, Mat3 transform | `container(key, props?, ...children)` | **none** (flat arrays only) | `group(key, props?, ...children)` |
| transform on leaf | none | x, y, scale, rotation, alpha, tint, blendMode | x, y, rotation, alpha (rect and sprite only) | position, rotation, quaternion, scale |
| sprite image | `CanvasImageSource` + required `region` | `Asset.Texture \| P.Texture` + optional `frame` | `Asset.Texture` + optional `frame` | `h.model` / `h.mesh` (native geometry) |
| many items | `batch(key, { image, sprites: [...] })` declarative | `batch(key, image, count, (p: P.Particle, i) => ...)` writes native Pixi objects | `batch(key, image \| null, count, (out: Instance, i) => ...)` | `instances(key, geo, mat, count, (m: Matrix4, i) => ...)` |
| camera | `camera(key, Camera2D, ...children)` container | none | none | `camera(key, props)` leaf, at most one per panel (`Three.ts:198`) |
| background | none (examples draw a full-size rect) | `configure({ background })` | `configure({ background })` | `configure({ background })` static |
| crossfade | yes | rejected at open (`arcadekit/src/browser/webgl.ts:25`) | rejected (`vgpu/src/device.ts`) | rejected at open (`webgl.ts:25`) |

Evidence in examples:
- `circuit/vgpu-circuit.ts:42-62`. It returns a bare array because vgpu has no group. Title and status text are dropped because vgpu has no text, and a progress bar replaces them.
- `circuit/three-circuit.ts:13-15`. `toWorld = pixel => pixel / 50 - 4.8` plus `+ 24` (half the car width) maps the sim's pixel units into world space by hand. Three has no text or sprite, so the car is rebuilt from boxes and spheres (`:35-44`), and the title and status are gone.
- `quality/quality-view.ts:61,78`. `h.group("planet" + i, {}, ...)` passes an empty props object that Pixi and Three would not need.
- `audio/feedback-canvas.ts:21`, `landing/landing-canvas.ts:76`, `quality/quality-view.ts:52,76`. These are full-surface `h.rect` backgrounds, because Canvas has no background setting.
- `lighting/lighting-three.ts:2,92-95`. `import { Color } from "three"` plus `beforeRender(scene) { scene.background = ... }`, because the Three background is configure-time only.

API gap: no shared 2D core. Fix:
- One 2D node vocabulary (rect, circle, path, text, sprite, group, instances, camera) with one `Transform`, one color type (number), and one image type (`Asset.Texture`) with one field name (`frame`). Canvas, Pixi and vgpu all implement it. Delete the per-adapter dialects.
- Three keeps its 3D nodes but uses the same `Transform` key names where they overlap.
- Make background a view-level value, either a root node prop or a return field, and delete `configure({ background })` and the `beforeRender` hooks in `pixi/src/Pixi.ts:9`, `three/src/Three.ts:17` and `vgpu/src/Vgpu.ts:15`.

## Theme 6. Instance and batch writer protocols don't line up, so the particles view paints by hand (H)

- `particles/particles-view.ts:10`. `const row = {} as Particles.Quad` is a cast to make a scratch row.
- `particles/particles-view.ts:19,37-38`. `colors = new Map<number, string>()` caches `"#" + tint.toString(16)` because Particles produce numeric tints and Canvas wants strings.
- `particles/particles-view.ts:35-49`. A raw ctx loop over `sparks.write(row, i)`, because Canvas has no writer-style batch.

Library:
- `arcadekit/src/particles/Particles.ts:21-23,103-131`. `write(out: Quad)` matches the vgpu `Instance` shape (`vgpu/src/nodes.ts:31-39`).
- A second adapter, `sprite(width, height)`, emits the Pixi `P.Particle` shape (`Pixi.ts:47,66-67`).
- Canvas `Batch` (`Canvas.ts:25-28`) takes a prebuilt array.

API gap: three row protocols (Quad, Pixi Particle, Matrix4) and one array protocol. Fix: one `Instance` row (x, y, width, height, rotation, tint, alpha, frame) used by every 2D adapter's `instances`. Then `Particles.write` feeds any of them. Delete `Particles.sprite` and the native `P.Particle` writer.

## Theme 7. Interpolation covers only numeric model fields (H)

- `landing/landing-canvas.ts:47-58`. It reads `h.world.rows(visible)`, the current tick's poses, with no previous state, so physics bodies are not interpolated. It also scales world to pixels by hand (`240 + pose.x * 40`), although `h.camera` with `Camera2D` exists. It ends in `throw new Error("Unexpected landing shape")` because no helper draws a `Body.Config` shape.
- `worker/worker.ts:17,33` uses wrapped coordinates (`Scalar.wrap`). A linear `lerp` would sweep across the screen at the wrap point, so the worker path draws raw ticks.
- `pong/pong-court.ts:29-60` draws `m.x` and `m.y` directly with no lerp, because the whole view is a paint callback and `lerp` is never reached.
- `circuit/*:15,14,42`. `h.lerp(m => m.x)` works, but only for one number at a time.

Library: `arcadekit/src/browser/drawing.ts:325-336`. `lerp` reads `previous.model` and `state.model` only. `Frame` (`Renderer.ts:36-43`) exposes no previous world.

API gap: give the view the previous state as a whole (`h.previous`) plus `alpha`, and drop the single-number `lerp` closure. Interpolating ECS rows by entity then falls out, and so does wrap-aware lerp in userland.

## Theme 8. Worker hosting has no frame loop and splits project and draw awkwardly (H)

- `worker/worker-thread.ts:6,8-9`. `let projection: ArrayBuffer` is module-level state. `project` stores into it so `draw` can read it, because `draw(canvas, state)` does not receive the projection.
- `worker/worker-thread.ts:9` and `worker-view.ts:39`. `canvas.getContext("2d")!` is raw 2D in both threads. No renderer screen runs in a worker.
- `worker/worker-view.ts:39-40`. `result.buffer!` because `Frame.buffer` is optional. Turns are read with `new Float32Array(result.buffer!)[1]`, which re-derives a model field from the projection because the worker frame carries no model.
- `worker/worker-view.ts:10-25`. Input is hand-rolled: `paused`, `turn` and `dive` flags plus `onkeydown`/`onkeyup`/`onblur` and button pointer capture. It does not use the scene's own `Input.layout({ dive: Input.axis() })`.
- `worker/play-worker.mjs:4-6` and `worker-view.ts:5,31-32`. The worker is bundled separately, injected through `define: { WORKER_SOURCE }`, and loaded with a `Blob` URL.

Library: `arcadekit/src/worker/WorkerHost.ts:23-28,39-44`. `Frame` has `buffer?` and no model. `Server.draw(canvas: OffscreenCanvas, state)`.

API gap: WorkerHost is a parallel host with none of BrowserHost's loop, input or renderer support. Fix: make "simulation in a worker" a BrowserHost option, so the same Screen and input devices work and the host owns the loop. Pass the projection to `draw`, or drop `project` and `draw` in favor of a Renderer screen. Delete `WorkerHost.open`'s manual `step` loop from the public API.

## Theme 9. Camera, culling and quality controllers are stateful but views are stateless (M-H)

- `camera/camera.ts:15-22` and `camera-view.ts:51-60,76-79`. `Camera2D.follow` and `Camera2D.shake` need the previous camera plus an `elapsed` counter (`shake++`), kept in a mutable `rovers` array outside any scene. A Canvas scene could not host this. The model would have to hold camera state (the sim bending to the renderer), or the view would need module state.
- `quality/quality-view.ts:50`. `auto.sample(...)` is a side effect inside the view function and is fed a simulated cost. `Quality.adaptive` (`arcadekit/src/quality/Quality.ts:24-44`) is never connected to the host's real frame timing, although `Frame` already reports `dropped` and `backlog` (`Renderer.ts:39-41`).
- `quality/quality.ts:18-21` and `quality-view.ts:21,100`. Culling (`Visibility.visible`) is recomputed and cached by hand in `area`.
- `sprites/sprites-view.ts:56,67`. A camera is rebuilt every frame and its `visible` bounds are passed by hand to the tilemap inside the same `h.camera` node.

API gap: views have no per-instance persistent state. Fix together with Theme 1. A screen-local model, updated by the host each presented frame, gives camera follow, shake and adaptive quality one home. Then make `h.camera` pass `visible` to children (tilemap, culling) instead of taking it as a separate prop. Wire `Quality.adaptive` into the host, or fold it into `Renderer.Resolution`, and delete the free-standing controller.

## Theme 10. DOM and SVG games skip Browser.scene (M)

`Browser.scene` supports Html and SVG (`examples/ai/ai-canvas.ts:89` uses `h.svg`). Even so, these examples use static HTML from the build script, `getElementById(...)!` and an imperative `render()`:

- `turns/turns-view.ts:3-74`. Module-level `let state` and `let summary`. A manual `Orchard.step` and a `while` loop drive the bot (`:44-48`), with a comment explaining the break condition.
- `timers/timers-view.ts`, `animation/animation-view.ts`, `constraints/constraints-view.ts` (SVG `transform` attributes, `:44-48`), `outbox/outbox-view.ts:14-23` (creates SVG nodes with `createElementNS`), and `accessibility/accessibility-view.ts:10-27` (creates buttons and labels in code).

Contributing gaps:
- **Turn-based games still need a clock.** `turns/turns.ts:56` uses `clock: Tick.fixed(1)` for a game that only advances on input.
- **On-screen hold buttons can't bind to an input axis.** `worker/worker-view.ts:16-20` and `constraints/constraints-view.ts:14-21` both hand-roll `setPointerCapture` and `lostpointercapture` to turn an HTML button into an axis. `arcadekit/src/input/bindings.ts` has keys, pad, mouse, pointer and touch zones, but no element-scoped binding.
- **Keyboard handling is rebuilt in each file.** `turns-view.ts:64-73`, `timers-view.ts:54-59`, `animation-view.ts:38-42`, `sprites-view.ts:87-92` and `constraints-view.ts:24-33` repeat the same `e.repeat || e.ctrlKey ...` guard and `held` sets.

API gap: make Browser.scene plus BrowserHost the single DOM host. Let Html `.on("pointerdown")` handlers write input axes, not only messages, so on-screen buttons go through `Input.layout`. Allow a scene without a clock for event-driven games.

## Theme 11. Page bootstrap is copied, with three spellings of the same teardown (M)

- `lighting/lighting-view.ts:42-47` and `quality/quality-view.ts:110-115`. `Effect.runFork(play.pipe(Effect.catchCause(cause => { if (Cause.hasInterruptsOnly(cause)) return; panel.textContent = "..."; console.error(cause) })))` followed by `addEventListener("pagehide", () => run.interruptUnsafe(), { once: true })`.
- `worker/worker-view.ts:53-56`, `accessibility/accessibility-view.ts:104-105` and `outbox/outbox-view.ts:81-85` use `interruptUnsafe()` without `{ once: true }`.
- `pong/pong-view.ts:5-7` and `constraints/constraints-view.ts:55-56` use `Effect.runFork(Fiber.interrupt(fiber))`.
- Each also has `document.getElementById("ui")!` or `"game"` as the mount target.
- `landing/landing-canvas.ts:40` documents the same thing in a comment: "Run with Effect.runFork(play(canvas)). Interrupt the fiber to release the host and solver."

Library: `BrowserHost.run` returns an Effect. Nothing owns page lifetime or startup-failure display.

API gap: `BrowserHost.run` should own page lifetime (pagehide) and report startup failure (`Renderer.Unavailable`) on its own. Then every one of these bootstraps collapses to one call.

## Theme 12. Test instrumentation leaks into an example view (M)

- `pong/pong-court.ts:30`. `ctx.canvas.dataset.tick = String(tick)` is written from inside the paint callback. `test/sessions.e2e.mjs:20,23` and `test/browser/*.test.ts` poll it.

Library: `controls.ts:10` already has `afterDraw(observer)`, behind the private symbol.

API gap: a public afterDraw or presented-tick signal (Theme 2) removes the need for DOM writes from render code.

## Theme 13. vgpu effect shaders get no frame uniforms (M)

- `circuit/vgpu-circuit.ts:13`. `pos.xy / vec2f(960, 400)` hardcodes size times pixelRatio. It breaks if the pixel ratio or quality scale changes.
- `circuit/vgpu-circuit.ts:44`. `{ time: h.tick / 60 }` hardcodes the clock rate and ignores `alpha`, so the animation steps at the tick rate.
- `circuit/vgpu-circuit.ts:8`. A comment explains why `prepareShader` runs at module level.

Library: `vgpu/src/nodes.ts:96,105,118` and `device.ts:49` (`program.pipeline.set(node.set)`). There are no built-in uniforms. Three's `RenderGraph` injects `resolution` and `time` (`three/src/RenderGraph.ts:41-48`). There is also no `h.time` in seconds, interpolated, on any helper.

API gap: inconsistent built-ins across shader paths. Fix: one helper field `h.time` (seconds, `(tick + alpha) / hz`), and automatic `resolution` and `time` uniforms in vgpu effects, matching RenderGraph.

## Theme 14. Procedural images go around the asset system (L-M)

- `sprites/sprites-view.ts:12-44` builds the atlas, font and ridge through `document.createElement("canvas")`.
- `camera/camera-view.ts:10-49` builds a 1920x960 offscreen forest canvas.
- `audio/cues.ts:8-32` hand-encodes a WAV header into a data URL "so the example can run offline".
- `assets/assets.ts:9-11` inlines a base64 PNG with a matching comment.

Library: `Asset.texture` and `Asset.sound` take URLs only. Canvas sprites take `CanvasImageSource` (`browser/sprites.ts:7`), while Pixi and vgpu take `Asset.Texture`. That mismatch is why the sprites example can pass raw canvases at all.

API gap: one image type (Theme 5). This is the only additive suggestion here. Accept a generator (`(ctx) => void`, with a size) in `Asset.texture` so procedural art is leased and disposed like any other asset.

## Theme 15. Accessibility settings are not consumed by the modules that need them (M)

- `accessibility/accessibility-view.ts:76`. `Haptics.pulse({ enabled: a.read().haptics, ... })`. The caller passes the setting it just read.
- `accessibility/accessibility-view.ts:87-91`. Captions are polled every rAF (`track.at(now)`), and `focus.gamepad(navigator.getGamepads?.()[0])` is fed by hand. The browser layer already samples gamepads in `browser/devices.ts`.
- `accessibility/accessibility-view.ts:28-40`. A raw `AudioContext` and oscillator, bypassing `WebAudio` and `Audio`. `Audio` only plays asset clips through scene policies, and this page has no scene.
- `particles/particles-view.ts:87`. `matchMedia("(prefers-reduced-motion: reduce)")` is read directly instead of `Accessibility` `reducedMotion`.
- `accessibility/accessibility-view.ts:95-101`. A manual finalizer nulls every `onclick` and `onchange`.

API gap: Accessibility is a settings bag that callers thread by hand. Fix: Haptics, Captions and Focus read the mounted `Accessibility` service. Focus should take gamepad input from the host's device sampler instead of an argument.

## Theme 16. Sim and session API warts (M, outside rendering)

- `race/play.ts:22-25`. `ticket.awaitConfirmed`, then `events[0]!._tag`. A send ticket does not resolve to its own resulting events, so the caller assumes index 0.
- `race/play.ts:29-30`. The comment says "The separate score policy may still be running", followed by `Effect.raceFirst(Deferred.await(submitted), match.awaitExit)`. There is no way to await policy quiescence.
- `players/round.ts:40-41`. The comment says "The due set was selected before this tick's roster notification", then a phase guard. `$.cancel("launch")` does not cancel a timer already due in the same tick, so every handler must re-check.
- `players/arena.ts:20-24`. `RosterChanged` rebuilds `runners` from `$.roster.members` with a `Map` to keep reconnecting players. Every roster-keyed model has to do this reconciliation itself.
- `turns/turns.ts:33,47-51`. The type `Result.Result.Success<ReturnType<typeof Draft.submit>>` is needed because there is no exported outcome type. To set next-round initiative "before committing the last pick", the code re-submits the same choice against a reordered state with `Result.getOrThrow`.
- `timers/timers-view.ts:14`. `state.tick % period / period` rebuilds the countdown from an exported constant, although `state.timers` holds `{ key, at, interval }` (`arcadekit/src/Scene.ts:89-94,247`). There is no `remaining(state, key)` reader.
- `timers/timers-view.ts:31`. `messages.splice(0).map(Starfall.local)`. Manual stepping needs a dispatch wrapper per message.
- `couriers/play-couriers.ts:16`. `Effect.runSync(Couriers.restore(save))`. `checkpoint` is sync and `restore` is an Effect, so a pure headless loop has to escape.
- `constraints/constraints.ts:51`. `world.rows(view).filter(row => row.entity.index === a.index || ...)` scans every body to find two contact participants, instead of calling `world.get(world.resolve(a), Body.Config)` (`ecs/World.ts:19-21`). The two-step Option lookup is clumsy enough that the scan wins.
- `constraints/constraints-view.ts:41-42`. `rows.find(r => r.body.kind === "kinematic")!` identifies entities by body kind because no tagged handle comes back from `spawn`.
- `audio/play-audio.ts:8,12`. `Deferred.makeUnsafe` at module level, and the `Audio.silent({ trace })` event is matched by `event.url === Cues.finish.source.url`. Trace events carry a URL, not clip identity.
- `social/socket.ts:8-53`. 45 lines adapt `Transport.Connection` to `effect/socket` so effect RPC can run over it, with comments: "One text frame carries exactly one JSON packet. The endpoint is single-use." and "The application has already authenticated one WebSocket...". `arcadekit/transport` has no RPC binding.
- `social/party.ts:13-38`. A hand-rolled pub/sub (a `Set` of deliver callbacks, `Queue.offerUnsafe` and `shutdownUnsafe`, a mutable `next` id counter) with `"Unavailable" as const` and `"Muted" as const` casts.
- `outbox/outbox-view.ts:48-54`. `Effect.callback` reassigns button `onclick` each turn to await one click. UI-driven effects have no primitive.

---

## API rough spots this slice evidences

1. **Renderer views have no props or view state.** `Renderer.Panel.view(h, model)` and `h.viewport` options carry no data. That forces mutable closures, screens built as factories inside Effects, and `beforeRender` and `resolution` callbacks. (Themes 1, 9)
2. **There are four 2D dialects and no shared core.** Color types, text, group, transform, image type, `frame` vs `region`, batch protocol and background all differ across Canvas, Pixi, vgpu and Three. vgpu lacks text, group, camera and crossfade. Three lacks text and sprites. (Themes 5, 6)
3. **Canvas's declarative set is too thin.** There is no stroke, gradient, alpha, rotation or shadow, and transform is a raw `Mat3`, so `h.paint` becomes the default. (Theme 4)
4. **Escape hatches stand in for features.** `h.paint`, `beforeRender(native...)`, `h.mesh`, `h.draw` and native writer callbacks (`P.Particle`, `Matrix4`) leak backend types into views. (Themes 4, 5, 6)
5. **The host's controls are private and the bypass tools are public.** Pause, resume, step and afterDraw hide behind the `Host` symbol. `Tick.driver`, `Canvas.drawNodes`, `Canvas.render`, `Canvas.paint` and `Canvas.withCamera` are public, so 7 of 21 examples run their own rAF loops. (Themes 2, 3, 12)
6. **Interpolation is single-number and model-only.** ECS rows, wrapped values and anything inside `h.paint` are drawn un-interpolated. (Theme 7)
7. **WorkerHost is a second, poorer host.** It has no loop, no input, no renderer screen, an optional `buffer`, and no model in the frame. (Theme 8)
8. **Feature modules don't plug into the host.** Camera2D follow and shake, Particles, Timeline, Quality.adaptive, Captions, Focus and Haptics are bring-your-own-loop utilities. (Themes 2, 9, 15)
9. **The DOM path is underused.** There is no element-scoped input binding, no clockless scene, and keyboard guards are copied per file. (Theme 10)
10. **Page bootstrap is boilerplate.** pagehide teardown and startup-error display are copied in 7 files with 3 spellings. (Theme 11)
