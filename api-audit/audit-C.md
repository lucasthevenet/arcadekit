# Audit C: API bypasses in rally, dominoes, progression, profiling, dialogue, inventory, spatial, relay, rollback, input

Goal: list every place in this slice where example code works around a missing or awkward library feature, so the API can be reworked (alpha, breaking allowed, prefer remove/rework over add).

Paths are relative to `/home/user/arcadekit`. Library paths are under `packages/arcadekit/src` unless they start with `packages/`.

Severity: **H** = recurring, or forces unsafe/internal access, or causes a bug. **M** = one example, real friction. **L** = cosmetic.

---

## 1. Renderer views cannot receive presentation state (H)

Canvas/Three views are objects built once with `X.scene(logic).make({ view })`. Their `view(h, model)` sees only sim state (`Renderer.Frame`). HTML views have `h.local` (screen-local state via the `Browser.scene(logic, { model, messages })` extension), but nothing flows from the HTML view into a placed renderer. The viewport also keys the canvas by renderer object identity (`browser/viewport.ts:129-149`, `identity(renderer)`), so building a fresh renderer per render remounts the canvas. Examples smuggle view state through closures.

| Where | Code | Workaround |
|---|---|---|
| `examples/dominoes/dominoes-view.ts:23-30` | `let overhead = false` ... `boardView(scene, () => overhead)` ... `aim = next => { overhead = next ... }` | Mutable closure plus getter carries a camera toggle from an `Html.component` into the Three view. The toggle lives in a separate `Angle` component (`:10-18`) whose `onEmit` writes the variable. |
| `examples/dominoes/dominoes-three.ts:45,81` | `boardView = (scene, overhead: () => boolean)` ... `position: overhead() ? ... : ...` | Renderer reads a thunk every frame. |
| `examples/rally/rally-track.ts:5-16,36` | `const track = (rivals: boolean) => Canvas.scene(ArenaLogic).make(...)`, `TrainingGround = track(false)`, `RaceCircuit = track(true)`, `arena(arena.hosted ? RaceCircuit : TrainingGround, ...)` | Two renderer objects built only to vary one boolean. The sim already has `props.map` ("training" / "circuit"); the HUD in the same file reads `h.props.map` (`:22`) while the track uses the factory flag. The view re-derives state the sim has. |
| `examples/profiling/profiling-view.ts:60,96-101` | `let aim = 280`; `canvas.onpointermove = move` writes `aim`; view reads `aim` (`:66-70`) | Hover position lives in a module closure, written by raw DOM handlers in `onMount`. |
| `examples/input/input-canvas.ts:84-109` | `Browser.scene(Rush, { model: { swapped }, messages: [Swap] })` then `h.viewport(screen, { profiles: profiles(h.local.swapped) })` | Contrast case: local state reaches the renderer only because `viewport` happens to accept `profiles`. Anything that is not an input profile has no path. |

Library: `browser/Renderer.ts:51-59` (`Helper` = draw vocab + `Frame` minus model; no view props), `browser/viewport.ts:28-36` (`Options` = profiles/label/key/input/onMount only), `ui/Presentation.ts:60-66,116-119` (`local` attached only to the HTML helper).

Gap: the renderer view is a sim-only function with object identity. There is no presentation-props channel and no way to share `local` with it.

## 2. Keyboard input is scoped to the focused canvas (H)

`browser/devices.ts:151-165` puts `keydown`/`keyup` listeners on the canvas and adds `tabIndex`. `devices.ts:102` focuses on `pointerdown`. Clicking any HTML button moves focus off the canvas and kills keyboard play, so every example with HTML buttons refocuses by hand.

| Where | Code |
|---|---|
| `examples/dominoes/dominoes-view.ts:25,37-43` | `const focus = () => panel.querySelector("canvas")?.focus(...)` called inside every button handler before returning the message |
| `examples/profiling/profiling-view.ts:104,110,140` | `canvas.focus(...)` in `onMount` (twice) and `panel.querySelector("canvas")?.focus(...)` in the Burst button |
| `examples/input/input-canvas.ts:78-83,99-102,112` | `let surface` captured via `onMount` + `acquireRelease` only so buttons can call `surface?.canvas.focus()` |
| `examples/progression/progression-view.ts:111-123`, `examples/dialogue/dialogue-view.ts:94-102`, `examples/rollback/rollback.ts:63-72` | Give up on Input entirely and use `window.addEventListener("keydown", ...)` |

Also `examples/inspector/inspector.ts:58`, `examples/testing/testing-view.ts:98` outside this slice. Gap: device scope is the canvas, not the host. The `querySelector("canvas")` calls reach into DOM the host owns.

## 3. Canvas 2D node vocabulary is too thin, so views escape to raw ctx (H)

`browser/Canvas.ts:13-57` nodes: Paint, Path (fill only), Batch, Group, Sprite, NineSlice, Tilemap, BitmapText, Parallax, Camera, Circle (fill only), Rect (fill only), Image, Text (font + fill, no align). There is no stroke, line or polyline, gradient fill, rounded rect, per-node alpha, text alignment, or cached/static layer.

| Where | Code | What was missing |
|---|---|---|
| `examples/rally/rally-track.ts:12,50-116` | `view: (h, model) => h.paint("draw", ctx => draw(ctx, model, h, rivals))`: the whole scene is one raw-ctx callback, ~65 lines | gradients (`:53-57`), arcs/paths (`:59-73`), `roundRect` (`:90-91`), `globalAlpha` per stroke (`:85`), save/translate. The node tree is unused. |
| `examples/rollback/rollback-track.ts:6-65` | `draw(ctx, predicted, confirmed)` with local `rect()` helper | No renderer at all (see section 9). Uses gradient, `strokeRect` + `setLineDash` (`:59-63`) for the confirmed-state ghost |
| `examples/profiling/profiling-view.ts:11-56` | module-level `document.createElement("canvas")`, `ctx.scale(2, 2)`, gradients, `textAlign = "center"`, drawn once at import time, then `h.image("board", { image: board, ... })` | No static/cached layer, so the background is baked by hand. `ctx.scale(2,2)` duplicates `Canvas.configure({ pixelRatio: 2 })` on `:62`. Runs at module load, outside any scope. |
| `examples/profiling/profiling-view.ts:66-71` | `new Path2D()` rebuilt every frame for a triangle marker | No polygon node |
| `examples/profiling/profiling-view.ts:75-80` | four `h.circle` per marble for halo/body/gold/highlight | No radial gradient or shadow |
| `examples/spatial/spatial-canvas.ts:26-32,50,56-59` | `ring()` emulates a dotted circle with `2πr/step` 1px circles; the line to the nearest body is drawn as dots | No stroke, dash or line. Hundreds of nodes per frame. |
| `examples/spatial/spatial-canvas.ts:41,65-66` | glow = 8 stacked translucent circles; crosshair = two rects | Same |
| `examples/input/input-canvas.ts:66-69` | pixel-art ship drawn as one 5x5 rect node per pixel (~40 nodes x 2 ships per frame) | No way to bake a sprite from data (L) |

Repo-wide, `h.paint` is the whole view in rally, pong, level, abilities, quality, and an offscreen canvas is baked in 10 example files (`grep document.createElement("canvas")`). Gap: the declarative Canvas tree is a weaker subset of `CanvasRenderingContext2D`. Real views escape to `paint` or raw ctx, so the tree mostly adds ceremony (see 4).

## 4. Canvas requires unique keys though it is immediate mode (H)

`browser/Canvas.ts:190-194` throws on duplicate keys, but `drawNodes` clears and repaints every frame and never uses keys for anything else. Keys exist because `Renderer.Node` is shared with retained adapters (`browser/retained.ts:37`).

| Where | Code |
|---|---|
| `examples/input/input-canvas.ts:31-33` | `const rect = (...) => nodes.push(h.rect(String(nodes.length), { ... }))` |
| `examples/spatial/spatial-canvas.ts:21-25` | the same helper for `circle` and `rect` |
| `examples/profiling/profiling-view.ts:74-79` | `key + "-halo"`, `key + "-gold"`, `key + "-light"` built by string concatenation |

The same `String(nodes.length)` helper is copied into `examples/ai/ai-canvas.ts:37,47,57` and `examples/navigation/navigation-canvas.ts:44-50` too. Gap: keys are mandatory where they carry no meaning, so examples generate throwaway ones.

## 5. Three adapter: `beforeRender` used to reach raw three objects, and it fights the reconciler (H, causes a bug)

`examples/dominoes/dominoes-three.ts:51-66`:
```ts
beforeRender(stage, _, renderer) {
  renderer.shadowMap.enabled = true
  const sun = stage.getObjectByName("sun") as T.DirectionalLight
  if (sun.castShadow) return
  sun.castShadow = true
  sun.shadow.mapSize.set(1024, 1024)
  sun.shadow.normalBias = 0.0008
  Object.assign(sun.shadow.camera, { left: -0.34, right: 0.34, top: 0.3, bottom: -0.3, near: 0.03, far: 1.4 })
  ...
  stage.traverse(object => { if (object instanceof T.Mesh) { object.castShadow = object.geometry === geometry; ... } })
}
```
- It does a name lookup plus an `as T.DirectionalLight` cast on the adapter's internal scene graph.
- The adapter already has `Settings.shadows` (`packages/three/src/Three.ts:13`), `Transform.castShadow/receiveShadow` (`:29-30`), and `Light.shadowBias/shadowSize` (`:45-47`), which `examples/lighting/lighting-three.ts:61-66` uses. What it lacks is the directional shadow camera frustum (left/right/top/bottom/near/far) and `normalBias`. Those two gaps pushed the whole shadow setup into the hook.
- **Bug (inferred from code, not run):** `Retained.tree` calls `item.update` on every node every frame (`browser/retained.ts:45-62`). `transform()` resets `castShadow = props.castShadow ?? false` on every object (`Three.ts:142-143`). So the `if (sun.castShadow) return` guard never fires, and the full `traverse` runs every frame. The light update also sees `mapSize.x (1024) !== shadowSize ?? 512`, so it disposes the shadow map and resets it to 512 (`Three.ts:216-223`). Then `beforeRender` sets 1024 again. The result is a shadow map reallocated every frame.
- `beforeRender` is documented as "Runs once per visible panel" (`Three.ts:16-17`), which makes it an open door to mutating reconciled objects.

Related Three friction in the same file:
- `dominoes-three.ts:11-41,46-48`: a canvas texture, a `RoundedBoxGeometry` with hand-patched UVs (`:29-30`), and 7 materials, all created and disposed by hand via `Effect.acquireRelease`. `h.mesh` takes raw `T.BufferGeometry` / `T.Material` (`Three.ts:104`), so caller-owned three resources have no lifecycle or asset story. `Three.ts:403-404` even comments on caller-owned geometry under context loss. (M)
- `dominoes-three.ts:92`: `position: Vec3.toTuple(pose), quaternion: Quat.toTuple(Body.rotation(pose))`. Three props take tuples (`Three.ts:20-26`), while arcadekit math and physics use `{x,y,z}` objects, so every node converts. (M)
- `dominoes-three.ts:91`: `materials[color]!`. (L)

## 6. Turn-based games abandon BrowserHost entirely (H, 3 copies)

progression, dialogue and inventory skip `Browser.scene` / `BrowserHost` and hand-roll the loop and the DOM:

```ts
let state = Ferry.initial({})                                                  // dialogue-view.ts:5
const frame = Ferry.step(state, { messages: [message].map(Ferry.local) })      // :9
state = frame.state
const reason = frame.events.find(e => e._tag === "RadioBlocked" || ...)        // :11-12
```
The same shape appears in `examples/progression/progression-view.ts:7,71-99` and `examples/inventory/inventory-view.ts:9,89-121`. Each adds:
- a module-level mutable sim state plus view state (`inventory-view.ts:9-12` `recipe/selected/split`)
- `document.getElementById(id)!` and `as HTMLButtonElement` casts (`progression-view.ts:8-10`, `dialogue-view.ts:6-7`, `inventory-view.ts:13-14`)
- imperative render with `classList.toggle` / `textContent` / `innerHTML` (`inventory-view.ts:52-55,78`), and `replaceChildren` plus manual focus restore (`dialogue-view.ts:76-84`)
- `onclick` assignment and a global `keydown` (`progression-view.ts:101-123`, `dialogue-view.ts:92-102`)
- a one-shot animation triggered by a message (`dialogue-view.ts:20-26`, `lamp.animate(...)` plus a `matchMedia` check)

Why they leave (from the comments "Each click is one simulation tick", `dialogue-view.ts:4`, and "One tick per turn", `inventory-view.ts:8`):
1. The only clock is `Tick.fixed(hz)` (`Tick.ts:22`). BrowserHost always ticks at the rate, with no step-per-message mode. The scenes still declare `clock: Tick.fixed(30)` (`progression.ts:84`, `dialogue.ts:89`, `inventory.ts:56`), which is unused.
2. `Browser.scene` views receive `(h, model)` only (`ui/Presentation.ts:95-120`). They cannot see the events of the last tick, and all three examples drive transient UI (hint text, flash) from events. The handle has an `events` stream (`browser/BrowserHost.ts:30`, used by `profiling-view.ts:153`), but the view does not.
3. Their view-local state (selection, split toggle, chosen recipe) would fit the `local` extension, but (1) and (2) already force them out.

Gap: no turn/message-driven clock, and no events in the HTML view. This is the single largest bypass in the slice, about 330 lines of hand-rolled UI across 3 files.

## 7. Pointer input is canvas-normalized, unzoned and split by device, so the sim does screen math (H)

`input/bindings.ts:108-111`: `mouse(button)` has no zone, and `pointer(axis)` gives a value in -1..1 across the whole canvas. `touch(zone)` and `touchAxis(axis, zone)` (`:132-134`) take zones. `press(source, command)` accepts a function only for pads (`:176-178`), so a trigger cannot carry a pointer position.

| Where | Code | Workaround |
|---|---|---|
| `examples/spatial/spatial.ts:26,66,78-79` | `screenPoint = (x, y) => Vec2.make(size[0] * (1 + x) / 2, size[1] * (1 + y) / 2)`; `input.touching ? screenPoint(input.touchX, ...) : input.drag ? screenPoint(input.x, ...) : model.cursor` | The sim imports the view surface `size` to turn NDC into pixels and merges touch and mouse by hand. |
| `examples/spatial/spatial.ts:35-37`, `spatial-canvas.ts:13-16` | a six-control layout (`x, y, drag, touching, touchX, touchY`) for one pointer | Device split leaks into the sim contract |
| `examples/input/input.ts:7-8,42-45` | `drag`, `cursor`, `touching`, `target` controls; `mouse = input.drag && (input.cursor < 0 ? "coral" : "mint") === player`; `2 * input.cursor + (player === "coral" ? 1 : -1)` | Touch uses per-lane zones (`input-canvas.ts:10,16`) but mouse cannot, so the sim decides lane ownership from cursor sign and remaps full-canvas coordinates to lane-local ones. The sim encodes the screen layout. |
| `examples/profiling/profiling-view.ts:96-112` | `canvas.onpointermove`, `getBoundingClientRect()`, manual `* 560 / rect.width`, `send(new Drop({ x: aim / scale }))` | Bypasses Input entirely because a click trigger cannot build `Drop` from the pointer x, and hover must drive a view-only marker. |

Gap: there is no single pointer binding in logical surface (or world) units with a zone, and no position-carrying trigger.

## 8. Physics-backed scenes must be built inside an Effect, so views are too (M)

`packages/rapier/src/3d/Rapier3D.ts:12-25` loads WASM and returns `Physics3D.Integration` (`physics/3d/Physics3D.ts:52-59`: components, frame resource, systems). The scene's `World.define` needs those values, so the scene only exists after the engine is acquired.

- `examples/dominoes/dominoes.ts:48-90`: `export const dominoes = Effect.gen(...)` returns `{ scene, physics }`.
- `examples/dominoes/dominoes-three.ts:43`: `type Logic = Effect.Success<typeof dominoes>["scene"]` extracts the type.
- `examples/dominoes/dominoes-view.ts:22-31`: the screen and `DominoRun` view are built inside `Effect.gen` after `yield* dominoes`.
- `examples/profiling/profiling.ts:41-72` and `profiling-view.ts:59-62`: same pattern with `pegDrop`.
- `examples/dominoes/dominoes.ts:10` / `dominoes-view.ts:70`: `Physics3D.define(...)` is passed to `Rapier3D.layer(settings)`, which calls `Physics3D.define` again (`Rapier3D.ts:13`). (L)

Gap: static schema (components, frame resource, system descriptors) is coupled to the solver instance. Module-level scene and view definitions are impossible once physics is involved.

## 9. Custom loops rebuild host internals (M-H)

`examples/rollback/rollback.ts` runs host and two clients in-process and hand-rolls everything:
- `:8-11`: `nextFrame = Effect.callback(... requestAnimationFrame ...)`, a copy of `browser/loop.ts:9-14` `animationFrame`, which is not exported.
- `:20,108`: `Tick.driver` plus manual `clock.advance(now).steps`.
- `:33-53,106-110`: its own pause/step state (`paused`, `steps`, `toggle()`). BrowserHost has pause/step/hold, but only behind the `[Host]` symbol (`browser/controls.ts:4-16`), meant for the inspector.
- `:37-81`: keyboard and pointer state via `window`/`document` listeners and an `AbortController`. `BrowserInput.open` (`browser/BrowserInput.ts:13-23`) exists "for a custom tick driver or Multiplayer.client", but it is canvas-scoped (section 2) and the controls here are DOM buttons with pointer capture.
- `:21,92-103`: a manual delay queue for simulated latency (`Transport.pair` has no latency option, `transport/Transport.ts:58`).
- `:111-117`: draws with raw ctx and writes `textContent`, because a renderer view takes one state per frame and here two (predicted and confirmed) are needed from `coral.read`.

`BrowserHost.view` (`browser/BrowserHost.ts:233-276`) is a third custom-loop entry point, and no example in this slice uses it. Gap: three half-overlapping custom-loop APIs (`BrowserInput.open`, `BrowserHost.view`, private `animationFrame`/`[Host]` controls), none of which lets a renderer view draw an arbitrary session read.

## 10. Page bootstrap boilerplate (M, recurring)

- `Effect.runFork(...)` plus `window.addEventListener("pagehide", () => run.interruptUnsafe(), { once: true })`: `rally-view.ts:135-136`, `dominoes-view.ts:72-77`, `profiling-view.ts:165-170`, and the inline stdin bundles in `input/play-input.mjs:6-9` and `spatial/play-spatial.mjs:6-9` (rollback omits pagehide: `rollback/play-rollback.mjs:6-8`). 21 example files repo-wide carry `pagehide`.
- A catch-cause, non-interrupt, write-error-text-into-the-panel block: `dominoes-view.ts:72-76`, `profiling-view.ts:165-169`.
- `document.getElementById(...)!` as the mount target: `rally-view.ts:56,128`, `dominoes-view.ts:20`, `profiling-view.ts:9`, `input-canvas.ts:119`, `spatial-canvas.ts:104`.
- Six page builders re-implement `examples/shared/standalone.mjs` (esbuild, HTML shell, `</script` escape, `mkdir dist`, writeFile): `progression/play-progression.mjs:1-75`, `dialogue/play-dialogue.mjs:1-63`, `inventory/play-inventory.mjs`, `input/play-input.mjs:1-70`, `spatial/play-spatial.mjs`, `rollback/play-rollback.mjs`. This is example tooling, not library API, but it doubles the bootstrap surface. (L for the API)

Gap: `BrowserHost.run` returns an Effect the caller must fork, tie to page lifetime, and wrap for errors. Every page repeats that.

## 11. Sim and test shaped by the view (L-M)

- `examples/rally/rally-track.ts:51-52`: `ctx.canvas.dataset.map = props.map; ctx.canvas.dataset.tick = String(tick)` writes DOM attributes from inside a paint callback so `test/sessions.e2e.mjs:30` can select `canvas[data-map=...]`. The viewport sets only `data-instance` (`browser/viewport.ts:189-192`). (M)
- `examples/profiling/profiling-view.ts:95,111,156`: `Deferred` `ready` resolved in `onMount` so `Inspector.mount` waits for the viewport canvas, an ordering workaround for the inspector needing `[Host].canvas`. (M)
- `examples/rally/rally.ts:63`: `export type RallySession` exists only for `test/rally.test.ts`. (L)
- Rejection-only events whose sole consumer is UI hint text: `progression.ts:59-66` (Unreachable, NeedFins, Locked, Blocked, OutOfAir, Finished), `dialogue.ts:80-83` (RadioBlocked, QuestBlocked, WaitForOrders, WrongSignal), `inventory.ts:42-44` (Blocked, AlreadyBrewed, KeepPotion). They exist because section 6 forces hints through `frame.events`. (L-M)
- The view re-derives what the sim computed: `spatial.ts:91-94` `positions()` rebuilds `Transform2D.hierarchy(world)` in the view though `step` already built it (`:80`); `inventory-view.ts:59-63` runs `Book.craft` as a preview to label the button; `relay-canvas.ts:43` repeats the child-status condition (`model._tag === "Racing" && !model.paused`) to show "P to pause". (L)
- `examples/dominoes/dominoes.ts:84`: `contact.a.index !== 0` assumes the floor is entity 0 by spawn order. (L)
- `examples/dominoes/dominoes.ts:80-81`: inline `1 - 2 * (qx*qx + qz*qz)` with an explanatory comment instead of `Quat.rotate` (`math/Quat.ts:47`). (L)
- `examples/dominoes/dominoes-view.ts:50`: `model.elapsed / scene.spec.clock.hz` reaches into the clock spec for seconds. (L)

## 12. Scenes used as screens (L-M)

- `examples/relay/relay.ts:11-16`: `Lobby`, `Pause` and `Results` are `Scene.define({ name }).logic({})` with no state, only to get a child slot with its own view and input profile.
- `examples/relay/relay-canvas.ts:13,42`: `RaceView` declares `profiles: [{ onPress: { Space: Boost } }]`, and the parent placement overrides it with `{ Space: Boost, KeyP: PauseRun }`. The child's own profile is dead whenever it is placed, and the binding is written twice.

Gap: "a screen with its own input" requires a scene; profiles declared on a view and at the placement have unclear precedence.

## 13. Casts and non-null assertions on library results (L)

- `dominoes-three.ts:53`: `as T.DirectionalLight` (section 5).
- `dominoes-three.ts:15`: `getContext("2d")!`; `profiling-view.ts:14`; `rollback.ts:29-32`: `querySelector(...)!`, `getContext("2d")!`.
- `dominoes.ts:65`: `world.rows(tiles)[0]!.entity`; `dominoes.ts:70`: `start[order.index]!`.
- `spatial.ts:93`: `world.targets(entity, Parent)[0]!`.
- `input.ts:40`: `$.players[...]!`.
- `profiling.ts:30`: `scores[bin]!`.
- `dialogue.ts:73,125`: `objectives[0]!.current`, `path[signals(model)]!`; `dialogue-view.ts:86`: `path![count]`.
- `inventory-view.ts:41-43,78`: `querySelector<HTMLElement>(...)!`; `:45`: `Book.get(id).take[item]!`; `:6`: `sequence[0]!`.
- Library side: `browser/BrowserHost.ts:152` `session as unknown as Presentation.Live<L>`, `ui/Presentation.ts:133,248-250`, `browser/Renderer.ts:182` `as unknown as Builder`. The internal casts mirror the public type friction.

---

## API rough spots this slice evidences, with non-additive fixes

1. **Renderer views are sim-only singletons.** Fold renderer views into the same component model as HTML screens: a renderer view is placed with props, identity comes from the placement key and not the object, and it sees the screen's `local`. That deletes the closure/getter pattern (dominoes), the per-flag factories (rally), and the `onMount` surface capture (input, profiling). Remove `viewport.ts` `identity(renderer)`.
2. **Input devices bind to the canvas.** Attach keyboard listeners to the host's target root (or document while mounted) instead of the canvas. Remove the `tabIndex`/focus-on-pointerdown dance. That deletes every `canvas.focus()` workaround.
3. **The Canvas node tree is a weak subset of ctx and needs pointless keys.** Pick one model. The data favors deleting the Canvas node union, keys and `drawNodes`: make a Canvas view a `(ctx, frame) => void` painter with the sprite/tilemap/nineslice/bitmap/camera helpers exported as plain ctx functions (they already are, in `sprites.ts` and `withCamera`). Keep keyed nodes only for retained adapters (Three/Pixi/vgpu). If the tree stays, drop the key requirement for Canvas and replace the fill-only primitives with one `shape` node that has fill/stroke/gradient.
4. **The Three `beforeRender` escape hatch fights the reconciler.** Remove `beforeRender`. Replace `shadowSize`/`shadowBias` with one `shadow` prop on directional/point lights (size, bias, normalBias, ortho bounds). Derive `renderer.shadowMap.enabled` from whether any light casts, and drop `Settings.shadows`. Accept arcadekit `Vec3`/`Quat` objects in `Transform` instead of tuples.
5. **Only one clock kind, and HTML views cannot see events.** Make `clock` optional: a scene without one steps once per dispatched message batch under BrowserHost. Give the screen view the last committed tick's events (replacing the external `handle.events` subscription for UI feedback). With both, progression, dialogue and inventory can delete their hand-rolled loops and the rejection-only plumbing simplifies.
6. **Pointer bindings are split by device and expressed in canvas NDC.** Replace `mouse`/`pointer`/`touch`/`touchAxis` position bindings with one pointer binding (vector plus pressed) in the view's logical units, zone-able, covering mouse, pen and touch. Let `press` take a `(sample) => command` for every source, not just pads. Spatial and input then lose `screenPoint` and lane math, and profiling drops its DOM handlers.
7. **Physics integration is only available after WASM load.** Split `Physics2D/3D.Integration` into static schema (components, frame resource, systems: defined at module level) and the solver instance (a scene requirement provided at run). Scenes and views go back to module scope, and `Effect.Success<typeof x>["scene"]` disappears.
8. **There are three overlapping custom-loop APIs and the host controls are private.** Keep one: `BrowserHost.view`, extended so a renderer view can draw from any `read`-able source (e.g. multiplayer predicted plus confirmed). Delete `BrowserInput.open` once input is host-scoped (fix 2). Move pause/step/hold from the `[Host]` symbol onto the public handle.
9. **Page bootstrap is left to the caller.** Make `BrowserHost.run` own page lifetime (interrupt on `pagehide`, render a failure into the target), so examples stop repeating runFork, pagehide and the catch-cause block.
10. **Scene-as-screen ceremony.** Let a parent place a view with its own input profile without a stateless child scene (relay Lobby/Pause/Results). Resolve profile precedence to one place, either the view or the placement, and not both.
