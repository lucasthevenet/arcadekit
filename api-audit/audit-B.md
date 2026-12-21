# Audit B: API bypasses in examples/{ai, level, navigation, server, testing, assets, plugins}

Goal: list every place where these examples route around a missing or awkward arcadekit feature, so the API can be reworked (alpha, breaking allowed, prefer remove/rework over add).

Paths: examples are under `/home/user/arcadekit/examples/`, library under `/home/user/arcadekit/packages/arcadekit/src/` (abbreviated `src/`).
Severity: **H** = recurring across examples or forces raw/internal access; **M** = one example but structural; **L** = cosmetic.

Headline: of the 7 example folders, 4 (server, testing, plugins, and half of ai/navigation/level) do not use the renderer view API for their game drawing at all. They take a raw `HTMLCanvasElement` / `CanvasRenderingContext2D` or SVG DOM and run their own frame loop. The three that do use `Canvas.scene(...).make({ view })` either draw the whole scene in one `h.paint` escape hatch (level) or build node arrays with index keys plus closure state captured from outside the view (ai, navigation).

---

## Theme 1. The renderer view cannot see presentation state, so examples smuggle it through closures (H)

The renderer `view(h, model)` only receives the sim frame (`src/browser/Renderer.ts:57-59`, helper built in `src/browser/drawing.ts:217-221`). `Browser.Options` for `h.viewport` carries `profiles/label/key/input/onMount` only (`src/browser/viewport.ts:28-36`). There is no channel for UI-only state (zoom, hover cell, selected tool) into the canvas view, and no UI-local state for the view itself.

| Where | Code | Bypass |
|---|---|---|
| `level/level-canvas.ts:27` | `let zoom = 100` | closure var shared by Html component and canvas view |
| `level/level-canvas.ts:87` | `Zoom(h, { onEmit: next => { zoom = next } })` | Html component state copied out by mutation |
| `level/level-canvas.ts:34` | `view: (h, model) => h.paint("route", ctx => paint(ctx, model, h, zoom / 100))` | view reads mutable closure, not a frame/prop |
| `navigation/navigation-canvas.ts:34-35` | `let cursor: Vec2 \| undefined`, `let tool = "buoy"` | hover cell and tool live in closures |
| `navigation/navigation-canvas.ts:54` | `if (cursor) tint(cursor, ...)` | canvas view reads closure |
| `navigation/navigation-canvas.ts:145` | `Picker(h, { key: String(revision), onEmit: next => { tool = next } })` | child component state copied out by mutation |
| `navigation/navigation-canvas.ts:91,128-133` | `let revision = 0` ... `on("click", () => { tool = "buoy"; cursor = undefined; revision++; return new Reset() })` | side effects inside an event handler, and a key bump to force-remount `Picker` because a parent cannot reset a child component |

Consequence (user-visible bug): pressing `R` (bound via `onPress: { KeyR: new Reset() }`, `navigation-canvas.ts:38`) resets the sim but not `tool`, `cursor` or the Picker, while the Reset button does. Two reset paths diverge because presentation state lives outside any model.

API gap: a renderer view has no props and no local state. Fix direction (rework, not add): make the canvas view a child of the HTML view tree that receives props from its parent (`h.viewport(screen, { props: { zoom, cursor } })`, typed by the screen), and delete `onMount` for state-sharing purposes. Alternatively make the HTML component model the single presentation store and pass it as the view's second argument next to the sim model.

## Theme 2. No world-space picking or hover; every interactive canvas re-implements it with raw DOM listeners (H)

`devices.ts` already normalizes pointer events to surface fractions (`src/browser/devices.ts:118-124`), but that only feeds `Input` axes for the sim. `Trigger.command` cannot receive a position (`src/input/bindings.ts:170-174`). `Mouse` buttons have no zone, only `Touch` does (`src/input/bindings.ts:33-37`, schema `src/input/profiles.ts:19-24`). Profiles only emit sim messages (`src/browser/Renderer.ts:46-49`).

| Where | Code |
|---|---|
| `ai/ai-canvas.ts:69-80` | `onMount: pick` → `new AbortController()`, `Effect.addFinalizer(...abort)`, `canvas.addEventListener("click", ...)`, `canvas.getBoundingClientRect()`, manual CSS px → game units, manual hit test `flowers.findIndex(f => Vec2.distance(f, point) < 100)` |
| `navigation/navigation-canvas.ts:92-117` | the same skeleton again (comment "Picking follows the canvas lifetime, even if the game keeps running." copied verbatim from `ai-canvas.ts:69`), plus `pointermove`/`pointerleave` for hover and a raw `keydown` listener for arrow-key cursor movement |
| `navigation/navigation-canvas.ts:105-116` | second keyboard system on the same canvas, beside the library's own `keydown` handler (`src/browser/devices.ts:153`), with its own `preventDefault` |
| `server/server-view.ts:66-76` | `canvas.getBoundingClientRect()` + `setPointerCapture` to turn a drag into an aim axis |
| `testing/testing-view.ts:66-79` | `onpointerdown` / `onlostpointercapture` + `setPointerCapture` for a hold button |

API gap: the view layer has no notion of "this node was clicked/hovered", and the input layer has no "pointer press at world point → message(point)". Fix direction: give canvas nodes an optional `on: { press, hover }` (or a `hit` region) that the host resolves against the same transform it draws with, emitting a typed intent. Then delete `Options.onMount` / `Surface.canvas` from the public viewport API (`src/browser/viewport.ts:22-26,35`), which exists today mainly to hand the raw canvas to user code.

## Theme 3. Interpolation is scalar-only and blind to discontinuities; every example guards it by hand (H)

`lerp: (read: (model) => number) => number` (`src/browser/Renderer.ts:42`, impl `src/browser/drawing.ts:209-212`) always blends previous → current.

| Where | Code | Why |
|---|---|---|
| `ai/ai-canvas.ts:41-42` | `m.paused ? board.position.x : h.lerp(m => m.bee.board.position.x)` (twice, x and y) | sim-level pause; also scalar so Vec2 needs two calls |
| `ai/ai-canvas.ts:35` | `const time = m.paused ? m.time : m.time + h.alpha` | hand interpolation of a tick counter |
| `navigation/navigation-canvas.ts:59` | `m.sailing ? Vec2.make(h.lerp(s => s.position.x), h.lerp(s => s.position.y)) : m.position` | `depart()` teleports the boat to port; lerp would streak |
| `level/alpine-art.ts:201` | `Math.abs(lerp(s => s.x) - m.x) > 4 ? m.x : lerp(s => s.x)` | Reset teleports the train; snap threshold chosen by hand |
| `testing/testing-art.ts:167` | `airplane(p, y + velocity * alpha, ...)` | own extrapolation because this view is not on the host at all |

API gap: the frame exposes `alpha` and a scalar lerp but no `previous` model and no way to mark a jump. Fix direction: replace `lerp(read)` with `h.previous` (the prior model) plus a library `Vec2.lerp`-style helper, or let the sim mark discontinuities (e.g. a `snap` set or epoch the host honors). Delete the scalar `lerp` shape.

## Theme 4. Game pause / single-step is re-implemented inside the deterministic model (H)

The host already has pause, step and resume (`src/browser/controls.ts:6-16`, loop `src/browser/loop.ts:28-53`), but they sit behind a `Symbol` (`Host`) meant for the inspector, and the HTML view has no handle to call them.

- `ai/ai.ts:74` model carries `paused: Schema.Boolean, advance: Schema.Boolean`.
- `ai/ai.ts:98-99,103` `Pause`/`Advance` messages and `if (m.paused && !m.advance) return m` in `step`.
- `ai/ai-canvas.ts:35,41-42` the view then has to special-case `m.paused` for interpolation (Theme 3).

The sim bends to fit a presentation concern, and pause/step state ends up in checkpoints and replays. Fix direction: expose host pause/step as ordinary typed controls available to `Browser.scene` views (or as built-in host intents) and remove the `[Host]` symbol indirection.

## Theme 5. Raw `CanvasRenderingContext2D` drawing instead of renderer nodes (H)

The Canvas node vocabulary (`src/browser/Canvas.ts:43-57`) has `camera`, `parallax`, `group(transform)`, `sprite`, but examples bypass it:

| Where | Code | Library piece bypassed |
|---|---|---|
| `level/level-canvas.ts:34` + `level/alpine-art.ts:197-233` | whole scene in one `h.paint("route", ctx => ...)` | `Paint` escape hatch (`src/browser/Canvas.ts:44,61`) used as the main path |
| `level/alpine-art.ts:205-208` | `c.translate(focus, 294); c.scale(zoom, zoom); c.translate(-center, -294)` | `h.camera` + `Camera2D` (`src/camera/Camera2D.ts:55`) |
| `level/alpine-art.ts:204` | `for (let x = -Math.round(center * 0.64 % 2048) / 2; ...) c.drawImage(woods, ...)` | `h.parallax` / `Backdrop` (`src/browser/sprites.ts:33-40`) |
| `level/alpine-art.ts:211-222` | `world.rows(stations)` → `c.save(); c.translate(...); depot(...)` | `h.group({ transform })` |
| `server/server-court.ts:3-115` | `court(canvas)` grabs `canvas.getContext("2d")!`, sets `ctx.scale(2,2); ctx.translate(60,45)` once at creation (`:90-92`) and relies on full overdraw each frame | entire Canvas adapter + Renderer |
| `testing/testing-art.ts:100-168` | `course(canvas)` owns its ctx, `setTransform` per frame | entire Canvas adapter + Renderer |
| `plugins/plugins-view.ts:9-16,47-49` | `document.createElementNS(svg)` + `setAttribute("transform", ...)` | Browser.scene view (effect/ui can render SVG) |

Why it happens (inferred): the node API is a flat list of primitives with mandatory keys, so art written as procedural ctx calls (paths, gradients, save/restore) has no comfortable home except `paint`. Once a game is one `paint` call, the adapter adds nothing. Fix direction: decide what the Canvas adapter is for. Either (a) embrace immediate mode: the view receives a ctx-like drawing context with camera/parallax/group helpers and the host owns clear/DPR/lifecycle, deleting the node tree and keys for Canvas; or (b) keep nodes but make `paint` the exception by covering paths/gradients/strokes. Option (a) removes more code and matches what every example actually wrote.

## Theme 6. Mandatory node keys in an immediate-mode backend; examples use index keys (M)

`drawNodes` throws on duplicate keys but uses keys for nothing else (`src/browser/Canvas.ts:190-194`). The same key contract drives reconciliation in retained adapters (`src/browser/retained.ts:22-60`).

- `ai/ai-canvas.ts:36-37,47,57` `const nodes: Canvas.Node[] = []` ... `h.image(String(nodes.length), ...)`, `h.circle(String(nodes.length), ...)`.
- `navigation/navigation-canvas.ts:41-52` same `String(nodes.length)` pattern for image, circle, rect.

Index keys are harmless in Canvas but would churn objects on Pixi/Three, since a node's identity shifts whenever an earlier node appears or disappears. The contract is identical across backends yet means nothing on one and everything on another. Fix direction: drop keys from the Canvas vocabulary (immediate mode), and in retained backends make keys optional, defaulting to position plus tag, with explicit keys only for identity that must survive reordering.

## Theme 7. Offscreen "bake" helper copy-pasted four times; no procedural texture asset (M)

| Where | Helper |
|---|---|
| `ai/meadow-art.ts:7-16` | `paint(w, h, run)` → `document.createElement("canvas")`, `width = w*2`, `getContext("2d")!`, `scale(2,2)` |
| `navigation/harbor-art.ts:8-17` | `paint(w, h, draw)` byte-for-byte the same |
| `level/alpine-art.ts:187-195` | `cache(w, h, draw)` same body |
| `testing/testing-art.ts:20-32` | `panorama(paint)` same plus tiling |
| `server/server-court.ts:4-8` | inline variant |

Assets are URL-only (`src/assets/reference.ts:103-148`), so generated art cannot be an `Asset` with a lifetime, and `withAssets` (`src/browser/Renderer.ts:149-150`) cannot hold it. Each example creates canvases at module or `play` scope with no cleanup and a hard-coded 2x scale. Fix direction: one `Asset.generated(key, (ctx) => void, size)` or a renderer-level `bake` that respects the surface pixel ratio. Same root cause makes `assets/assets.ts:9-11` and `level/level.ts:16-20` encode inline JSON/PNG/TMJ as `data:` URLs (L).

## Theme 8. Pixel ratio and sizing handled three different ways (M)

- `ai/ai-canvas.ts:24` and `navigation/navigation-canvas.ts:37,42` double the logical size (`size: [width * 2, height * 2]`) and multiply every coordinate by 2 (`x * 2 - image.width / 2`, `px = (v + 0.5) * cell * 2`).
- `level/level-canvas.ts:31` uses `Canvas.configure({ pixelRatio: 2 })` (`src/browser/Canvas.ts:115`).
- `testing/testing-art.ts:120-125` reads `getBoundingClientRect()` and `devicePixelRatio` every frame, resizes the backing store and derives a variable logical width from the aspect ratio.
- `server/server-view.ts` hard-codes `<canvas width="1840" height="980">` and `ctx.scale(2, 2)`.

Gaps: no default to `devicePixelRatio`, and the logical size is fixed at definition time (`Renderer.checkSize`, `src/browser/Renderer.ts:121-123`), with only an imperative `resize`. There is no fit-to-container or aspect mode. Fix direction: the adapter should own the DPR by default (delete the `pixelRatio` option or make it a cap) and support a declared aspect / fit policy, so logical coordinates never need manual doubling.

## Theme 9. DOM overlays positioned over the canvas by hand and CSS grid hacks (M)

- `ai/ai-canvas.ts:132` `.style({ left: flowers[i]!.x * 100 / width + "%" })` manual world→screen projection for HTML buttons over the canvas.
- `ai/play-ai.mjs:108-112` and `level/play-level.mjs:101-104` `#ui, .hud { display: contents }`, `canvas { grid-area: 3 / 1 }`, `.field { grid-area: 3 / 1; pointer-events: none }` to stack the overlay on the canvas, because `h.viewport` returns a bare `<canvas>` (`src/browser/viewport.ts:189-192`) with no slot for children.

Fix direction: let `h.viewport(screen, opts, ...children)` render a positioned wrapper whose children can be anchored by world coordinates through the screen's camera.

## Theme 10. Hosts that the examples could not use, so they wrote their own loop (H)

| Where | What was hand-rolled | Library that should have covered it |
|---|---|---|
| `testing/testing-view.ts:19-58,117` | `Scope.makeUnsafe()` + `Effect.runSync(openFlight(...))`, `requestAnimationFrame(update)`, `Tick.driver(...).advance(now)`, `Effect.runSync(flight.step(...))` per tick, `window.onkeydown`, `cancelAnimationFrame` on `pagehide` | `BrowserHost.view` (`src/browser/BrowserHost.ts:249-276`) and `BrowserInput.open` (`src/browser/BrowserInput.ts:214-222`) |
| `testing/testing.ts:37-58` | `let state = Flight.initial({})`, `state = Flight.step(state, { input }).state`, input synthesized with `TestDevices` in shipping code, packets as `JSON.stringify`/`JSON.parse` | a Session that can be driven with injected network and input |
| `plugins/plugins-view.ts:39-53` | `let last`, `while (now - last >= 1000 / 60) state = current.scene.step(state).state`, `requestAnimationFrame(loop)` | `Tick.driver` and the host loop |
| `server/server-view.ts:9-130` | entire client: `document.querySelector`, keyboard/pointer listeners, `controls()` sampler closure, redraw on `client.prediction.changes`, HUD via `textContent`, `Effect.runFork` + `pagehide` | `Browser.scene` + `BrowserHost` cannot host a `ClientHost` session |

`BrowserHost.view`, `BrowserHost.attach` and `BrowserInput.open` are used by no example (only by `/home/user/arcadekit/test/browser.test.ts`, `test/browser/input.test.ts`, `test/input.contract.ts`). `ClientHost.join` takes `input: Effect<Partial<Input.State<L>>>` (`src/client/ClientHost.ts:25-28`) while `BrowserInput.Reader` yields `Input.Frame` with `commands` (`src/browser/BrowserInput.ts:208-211`), so browser input does not plug into a networked client; the server example builds a separate `Queue` for `Serve` presses (`server/server-input.ts:4-11`). `BrowserHost.attach` wants `Presentation.Live` with `send` and `players` (`src/ui/Presentation.ts:145-147`), which `ClientHost.Handle` does not provide at top level (it has `player.send` and splits confirmed/predicted, `src/client/ClientHost.ts:33-43`).

API gap: BrowserHost has six entry points (`mountEffect`, `restore`, `run`, `mount`, `attach`, `view`) and none fits "render a session I don't step myself" (network client, custom-stepped demo). Fix direction: collapse to one host that takes any `{ read, changes, send }` source (local session, ClientHost prediction, manual stepper) plus one renderer screen. Delete `view`, `attach` and `BrowserInput.open` as separate concepts, and make `ClientHost` consume the same input reader the host uses.

## Theme 11. Effect escape hatches and page bootstrap boilerplate (M)

- `ai/play-ai.mjs:5-13`, `level/play-level.mjs:5-15`, `navigation/play-navigation.mjs:4-13` each inline an esbuild stdin entry with `Effect.runFork(play)` + `window.addEventListener("pagehide", () => game.interruptUnsafe(), { once: true })`, duplicating `shared/standalone.mjs` that `server`, `testing` and `plugins` use. Three bootstrap styles in seven examples.
- `server/server-view.ts:123-130` same runFork + pagehide pattern, with an ad hoc error panel; `level/play-level.mjs:9-10` writes `error.message` into `#ui`.
- `testing/testing-view.ts:19-21,105` `Effect.runSync`, `Scope.makeUnsafe`, `Effect.runPromise`; `plugins/plugins-view.ts:37` `Effect.runSync(current.scene.restore(saved))`.

Fix direction: a `BrowserHost.main(screen, target)` that owns `runFork`, `pagehide`/`pageshow` interruption and a default error surface would delete these lines from every example. (This is one function replacing six, see Theme 10, not a net addition.)

## Theme 12. Level streaming is all wiring; sim model grows fields for the host's sake (M)

The library gives pure parts: `Region.diff/load/schedule/activate` (`src/level/Region.ts:96-145`), `Level.spawn/despawn` (`src/level/Level.ts:119-145`). The example wires them by hand:

- `level/level.ts:33` `links: Array<{ id, objects: Level.linksSchema }>` hand-rolled chunk→entity ownership; `:77-93` spawn on `entered`, despawn on `exited`; `:64-66` despawn all on Reset.
- `level/level.ts:34,66` `restart: Schema.Int` set to `$.tick` only so the host's dedupe sees a change.
- `level/level-canvas.ts:97-105` `host.changes(...)` + `Stream.changesWith((a, b) => a.restart === b.restart && a.enter.join() === b.enter.join() && ...)` + `Region.load` + `host.send(new Ready(...))`, raced against `host.awaitExit`.
- `level/level.ts:69-71` stale-completion guard `chunks.length !== enter.length || chunks.some(...)`.
- `level/level.ts:48` `Ready` is a `Message.player` even though only the host loader sends it.

API gap: streaming has no owner. Fix direction: one `Region.stream(index, { lead, spawn })` sim component that owns links and stale filtering, with the host-side loader provided by the host, so the model loses `links` and `restart`.

## Theme 13. Smaller sim-side bends (L to M)

- **Behavior tree path not in state** (M): `ai/ai-canvas.ts:85-88` re-derives the active branch and task text with nested ternaries that duplicate the tree's own `when` conditions (`board.nectar !== null`). `Behavior.State` keeps only `active` leaf (`src/ai/Behavior.ts:7-11`); the path is in the transient `Frame.visited` (`:14-20`). Fix: store the active path in `State` so views read it.
- **Tree interruption** (L): `ai/ai.ts:94-95` resets the tree via `Bee.initial(m.bee.board)` to cancel a running `Gather`. No `Behavior.interrupt`.
- **Tick dt in actions** (L): `ai/ai.ts:36` uses module `clock.dt` because `Task` (`src/ai/Behavior.ts:33-38`) has no `dt`.
- **Steering speed per segment** (L): `navigation/navigation.ts:79-81` pre-adjusts `next` and computes one terrain cost before `Steering.follow` (`src/navigation/Steering.ts:30-46`), which takes a single scalar distance. `ai/ai.ts:36` wraps one target as `[target]` to get `arrived`.
- **Presence re-derived from input** (M, inferred): `server/server.ts:8,21` adds an always-true `active` button and a 24-tick `human()` timeout to detect a connected player, while `Player.Status.present` already exists (`src/Player.ts:17-23`). `server/server.ts:46` `leftInput!` because `players` is an untyped-length array.
- **Message kinds mixed arbitrarily** (L): `ai/ai.ts:19` `Weather` is `Message.player` while `Select/Pause/Reset` are `Message.make`; `level/level.ts:48` `Ready` is `player`. Both are sendable from views (`Scene.Intent`, `src/Scene.ts:55`), and the rule for choosing is unclear (`src/Message.ts:27-43`).
- **Seeded RNG for art** (L): `ai/meadow-art.ts:128-129` and `navigation/harbor-art.ts` (`let seed = 191; Math.imul(seed, 16807)`) duplicate an LCG. `Scene.Random` exists only inside the sim (`src/Scene.ts:83-87`).
- **Network handshake by hand** (M): `server/server-node.ts:131-133` sends `"full"` or `JSON.stringify({ match, player })`; `server/server-view.ts:23-26` `JSON.parse` and validates `player !== "coral" && player !== "blue"` with no schema. `server/server-node.ts:136-137` filters `TransportFailure` with `reason === "closed"`, so a normal disconnect surfaces as an error. `:120-128` bridges `ws` callbacks via `FiberSet.makeRuntime`; no server-side accept stream in `Transport`.
- **Plugin config not plumbed** (M): `plugins/plugins.ts:13,16` stores `config: { strength }` only for the build hash (`src/plugins/Plugin.ts:108,114`) while the system reads `strength` from a closure. Changing wind rebuilds the plan and a whole new Scene (`plugins/plugins-view.ts:17,22`). `plugins/plugins-view.ts:33` re-checks `build !== current.plan.build` before `scene.restore`, duplicating `plan.restore`'s own check (`src/plugins/Plugin.ts:129-133`); two parallel save APIs (`plan.capture/restore` vs `scene.checkpoint/restore`).
- **Property result shape** (L): `testing/testing.ts:69-75` folds the failure channel back into success with `Effect.match`, throws on non-`Falsified` tags, then re-runs the shrunk case with `Effect.flip(Property.run(...))` to get the tick, which is already buried in `Failure.result.failure.error.tick` (`src/testing/Property.ts:85-88`).
- **Prepared scene identity** (L, inferred): `assets/play-assets.ts:8,13,17-18` opens `Circuit` (prepared) but checkpoints/restores and steps `Sprint` (base), plus a manual `while` step loop.
- **Helper typing** (L): `level/alpine-art.ts:199-200` must spell `Renderer.Frame<typeof Alpine.spec>` and `Pick<Frame, "world" | "tick" | "lerp">` to pass the view helper to an art module.
- **Image node size** (L): `ai/ai-canvas.ts:37`, `navigation/navigation-canvas.ts:44` pass `width: image.width, height: image.height` every call; `Image` requires them (`src/browser/Canvas.ts:20`).

---

## API rough spots this slice evidences

1. **Renderer views are islands.** No props, no local state, no access to host controls. Examples share state through closure `let`s and remount hacks (Themes 1, 4).
2. **No picking.** Interaction with world objects always drops to raw `addEventListener` + `getBoundingClientRect` through `onMount` (Theme 2).
3. **Canvas node tree does not match how canvas art is written.** Whole scenes go into `paint`, cameras and parallax are re-done by hand, keys are meaningless (Themes 5, 6). Rethink as immediate mode for Canvas, and keep keys only where a backend retains objects.
4. **Interpolation API is too thin.** Scalar lerp, no previous model, no discontinuity signal (Theme 3).
5. **Host surface is wide and still misses the common cases.** Six BrowserHost entry points, three of them unused by examples, and none hosts a ClientHost or a custom stepper. Input readers do not compose with ClientHost (Theme 10).
6. **Resolution and layout are the example's problem.** No DPR default, no fit/aspect, no overlay slot (Themes 8, 9).
7. **Generated art has no home.** Four copies of the same offscreen-canvas helper; assets are URL-only (Theme 7).
8. **Pure building blocks without an owner** for level streaming and plugin config. The sim model grows host-only fields (Themes 12, 13).
