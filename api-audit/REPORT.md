# Arcadekit API audit: what the example games work around

Goal: find every place in `examples/` where code routes around a missing or awkward library feature. Use that evidence to name the rough spots in the API and how to fix them. Arcadekit is in alpha, so the fixes prefer removing and reworking over adding. The rendering layer gets the deepest treatment.

Method: four read-only agents each read a quarter of the 46 example folders in full. Their slice reports are in this folder (`audit-A.md` to `audit-D.md`), with `file:line` evidence for every finding. I read the whole rendering layer myself: `packages/arcadekit/src/browser`, `ui/Presentation.ts` and the Pixi, Three and vgpu adapters. I re-checked the claims this report depends on against the source. The audit itself ran nothing. The spike in `spike/effect-ui-pixi/` was run, and its numbers are in its `FINDINGS.md`. Findings are labelled *verified* (traced in code by me) or *reported* (from a slice report).

Paths are relative to the repo root. `src/` means `packages/arcadekit/src/`.

---

## 1. Headline numbers

| Signal | Count | Source |
|---|---|---|
| Example files that set up `pagehide` teardown by hand | 21 | grep, verified |
| Example files that create an offscreen `<canvas>` by hand | 12 | grep, verified |
| Example files that call `requestAnimationFrame` themselves | 13 | grep, verified |
| Canvas views whose entire output is one `h.paint` callback | 6 (rally, pong, level, abilities, quality, profiling background) | reported A, B, C, D |
| Examples that keep view state in a module-level `let` read by a renderer view | 8 (abilities, level, navigation, lighting, quality, dominoes, profiling, worker) | reported, spot-checked |
| `BrowserHost` entry points | 7 (`run`, `mount`, `mountEffect`, `restore`, `attach`, `view`, plus the overloads that accept three screen shapes) | verified |
| Entry points no example uses | `view`, `attach`, `restore`, `BrowserInput.open`, `Game.viewport` | grep, verified |
| Examples that use in-renderer child composition (`Renderer.Stage`) | 3 (relay, landing, audio), all Canvas | grep, verified |

The pattern is consistent. When the view API can't express something, the example leaves the API altogether rather than bending it. Seven of the 21 examples in slice D run their own frame loop. Four of the seven in slice B draw without a renderer at all.

## 2. Bugs found along the way

1. **Dominoes reallocates its shadow map every frame** (verified by code trace, not run). `examples/dominoes/dominoes-three.ts:51-66` sets shadows in `beforeRender`, guarded by `if (sun.castShadow) return`. The reconciler resets `castShadow` to `false` on every node every frame (`packages/three/src/Three.ts:142`). The light update disposes the shadow map whenever `mapSize` differs from `shadowSize ?? 512` (`Three.ts:219-222`). So the guard never fires. Each frame the map is disposed at 512 and set back to 1024, and the whole scene is traversed.
2. **Navigation's R key and Reset button diverge** (verified). R sends `Reset` through the renderer profile (`examples/navigation/navigation-canvas.ts:38`). The button also resets `tool`, `cursor` and the Picker (`:129-131`), because those live in closure variables outside any model.
3. **Docs describe APIs that no longer exist** (verified). `apps/docs/.../guides/renderers.md` passes `bindings` to `make`, but `Renderer.Controls` only has `profiles` (`src/browser/Renderer.ts:46-49`). `guides/game.md:124` says `onMount` receives `{ canvas, send, input, resize }`, but `Surface` has no `input` (`src/browser/viewport.ts:22-26`).
4. **`play-inspector.mjs:48` inlines a bundle without escaping `</script`** (reported A). `shared/standalone.mjs:16` does escape it.
5. **Crossfade fails at runtime on three of four adapters** (verified). `crossfadeMs` is accepted by the type of every renderer's tree `make`, but Pixi, Three (`src/browser/webgl.ts:25`) and vgpu (`packages/vgpu/src/device.ts`) fail with "Crossfades require the Canvas 2D adapter".

---

## 3. The rendering layer

### 3.1 How it works today

There are five ways to put a running game on screen, and three internal driver implementations behind them.

| Path | What it is | Internal driver |
|---|---|---|
| `BrowserHost.run(Canvas.scene(L).make({ size, view }), {}, canvas)` | A renderer that owns the canvas, single scene | `drivers.single` (`src/browser/drivers.ts:5-47`) |
| `BrowserHost.run(Canvas.scene(Tree).make({ size, view: h => [..., h.children.race(RaceView)] }))` | `Renderer.Stage`, with children composited inside one surface as batches, crossfades and view leases | `drivers.composed` + `layout.ts` + `viewLease.ts` + `crossfade.ts` |
| `BrowserHost.run(Browser.scene(L).make({ view: h => h.div(h.viewport(Board)) }), {}, element)` | HTML-first screen. Each viewport is a canvas with its own renderer | `viewport.ts` `surfaces` registry + `Presentation.attach` |
| `BrowserHost.view(canvas, { mount })` / `BrowserHost.attach` | Bring your own draw function or session | `BrowserHost.ts:170-276` |
| `Ui.overlay` + `Ui.mount`, `WorkerHost`, `Canvas.render/paint/drawNodes/withCamera`, public `Tick.driver` | HUD overlays, worker hosting, and off-host drawing | each its own |

Each driver re-implements input attachment, command routing, interpolation and drawing. Compare `drivers.ts:23-36`, `drivers.ts:62-102` and `viewport.ts:91-109`.

A renderer is built in three places at once:

- `Pixi.configure({ background, pixelRatio, scaleMode, beforeRender })` holds device settings and a global native hook.
- `.scene(L).withAssets(...)` binds the logic and assets.
- `.make({ size, profiles, view })` holds the logical size, input profiles and the view function `(h, model) => Content<Node>`.

Then `h.viewport(renderer, { profiles, key, input, label, onMount })` places it. The canvas identity comes from a WeakMap serial on the renderer object (`viewport.ts:129-135`).

### 3.2 What the examples run into

**R1. The view function sees only the simulation.** `view(h, model)` gets the sim model and frame data. It gets no props from its placement, no screen-local state, no previous model, no events from the last tick, no accessibility preferences and no host controls. Every example with a UI-driven view works around this.

- Module `let` plus `onEmit` writes. `abilities-canvas.ts:146-159`, `level-canvas.ts:27,87`, `navigation-canvas.ts:34-35,145`, `lighting-view.ts:13-36`, `quality-view.ts:18-21`, `profiling-view.ts:60,96-101`.
- Renderer factories that exist only to bake in a flag. `rally-track.ts:5-16` (`track(rivals)`), `dominoes-three.ts:45` (`boardView(scene, () => overhead)`), `lighting-three.ts:91` (`island(read)`). Because identity is the object, a fresh renderer remounts the canvas.
- Events recovered by diffing models. `abilities-canvas.ts:57-63`. The sim then grows render-only fields such as `grewAt` (`abilities.ts:20`).
- Pause and step stored in the deterministic model because the host's controls are private (`ai.ts:74,98-103`). They then leak into checkpoints and replays.

**R2. Four drawing vocabularies for one set of 2D concepts.** Slice D's table (`audit-D.md` Theme 5) has the details. In short:

- Canvas uses `fill: string`, a `Mat3` group, and `region` with `CanvasImageSource`.
- Pixi uses `fill: number`, `x/y/scale/rotation` props, and `frame` with `Asset.Texture | P.Texture`.
- vgpu has no group, no text and no camera.
- Batching comes in four protocols: a declarative array, a native `P.Particle`, a vgpu `Instance` row and a Three `Matrix4`.
- Background is set in `configure` for three adapters and doesn't exist for Canvas.

`examples/circuit` shows the cost. One game, three views. The vgpu version drops its title and status text. The Three version maps pixels to world by hand (`three-circuit.ts:13-15`).

**R3. The Canvas node tree is immediate mode pretending to be retained.** `drawNodes` repaints everything every frame. It uses keys for one thing only, which is throwing on duplicates (`Canvas.ts:190-194`). Nodes can only fill: there is no stroke, gradient, alpha, rotation or text alignment. So:

- Real art goes through `h.paint` or a private canvas, and the node tree adds ceremony.
- Examples generate throwaway keys with `String(nodes.length)` (ai, navigation, input, spatial).
- spatial draws dotted rings as hundreds of 1px circles.
- level re-implements camera and parallax by hand in `paint`, even though `camera` and `parallax` nodes exist.

**R4. Native escape hatches sit outside the reconciler.** `beforeRender` in Pixi, Three and vgpu is a module-level hook with no access to view state, and it mutates objects the reconciler owns. Bug 1 above is the direct result. The vgpu `effect` shader gets no resolution or time uniform, so `vgpu-circuit.ts:13` hard-codes `vec2f(960, 400)` (480x200 at a pixel ratio of 2).

**R5. The surface is the example's problem.** `pixelRatio` defaults to 1 (`Renderer.ts:191`), so output is blurry on HiDPI screens unless the example asks for more. The examples cope in four ways:

- `pixelRatio: 2`
- doubling every coordinate (ai, navigation)
- `min(devicePixelRatio, 2)` by hand (replication)
- reading `devicePixelRatio` every frame (testing)

Twelve files bake offscreen canvases at a hard-coded 2x. Logical size is fixed in `make`, and changing it means calling an imperative `resize` on the handle or the `onMount` surface.

**R6. Input belongs to the canvas element.** Keyboard listeners attach to the canvas (`src/browser/devices.ts:153-154`), and `pointerdown` steals focus (`:102`). Clicking any HTML button kills keyboard play. dominoes, profiling and input refocus the canvas in every button handler with `querySelector("canvas")?.focus()`. progression, dialogue and rollback listen on `window` instead.

Pointer input is also split. It comes in canvas NDC, `mouse` can't be zoned while `touch` can, and a trigger can't carry a position. So the sim does screen math (`spatial.ts:26` imports the canvas size). Picking always drops to `onMount` plus `addEventListener` plus `getBoundingClientRect`, and the same comment is copied between `ai-canvas.ts:69` and `navigation-canvas.ts:92`.

Profiles are declared in three places: the renderer, the viewport options and the child placement. relay declares one on the view that the placement always overrides (`relay-canvas.ts:13,42`).

**R7. Interpolation is one number at a time.** `h.lerp(m => m.x)` always blends the previous and current model (`src/browser/drawing.ts:8-19`). There is no Vec2 lerp, no access to the previous world for ECS rows, and no way to mark a teleport. Four examples guard it by hand: ai, navigation, level (`Math.abs(lerp - x) > 4 ? x : lerp`) and testing. landing and pong don't interpolate at all.

**R8. The host's useful controls are private and the bypass tools are public.** Pause, step, resume, hold and afterDraw live behind the `Host` symbol (`src/browser/controls.ts:4`), which only the inspector imports. Meanwhile `Tick.driver`, `Canvas.render`, `Canvas.paint`, `Canvas.drawNodes` and `Canvas.withCamera` are public. Together they make it easier to write your own loop than to use the host, and 13 example files do.

**R9. Renderers only draw sessions that BrowserHost ticks.** A `ClientHost` handle, a `Multiplayer.spectator` or a `Replica` client can't be given to a renderer. replication, rooms, server, rollback and testing drop the view layer completely. They hand-roll the frame loop, DPR, camera, input and (in three places) the prediction lead loop that `ClientHost` already owns.

### 3.3 Proposed redesign

> **Partly superseded.** Step 1 below deletes in-renderer composition and layers canvases with CSS. That is withdrawn, because layers are the point of the pattern: game, HUD and pause menu stack without extra logic. The spike in `spike/effect-ui-pixi/` keeps layers by making each renderer an Effect UI host, and section 3.7 gives the resulting structure. The Canvas half of Step 4 (Canvas as a pure painter) is also withdrawn, because a painter can't hold layers or child views. Canvas gets the shared 2D vocabulary plus a `paint` node instead. Steps 2, 3 and 5, and the Pixi, vgpu and Three parts of Step 4, still stand.

The principle is one host pipeline, one view contract, and a vocabulary that matches how each backend actually draws. Most steps delete code. The additions are listed separately in 3.4.

**Step 1. Delete in-renderer composition (`Renderer.Stage`).** Composition happens in exactly one place, which is `Browser.scene`. It already places renderers for the scene itself (`h.viewport`) and for children (`h.children.race(RaceView)`). The three Stage users (relay, landing, audio) become a `Browser.scene` that stacks child viewports with CSS.

- Deletes `layout.ts` (159 lines), `viewLease.ts` (72), `crossfade.ts` (38) and `drivers.composed`.
- Deletes the `Stage`, `Part`, `Placement`, `Children`, `Sized` and `Definition` types and the two `Make` overloads in `Renderer.ts`.
- Deletes `Retained.layers`, batch ids, negative layer ids and the `foreground` argument. `Device.present(batches, foreground, time)` becomes `present(nodes, time)`.
- Crossfade becomes a CSS transition on the child element and works on every adapter, not only Canvas.
- Tradeoff: two GL renderers placed as siblings use two WebGL contexts. No example composes GL children today, but a game that nests many Three panels would hit the browser's context limit. That is the one capability this step gives up.

**Step 2. One host pipeline.** `viewport.ts`'s surface registry becomes the only driver. A bare renderer passed to `BrowserHost.run` is wrapped as `Browser.scene(L).make({ view: h => h.viewport(R) })` internally, so `rink.ts` stays one line.

- Deletes `drivers.single` and `drivers.composed`, which is all of `drivers.ts` (138 lines).
- Deletes the `"tree" in screen` and `"logic" in screen` overload dispatch in `BrowserHost.ts`.
- Collapses the entry points to two. `BrowserHost.run(screen, target, options)` owns `runFork`, `pagehide` and a default error surface, which removes the bootstrap from 21 files. `BrowserHost.mountEffect` is the scoped form for callers who manage lifetime. `restore` becomes `{ checkpoint }` in options. Delete `mount` (the Layer form), `view` and `attach`.
- The source becomes a parameter. A local session, a `ClientHost` handle or a `Replica` client all supply `read`, `changes`, `send` and a clock. That brings replication, rooms and server back onto renderers and deletes their hand-rolled loops (R9).
- Move pause, step, resume and afterDraw onto the public handle and delete the `Host` symbol. Make `Tick.driver` internal and delete `Canvas.render`, `Canvas.paint`, `Canvas.drawNodes` and `Canvas.withCamera` from the public surface. With no public tool for a private loop left, the examples have to prove the host covers them.

**Step 3. One view contract with props.** A renderer is defined once.

```ts
const Board = Pixi.scene(Alpine).make({
  props: Schema.Struct({ zoom: Schema.Number }),
  view: (h, model) => ...   // h.props, h.previous, h.events, h.alpha, h.time
})
// placed with typed props, identity from the placement key
h.viewport(Board, { props: { zoom: h.local.zoom } })
```

- `props` comes from the placement, so `Browser.scene` local state flows into the canvas. This deletes the module `let`s, the renderer factories, the `identity(renderer)` WeakMap and the `onMount` state-sharing pattern.
- `h.previous` (the previous committed state) replaces `h.lerp`. Interpolation becomes ordinary code over two models, including ECS rows and wrapped values. A sim that teleports sets a field the view compares, as it does today, but with both states visible.
- `h.events` (the last committed tick's events) replaces prop diffing and render-only sim fields.
- `h.time` (seconds, `(tick + alpha) / hz`) replaces `h.tick / 60` and the `elapsed / spec.clock.hz` reads.
- Drop `dropped` and `backlog` from the view helper. They are host diagnostics, and the profiler can read them from the handle.
- `profiles` live on the scene's screen, not on the renderer and the placement as well. A viewport only says whether it takes pointer input.

**Step 4. Match the vocabulary to the backend.**

- **Canvas becomes a painter.** `Canvas.scene(L).make({ view: (ctx, h, model) => void })`. The host owns clear, the pixel ratio and the logical scale. `h.camera(camera, paint)` (today's `withCamera`) handles the camera. The `sprites.ts` helpers (`slice`, `tiles`, `bitmap`, `backdrop`) are already plain ctx functions and become the public sprite API.
  - Deletes the 14-variant `Canvas.Node` union, `Canvas.draw`, keys and `drawNodes`.
  - This is what every Canvas example with real art already writes. It removes the cliff between nodes and `paint` by deleting the node side.
- **Pixi and vgpu share one retained 2D vocabulary** defined in core, with one `Node` type and one `Draw` interface.
  - `group(key, Transform2D, ...children)` and `camera(key, Camera2D, ...children)`
  - `rect`, `circle`, `sprite(key, Asset.Texture, { frame })`, `text`
  - `instances(key, image, count, write(Instance))`
  - Colors are numbers. `Transform2D` is `{ x, y, rotation, scale, alpha }`.
  - One `Instance` row serves both adapters and `Particles.write`. Delete Pixi's `P.Particle` writer, the `P.Texture` image union and `Particles.sprite`.
  - Keys become optional. The default identity is sibling index plus tag. Explicit keys are only needed for identity that must survive reordering, which removes the `String(i)` noise.
- **Three keeps its 3D vocabulary with four cleanups.**
  - Accept arcadekit `Vec3` and `Quat` objects instead of tuples, which deletes the `Vec3.toTuple` and `Quat.toTuple` calls.
  - Put shadow configuration on the light node: size, bias, normalBias and ortho bounds. Derive `shadowMap.enabled` from it, and delete `Settings.shadows`.
  - Make background and environment props of the view root. Delete `Settings.environment` and the `beforeRender` background swap in lighting.
  - Keep one camera per view.
- **Delete `beforeRender` from all three adapters.** Each retained adapter keeps one in-tree native node that the reconciler owns: Three's `mesh`, vgpu's `draw`/`effect`, and a Pixi equivalent. Native objects then share the node lifecycle and can't fight it (Bug 1).
- **`configure` keeps only device options**: `antialias`, `preserveDrawingBuffer` and `scaleMode`.

**Step 5. The host owns the surface and the input root.**

- Delete `pixelRatio` and set the backing ratio to `devicePixelRatio`. `resolution` becomes a placement prop instead of a callback, which deletes the `Renderer.Resolution` callback type.
- vgpu effects get `resolution` and `time` uniforms, matching Three's RenderGraph. This deletes the hard-coded `vec2f(960, 400)`.
- Attach keyboard listeners at the host's target element instead of the canvas, and delete the `tabIndex` and focus-on-pointerdown handling in `devices.ts`. That removes every `canvas.focus()` workaround and the `window` keydown fallbacks.
- Replace `mouse`, `pointer`, `touch` and `touchAxis` position bindings with one pointer binding in the viewport's logical units. It is zone-able and covers mouse, pen and touch. Let `press` build its command from the sample for every source, not only pads. The sim stops importing canvas sizes, and profiling's DOM handlers go.

### 3.4 What this adds, honestly

Steps 1 to 5 remove far more than they add. These are the additions:

| Addition | What it replaces |
|---|---|
| `props` on renderer definitions and placements | module `let`s, renderer factories, `onMount` state sharing, `identity()` |
| `h.previous`, `h.events`, `h.time` | `h.lerp`, prop diffing, render-only sim fields, hand-computed seconds |
| `group` and `camera` in vgpu | nothing. vgpu needs them to reach parity with Pixi |
| Source-agnostic `BrowserHost.run` | `view`, `attach`, three hand-rolled network clients |
| vgpu `resolution`/`time` uniforms | hard-coded shader constants |

Open question: in-world text for vgpu. A shared 2D vocabulary either leaves `text` out (text goes to HTML over the viewport) or vgpu implements a glyph atlas. I lean toward leaving it out of the shared set and keeping Pixi's `text` as Pixi-only, but this is a product call.

### 3.5 Suggested order

Each step is one PR that ends in green tests and migrated examples, with no compatibility shims.

1. Delete `Renderer.Stage`, crossfade and view leases. Migrate relay, landing and audio to `Browser.scene` (Step 1).
2. Collapse the drivers into the viewport registry. Make the host controls public. Make `Tick.driver` internal and remove the off-host Canvas exports (Step 2, without network sources).
3. Add `props`, `previous`, `events` and `time`, and delete `lerp` and `onMount` state sharing (Step 3).
4. Turn Canvas into a painter (Step 4, Canvas).
5. Give Pixi and vgpu the shared 2D vocabulary, apply the Three cleanups and delete `beforeRender` (Step 4, retained).
6. Host-owned DPR and input root, plus the single pointer binding (Step 5).
7. Network sources for `BrowserHost.run` (Step 2, final part). This depends on the ClientHost work in 4.2.

Steps 1 and 2 are pure subtraction and unblock the rest.

### 3.6 What web games do for UI

This is research on how games built on Three.js, Pixi, Phaser, Babylon and PlayCanvas draw their HUD, menus and pause screens. Claims are labelled *source* (the primary source was read: docs, official templates or a game's own code) or *inferred*. Forum posts were not used as evidence.

**No survey or count of UI approaches exists that we could find.** The evidence is engine docs, official templates and the source of real games. npm downloads are a weak proxy and can't see HTML overlays at all, since those need no package.

| Engine | Default for menus and HUD | Evidence |
|---|---|---|
| Three.js | HTML over the canvas | The manual calls HTML "generally the easiest and fastest manner", "used for descriptive overlays in most three.js examples" (`manual/pages/creating-text.html`). Krunker's HUD and menus are DOM. Bruno Simon's 2025 portfolio uses DOM modals. HexGL draws its HUD on a second 2D canvas and its menus in DOM. In-canvas options exist: a second scene with an orthographic camera (`examples/webgl_sprites.html`), CSS2D/CSS3D renderers and pmndrs/uikit. *source* |
| Pixi | In the canvas, from Pixi display objects | The official create-pixi "Game" template ships `@pixi/ui`. In pixijs/open-games, `Navigation` keeps one current screen and one current popup. `presentPopup` turns off `interactiveChildren` on the screen below and awaits `screen.pause()`. The pause popup blurs the screen beneath it, which keeps drawing (`puzzling-potions/src/utils/navigation.ts`). The newer open games still put a hidden `<input>` and a `pointer-events: none` DOM overlay over the canvas for text entry and keyboard handling. *source* |
| Phaser | A parallel UI scene in the canvas | The docs call it "common practice to have a Scene which only handles the UI". The official pause example runs `this.scene.pause(); this.scene.launch('sceneB')`. A paused scene keeps rendering and stops updating. DOM elements sit in one container above the canvas and can't interleave with sprites. *source* |
| Babylon | Babylon GUI, drawn into a texture | One fullscreen GUI per scene, "not intended to be used with WebVR". In VR the GUI goes on a mesh. *source* |
| PlayCanvas | Both, chosen by purpose | "HTML suits menus, settings, forms, chat, text entry, long text and anything that needs to be accessible. In-canvas UI suits HUDs and interfaces in the scene or in XR, anything that must be drawn in the same frame as the scene or appear in a capture of the canvas" (developer.playcanvas.com, user-interface/html-and-css). *source* |

Patterns every engine shares:

- **A pause is two steps.** One shows the menu. The other stops game time: Phaser's `pause()`, PlayCanvas's `app.timeScale = 0`, Pixi's `screen.pause()`. The game keeps drawing under the menu everywhere. *source*
- **A modal blocks input to what is under it.** Pixi turns off `interactiveChildren` on the screen below. HTML overlays use `pointer-events: none` on the container and `auto` on controls. Keys typed into an HTML field still reach the game's keyboard listeners unless the overlay stops them. PlayCanvas documents a player typing their name and walking forward at once. *source*
- **Even canvas-first games use DOM for text entry and focus.** Pixi's open games use hidden inputs, and Phaser's DOM elements exist for forms. *source*
- **Accessibility pushes menus to HTML.** In-canvas UI can't be read by screen readers or reached with Tab. *source*
- **HTML-in-canvas isn't ready to build on.** The WICG proposal draws DOM into a canvas or a GPU texture, and Three.js and PlayCanvas already wrap it. PlayCanvas's docs say it is on by default only in Chrome 157 and later, so a fallback is still required. *source*

What follows for arcadekit:

1. In-canvas layers match Pixi, Phaser and Babylon practice. They are also the only option that works in XR and appears in canvas captures. Keep them. *inferred*
2. "The pause menu shows when its child scene exists" is Phaser's `launch` plus `pause` and Pixi's `presentPopup`. Arcadekit already stops game time through scene state, so the second step comes free. *inferred*
3. The missing piece is input. A modal child has to block input to the layers under it. The spike delivers every key to every element with a handler, so it doesn't do this yet. *source* for the spike, *inferred* for the requirement
4. HTML over the canvas has to be first-class, not a workaround. It's what Three.js games ship, and every engine needs it for text entry. Section 3.7 gives it one place to live. *inferred*

### 3.7 Two kinds of view and one seam

The spike makes every renderer an Effect UI host (`spike/effect-ui-pixi/FINDINGS.md`, round 2, public API only). That raises a structural question. If an HTML screen and a Pixi view are both Effect UI components, what may a Pixi view do? HTML screens have all of Effect UI: a Model, Commands, queries, the kit, forms, focus and accessibility. A canvas can't support most of that. A user who sees one component model will expect one set of features.

Three shapes were considered.

| Shape | What it is | Why not, or why |
|---|---|---|
| A. One component model | Canvas vocabularies are just more Effect UI tags. A Pixi view gets a Model, `update`, Commands and queries. | Features that can't work in a canvas (focus, forms, accessibility, the kit) would type-check and then fail. Every adapter would have to support the whole Effect UI surface. This is the confusion to avoid. |
| B. Canvas tree with DOM nodes inside | Like Phaser's DOM elements or drei's `<Html>`, a view tree can hold HTML nodes. | DOM can't sit between canvas layers, as Phaser's docs say. So the tree would claim an order it can't draw. Three.js games, which mostly use DOM, would get the weaker path. |
| C. Two kinds and one seam (recommended) | HTML screens and canvas views are different things, with typed placement between them. | Each kind only offers what it can do. The compiler rejects mixing them once canvas nodes have their own type (change 1 below). |

Shape C in detail:

- **A screen** is an Effect UI HTML component bound to a scene. It has all of Effect UI. It places child screens with `h.children` and canvas views with `h.viewport`.
- **A view** is a pure drawing of one scene into one renderer, `(h, model) => tree`. It has no Model, Commands or queries. Effect UI is how the host reconciles the tree, not something the view's author programs against. `h` carries `children`, `previous`, `alpha`, `time`, `props` and `size`. Input goes through profiles, as today.
- **The seam is the viewport.** Its children are HTML drawn over the canvas, in the canvas's logical coordinates. Arcadekit owns the overlay container. It sizes it to the canvas and sets `pointer-events: none` with `auto` on controls. It keeps keys typed into overlay controls away from game input. An overlay child placed with `modal: true` turns off the input profiles of the canvas under it while it is present. A HUD-style overlay isn't modal and leaves game input alone. The same rule applies to a canvas `menu` layer.
- **The names differ.** Today both kinds are written `X.scene(L).make({ view })`. Rename them to `Browser.screen(L).make({ view })` and `Pixi.view(L).make({ size, draw })` (change 2 below).
- **The types enforce the split.** A view's tree takes only its renderer's elements and child views of the same renderer. A screen's tree takes HTML, viewports and child screens. Passing a screen into a Pixi layer, or a Pixi view into a `div`, fails to compile.

A child scene's parent chooses where the child draws by what it passes. The same `Pause` scene can be a canvas layer:

```ts
export const RelayView = Pixi.view(WindRelay).make({
  size: [480, 160],
  draw: (h, model) => stage(
    layer("game", rect("surface", { width: 480, height: 160, fill: 0x102a43 }), h.children.race(RaceView)),
    layer("hud", model._tag === "Racing" && !model.paused && text("hint", { x: 24, y: 120, value: "P to pause" })),
    layer("menu", h.children.pause(PauseView)))
})
```

Or HTML over the canvas:

```ts
export const RelayScreen = Browser.screen(WindRelay).make({
  view: (h, model) => h.viewport(RelayView, { label: "Wind Relay", scale: 2 },
    model._tag === "Racing" && Browser.overlay(Chat(h, {})),          // non-modal: game input stays on
    h.children.pause.active && Browser.modal("Paused", PauseMenu(h)),   // real buttons, focus, Tab, screen readers
    model._tag === "Results" && Browser.modal("Results", ResultsMenu(h, model.ticks)))
})
```

This second snippet is the code the overlay spike ran (`spike/effect-ui-pixi/relay-overlay.ts`). `PauseMenu` and `ResultsMenu` are plain functions of the parent's `h`, not child screens. Change 3 below explains why.

Where each belongs, following PlayCanvas's documented split and the practice in 3.6. Canvas layers are for the HUD, labels in the world, XR and anything that must appear in a capture. The HTML overlay is for menus, settings, forms, text entry, long text and anything that must be accessible. The docs should show that default, and keep the canvas `menu` layer for games that want menus drawn in the art style.

What it adds and removes:

- **Adds** HTML children on `h.viewport`, plus the input rules for them.
- **Removes** `Ui.overlay`, `Ui.mount` and `Ui.custom` (`src/ui/Ui.ts`), the separate HTML-over-game path that only `examples/audio/hud.ts` uses. It also removes every hand-positioned HTML overlay and `canvas.focus()` workaround once Step 5's host-owned input root lands.

Two open questions remain:

- **Where in-canvas menus keep cursor state.** A canvas menu's state (which item is highlighted) has to live in its scene, because a view has no Model. An HTML menu can keep it in Effect UI. That seems right, since the sim already owns menus in relay, but it should be confirmed against a real menu.
- **Whether a view may ever use a Command**, for example to play a sound on a button. Shape C says no and routes it through an intent. This needs checking against the audio example.

#### What the overlay spike changed

The overlay spike ported relay to this shape (`spike/effect-ui-pixi/FINDINGS.md`, round 3). Its browser check passed the full flow lobby → race → chat → pause → Tab to Continue → results → Back to lobby. Its input counters showed these results (*measured*):

- **The chat field kept its keys.** 6 keys typed into it never reached the game.
- **The modal blocked game input.** Space under the pause modal never reached the game.
- **Tab reached the menu.** A single Tab landed on Continue, and the chat under the modal couldn't take focus.
- **Rendering stayed in one frame.** The canvas committed once per frame, 138 of 138. The HTML root committed just before each canvas commit, so both paint in the same frame.
- **The compiler rejected each mix.** A tsc check confirms 13 expected type errors, each on its intended line.

Six changes follow from it.

1. **The split needs an arcadekit node type.** Effect UI's `View.Element` doesn't record which renderer it belongs to. With plain constructors, an HTML button compiled inside a Pixi layer and a Pixi rect compiled inside a `div`. An opaque `Pixi.Node<Msg, R>` type closes that gap. Without it, the claim that the compiler rejects mixing is false (*measured*).
2. **The canvas kind uses `draw`, not `view`.** `Browser.screen(L).make({ view })` keeps Effect UI's own key, so it reads as Effect UI. `Pixi.view(L).make({ size, draw })` has no `init`, `update` or `view`, which makes it visibly a different kind. Type errors then name the kind (*judgment*).
3. **A child screen can't send its parent's messages.** Pause's Continue is a WindRelay message, so a screen bound to the logic-free `Pause` scene can't send it. The spike made the menus plain functions inside WindRelay's screen, shown while `h.children.pause.active` is true. The type error for the mistake is unreadable ("not assignable to '(payload: PointerPayload) => undefined'"). The likely fix is Effect UI's own child events, mapped at the placement, as relay's Canvas version maps keys today. A child screen would emit `Continue`, and `onEmit` would turn it into the parent's intent. This is not yet tried (*inferred*).
4. **`overlay` and `modal` accept `null`** and vanish with an absent child. A first version wrapped `null`, which left a modal blocking input with nothing on screen (*measured*).
5. **Game input needs a focus policy.**
   - Escape in an overlay field should give keys back to the game. Today focus stays in the chat after sending, and only Shift+Tab leaves it.
   - `preventDefault` should apply only to keys a binding used. The spike prevents only scrolling keys, because its key broadcast can't report use.
   - A modal should take focus when it opens, for screen-reader users.
6. **Memoise the HTML root's props.** It re-renders every frame, at 0.300 ms p50 (*measured*). This is optional.

What stays awkward is that one scene needs two definitions to use an HTML menu, `RelayScreen` and `RelayView`, both bound to WindRelay. `h.children` takes screens on one helper and views on the other. The scene tree and the drawing tree also diverge. Pause is a child scene, but on the HTML side nothing draws "the Pause scene". The parent checks `.active` and draws a menu itself. That gives up the property layers were kept for, where a child's view shows because the child exists.

---

## 4. Rough spots outside rendering

Shorter, because the user asked for depth on rendering. Each item lists its evidence and a fix that removes or reworks rather than adds.

### 4.1 Clock and scene shape
- **Turn-based games can't use the host** (reported C, D). progression, dialogue, inventory and turns step by hand, about 330 lines in total, because the only clock is `Tick.fixed`. Fix: make `clock` optional. A clockless scene steps once per dispatched message batch.
- **Physics scenes only exist inside an Effect** (reported C). The Rapier integration supplies components and systems after WASM loads, so dominoes and profiling build scene and view inside `Effect.gen` and name types with `Effect.Success<typeof dominoes>["scene"]`. Fix: split the static schema from the solver instance, which becomes a requirement provided at run time.
- **Stateless scenes used as screens** (reported C). relay defines `Lobby`, `Pause` and `Results` as logic-free scenes only to get a slot with its own view and input. With Step 3, a parent can place a plain view with its own props instead.

### 4.2 Networking
- **Prediction lead loop written three times** (reported A). `rooms-view.ts:104-113`, `rooms-service.ts:24-36` and `replication-view.ts:111-115` repeat what `ClientHost` does (`src/client/ClientHost.ts:74-84`), because `ClientHost` only covers players reached through `join`'s `Assignment.connect`. Fix: one client host that accepts an open connection and covers spectators and Replica players.
- **Replica leaves playback time to the caller** (reported A). `replication-view.ts:82-84` estimates the render tick from packet arrival. Fix: the client host owns that clock (same rework).
- **`Transport.Connection` carries untyped strings** (reported A, B, D). This produced the rooms lobby polling protocol, the server handshake `JSON.parse`, and the 45-line RPC adapter in `social/socket.ts`. Fix: a schema-typed channel on the connection, replacing the string send/receive.
- **`arcadekit/rooms` only exports `SessionAuth`** (reported A), a leftover from #842. Fold it into `server` and delete the subpath.

### 4.3 Identity and module APIs
- **Player identity is split three ways** (reported A). Logic uses slots (`players[0]!`), `Multiplayer.bind` uses names, and `inputOf` takes member ids. Pick one. Either bind names into the scene, or make `inputOf` take a slot and return neutral input when it's absent.
- **`Abilities.Status` stops short** (reported A). Cast progress and "ready in" are rebuilt in the view from internal values the library already computes (`abilities/internal.ts:60-69`). `Spells.get(...).charges!.recharge!` needs two non-null assertions.
- **Feature modules don't plug into the host** (reported D). Camera2D follow and shake, `Quality.adaptive`, Captions, Focus and Haptics are bring-your-own-loop utilities. Haptics and Captions are handed accessibility settings instead of reading the mounted `Accessibility` service, and `matchMedia("(prefers-reduced-motion)")` is read raw in abilities and particles.
- **Procedural art has no asset home** (reported B, D). Twelve files bake offscreen canvases with no lifetime, and assets are URL-only, so level and assets inline `data:` URLs. With the Canvas painter (Step 4) and a host-provided pixel ratio, a bake becomes ordinary user code at the right ratio. An `Asset.texture` generator is the one addition worth considering.
- **WorkerHost is a second, weaker host** (reported D). It has no loop, no input, no renderer, an optional `buffer` and no model in the frame. Fold it into `BrowserHost` as an option once Step 2 lands.
- **Smaller warts** (reported D, B):
  - A send ticket doesn't resolve to its own events (`events[0]!`).
  - `$.cancel` doesn't stop a timer already due this tick (`players/round.ts:40`).
  - There is no `remaining(state, key)` timer reader.
  - Plugin config feeds only the build hash.
  - `Behavior.State` doesn't keep the active path.

---

## 5. Where the evidence is thin

- The Pixi and vgpu claims rest on one example each (`circuit`), plus the adapter source and the docs. The shared-vocabulary proposal is driven by the adapter code more than by example pain.
- The context-limit tradeoff in Step 1 is from general WebGL knowledge, not measured here. Step 1 is withdrawn (see 3.3).
- Section 3.6 rests on docs, official templates and a handful of games read in source. No survey of UI approaches exists that we could find, so "most Three.js games use DOM" rests on the manual and four games.
- The two-kinds structure and the viewport overlay in 3.7 were prototyped on relay only. Mapping child screen events (3.7, change 3) has not been tried.
- No example was run. Bug 1 is a code trace. A browser check that counts `WebGLRenderer.info.memory.textures`, or watches the shadow map's identity across frames, would confirm it.
