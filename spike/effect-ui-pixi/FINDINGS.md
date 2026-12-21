# Spike: arcadekit renderers as effect/ui Hosts (Pixi)

Verdict after round 3: **shape C works, with six changes.** HTML screens and Pixi views stay apart at compile time. The overlay input rules hold with no input code in the game. Both roots paint in the same frame. The changes are listed under Round 3.

Verdict after round 2: **viable on effect/ui's public API alone.** Every remaining change is on arcadekit's side. Round 1 verdict, kept for the record: **viable with changes.** The tree model works for game views. Wind Relay runs end to end on an effect/ui Pixi host with child scenes as components in three layers. The cost is per-frame allocation in effect/ui's element builders. With plain data nodes the host path matches `@arcadekit/pixi` within noise at 2000 and 5000 rects. With the builder API it costs 1.3x to 1.9x as much, in four runs.

Claims are labelled **measured** (a run in this folder produced it), **inferred** (read from source, not run) or **guess**.

## Round 3: HTML overlay (shape C)

Round 3 asks whether shape C from `api-audit/REPORT.md` section 3.7 reads clearly and works. HTML screens have all of Effect UI. Canvas views are pure drawings into one Pixi root. The viewport is the only seam between them. The worry is that people will expect the Pixi side to have what the HTML side has. Arcadekit's side is in `arcade-view.ts` and `arcade-screen.ts`. The game is `relay-overlay.ts`. The proofs are `check-overlay.mjs`, `types-overlay.ts` and `types-overlay.mjs`. Round 2's files are unchanged, apart from a new page in `build.mjs`.

### The shape as built

```ts
export const RelayView = Pixi.view(WindRelay).make({
  size: SIZE,
  draw: (h, model) => stage("stage",
    layer("game",
      rect("surface", { x: 0, y: 0, width: SIZE[0], height: SIZE[1], fill: 0x102a43 }),
      bind("lobby", h.children.lobby(LobbyView), "Enter", new Start({ runId: "practice" })),
      bind("race", h.children.race(RaceView), "KeyP", new PauseRun())),
    layer("hud",
      model._tag === "Racing" && !model.paused && text("pause", { x: 24, y: 120, value: "P to pause" })))
})

export const RelayScreen = Browser.screen(WindRelay).make({
  view: (h, model) => h.viewport(RelayView, { label: "Wind Relay", scale: 2 },
    model._tag === "Racing" && Browser.overlay(Chat(h, {})),
    h.children.pause.active && Browser.modal("Paused", PauseMenu(h)),
    model._tag === "Results" && Browser.modal("Results", ResultsMenu(h, model.ticks)))
})
```

- **Names.** HTML is `Browser.screen(L).make({ view })` and canvas is `Pixi.view(L).make({ size, draw })`. The screen keeps effect/ui's own `view` key, the one `Html.component(...).make({ init, update, view })` uses, so it reads as Effect UI. The canvas `make` has no `init` or `update`, and its function is `draw`. The report suggested `Pixi.view(L).make({ view })`, which puts the same key on both kinds at the exact spot people write them. Type errors name the kinds as well: "Argument of type 'Screen<"screen", ...>' is not assignable to parameter of type 'View<...>'". This is a judgment from writing and reading the code, not a measurement.
- **The viewport.** `h.viewport(view, options, ...overlays)` renders a `div` with the canvas and an overlay container. The container is the canvas's logical size (480×160) scaled by `scale` with a CSS transform, so overlay CSS is in canvas pixels. A `Mount.make` on the canvas creates the Pixi renderer, mounts the Pixi root and registers the root with the frame loop.
- **Overlays** stack in argument order, each a full-size layer. `overlay(content)` is a plain layer and `modal(label, content)` a modal one. Both pass `null` through, so an overlay vanishes with an absent child.
- **The menus** are HTML view functions with real buttons: Continue and Quit to lobby on pause, Back to lobby on results. The chat is an Effect UI component with its own Model.

### What worked

All three input rules held with no input code in the game (**measured**, `check-overlay.mjs`, three passing runs).

| step | asserted |
|---|---|
| lobby | The overlay box equals the canvas box, 960×320 CSS px. `elementFromPoint` over the overlay hits the canvas. |
| Enter | The race starts and the chat textbox is present. |
| click chat, type `a b p`, Enter | The field holds `a b p`, then sends it as a chat line. Charges are still 2 and the race isn't paused. The overlay counted 6 keys and the game 0. |
| click canvas, P | Focus is on the body. The pause dialog opens. The game counted 1 key. |
| Space | Charges unchanged. The modal counted 1 key and the game 0. |
| Tab | One Tab lands on Continue. `getByRole("button", { name: "Continue" })` finds exactly one. The chat under the modal never takes focus. |
| Enter | The race resumes, the distance grows and the dialog is gone. |
| race ends, click Back to lobby | The Results dialog reads "Finished in 100 ticks". Then the lobby shows and the chat is gone. |

How the rules are enforced, all in `arcade-screen.ts`:

1. **Keys typed into overlay controls.** The canvas mount adds one `keydown` listener on the document. A key whose target is inside the viewport's overlay container never reaches the Pixi root.
2. **Modal.** At each key the listener looks for a modal layer in the overlay container (`:scope > [data-arcade-modal]`). The DOM is the record, so "while present" is exact: the flush that adds the dialog also turns game input off. The seam sets `inert` on overlays placed before a modal, which is why Tab skips the chat.
3. **Non-modal.** A plain overlay changes nothing for keys outside its controls. P reached the race with the chat on screen.
4. **Pointer.** The overlay container has `pointer-events: none`. A stylesheet the mount injects gives `auto` to buttons, fields and other controls, and to modal layers, which therefore block the canvas.

Two roots fed from one frame works (**measured**). Each animation frame the loop steps the session and builds one frame with `project()`. It calls `html.setProps(frame)`, then `setProps` on each registered Pixi root. A probe on effect/ui's public `Renderer.onFlush` showed the HTML root had committed exactly once before each per-frame Pixi commit, in 148 of 148, 140 of 140 and 138 of 138 frames. The one other Pixi commit is the root's mount. So both roots commit in the same microtask checkpoint, HTML first, and paint together. Pixi commits per animation frame were `{1: 148}`, `{1: 140}` and `{1: 138}`, and the Pixi root mounted once per run.

The compiler enforces the split (**measured**). `types-overlay.ts` has 13 `@ts-expect-error` lines and passes `tsc`. `types-overlay.mjs` strips the directives, recompiles, and checks that every error lands on a directed line and nowhere else.

- In a Pixi layer, a child screen (`h.children.pause(PauseScreen)`), an Effect UI component, an HTML element and an overlay all fail.
- In HTML, a child view (`h.children.race(RaceView)`), the view object, a Pixi node, `RelayView.component` and a Pixi node inside an overlay all fail.
- The viewport rejects an unsized view, another scene's view and a screen.
- A child screen can't send its parent's message (awkward point 2).

Typing into the chat while the HTML root re-rendered every frame lost no characters.

### What was awkward

1. **effect/ui can't enforce the split by itself.** `View.Element` and `View.Child` carry no vocabulary, and a component call takes any `View.HelperBase`. With round 2's constructors, `layer("menu", html.button("Continue"))`, `layer("menu", Note(html, {}))` and `html.div(rect(...))` all compile (**measured**, a throwaway file under `tsc`, deleted). Only the runtime would catch them. So `arcade-view.ts` types Pixi nodes as an opaque `Node<Msg, R>` that is not a `View.Node`. That costs two casts where the constructors hand round 2's records to effect/ui. Every rejection in the type check except the screen-versus-view placements rests on this type.
2. **A child screen can't drive its parent.** Continue and Back to lobby send WindRelay's messages. A screen bound to Pause sends only Pause's messages, and Pause has none, so the menus can't be child screens. They are view functions in WindRelay's screen, shown while `h.children.pause.active` is true. That reads fine, but Pause and Results now have no view of their own anywhere. The type error for trying reads badly: "Argument of type 'Continue' is not assignable to parameter of type '(payload: PointerPayload) => undefined'". Round 2's canvas menus hit the same wall and wrapped a parent key binding around the child placement.
3. **One scene with a screen and a view.** `RelayScreen` and `RelayView` are both bound to WindRelay and read the same frame. The screen is what you mount, and the view is what its viewport shows. That part reads clearly. The confusing part is that `h.children` exists on both helpers with different rules: on the screen it takes screens, on the view it takes views. `h.children.race` is placed only in the view, and `h.children.pause` is only read (`.active`) in the screen. The view's HUD still reads `model.paused` for the same fact. A reader has to know which `h` they are in. The compiler does catch the wrong kind.
4. **Overlays around child placements.** A child placement is `null` while the child is absent. The first `modal()` wrapped that `null` in a layer, so a modal would have blocked game input with nothing on screen. The type check exposed it, and `overlay` and `modal` now pass `null` through.
5. **The Pixi root needs a registry.** The root is created inside the HTML tree's canvas mount, but its props can't flow through the HTML flush without a frame of lag. So the mount registers the root with a `Viewports` service and the loop feeds it directly, in about 10 lines. Two places now know about each Pixi root. The HTML root also re-renders every frame, because `project()` makes fresh props (round 1, friction 8). Its setProps to commit was 0.300 ms p50 in all three runs, and 0.600 to 0.700 ms p95 (**measured**). The Pixi root only exists after the first HTML commit plus Pixi's async `init`, so the canvas is blank for the first frames (**inferred**, not counted).
6. **Focus and default actions.**
   - The Pixi key broadcast can't say whether a binding used a key, so the viewport can't call `preventDefault` only for used keys. It prevents the scrolling keys (Space, arrows, Page Up, Page Down) and keeps every other default, which keeps Tab working. Round 2 prevented every key, which would break Tab here.
   - A HUD field keeps focus. After sending a line, focus stays in the chat. Escape does nothing. Shift+Tab gets back to the page, and Space then boosts (**measured**, a scratch run). The flow clicks the canvas instead.
   - The modal doesn't take focus when it opens. The flow needs that, since Space under the modal must be blocked rather than press Continue. A screen-reader user expects focus inside an `aria-modal` dialog, though. effect/ui's `dialog.modal(true)` moves focus, but it uses the top layer, which leaves the overlay's logical coordinates and makes the whole page inert.

### Line counts

Code lines, without blanks and comments.

| | round 2 `relay-pixi.ts` | round 3 `relay-overlay.ts` |
|---|---|---|
| Lobby and race views | 13 | 13 |
| Pause and results | 12, two Pixi views | 9, two HTML view functions |
| Root | 22, one Pixi view with three layers | 25: `RelayView` 18, `RelayScreen` 7 |
| Chat | none | 15, an Effect UI component |
| View and screen code | 47 | 62, or 47 without the chat |
| Loop and boot | 75 | 2 |
| Whole file | 134 | 76 |
| Game CSS | none | 9 rules, in `build.mjs` |

Without the chat, the view and screen code is the same size. The loop moved to arcadekit's side. `arcade-screen.ts` is 198 code lines and `arcade-view.ts` 64. They hold the screen constructor, the seam, the input rules, the view constructor, the opaque nodes and the loop.

### Verdict on shape C

Yes. The two kinds read differently, mixing them fails to compile, the input rules hold with no game code, and both roots paint in the same frame. Change these parts.

1. **Make the split an arcadekit type.** Canvas nodes need an opaque type, because effect/ui's own types allow every mix (awkward point 1). Section 3.7 says the compiler rejects mixing. That holds only with this type.
2. **Rename as built.** `Browser.screen(L).make({ view })` and `Pixi.view(L).make({ size, draw })`.
3. **Decide how a child screen reaches its parent.** The cheapest answer is documentation: a menu that sends the parent's messages lives in the parent's screen, gated on the child slot. The alternative is a child screen `onEmit` mapped at the placement, which needs screens to declare events. Either way, the type error for a parent message in a child screen needs a better message.
4. **Overlays take `null`** and vanish with absent children.
5. **Give the input root a focus policy.** Escape in an overlay field should return keys to the game. Call `preventDefault` only for keys a binding used, which needs key routing that reports use (round 1, item 5).
6. **Optional: memoise the HTML root's props**, so it re-renders only when its scene or a child's status changes. It costs 0.3 ms per frame now.

Not tested: a child screen placed in an overlay at runtime (only in the type check), a second viewport, pointer input on the canvas, a view's requirements (`R`) reaching the Pixi root, and HiDPI (`devicePixelRatio` was 1).

### Casts

None in `relay-overlay.ts`. Thirteen at boundaries (**measured** by grep).

| file | count | where | why |
|---|---|---|---|
| `arcade-view.ts` | 4 | `node`, `inputs`, the draw result, `Object.create` (returns `any`) | The opaque `Node` over round 2's records, and Presentation's helper retyped as `Draw`. |
| `arcade-screen.ts` | 4 | the loop's `send` and `step` | As in round 2: arcadekit's `Session` API. |
| `arcade-screen.ts` | 3 | the `Schema.Any` mount arg (`any`), `child as Frame`, `logic as L & Runnable<L>` | The mount carries the view by identity. Presentation types children as plain snapshots. `Session.open` on a generic scene. |
| `arcade-screen.ts` | 2 | `window.arcade`, `state as { model }` | Test hooks. |

`seam` also takes `Html.H<any>`, because Presentation's message type isn't exported. There are five non-null assertions, on `defaultView`, `nextElementSibling` and two lookups.

### Grep proof

```sh
$ grep -nE "effect/dist|ui/internal|html/internal|node_modules" spike/effect-ui-pixi/*.ts spike/effect-ui-pixi/*.mjs
(no output)
```

Every effect import is a public entry point: `effect`, `effect/HKT`, `effect/ui` and `effect/ui/html`.

### Shots and other checks

`shots/overlay-race-chat.png`, `overlay-pause.png` and `overlay-results.png`. I looked at all three. The race shot shows the Pixi track, runner, boost count and "P to pause", with the chat at the canvas's bottom right holding the sent line "a b p". The pause shot shows the dimmed race under "Paused", Continue with its focus ring, and the inert chat beneath. The results shot shows "Finished in 100 ticks" over a Back to lobby button.

`check-relay.mjs` still passes (`{1: 151}` and `{1: 158}`), and so do `check-mixed.mjs` and a one-rep bench smoke at 500 and 2000 rects. Round 2's shots changed only in the runner's position, so they were restored.

```sh
node spike/effect-ui-pixi/build.mjs
node spike/effect-ui-pixi/check-overlay.mjs
node spike/effect-ui-pixi/types-overlay.mjs
npx tsc -p spike/effect-ui-pixi/tsconfig.json
```

## Round 2: public API only

Round 2 asks whether the approach holds on effect/ui's public API alone, since we cannot change effect/ui. It does. The code in this folder is now the round 2 code. Sections 1 to 5 below describe round 1, and their rerun flags `build=data`, `build=props` and `flush=microtask` no longer exist.

### What changed

- **No internal import.** `CurrentExecutor`, the manual executor and `drain()` are gone. Scheduling is effect/ui's default. The rAF loop steps the sim and calls `root.setProps(...)`. effect/ui flushes on the following microtask, and the host's `commit` calls `renderer.render(stage)`. This rests on one documented line in `Renderer.d.ts` (`Host`): "`commit` is called once at the end of each flush and after mounting, for hosts that apply changes in a batch."
- **Typed plain-record constructors.** `pixi-ui.ts` exports `rect(key, props)`, `circle(key, props)`, `text(key, props)`, `container(key, ...children)`, `layer(key, ...children)`, `stage(key, ...children)` and `on(key, handlers, ...children)`. Each returns a public `View.Element` record. Empty `attrs`, `handlers` and `eventOptions` share one frozen `{}` of our own, and leaves share one frozen `[]`. Groups normalise holes and arrays with the public `View.children`. Leaves return `Element<never>`, and groups infer `Msg` and `R` from their children and handlers. There are no casts in the constructors or at any call site.
- **Handlers** go through `on(key, { keydown }, ...children)`, which writes the handlers record straight into the element with no copy.
- **Ported.** Relay keeps its three layers (`game`, `hud`, `menu`) and its placements, with `const { stage, layer, container, on, rect, circle, text } = Pixi`. The bench and `mixed.ts` use the same constructors. `mount` takes `Component.PropsInput<Props>`, which removed round 1's `props as never` and the cast on its result.

The types reject a wrong message, an unknown prop and a missing prop (**measured**, a throwaway file run through `tsc` and deleted). A `keydown` handler in `RaceView` that returns `Start` fails with "Type 'Element<Start, never>' is not assignable to type 'Content<Value<"Boost", {}>, any>'". `rect` with `radius` fails with "'radius' does not exist in type 'RectProps'".

### Grep proof

```sh
$ grep -nE "effect/dist|effect/ui/internal|node_modules" spike/effect-ui-pixi/*.ts spike/effect-ui-pixi/*.mjs
(no output)
```

Every effect import is a public entry point: `effect`, `effect/HKT`, `effect/ui` and `effect/ui/html`.

Remaining casts, 42 in all (**measured** by grep, comments excluded). None is in the element constructors or a view.

| file | count | where | why |
|---|---|---|---|
| `pixi-ui.ts` | 19 | Host `setProp`, `redraw`, `nextOf`, `commit` | `Renderer.Host.setProp` takes `value: unknown`, so the host narrows each prop (15). Pixi types children as `ContainerChild` and the graphic as `Container` (4). |
| `arcade-pixi.ts` | 4 | interpolation slot | `Presentation.host` passes a `Snapshot` without `previous` and `alpha` (round 1 friction 9, an arcadekit type). |
| `relay-pixi.ts` | 6 | loop and test hooks | `Session.send`/`step` through `Effect.runSync` (4, arcadekit's API), `window` test globals (2). |
| `bench.ts` | 5 | harness | `window` test globals (3), the adapter side's `open` and `draw` (2). |
| `mixed.ts` | 8 | composite host | Routing `Host<Node>` and `Host<P.Container>` calls through one host (round 1, not changed). |

### Public-API limits hit

1. **The constructors cannot live on `h`.** `View.Vocabulary` types `tags` as `Readonly<Record<string, ElementBuilder<any, any, any, any>>>`, and its doc says "The runtime half of a vocabulary: its root element builders, installed on `h`". A plain function there needs a cast, and works only because `View.makeHelper` copies `tags` onto the helper's prototype (**inferred** from `View.js:1083`), which is not a documented contract. So the vocabulary has `tags: {}` and the constructors are module exports. In a view that reads `rect("track", {...})` instead of `h.rect("track", {...})`.
2. **Props must be type aliases.** `View.Element.props` is `Readonly<Record<string, unknown>>`. An interface is not assignable to that, a type alias is. `RectProps` and the rest are now type aliases.
3. **When the flush runs is not documented.** `Root.setProps` says only "Gives the root new props without remounting". The microtask schedule comes from the default executor, which is internal. Render on commit gives one render per animation frame today (measured below). If effect/ui moved the flush to a later task, the render would move after paint and add a frame of latency. Nothing would break. The `commitsPerFrame` check in `check-relay.mjs` and the bench would catch it.
4. **Flush start is not observable.** `Renderer.onFlush`'s `before` "runs before the first renderer write", which is after the view, so it cannot time the view. The bench stamps time at the start of the scene's view instead. `gap` below is `setProps` to that stamp. It holds the rest of the rAF callback, the microtask wait, and the flush's work before the view.

### Numbers

Setup as in section 1 (**measured**). HeadlessChrome on SwiftShader, 4 cores, load average 0.00 to 0.35, 360 measured frames after 60 warmup, sides alternate per rep, fresh browser context per run. The `total` column is `setProps` to the end of `renderer.render`, so for the host it includes `gap`. `reconcile` is `total` minus `view` minus `render`. Times are per-frame CPU ms, median of per-rep medians with their min-max in brackets (`bench-results-round-2.json`).

| side | N | total p50 | total p95 | view p50 | reconcile p50 | render p50 | gap p50 | heap growth after GC |
|---|---|---|---|---|---|---|---|---|
| host | 500 | 0.455 (0.420-0.520) | 0.625 | 0.070 | 0.130 | 0.235 | 0.040 | 121 KiB |
| adapter | 500 | 0.410 (0.340-0.455) | 0.540 | 0.060 | 0.090 | 0.250 | | 74 KiB |
| host | 2000 | 1.030 (0.975-1.205) | 1.655 | 0.295 | 0.305 | 0.440 | 0.045 | 120 KiB |
| adapter | 2000 | 0.915 (0.850-1.075) | 1.280 | 0.250 | 0.245 | 0.415 | | 69 KiB |
| host | 5000 | 2.155 (1.985-2.935) | 3.070 | 0.770 | 0.615 | 0.780 | 0.040 | 121 KiB |
| adapter | 5000 | 2.260 (2.000-2.540) | 3.110 | 0.690 | 0.700 | 0.885 | | 68 KiB |

A second run of N=2000 with 7 reps (`bench-results-round-2-recheck.json`) gave host 1.140 (0.915-1.310) p50, 1.585 p95, and adapter 0.980 (0.880-1.155) p50, 1.365 p95.

Round 1 for comparison, data-node host with the internal synchronous flush: 1.085 / 2.130 ms p50 at 2000 / 5000, adapter 1.045 / 2.155 ms.

How far to trust it.

- **Spread.** The adapter alone moved from 0.85 to 1.155 ms per rep at N=2000 across the two runs, about ±15%. At N=5000, reps 3 and 4 ran slower on both sides (host 2.89 and 2.94, adapter 2.54 and 2.54), so the machine drifted mid-run. Alternating sides spreads that drift over both.
- **N=2000.** The host was slower in 10 of 12 paired reps, by a median ratio of 1.13, about 0.1 ms per frame. That is about the size of the run-to-run spread, but its direction held in a sign test (p of about 0.04). Its p95 was higher in 11 of 12 pairs. In the main run the 0.115 ms gap split into `reconcile` 0.060, `view` 0.045 and `render` 0.025.
- **N=5000.** No measurable difference. The host was faster in 2 of 5 pairs, and the ranges overlap.
- **N=500.** The host was about 0.045 ms slower, 4 of 5 pairs. The 0.040 ms `gap` accounts for it.
- **Against round 1.** The host's numbers sit inside round 1's ranges at 2000 and 5000. Dropping the internal flush cost nothing measurable beyond the `gap`.
- **What limits it** (**measured**, one CDP sampling profile per side at N=5000 over 240 frames, `profile.mjs`. Profiled timings are not reported). Busy time was 669 ms on the host and 694 ms on the adapter, so both do the same work. Host: effect/ui `patchProps` 11.8%, Pixi `updateTransformAndChildren` 10.6%, host `setProp` 9.0%, Pixi `packAttributes` 8.7%, the bench's position closures 18.7%, our `element` constructor 5.2%, GC 4.3%. GC was 12.2% with builders in round 1. Adapter: its `transform3` 14.4%, `updateTransformAndChildren` 12.1%, `packAttributes` 9.9%, its `Retained` sync 9.3%, the position closures 22%, GC 3.5%. At N=2000 the host's fixed per-flush cost, the `gap` and the wrapper component, is a larger share, which fits a gap that shows at 2000 and not at 5000 (**inferred**).
- **Did the work happen.** Every run's probe rect sat at the expected interpolated position on both sides. The host made 2 `setProp` calls per rect per frame (x and y) and redrew no geometry after the first frame (smoke run, `stats` in the result JSON). No page errors.
- **Heap.** Growth after GC is flat across N and matches round 1, host about 120 KiB, adapter about 70 KiB per 420-frame run. Still **inconclusive**, as in section 1.

### One flush per animation frame

`commitsPerFrame` counts commits between consecutive rAF callbacks (**measured**).

- Bench, every run and N: `{1: 1800}` per N in the main run (5 reps × 360 frames) and `{1: 2520}` in the recheck. No frame had zero or two flushes.
- Relay, two full runs: `{1: 146}` and `{1: 149}`, every frame through lobby, race, pause, resume, results and back. Key presses dispatch through effect/ui and did not add a flush of their own.

Relay frame cost over the two runs. `setProps` to commit was 0.115 and 0.155 ms p50, 0.325 and 0.355 ms p95. `renderer.render` was 0.095 and 0.165 ms p50. Round 1 was 0.210 and 0.155 ms p50 with the synchronous flush. At this size the numbers are noise.

### Relay check

`node build.mjs`, then `node check-relay.mjs` passed twice, with all assertions, the full flow lobby → race → pause → resume → results → lobby, no page errors, and the same Pixi node counts as round 1 (10, 12, 15, 15, 12, 10, 10). I looked at the lobby, race, pause, resumed and results shots. The race shows the track, runner, boost count and "P to pause". The pause shot shows the dimmed race under "Paused · Enter to resume" with the HUD hint gone. Results reads "Finished in 88 ticks". Lobby, results and home were byte-identical to round 1's shots. Race, pause and resumed differed only in the runner's position, so `shots/` was restored. `check-mixed.mjs` still passes.

### Rerun

```sh
node spike/effect-ui-pixi/build.mjs
node spike/effect-ui-pixi/check-relay.mjs
node spike/effect-ui-pixi/run-bench.mjs 5 500,2000,5000 360 round=2
node spike/effect-ui-pixi/profile.mjs ui 5000          # or: adapter 5000
npx tsc -p spike/effect-ui-pixi/tsconfig.json
```

### Updated recommendation

Go ahead on the public API. Nothing on the round 1 list needs the Effect team now.

1. Data-node constructors: done here, as module exports, with typed props and no casts. They cannot sit on `h` (limit 1).
2. Synchronous flush: not needed. Render on commit gives one render per frame. Keep a `commitsPerFrame` test so a change in effect/ui's schedule shows up (limit 3). Filing an issue asking effect/ui to document the flush schedule is optional.
3. Memoised child props from `project()`: arcadekit's code, not changed in this round.
4. One root per canvas, mounted from the canvas element: arcadekit's code.
5. Input routing with focus or layer order: a host concern, so arcadekit's code.

Cost: matches the adapter at 5000 rects, about 0.1 ms per frame slower at 2000 and 0.045 ms at 500, all on SwiftShader with CPU encoding only. That is under 1% of a 16.7 ms frame.

## What is here

| File | What it is |
|---|---|
| `pixi-ui.ts` | Vocabulary (`stage`, `layer`, `container`, `rect`, `circle`, `text`), the `Renderer.Host` over a Pixi scene graph, `mount` with a manual flush. A `layer` is a Pixi render group, a stacking context. |
| `arcade-pixi.ts` | `Presentation.host` instantiated for Pixi with an interpolation slot, and `project()` which builds the per-frame props tree from two snapshots. |
| `relay-pixi.ts` | Wind Relay ported. Lobby, race, pause and results are components placed in the parent tree. One synchronous step, flush and render per animation frame. |
| `mixed.ts` | One mount with a composite DOM + Pixi host. A Pixi component placed under an Html `<canvas>`. |
| `bench.ts`, `run-bench.mjs` | N interpolated rects on the effect/ui host and on `@arcadekit/pixi`. |
| `check-relay.mjs`, `check-mixed.mjs` | Playwright drivers. Screenshots land in `shots/`. |
| `profile.mjs` | CDP sampling profile of one bench page. |
| `arcade-view.ts` | Round 3. Canvas views: `Pixi.view(L).make({ size, draw })`, opaque Pixi nodes, the `Draw` helper. |
| `arcade-screen.ts` | Round 3. HTML screens: `Browser.screen(L)`, `h.viewport`, `overlay` and `modal`, the overlay input rules, and the loop that feeds both roots. |
| `relay-overlay.ts` | Round 3. Wind Relay as shape C: Pixi views for lobby and race, HTML pause and results menus, a chat. |
| `check-overlay.mjs` | Round 3. Playwright flow with the input-rule and per-frame assertions. Shots are `shots/overlay-*.png`. |
| `types-overlay.ts`, `types-overlay.mjs` | Round 3. The type split as `@ts-expect-error` lines, and a script that shows each error lands on its own line. |
| `build.mjs`, `browser.mjs` | esbuild to `dist/*.html`. Launch helper (the repo's Playwright lacks its browser, so it falls back to the global one). |

Rerun:

```sh
node spike/effect-ui-pixi/build.mjs
node spike/effect-ui-pixi/check-relay.mjs
node spike/effect-ui-pixi/check-mixed.mjs
node spike/effect-ui-pixi/run-bench.mjs 5 500,2000,5000 360          # builder views
node spike/effect-ui-pixi/run-bench.mjs 5 500,2000,5000 360 build=data
node spike/effect-ui-pixi/run-bench.mjs 1 2000 120 flush=microtask   # render on commit
node spike/effect-ui-pixi/profile.mjs ui 5000 [build=data]           # or: adapter 5000
npx tsc -p spike/effect-ui-pixi/tsconfig.json
```

## 1. Per-frame cost

Setup (**measured**). HeadlessChrome 158, WebGL through ANGLE on SwiftShader, 4 cores, idle machine. Page served with COOP/COEP so `performance.now()` has 5 µs resolution. Each run is a fresh browser context, 60 warmup frames, 360 measured frames, rAF interval 16.665 ms in every run. 5 reps per cell, sides alternate per rep. Both sides draw the same rects (`roundRect` radius 0, 6x6) into an 800x600 canvas. A probe checks the middle rect's position against the expected interpolated value on both sides; all probes matched. The simulation step is excluded on both sides. `render` is `renderer.render(stage)`, which is JS command encoding. GPU work happens in the GPU process and is not in these numbers.

Columns. `view` is the scene's view function. `reconcile` is the rest of the CPU work before `renderer.render`. For the host that is effect/ui's diff, host `setProp` calls and the commit. For the adapter it is its retained-tree sync and layout. Times are per frame in ms, median across reps with the min-max of the per-rep medians in brackets.

Builder views, `h.rect.key(k).set({...})`, the API a game author would write (**measured**, `bench-results-builder.json`):

| side | N | total p50 | total p95 | view p50 | reconcile p50 | render p50 | heap growth after GC |
|---|---|---|---|---|---|---|---|
| host | 500 | 0.640 (0.590-0.685) | 0.940 | 0.195 | 0.165 | 0.265 | 123 KiB |
| adapter | 500 | 0.435 (0.405-0.595) | 0.645 | 0.065 | 0.115 | 0.260 | 79 KiB |
| host | 2000 | 1.555 (1.445-1.795) | 2.400 | 0.785 | 0.355 | 0.440 | 123 KiB |
| adapter | 2000 | 1.005 (0.865-1.060) | 1.320 | 0.240 | 0.285 | 0.440 | 74 KiB |
| host | 5000 | 4.435 (3.520-5.195) | 6.375 | 2.245 | 0.955 | 1.010 | 126 KiB |
| adapter | 5000 | 2.560 (2.305-2.755) | 3.455 | 0.695 | 0.780 | 0.955 | 73 KiB |

Builder cost is noisy at N=5000. The per-rep medians span 3.5 to 5.2 ms and one rep's p95 reached 8.4 ms. Four separate runs put the host at 1.3x to 1.9x the adapter at 2000 and 5000 rects (`bench-results-builder.json`, `-rect-geometry.json`, `-build-props.json`, `-build-set.json`). The adapter itself moved up to 30% between runs, so compare within a run, not across. The typed `set()` wrapper is not the cause. Back to back with 4 reps, `set()` and the inherited `props()` gave a 5000-rect view time of 1.925 and 1.855 ms (**measured**). The spread is GC timing (**inferred** from the profile below).

Data-node views, the same tree returned as plain `View.Element` records (**measured**, `bench-results-build-data.json`):

| side | N | total p50 | total p95 | view p50 | reconcile p50 | render p50 | heap growth after GC |
|---|---|---|---|---|---|---|---|
| host | 500 | 0.520 (0.415-0.585) | 0.705 | 0.085 | 0.155 | 0.270 | 125 KiB |
| adapter | 500 | 0.410 (0.300-0.490) | 0.550 | 0.060 | 0.100 | 0.245 | 79 KiB |
| host | 2000 | 1.085 (1.000-1.195) | 1.535 | 0.260 | 0.330 | 0.465 | 126 KiB |
| adapter | 2000 | 1.045 (1.015-1.150) | 1.500 | 0.255 | 0.295 | 0.485 | 73 KiB |
| host | 5000 | 2.130 (2.030-2.320) | 2.930 | 0.685 | 0.665 | 0.750 | 125 KiB |
| adapter | 5000 | 2.155 (1.905-2.440) | 2.915 | 0.645 | 0.665 | 0.825 | 73 KiB |

What limits each path (**measured**, CDP sampling at 100 µs over 240 frames at N=5000, `profile.mjs`; profiled timings are not reported).

- Builder views spend their time making builders. Busy time 1216 ms. GC is 12.2% of it. Then the view's map callback 14%, `patchProps` 8.8%, Pixi `packAttributes` 7.1%, builder `props` 6.7%, `assignProperty` 5.7%, `buildWith` 5.4%, `copyBuilder` 4.5%, `copier` 4.0%, host `setProp` 4.6%. Each `h.rect.key(k).set(p)` copies the builder twice before the kernel reads it (read from `View.js`).
- Data-node views spend it on the diff and on Pixi. Busy time 770 ms. `patchProps` 13%, `packAttributes` 9.6%, Pixi `updateTransformAndChildren` 9.6%, host `setProp` 8%, GC 3.1%.
- The adapter spends it on transforms and its own sync. Busy time 756 ms. `transform3` 13.7%, `updateRenderGroupTransforms` 13.6%, `Retained` sync 10.3%, `packAttributes` 10.6%, GC 3.5%.

So the kernel's diff is not the limiter. With data nodes the host path does the same amount of work as the adapter's own diff, and Pixi dominates both. The gap in the builder table is allocation and GC in `View.ElementBuilder`.

Scaling (**measured**). The data-node and adapter paths are linear in N. About 0.43 µs per rect per frame on either data-node path at N=5000. 5000 builder rects fit in the 16.7 ms budget with room to spare on this machine.

Heap (**measured**). Growth after a forced GC is flat across N on both sides. Host about 125 KiB, adapter about 75 KiB per 420-frame run. A single 1800-frame run at N=2000 grew 332 KiB (host) and 245 KiB (adapter) (`bench-results-long-1800-frames.json`). So retained memory grows with frames on both sides, about 145 B per frame on the host and 120 B on the adapter. The harness keeps five numbers per frame, which accounts for part of it. Nothing grows per node. The remaining 25 B per frame difference is unexplained. Treat it as **inconclusive**, not a leak, until a heap snapshot diff says otherwise.

Every component re-renders every frame (**measured** in relay, **inferred** cause). `project()` builds a fresh props tree each frame, so effect/ui's shallow props compare sees new props for every placed child. A static child still costs a view call and a diff. It writes nothing. During pause the relay host made zero `setProp` calls while committing 26 frames.

## 2. Frame timing

Flush is scheduled, not synchronous (**inferred** from source, **measured** in the bench).

- `Renderer.mount` runs the first flush synchronously. The nodes exist when it returns.
- `root.setProps` marks the root dirty and calls `tree.schedule(flush)` (`effect/dist/ui/internal/kernel.js:378`). That goes to the `CurrentExecutor` reference. Its default runs `Promise.resolve().then(task)` (`internal/executor.js:12`). So a flush runs at the next microtask checkpoint, not inside `setProps`.

Two ways to get one render per animation frame, both measured.

1. Force it. Provide `CurrentExecutor` with a queue and drain it right after `setProps`, then call `renderer.render`. This is what the relay and the bench do. One flush per frame, fully inside the rAF callback. The catch is that `CurrentExecutor` is internal. The export map blocks `effect/ui/internal/*` and the declaration file strips it, so the spike imports `node_modules/effect/dist/ui/internal/executor.js` by path and restates its type.
2. Render on commit. Keep the default executor and call `renderer.render` from `Host.commit`. Measured at N=2000 over 180 frames, `commitsPerFrame` was `{1: 180}`. Exactly one flush ran between consecutive rAF callbacks, before paint (`bench-results-flush-microtask.json`, 1 rep). No internals needed. The render then happens after the rAF callback returns, so a caller cannot time view and render apart, and anything that marks a component dirty mid-frame shares the flush.

Interpolation works through props (**measured**). `project(now, previous, alpha)` hands each instance its current and previous state. `h.viewport.lerp(m => m.distance)` reads them. The bench probe matched the expected lerped position on both sides. Paused and newly spawned instances do not interpolate.

**Inferred**. arcadekit's loop steps the match inside an Effect fiber. With option 2 a flush could land between two fiber yields of one frame if the loop yields there. The spike's raw rAF loop calls `Effect.runSync`, so it never yields mid-frame. A real port should make the flush point explicit (option 1 with a public API).

## 3. Mixing hosts

One mount has one Host, and the kernel checks every component's vocabulary against `host.elements`. A mismatch fails with "X renders pixi elements, and this host shows html" (**measured**).

- `BrowserHost.mountEffect` and `run` hardcode `elements: [Html.name]` and the DOM fast path (`effect/dist/ui/html/BrowserHost.js:229` and `:465`). A Pixi component under `<canvas>` cannot render inside a BrowserHost mount (**inferred** from source).
- `Renderer.mount` with a composite host can (**measured**, `mixed.ts`, `check-mixed.mjs`, `shots/mixed.png`). The host wraps `BrowserHost.makeHost(document)` and the Pixi host, declares `["html", "pixi"]` and routes each call by node type. An Html view places `Dot(h, { props: { x } })`, a Pixi component, inside `h.canvas(...)`, and it type-checks without a cast. After `setProps` the HUD text changed and the dot's pixels moved from x=40 to x=200.
- The composite drops what BrowserHost adds on top of a Host. That is the DOM fast path, its scheduler, hot reload and devtools hooks, and document services. `createText` gets no parent, so text always goes to the DOM side and the Pixi side ignores it. Pixi's renderer initialises asynchronously, so the host creates the stage lazily and renders once init resolves.
- A second root needs none of that (**inferred**). Mount the Pixi root from the canvas element's `onMount`, the way `browser/viewport.ts` attaches its surface today, and pass props down with `setProps`. The relay is a standalone Pixi root with no DOM root at all.

Recommendation for this question. Use a second root per canvas. The single-mount composite works but costs more than it saves.

## 4. Child scenes as components

`Presentation.host` is reused unchanged. `arcade-pixi.ts` passes `Pixi.component` as the component factory and names an interpolation slot. Each placement returns `null` while its child is absent or sleeping, so the layer is empty and nothing in the parent checks `paused`.

The ported parent view (`relay-pixi.ts`):

```ts
export const RelayScreen = scene(WindRelay).make({
  view: (h, model) => {
    type Msg = Scene.Intent<typeof WindRelay["spec"]>
    const bind = <R>(name: string, child: View.Child<Msg, R> | null, code: string, message: Msg) =>
      child && h.container.key(name).on("keydown", key(code, message)).children(child)
    return h.stage(
      h.layer.key("game").children(
        h.rect.key("surface").set({ x: 0, y: 0, width: SIZE[0], height: SIZE[1], fill: 0x102a43 }),
        bind("lobby", h.children.lobby(LobbyView), "Enter", new Start({ runId: "practice" })),
        bind("race", h.children.race(RaceView), "KeyP", new PauseRun())
      ),
      h.layer.key("hud").children(
        model._tag === "Racing" && !model.paused &&
          h.text.key("pause").set({ x: 24, y: 120, value: "P to pause", fontSize: 14, fill: 0xc1d6e8 })
      ),
      h.layer.key("menu").children(
        bind("pause", h.children.pause(PauseView), "Enter", new Continue()),
        bind("results", h.children.results(ResultsView), "Enter", new ReturnHome())
      )
    )
  }
})
```

Compared with `examples/relay/relay-canvas.ts`, the flat list became a tree, the draw order became three layers, and each parent key binding sits on a container around its placement, so it disappears with the child.

End to end (**measured**, `check-relay.mjs`, all assertions pass).

| step | key | screenshot | Pixi nodes |
|---|---|---|---|
| lobby | | `shots/lobby.png` | 10 |
| race | Enter | `shots/race.png` | 12 |
| pause | Space, then P after tick 20 | `shots/pause.png`, `shots/pause2.png` 300 ms later | 15 |
| resumed | Enter | `shots/resumed.png` | 12 |
| results | wait | `shots/results.png` | 10 |
| home | Enter | `shots/home.png` | 10 |

Each step's screenshot differs from the step before it. `pause` equals `pause2`, so the race is frozen. `home` equals `lobby`. I looked at the lobby, race, pause, resumed and results shots. The pause shot shows the race dimmed under "Paused · Enter to resume" with the HUD hint gone. Relay frame cost over 153 frames was 0.210 ms p50, 0.400 ms p95 for view, diff and commit, and 0.200 ms p50, 0.480 ms p95 for `renderer.render`. An earlier run gave 0.155 and 0.130 ms p50.

Input path. A document `keydown` goes to the host. The host hands it to every attached, visible node with a `keydown` handler. A handler returns a message or nothing. The message travels through effect/ui's dispatch to the control component `Presentation.host` wraps around each scene. That component emits `@arcadekit/dispatch` with the instance id. The root's `onEmit` queues it, and the loop sends it to that instance if it is still active.

The HUD hint keeps the original's `model.paused` condition. It could read the race placement's status instead. I left it as the original wrote it.

## 5. Asset loading for children (not built)

effect/ui already has the parts (**inferred** from `effect/ui` Component and View declarations).

- `Component.provide(layer)` builds a Layer per component instance. The view renders the fallback with `AsyncResult.initial(true)` while it builds and fails through `onFailure`. A scene's texture bundle fits here, released when the instance's scope closes.
- `Component.lazy(name, load)` shows the fallback until a module loads.
- Queries (`queries` with `Query.Service`) put an `AsyncResult` in `h.queries` with a cache and `idleTimeToLive`. Shared bundles keyed by name fit here.
- A child placement takes `fallback(result)` for `AsyncResult.Initial` and `Failure`.

Together these could replace `withAssets`, `viewLease.ts` and the scene `pending` flag. One gap. `Presentation.host`'s child placement takes only the child view, so there is nowhere to pass a per-placement fallback. Pixi's `Assets` cache is global, so the provide Layer would have to unload explicitly (**guess** that this is the main work).

## effect/ui friction (round 1)

1. Synchronous flush needs an internal. `CurrentExecutor` is blocked by the export map and stripped from the types.
2. Builders allocate. Two builder copies per `h.rect.key(k).set(p)`, 1.3x to 1.9x the adapter's per-frame cost at 2000 and 5000 rects. Data nodes avoid it but use `View.noFields` and hand-built records with no types.
3. A vocabulary cannot type `ElementBuilder.props`. Its parameter is a `Record`, so the spike adds a `set(props)` method through `LeafBuilder` and `GroupBuilder` subclasses.
4. Shorthand tags are callable only at the root. `h.layer(...)` works. `h.layer.key("game")(...)` throws at runtime, so it must be `.children(...)`.
5. A blank view leaves an empty text node, and `createText` gets no parent. The Pixi host returns an empty Container for it.
6. `remove` does not say whether the node comes back in the same flush. The host defers destroy to `commit` and skips nodes that were reinserted.
7. No focus or routing model for game keys. The broadcast in `pixi-ui.ts` is host-defined.
8. Shallow props compare plus fresh per-frame props means every component re-renders every frame.
9. `Presentation.host` names the per-host slot `viewport`, so interpolation reads `h.viewport.lerp`, and the snapshot needs extra fields through a cast.
10. `runsMounts: false` was the only option tried. Mount effects (`onMount`) on Pixi nodes were not exercised.

## Shortcuts (round 1)

- A plain document `keydown` broadcast instead of arcadekit's input devices and profiles. No player inputs.
- A raw rAF loop with `Effect.runSync` instead of arcadekit's loop and BrowserHost.
- No assets. Text uses the default font.
- The bench excludes the simulation step on both sides and runs on SwiftShader. `render` is CPU encoding only.
- The relay check ran twice. The microtask-flush and 1800-frame bench cells are one rep each. The `set()` versus `props()` A/B is 4 reps.
- The HUD hint keeps the original `if`.
- `dist/` is gitignored by the repo. Run `build.mjs` to produce the pages before the checks.

## Recommendation (round 1)

Viable with changes. Port the renderer layer to effect/ui Hosts if these land first.

1. Vocabulary constructors that return data nodes, or a builder that does not copy. With data nodes the bench gap closed at 2000 and 5000 rects.
2. A public way to run one flush synchronously, or a documented render-on-commit contract.
3. Memoised child props from `project()`, so unchanged children skip the view call.
4. One root per canvas, mounted from the canvas element. Do not build a composite host.
5. Input routing on element handlers with a focus or layer order, replacing the broadcast.

What it buys. The view is a DOM-like tree. Layers are elements, so the pause menu, HUD and game stack without a list order. A placement and its bindings vanish together when the child is absent or sleeping. `browser/layout.ts`, `drivers.ts` and `retained.ts` reconstruct this structure today, so most of them could go (**inferred**).

What it costs. Per-frame allocation and GC unless (1) lands. A dependency on effect/ui, which is new, plus one internal until (2) lands. Two scheduling models to keep straight, the game loop's and effect/ui's.
