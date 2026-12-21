# Spike: arcadekit renderers as effect/ui Hosts (Pixi)

Verdict after round 4: **adopt candidate 1, the layer as the boundary.** Each scene has one view of one kind, and the root stage stacks Pixi layers under Html layers. Menu scenes take their own messages and the parent maps their events with `Scene.child`'s `onEmit`. The root shrank from two definitions to one, every child is placed the same way, and type errors name the layer kind. It runs on round 3's runtime unchanged. The costs are under Round 4.

Verdict after round 3: **shape C works, with six changes.** HTML screens and Pixi views stay apart at compile time. The overlay input rules hold with no input code in the game. Both roots paint in the same frame. The changes are listed under Round 3.

Verdict after round 2: **viable on effect/ui's public API alone.** Every remaining change is on arcadekit's side. Round 1 verdict, kept for the record: **viable with changes.** The tree model works for game views. Wind Relay runs end to end on an effect/ui Pixi host with child scenes as components in three layers. The cost is per-frame allocation in effect/ui's element builders. With plain data nodes the host path matches `@arcadekit/pixi` within noise at 2000 and 5000 rects. With the builder API it costs 1.3x to 1.9x as much, in four runs.

Claims are labelled **measured** (a run in this folder produced it), **inferred** (read from source, not run) or **guess**.

## Round 4: layer as the boundary (candidate 1)

Round 4 builds Wind Relay a second way, so the same game can be read in both shapes. Each scene has one view of one kind, Pixi or Html. The root is a stage that stacks Pixi layers under Html layers over one canvas. A layer takes only content of its own kind. The menus became Html views of their own scenes, because Pause, Results and Lobby now take their own messages and WindRelay maps their events with `Scene.child`'s `onEmit`. Research into Effect-library patterns ranked this shape first. It traced most of shape C's pain to the menus having no messages of their own.

The scenes are in `relay-scenes.ts`, copied from `examples/relay/relay.ts` with menu messages added. `relay-layers.ts` is the game. `arcade-stage.ts` is arcadekit's side. The proofs are `sim-layers.ts`, `check-layers.mjs`, `types-layers.ts` and `types-layers.mjs`. Round 3's files are unchanged. `build.mjs` gained a `layers` page that uses round 3's CSS.

### The shape as built

```ts
const LobbyView = Pixi.view(Lobby).make({
	draw: () => on("lobby", { keydown: key("Enter", new Begin()) }, text("title", ...), text("start", ...))
})

const PauseMenu = Html.view(Pause).make({
	view: h => h.section.class("menu").children(
		h.h2("Paused"),
		h.button.on("click", new Resume()).children("Continue"),
		h.button.on("click", new Leave()).children("Quit to lobby"))
})

export const RelayView = Browser.stage(WindRelay).make({
	size: [480, 160], label: "Wind Relay",
	layers: (h, model) => [
		Pixi.layer("game", rect("surface", SURFACE), h.children.lobby(LobbyView), h.children.race(RaceView)),
		Pixi.layer("hud", model._tag === "Racing" && !model.paused &&
			on("hint", { keydown: key("KeyP", new PauseRun()) }, text("hint", HINT))),
		Html.layer("chat", model._tag === "Racing" && Chat(h, {})),
		Html.modal("menu", h.children.pause(PauseMenu), h.children.results(ResultsMenu))]
})
```

- **Names.** The target names held, so I kept them. `Pixi.view(L).make({ draw })` and `Html.view(L).make({ view })` say the kind where the view is written. Pixi keeps `draw` from round 3, because a Pixi view has no Model. `Browser.stage(L).make({ size, label, layers })` is the root. `Html.component` is effect/ui's own, re-exported on arcadekit's `Html`, so the game has one `Html`. A real package would re-export all of effect/ui's `Html` there.
- **Menu messages.** Lobby takes `Begin` and emits `Began`. Pause takes `Resume` and `Leave` and emits `Resumed` and `Left`. Results takes `Back` and emits `WentBack`. WindRelay maps `Began` to `Start`, `Resumed` to `Continue`, and `Left` and `WentBack` to `ReturnHome`. Each child view sends only its own scene's messages.
- **The P binding** sits in the HUD layer, around the hint that says "P to pause". The binding exists exactly while the hint shows, which is while the race runs unpaused. Round 3 wrapped it around the race placement, which hid it from a reader looking at the HUD. Race keeps its Space binding in `RaceView`.
- **Layers.** `Pixi.layer` and `Html.layer` exist only in the stage. The stage's `layers` returns a list typed Pixi first, then Html. `Html.modal` turns off game input while it holds anything. With nothing in it, it renders nothing and blocks nothing.
- **The runtime is round 3's.** `Browser.stage` compiles to round 3's two definitions: a sized Pixi view that draws the Pixi layers, and a screen whose viewport holds the Html layers as round 3 overlays. `Browser.play` is round 3's loop. So the canvas mount, the overlay container, the input rules and the `Viewports` registration are round 3's code, unchanged.

### The premise, with no renderer

`sim-layers.ts` drives a `Session` in node with no renderer. It sends each menu message to its child instance, as the browser loop does, and reads WindRelay's state after each step (**measured**, `node spike/effect-ui-pixi/sim-layers.ts`).

| step | WindRelay's model after it | instances |
|---|---|---|
| open | `Lobby`, not paused | WindRelay, Lobby |
| `Lobby.Begin`, then one step | `Racing`, run `practice`, not paused | WindRelay, Race |
| WindRelay's `PauseRun`, one step | `Racing`, paused | WindRelay, Race paused, Pause |
| `Pause.Resume`, one step | `Racing`, not paused | WindRelay, Race |
| `PauseRun`, `Pause.Leave`, steps | `Lobby` | WindRelay, Lobby |
| `Lobby.Begin`, 101 steps | `Results`, 100 ticks | WindRelay, Results |
| `Results.Back`, one step | `Lobby` | WindRelay, Lobby |

Each child message changes WindRelay's model in the step that delivers it, with no extra step for the event. So the menus' input is now sim logic that a test can replay without a renderer.

### What held

The browser flow passed five times out of five (**measured**, `check-layers.mjs`). It runs check-overlay.mjs's flow with the same counters and adds layer checks.

| step | asserted |
|---|---|
| lobby | The overlay box equals the canvas box, 960×320 CSS px. No chat layer and no modal are on the page. |
| Enter | The race starts. The chat layer is present and the modal is still absent. |
| click chat, type `a b p`, Enter | The field holds `a b p`, then sends it. Charges stay 2 and the race isn't paused. The overlay counted 6 keys and the game none. |
| click canvas, P | Focus is on the body. The dialog "Pause" opens and holds the `menu` layer. The game counted the key. |
| Space | Charges unchanged. The modal counted 1 key and the game none. |
| Tab | One Tab lands on Continue. The chat under the modal never takes focus. |
| Enter | Pause's `Resume` reaches WindRelay as `Continue`. The race resumes, the distance grows, and the Pause instance and the modal are gone. |
| race ends, click Back to lobby | The dialog "Results" reads "Finished in 100 ticks". Then the lobby shows, with no chat and no modal. |

- **One commit per frame for both roots.** Pixi commits per animation frame were `{1: 138}`, `{1: 146}`, `{1: 144}`, `{1: 140}` and `{1: 138}`. In every frame the HTML root committed once before the Pixi commit. The one other Pixi commit is the root's mount, which no HTML commit precedes (**measured**).
- **The compiler rejects each mix.** `types-layers.ts` has 15 directives and passes `tsc`. `types-layers.mjs` strips them and confirms each error lands on its own line. The errors are listed below.
- **Screenshots.** `shots/layers-race-chat.png`, `layers-pause.png` and `layers-results.png`. I looked at all three. The race shot shows the track, the runner, the boost count, "P to pause", and the chat at the bottom right holding "a b p". The pause shot shows "Paused" over the dimmed race, Continue with its focus ring, Quit to lobby, and the inert chat beneath. The hint is gone. The results shot shows "Finished in 100 ticks" over Back to lobby. Compared pixel for pixel with round 3's shots, the race and pause shots differ only in a box around the runner, and the results shots are identical (**measured**).

### What didn't, or costs more

1. **`layers` runs twice per frame.** Round 3's runtime has two roots, so each root evaluates `layers` and keeps the layers of its kind. The HTML pass builds the Pixi nodes and drops them, and the Pixi pass builds the Html content and drops it. The Pixi pass needs Html tags on `h` for that, so `arcade-stage.ts` puts effect/ui's public `Html.tags` in front of the Pixi helper with a `Proxy`. The HTML root's setProps to commit was 0.4, 0.4, 0.4, 0.4 and 0.3 ms p50 over five runs. Round 3 gave 0.3 and 0.3 ms in two runs on the same machine (**measured**). The timer's resolution is 0.1 ms, so the difference is at most one step. A real build should evaluate once and split the result (**inferred**).
2. **Html layers aren't interpolated.** In the HTML pass `h.alpha` is 1 and `h.lerp` returns the latest value. The Html layers only see that pass, so a DOM HUD would not interpolate. The stage's `h` still offers both fields everywhere.
3. **A wrong-scene placement gives two errors on one line.** The first is right: `'PixiView<"Lobby", never>' is not assignable to parameter of type 'HtmlView<"Race", any> | PixiView<"Race", any>'`. The failed call then returns either kind, so the layer also reports "Html content goes in an Html layer", which is wrong for that mistake.
4. **Menu messages cost lines and names.** The scenes grew from 48 to 63 code lines. Each button now has three names. Continue sends `Resume`, Pause emits `Resumed`, and WindRelay maps it to `Continue`. That indirection is what lets Pause be reused by another parent.
5. **The modal's label.** One modal layer holds Pause or Results, so its label can't be a fixed string. The stage names the dialog after the scene it shows, "Pause" or "Results". Round 3's dialogs were "Paused" and "Results". Labelling the dialog by its heading would need an id the view and the seam share.
6. **The stage is root only.** Pixi layers exist only in the stage, so a child Pixi view can't make its own stacking context. It can still use `container`. An Html view has no canvas of its own. An Html-only root and a second canvas inside an Html view were not built.
7. **Type machinery.** The order check and the kind hints take 13 lines of types in `arcade-stage.ts`. The hints hide each argument from inference, so those lines also pull the message and requirement types back out by hand. The order check relies on a `const` type parameter inferring `layers`' list as a tuple.

### Side by side with round 3

Code lines, without blanks and comments.

| | round 3 `relay-overlay.ts` | round 4 `relay-layers.ts` |
|---|---|---|
| Lobby and race views | 13 | 11 |
| Pause and results | 9, two functions of WindRelay's `h` | 11, two Html views |
| Root | 25: `RelayView` 18, `RelayScreen` 7 | 11: the stage 9, two constants 2 |
| Chat | 15 | 14 |
| View code | 62, or 47 without the chat | 47, or 33 without the chat |
| Imports and helpers | 12 | 7 |
| Whole file | 76 | 56 |
| Scenes | 48, `examples/relay/relay.ts` | 63, `relay-scenes.ts` |
| Arcadekit side | 262: `arcade-screen.ts` 198, `arcade-view.ts` 64 | 177 in `arcade-stage.ts`, on top of round 3's 262 |

The lobby, race and chat rows differ only because round 3 put closing parens on their own lines. The root is the real change. Game and scenes together are 124 lines in round 3 and 119 in round 4.

Definitions bound to each scene:

| scene | round 3 | round 4 |
|---|---|---|
| WindRelay | 2, `RelayView` and `RelayScreen` | 1, the stage |
| Lobby, Race | 1 each, Pixi views | 1 each, Pixi views |
| Pause, Results | 0. Two functions in WindRelay's screen, shown while `h.children.pause.active` | 1 each, Html views |

Names a game author writes:

| job | round 3 | round 4 |
|---|---|---|
| root | `Browser.screen(L).make({ view })` and `Pixi.view(L).make({ size, draw })` | `Browser.stage(L).make({ size, label, layers })` |
| canvas view of a child | `Pixi.view(L).make({ draw })` | `Pixi.view(L).make({ draw })` |
| Html view of a child | none | `Html.view(L).make({ view })` |
| canvas stacking | `stage` and `layer` nodes | `Pixi.layer(name, ...)` in the stage |
| HTML over the canvas | `h.viewport(view, options, ...)`, `Browser.overlay(content)`, `Browser.modal(label, content)` | `Html.layer(name, ...)`, `Html.modal(name, ...)` |
| child placement | `h.children.x(view)`, typed differently on the screen and the view, and `h.children.x.active` | `h.children.x(view)`, one typing. The result's kind follows the view's kind. |
| Effect UI component | `Html.component` from effect/ui | `Html.component`, re-exported |
| run | `Browser.play(screen, props, element)` | `Browser.play(stage, props, element)` |

How child placement reads. Round 3 places children in two definitions, one of them by checking a flag:

```ts
bind("race", h.children.race(RaceView), "KeyP", new PauseRun())       // in RelayView
h.children.pause.active && Browser.modal("Paused", PauseMenu(h)),    // in RelayScreen
```

Round 4 places every child the same way, in the layer that draws it. A child's view shows because the child exists:

```ts
Pixi.layer("game", rect("surface", SURFACE), h.children.lobby(LobbyView), h.children.race(RaceView)),
Html.modal("menu", h.children.pause(PauseMenu), h.children.results(ResultsMenu))
```

### Type errors and how they read

The first error on each directed line, from `node types-layers.mjs` (**measured**). `Value<...>` is how tsc prints WindRelay's five messages.

| mistake | error | reads |
|---|---|---|
| An Html view in a Pixi layer | `Argument of type 'Child<Value<...> \| ..., never> \| null' is not assignable to parameter of type '"Html content goes in an Html layer"'` | Well. The hint says where it goes. |
| An HTML element in a Pixi layer | `'Element<..., HTMLParagraphElement, "p">' is not assignable to parameter of type '"Html content goes in an Html layer"'` | Well. |
| An Effect UI component in a Pixi layer | `'Child<...>' is not assignable to parameter of type '"Html content goes in an Html layer"'` | Well. |
| A Pixi view in an Html layer | `'Node<...> \| null' is not assignable to parameter of type '"Pixi content goes in a Pixi layer"'` | Well. |
| A Pixi node in an Html layer | `'Node<never, never>' is not assignable to parameter of type '"Pixi content goes in a Pixi layer"'` | Well. |
| A Pixi layer after an Html layer | `Type 'PixiLayer<never, never>' is not assignable to type 'PixiLayer<never, never> & "Pixi layers draw under Html layers: move this layer above the first Html layer"'` | Well, though the intersection is odd. |
| A Pixi node outside any layer | `Type 'Node<never, never>' is not assignable to type 'Layer<Value<...> \| ..., any>'` | Fair. It says what fits, not why. |
| The lobby's view placed as the race | `Argument of type 'PixiView<"Lobby", never>' is not assignable to parameter of type 'HtmlView<"Race", any> \| PixiView<"Race", any>'` | Well, but a wrong second error follows (point 3 above). |
| The results menu placed as the pause menu | `'HtmlView<"Results", never>' is not assignable to parameter of type 'HtmlView<"Pause", any> \| PixiView<"Pause", any>'` | Same. |
| Pause's view sends WindRelay's `Continue` | `Argument of type 'Continue' is not assignable to parameter of type 'Handler<Value<"Leave", {}> \| Value<"Resume", {}>, PointerPayload>'` | Well. It lists Pause's messages. Round 3's read `'(payload: PointerPayload) => undefined'`, because Pause had none. |
| Lobby's Pixi view sends WindRelay's `Start` | `Type 'Node<Start, never>' is not assignable to type 'Input<Value<"Begin", {}>, never>'` | Well. |
| The stage sends Lobby's `Begin` from a Pixi layer | `Type 'PixiLayer<Begin, never>' is not assignable to type 'Layer<Value<...> \| ..., any>'` | Fair. WindRelay's messages are elided. |
| The stage sends Pause's `Resume` from an Html layer | `Argument of type 'Resume' is not assignable to parameter of type 'Handler<Value<...> \| ..., PointerPayload>'` | Fair, for the same reason. |
| Html markup in a Pixi view | `Property 'p' does not exist on type 'Draw<{ name: "Race"; props: ...; model: ...; ... }>'` | Clear, but it prints the whole spec. |
| A Pixi view placed in an Html view | `Argument of type 'PixiView<"Race", never>' is not assignable to parameter of type 'HtmlView<"Race", any>'` | Well. |

Two choices made these readable. Views are typed by scene name, `PixiView<"Race">`, instead of by spec, which round 3's errors printed in full. Each layer maps its arguments through a type that swaps content of the wrong kind for a hint string, so the error names the layer kind.

### Remaining pain points

- `layers` runs twice per frame, and Html layers aren't interpolated (points 1 and 2).
- A wrong-scene placement reports a second, wrong error (point 3).
- Three names per menu button (point 4).
- The modal's label comes from the scene name (point 5).
- Round 3's focus policy is still open. Escape doesn't leave an Html field, `preventDefault` covers only scrolling keys, and the modal doesn't take focus when it opens.
- The HTML root still re-renders every frame, because `project()` makes fresh props.

### Verdict

**Adopt candidate 1, the layer as the boundary.**

1. **One definition per scene, one placement helper.** The root went from two definitions and 25 lines to one and 9. `h.children.x(view)` reads the same in the stage and in both kinds of view. The view decides the kind, and the layer accepts it or not.
2. **The drawing tree matches the scene tree.** Pause's view shows because Pause exists. Round 3 gave that up for HTML menus, the property report 3.7 kept layers for.
3. **The kind is spelled where it matters.** A reader sees `Pixi.view`, `Html.view`, `Pixi.layer` or `Html.layer` at each use, and the compiler error names the layer kind. In round 3 a reader had to know which `h` they were in.
4. **No new runtime risk.** The stage compiles to round 3's runtime, so the input rules and the one commit per frame are round 3's, re-measured.

Candidate 2, shape C plus menu messages, would also turn the menus into child screens with `onEmit`. That fixes points 3 and 4 of round 3's awkward list. It keeps two definitions for the root, two typings of `h.children`, and `h.viewport`, `overlay` and `modal` as a second vocabulary for the same job. Its advantages are that its authoring matches the runtime with no compile step, and that a child screen could hold its own viewport. Neither advantage was tested.

For the real build, carry these: evaluate `layers` once per frame, re-export all of effect/ui's `Html` on arcadekit's `Html`, decide how a modal gets its label, and fix the cascading error. The menu messages are worth keeping under either shape, since `sim-layers.ts` tests menu input with no renderer.

Not tested: a second canvas, an Html-only root, pointer input on the canvas, a view's requirements reaching its root, and HiDPI.

### Casts

None in `relay-layers.ts` or `relay-scenes.ts`. The `as const` in `relay-scenes.ts` came with the copy of `relay.ts`. The rest are at boundaries (**measured** by grep).

| file | count | where | why |
|---|---|---|---|
| `arcade-stage.ts` | 2 | `pixiLayer` and `htmlLayer` content | The hint type leaves each argument as written once it compiles, but tsc can't see that. |
| `arcade-stage.ts` | 1 | the Pixi view's drawing, `as V.Node<..., R>` | Round 3's `make` reads `R` off the whole recursive `Input` union and fails with TS2589, "Type instantiation is excessively deep". `R` is already known here. |
| `arcade-stage.ts` | 1 | `h.viewport as unknown as ...` | Round 3 resolves the viewport's type per scene, which a generic `L` can't reach. |
| `arcade-stage.ts` | 1 | `key as string` in the tags proxy | A proxy key can be a symbol. |
| `arcade-stage.ts` | 6 `any` | `Object.create` 4 times, `Reflect.get` twice | The placement wrappers over Presentation's helper. |
| `sim-layers.ts` | 3 | `as never` on `match.send` | `Session.send` is typed per scene, and the test sends to a child instance by id. |

There are two non-null assertions, `roots.get(stage)!` and `named.get(shown)!`.

### Grep proof

```sh
$ grep -nE "effect/dist|ui/internal|html/internal|node_modules" spike/effect-ui-pixi/*.ts spike/effect-ui-pixi/*.mjs
(no output)
```

Round 4 imports `effect`, `effect/ui`, `effect/ui/html`, `arcadekit` and `arcadekit/ui`, all public entry points.

### Other checks and rerun

`check-relay.mjs` (`{1: 151}`), `check-overlay.mjs` (`{1: 137}`), `check-mixed.mjs` and `types-overlay.mjs` (13 errors on their lines) still pass. Round 2's and round 3's shots changed only in the runner's position, so they were restored.

```sh
node spike/effect-ui-pixi/build.mjs
node spike/effect-ui-pixi/sim-layers.ts
node spike/effect-ui-pixi/check-layers.mjs
node spike/effect-ui-pixi/types-layers.mjs
npx tsc -p spike/effect-ui-pixi/tsconfig.json
```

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
