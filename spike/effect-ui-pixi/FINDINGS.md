# Spike: arcadekit renderers as effect/ui Hosts (Pixi)

Verdict: **viable with changes.** The tree model works for game views. Wind Relay runs end to end on an effect/ui Pixi host with child scenes as components in three layers. The cost is per-frame allocation in effect/ui's element builders. With plain data nodes the host path matches `@arcadekit/pixi` within noise at 2000 and 5000 rects. With the builder API it costs 1.3x to 1.9x as much, in four runs.

Claims are labelled **measured** (a run in this folder produced it), **inferred** (read from source, not run) or **guess**.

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

## effect/ui friction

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

## Shortcuts

- A plain document `keydown` broadcast instead of arcadekit's input devices and profiles. No player inputs.
- A raw rAF loop with `Effect.runSync` instead of arcadekit's loop and BrowserHost.
- No assets. Text uses the default font.
- The bench excludes the simulation step on both sides and runs on SwiftShader. `render` is CPU encoding only.
- The relay check ran twice. The microtask-flush and 1800-frame bench cells are one rep each. The `set()` versus `props()` A/B is 4 reps.
- The HUD hint keeps the original `if`.
- `dist/` is gitignored by the repo. Run `build.mjs` to produce the pages before the checks.

## Recommendation

Viable with changes. Port the renderer layer to effect/ui Hosts if these land first.

1. Vocabulary constructors that return data nodes, or a builder that does not copy. With data nodes the bench gap closed at 2000 and 5000 rects.
2. A public way to run one flush synchronously, or a documented render-on-commit contract.
3. Memoised child props from `project()`, so unchanged children skip the view call.
4. One root per canvas, mounted from the canvas element. Do not build a composite host.
5. Input routing on element handlers with a focus or layer order, replacing the broadcast.

What it buys. The view is a DOM-like tree. Layers are elements, so the pause menu, HUD and game stack without a list order. A placement and its bindings vanish together when the child is absent or sleeping. `browser/layout.ts`, `drivers.ts` and `retained.ts` reconstruct this structure today, so most of them could go (**inferred**).

What it costs. Per-frame allocation and GC unless (1) lands. A dependency on effect/ui, which is new, plus one internal until (2) lands. Two scheduling models to keep straight, the game loop's and effect/ui's.
