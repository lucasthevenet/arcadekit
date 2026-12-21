# Audit A: bypasses in rooms, abilities, replication, commands, inspector, rink, shared, multiplayer

Goal: find every place where these examples work around a missing or awkward arcadekit feature, so the API can be reworked (alpha, breaking changes allowed, prefer removing or reworking over adding).

All paths below are relative to `/home/user/arcadekit`. Example line numbers are per file. Library paths are under `packages/arcadekit/src`.

Clean reference points in this slice: `examples/rink/rink.ts` (Canvas.scene + `h.lerp` + `BrowserHost.mount`, no escapes) and `examples/commands/*` (Browser.scene + Command/Subscription, no escapes besides bootstrap). Everything below is measured against those.

---

## Theme 1. Networked sessions cannot be rendered by the view layer (HIGH)

The Canvas / Browser renderers only host a local `Session` that `BrowserHost` itself ticks. A `Multiplayer.client`, `Multiplayer.spectator`, `Replica.player` or `Replica.spectator` has no path into `Canvas.scene(...)`. So both networked examples in this slice drop the renderer completely and rebuild a frame loop, input devices, DPR handling and a camera by hand.

| # | Where | What the example does | Library involved | Gap |
|---|---|---|---|---|
| 1.1 | `examples/replication/replication-view.ts:80-87` | Own `requestAnimationFrame(draw)` loop plus `cancelAnimationFrame` in a finalizer | `browser/loop.ts` (`drive`, `animationFrame`), `browser/BrowserHost.ts:249` (`view`) | The frame loop is private to BrowserHost. `BrowserHost.view` exists for "ClientHost.join" sessions but hands the caller a raw `draw(session, frame)` callback with no renderer, so nobody uses it here. |
| 1.2 | `examples/replication/replication-view.ts:82-84` | `tick = client.latest.tick - max(0, interval - elapsed)` with a `receivedAt = performance.now()` written in the receive loop (`:97`) | `replication/Replica.ts:46-53` (`Client.sample(tick)`) | Replica gives `sample(tick)` but not the render tick. Every consumer must estimate playback time from packet arrival. The library knows `every` and the clock rate. |
| 1.3 | `examples/replication/replication-art.ts:203-212` | Reads `getBoundingClientRect`, computes `scale = min(devicePixelRatio, 2)`, resizes the backing store, sets a transform | `browser/Canvas.ts:115-150`, `browser/Renderer.ts:185-195` | DPR and resize handling exist in the Canvas adapter but are not reachable without hosting a Scene. |
| 1.4 | `examples/replication/replication-art.ts:195-208` | Hand-rolled follow camera: `span`, `left` clamp around own sub | `camera/Camera2D.ts:55-73` (`make`, `follow`), `browser/Canvas.ts:70` (`h.camera`) | Camera2D exists but is only usable inside Canvas node trees, which this example cannot use (1.x). |
| 1.5 | `examples/replication/replication-art.ts:195-202` and `:207-208` | `let left = 0, span = width` written by `draw` and read by `point(event)` for pointer to world | `camera/Camera2D.ts:24` (`screenToWorld`), `input/bindings.ts:110-111` (`Input.pointer` is -1..1 of the canvas) | Input has no camera-aware pointer. Camera state ends up as mutable closure state shared between renderer and input handler. |
| 1.6 | `examples/replication/replication-view.ts:20-46` | Own keyboard set, pointer capture, blur clearing, WASD/arrow regex | `browser/BrowserInput.ts:14-23` (`open`), `browser/devices.ts`, `input/bindings.ts:146-147` (`wasd`, `arrows`) | `BrowserInput.open` exists for exactly this ("For a custom tick driver or Multiplayer.client"), but cannot express "pointer target in world space", so the example rewrote all of input. |
| 1.7 | `examples/replication/replication-view.ts:57`, `:63`, `:111-115` | Hard-coded `lead: 4` (in memory) / `lead: 7` (WebSocket), manual `sent` cursor, `while (sent < tick + lead) player.send(++sent, sample)` | `client/ClientHost.ts:74-84` (`advance` with measured `lead`) | Replica players get none of ClientHost's lead control. The same send-ahead loop is solved twice in the library (ClientHost) and once by hand here. |
| 1.8 | `examples/rooms/rooms-view.ts:96-123` | Manual predict loop: `client.lead`, `for (t = predicted.tick; t < confirmed.tick + lead; t++) client.step(...)`, plus separate spectator branch | `client/ClientHost.ts:117-122` (`open` + `advance`), `:125-143` (`join`) | ClientHost drives exactly this loop but (a) has no spectator variant and (b) `join` wants an `Assignment` with `connect`, while rooms already holds a live link after its lobby handshake. The example skipped ClientHost entirely. |
| 1.9 | `examples/rooms/rooms-view.ts:114`, `examples/rooms/rooms-paint.ts:123-130` | Canvas is repainted once per network packet inside the receive loop. Boat bob uses `tick` only, no `alpha` | `browser/drawing.ts:8` (`interpolate`), `Renderer.Frame.lerp` | No frame-rate rendering or interpolation for multiplayer clients. Animation runs at network rate. |
| 1.10 | `examples/rooms/rooms-service.ts:24-36` | Server-side bot "pacer" runs a lock-step `client.read / step / send / receive` loop | `client/ClientHost.ts:117-122` (`open` + `advance`) | Same loop as 1.8, hand-written a third time. |

Root gap: the renderer is coupled to "a Scene session BrowserHost ticks itself". A network client is a different session source with a different clock (confirmed + predicted, or replicated view + sample). The view API has no seam for "render this state source".

---

## Theme 2. The retained Canvas node set is too thin, so real art goes through raw ctx (HIGH)

Every game in this slice with real art draws it with `CanvasRenderingContext2D` calls, either inside `h.paint` or on a canvas the example owns. The Canvas node types only allow solid string fills.

| # | Where | What | Library | Gap |
|---|---|---|---|---|
| 2.1 | `examples/abilities/abilities-canvas.ts:147-150` | Whole scene is one node: `h.paint("islands", ctx => paint(ctx, model, h, selected, reduced))` | `browser/Canvas.ts:44`, `:61`, `:199-203` | `paint` is the only node that can express the art. The retained tree is unused. |
| 2.2 | `examples/abilities/skybloom-art.ts:11-44`, `examples/replication/replication-art.ts:5-23`, `examples/rooms/rooms-paint.ts:10-19` | Three near-identical helper sets: `shape(path, fill)`, `disk/oval`, `line`, `blend` (linear gradient), `glow` (radial gradient), `star` | `browser/Canvas.ts:13-31` (`Shape.fill: string`, `Path { path, fill }`), `:243-249` | No stroke, no gradient fill, no ellipse, no line dash, no text align on nodes. The same helpers are copy-pasted across three examples. |
| 2.3 | `examples/abilities/skybloom-art.ts:45-53`, `examples/replication/replication-art.ts:55-63`, `examples/rooms/rooms-paint.ts:4-8` and `:119-122` | Hand-rolled offscreen caches: `document.createElement("canvas")`, `width * 2`, `scale(2, 2)` | `browser/Canvas.ts:72` (`h.image` takes any `CanvasImageSource`), `browser/Renderer.ts:185-195` | No "static layer" or bake node. Each example hard-codes DPR 2 for its cache, independent of the surface ratio. rooms-paint even copies `still` into a second `background` canvas and reuses the first as scratch. |
| 2.4 | `examples/abilities/abilities-canvas.ts:147` (`pixelRatio: 2`), `examples/rooms/play-rooms.mjs:6` (`<canvas width="1840" height="760">` = 920x380 at 2x), `examples/replication/replication-art.ts:209` (`min(devicePixelRatio, 2)`) | Three different DPR strategies in one slice | `browser/Renderer.ts:190-195` (`pixelRatio` defaults to 1, never reads `devicePixelRatio`) | Default output is blurry on HiDPI. Users hard-code 2. |
| 2.5 | `examples/inspector/inspector.ts:16-19`, `:33`, `:36-45` | Local `rect(key, x, y, w, h, fill)` and `label(...)` wrappers to shorten `h.rect(key, {...})`. Builds about 80 nodes per frame with hand-built unique keys like `"parcel-" + index + "-shadow"` and 32 belt-stripe rects | `browser/Canvas.ts:43-58`, `:190-193` (keys are only checked for duplicates) | Canvas is an immediate-mode display list rebuilt every frame. Keys do nothing there except throw on collision, but the shared `Draw` signature makes every node take one. Groups cannot repeat a child pattern. |

Root gap: two drawing models (retained nodes and raw ctx) with a large expressiveness gap between them. Users jump straight to raw ctx and then lose DPR, caching and camera support.

---

## Theme 3. View state and presentation context cannot reach the canvas view (HIGH)

| # | Where | What | Library | Gap |
|---|---|---|---|---|
| 3.1 | `examples/abilities/abilities-canvas.ts:146`, `:149`, `:156-159` | Module-level `let selected: Island` written from an Html component's `onEmit` and read inside the canvas `h.paint` closure | `browser/viewport.ts:28-36` (`Options`: profiles, label, key, input, onMount. No props), `browser/viewport.ts:155` (`state = frames.read(id)`) | `h.viewport(screen, ...)` cannot pass UI-local state into the canvas view. The only channel is a shared mutable variable outside Effect. |
| 3.2 | `examples/abilities/abilities-canvas.ts:13`, `:52-55`, `:156-159` | `Intents = Schema.Union(Skybloom.spec.messages)`; Garden's `events` is `Union([Target, Intents])`; `onEmit` splits on `typeof event !== "number"` | `ui/Presentation.ts:88` | One emit channel carries both sim intents and local selection, because there is no separate local-state channel to the parent view. |
| 3.3 | `examples/abilities/abilities-canvas.ts:2`, `:52-142` | Drops to `Html.component` and `HtmlSubscription` from `effect/ui/html` for a stateful sub-component | `browser/Browser.ts:23` (`Browser.scene` = `Presentation.host(... Html.component ...)`) | arcadekit's Browser API has no stateful child component, so the example reaches past it to Effect's UI layer. |
| 3.4 | `examples/abilities/abilities-canvas.ts:144`, `:149`; `skybloom-art.ts:253`, `:295`, `:301`, `:320` | Raw `matchMedia("(prefers-reduced-motion: reduce)")` passed into the paint closure | `accessibility/Accessibility.ts:4-35` (`Settings.reducedMotion`, `mount`) | Accessibility preferences exist, but the render `Frame` (`browser/Renderer.ts:36-43`) does not carry them, so views query the browser directly. |
| 3.5 | `examples/abilities/abilities-canvas.ts:57-63` | `onPropsChange(m, previous)` diffs props to detect "Sunbeam finished and the tree is fully grown" | `browser/Renderer.ts:36-43` (Frame has no events), `Scene.ts:236-248` (State has no events) | Views cannot observe sim events (`Pulsed`, `Started` exist in `abilities.ts:31-36`). They re-derive them by diffing models. |
| 3.6 | `examples/abilities/abilities.ts:20`, `:80`; `skybloom-art.ts:266`, `:295-298` | `grewAt` is in the sim model and schema only so the renderer can time a squash animation. `bloomedAt` doubles as an animation clock | same as 3.5 | Sim bends to the renderer. There is no view-side "time since event X" or effect timeline driven by sim events. |

---

## Theme 4. Library modules that stop half way, so the view re-derives (MEDIUM)

| # | Where | What | Library | Gap |
|---|---|---|---|---|
| 4.1 | `examples/abilities/abilities-canvas.ts:33-35` | `frames = windup + (pulses - 1) * every + 1`; `elapsed <= windup ? "Casting" : "Channeling"` | `abilities/Ability.ts:51`, `abilities/internal.ts:60-69` (`last` is computed but private) | `Status` (`abilities/types.ts:75-79`) has no cast progress or phase. The library already computes `last`. |
| 4.2 | `examples/abilities/abilities-canvas.ts:39-41` | `delay = max(cooldown, shared, recovery, charges === 0 ? recharge : 0)` after a `"remaining" in status.failure` narrowing | `abilities/Ability.ts:47-63` (`reason` returns only the first blocker) | No "ready in N ticks" on `Status`. Callers rebuild it from timers. |
| 4.3 | `examples/abilities/abilities-canvas.ts:46` | `Spells.get("Rain").charges!.recharge!` | `abilities/types.ts:102` (`get` returns the raw optional config) | Two non-null assertions on a library result to read a value the definition already validated. |
| 4.4 | `examples/rooms/rooms.ts:24`, `examples/replication/replication.ts:56`, `:74-75`, `examples/multiplayer/multiplayer.ts:24`, `:30` | `players[0]!.input.trim`, `players[1]?.input.trim ?? false`, `first!.input.x`, `$.player.slot === 0 ? "coral" : "mint"`, `$.players[id === "coral" ? 0 : 1]?.input.move ?? 0` | `Scene.ts:79` (`inputOf(id: Player.Id)`), `multiplayer/Multiplayer.ts` (`bind(def, ["coral","mint"])`) | Two identity systems. Scene logic sees slot numbers. Names only exist in `Multiplayer.bind`. `inputOf` takes a member `Player.Id`, not a slot, so slot-indexed games still need `!` and `?? neutral`. |
| 4.5 | `examples/replication/replication.ts:43`, `:59-62`; `replication-view.ts:44` | Input layout `{ x: axis, y: axis, point: button }` where x/y mean "stick" or "absolute world target in -1..1" depending on `point`. The view converts world back to -1..1 of the full world even though it renders a cropped camera | `input/layout.ts:48-64`, `input/bindings.ts:110-111` | No position-typed input. The sim's input schema bends around the renderer. |

---

## Theme 5. Rooms: policy moved into the example, leaving gaps behind (MEDIUM)

Commit 1c630ee (#842) moved the room directory from the library into `examples/rooms/directory.ts` (466 lines) on purpose. What it left behind:

| # | Where | What | Library | Gap |
|---|---|---|---|---|
| 5.1 | `packages/arcadekit/src/rooms/index.ts:1-2` | The `arcadekit/rooms` entry point now exports only `SessionAuth` | `package.json` `"./rooms"` export | The subpath name promises rooms. Either rename it (`auth`) or fold `SessionAuth` into `server`. |
| 5.2 | `examples/rooms/directory.ts:18-26` | Copies of `capacity()` and `randomId()` | `internal/runtime.ts:9-12`, `internal/randomId.ts:1-5` | Duplicated internals. Users building their own directory need the same helpers. |
| 5.3 | `examples/rooms/views.ts:5-31` | Hand-rolled latest-value fan-out with `Queue.sliding(1)`, `offerUnsafe`, `endUnsafe`, a `closed` flag | n/a (Effect's `SubscriptionRef` or `PubSub.sliding` covers it) | Low. Effect stdlib could replace it. It is still a sign that the library does not hand out a "latest view" stream. |
| 5.4 | `examples/rooms/rooms-service.ts:82-107`, `examples/rooms/rooms-view.ts:150-174` | Lobby wire protocol made of bare strings (`"poll"`, `"ready"`, `"wait"`, `"leave"`). JSON is untyped on the client (`JSON.parse(...)` typed as `Welcome \| { error }` at `:151`, `:169`), and the client polls every 180 ms (`:173`) even though `Member.changes` exists (`directory-model.ts:65`) | `transport/connection.ts` (`Connection` is string send/receive), `transport/multiplex.ts:75` | Connection has no schema-typed channel, and no stream-over-connection helper. So the example polls and parses by hand. |
| 5.5 | `examples/rooms/rooms-service.ts:47-60`, `directory.ts:243-270` | `Scope.fork` + `Scope.provide` + `onError(Scope.close)` + `FiberSet.makeRuntime` to keep a match alive across connection loss | `server/ServerHost.ts:56-69` | The ownership pattern (match outlives the connection that started it) is re-derived in user code with low-level Scope plumbing. |
| 5.6 | `examples/rooms/directory.ts:327` | `room.players!.get(role.player)!` | `server/Seats.ts` | Non-null pair on a library reservation map. A typed "seat for player" lookup on the host would remove it. |

---

## Theme 6. Bootstrap and server boilerplate (MEDIUM, recurring)

| # | Where | What | Gap |
|---|---|---|---|
| 6.1 | `examples/commands/commands-view.ts:29-30`, `examples/rooms/rooms-view.ts:213-214`, `examples/replication/replication-view.ts:131-136`, `examples/abilities/play-abilities.mjs:21-23` | `Effect.runFork(program)` + `window.addEventListener("pagehide", () => fiber.interruptUnsafe())` | Four copies. `rink.ts:27` uses `Layer.launch(BrowserHost.mount(...))` and `inspector/play-inspector.mjs:8` uses a bare `runFork` with no cleanup. BrowserHost offers `mountEffect`, `restore`, `attach`, `run`, `mount`, `view` (`browser/BrowserHost.ts:57-249`) and none owns the page lifetime. |
| 6.2 | `examples/abilities/play-abilities.mjs:17-30`, `examples/inspector/play-inspector.mjs:4-14` | Each re-implements esbuild + HTML shell instead of `shared/standalone.mjs` | `standalone()` only accepts a module path whose top level runs, so examples that export `play(canvas)` cannot use it. `play-inspector.mjs:48` also skips the `</script` escape that `standalone.mjs:16` does. |
| 6.3 | `examples/rooms/rooms-node.ts:13-29`, `examples/replication/replication-node.ts:16-41` | Identical `WebSocketServer` acquireRelease (terminate all, close), `FiberSet.makeRuntime`, `Transport.webSocket` per connection | `transport/Transport.ts:167-172` wraps one socket, but nothing listens. |
| 6.4 | `examples/rooms/rooms-node.ts:8-11`, `examples/replication/replication-node.ts:10-13`; readers at `rooms-view.ts:16`, `replication-view.ts:10` | Server endpoint passed to the client by string-replacing `<title>` with a `<meta>` tag | No convention for "online vs in-memory" endpoint selection. |
| 6.5 | `examples/shared/serve-server.ts:5-6`, `:23` | Dynamic import switch on argv, then `"awaitExit" in server ? server.awaitExit : Effect.never` | The two `listen` functions return different shapes (`Directory` vs `ServerHost.Handle`). |
| 6.6 | `examples/replication/replication-node.ts:29`, `:34`; `replication-view.ts:63` | Role handshake: first packet is the role string; spectate via `?watch` query | `client/ClientHost.ts:17-22` (`Assignment`) covers players only. No spectator assignment. |

---

## Theme 7. Small casts and escapes (LOW)

- `examples/rooms/rooms-view.ts:8-18`, `examples/replication/replication-view.ts:8-14`: `getElementById(...)!` and `as HTMLButtonElement` / `as HTMLCanvasElement` DOM lookups, because these pages are hand-built DOM instead of Browser.scene views (a consequence of Theme 1).
- `examples/rooms/rooms-view.ts:21`, `:191-197`: module-level `trim` flag latched by a click and a raw `keydown` listener, cleared after one step. This is an edge-triggered button done by hand. `Input.button` plus profiles would do it if the view were hosted.
- `examples/replication/replication-view.ts:121-127`: `Effect.callback` swaps `toggle.onclick` to race a role switch against play.
- `packages/arcadekit/src/replication/Replica.ts:93-95`: the library itself returns `decoder.latest!` and `decoder.sample(tick)!`. That is non-null at the API edge, so callers cannot see the empty case.
- `examples/inspector/inspector.ts:58`: `canvas.focus()` after mount so key profiles work. No autofocus option on mount.

---

## API rough spots this slice evidences

1. **Renderers are bound to locally-ticked Scene sessions.** No seam lets a Canvas/Pixi/Three screen render a `ClientHost` handle, a `Multiplayer.spectator` or a `Replica` client. Both networked examples abandon the renderer, input devices, DPR, camera and frame loop. Fix by reworking, not adding: make a renderer a pure `(state source) => frame` consumer, and make BrowserHost take any "session source" (local Session, ClientHost handle, Replica client) that supplies `state`, `prior`, `alpha` and an input sink. Then delete `BrowserHost.view` and `BrowserHost.attach`, which are half-versions of this.
2. **Two drawing models with a cliff between them.** Canvas nodes are solid-fill only. Everything real goes through `h.paint` or a private canvas, which loses DPR, caching and camera. Either make the node set expressive (gradient/stroke paint objects, ellipse, a cached `layer` node that bakes at surface DPR) or drop the pretence of retained Canvas nodes and make `paint` the first-class Canvas API with a helper for cached layers. Mandatory keys in Canvas buy nothing (`browser/Canvas.ts:190-193`).
3. **`pixelRatio` defaults to 1.** Default to `devicePixelRatio` (capped), and expose the resolved ratio to views so offscreen caches can match it.
4. **The view can't receive anything but the sim model.** There is no props channel into `h.viewport`, no events in `Frame`, and no presentation preferences (reduced motion) in `Frame`. Result: module `let` state, prop diffing to recover events, render-only fields (`grewAt`) in the sim schema, and raw `matchMedia`.
5. **Prediction-lead driving is solved in one place and re-done in three.** ClientHost owns it for players only and only via `join`'s `Assignment.connect`. Fold spectators and Replica players into the same host, and accept an already-open connection.
6. **Replica clients leave render-time estimation to the caller.** `sample(tick)` needs a library-owned playback clock.
7. **Player identity is split.** Scene logic uses slots (`players[0]!`), `Multiplayer.bind` uses names, `inputOf` uses member ids. Collapse to one: either bind names into the scene so `$.players.coral` exists, or make `inputOf` accept a slot and always return neutral input.
8. **Input has no camera-aware position.** `Input.pointer` is canvas-normalized. A world-space pointer needs the view's camera, which input never sees.
9. **Ability `Status` is incomplete for UI.** Expose cast progress/phase (from the private `last`/`windup`) and a single `readyIn`. Return `Rule` with resolved non-optional fields from `get`.
10. **`arcadekit/rooms` is a misnamed leftover** that only exports `SessionAuth`, and `Transport.Connection` is untyped strings, which pushed rooms into a polling string protocol.
11. **No page-lifetime entry point.** Six BrowserHost entry points, none of which own `runFork` + `pagehide`. Collapse to one `BrowserHost.launch(screen, target)` that owns the fiber and page teardown. Remove `mount` (Layer) or `run`, whichever is redundant.
