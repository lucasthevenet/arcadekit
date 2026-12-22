# Migration: the old runtime to the scene tree

Written for an agent moving one example family at a time. Everything here is additive: the old API still works, so a
family can be moved on its own, with its tests, and the suites of every other family keep passing.

The names: the new modules are `Scene.simulation` / `Scene.local` (the kernel), `Screen` (HTML views, phase 6 renames
it to `Browser`), and the unchanged renderer modules `Canvas`, `Three`, `Pixi`, `VGPU`, whose `scene()` now also
accepts a kernel logic.

## 1. The scene

| Old | New |
| --- | --- |
| `Scene.define({ name, clock, model, ... })` then `.logic({...})` | `Scene.simulation({ name, model, ... })` then `.logic({...})`, or `Scene.local(...)` for a scene of one machine |
| `clock: Tick.fixed(60)` on the scene | the host owns the clock: `Screen.run(view, el, { clock: Tick.fixed(60) })` |
| a scene as the root of the app | the root is always a `Scene.local`; it holds a `Session.local(logic)` or `Session.online(logic, ...)` child |
| `Composition.define` / `Composition.children` | `children` on the logic: `children: ({ model }) => ({ name: cond && Scene.child(ChildLogic) })` |
| `scene.initial({})`, `scene.step(state)`, `scene.checkpoint`, `scene.restore` | `Story.simulate(logic)` in a test, `Session.run(Session.local(logic), {})` headless |
| `Session.open(scene, props)` | `Session.run(Session.local(logic, { props }), {})`, or a `Session.local` child of a local scene |
| `Multiplayer.define/bind/host/client` | `Session.online(logic, { room, seats })` plus a `Session.Transport` layer, or `SessionHost.host/join` directly |

```ts
// Before
export const Pong = Scene.define({ name: "LumenCourt", clock: Tick.fixed(60), messages: [Turn], model: Model })
export const PongLogic = Pong.logic({ init: () => start, update: { Turn: $ => ... }, step: $ => ... })

// After
export const Court = Scene.simulation({ name: "LumenCourt", messages: [Turn], input: { turn: Pad.turn }, model: Model })
export const CourtLogic = Court.logic({ init: () => start, update: { Turn: $ => ... }, step: $ => ... })
```

Which tier: a scene that is replicated, checkpointed and rolled back is a `Scene.simulation`; a scene that exists on
one machine and may run Effects (`$.run`) is a `Scene.local`. A local scene is the only one that loads asynchronously
(decision D1): a simulation scene receives prepared data as `props` from the local scene above it.

## 2. Input

| Old | New |
| --- | --- |
| `Input.layout({ turn: Input.button() })` | `Actions.actions("court", { turn: Actions.button([Actions.key("Space")]) })` |
| `Input.key("Space")` | `Actions.key("Space")` |
| `Input.pad("south")` | `Actions.pad("south")` |
| `Input.axis({ keys: ["KeyA", "KeyD"] })` | `Actions.axis([Actions.keys("KeyA", "KeyD")], { steps })` |
| `Input.mouse()` | `Actions.press({ device: "mouse" })` **(new in this phase)** |
| `Input.touch()` | `Actions.press({ device: "touch" })` **(new in this phase)** |
| `Input.any(a, b)` as a press trigger | one `Actions.button([a, b])`: any listed source holds it |
| `Input.wheel("y")` | `Actions.wheel("y")` **(new in this phase)**, clamped to ±1 per 100 px |
| `Input.zone(...)` (a region of the surface) | `Actions.press({ device, zone })` and `Actions.pointer("x", { zone })` **(new in this phase)**: a zone is a region in fractions of the surface from its top left |
| `profiles: [{ triggers: [Input.press(src, new Msg())] }]` on a renderer view | declare the action on the scene (`input: { ... }`) and act in `step`/`press` |
| `$.input.turn` in a scene | `$.input.turn` (unchanged); `h.actions.turn` in an HTML view, `h.input.turn` in a renderer view (`h.input` is the HTML element of that name) |
| `inputOf(player, action)` in a system | `input.seats` on the system context, when it declares `actions` |

A press trigger on a view is gone: the old `profiles` turned a device event into a message. In the new kernel the
scene lists the action and reads it, so routing, ownership and rollback all see it.

## 3. Views

| Old | New |
| --- | --- |
| `Browser.scene(Logic).make({ view })` | `Screen.scene(Logic).make({ view })` |
| `Canvas.scene(Logic).make({ size, profiles, view })` | `Canvas.scene(Logic).make({ size, view })` — `profiles` is gone, see §2 |
| `h.viewport(Court, { label })` | `h.viewport(CourtView, { label })` — unchanged in shape; the panel is now built from the same kernel logic |
| `h.children.x(part)` in a renderer view | `h.children.x(panel)` — unchanged |
| `Composition` slots in a view | `h.children.<name>(childView)` and `h.place(localView, { key, props })` |
| `h.tick` | `h.tick` |
| `h.alpha`, interpolation by hand | `h.alpha` and `h.lerp(m => m.x)`, which reads between the previous commit and this one |
| `BrowserHost.run(Screen, props, element)` | `Screen.run(view, element, { actions, seats, clock })` |
| `h.world` in a renderer view | `h.world` (a scene that declares `world`) |

```ts
// Before
const Court = Canvas.scene(PongLogic).make({
  size: [800, 360],
  profiles: [{ name: "Controls", onPress: { Space: new Turn() } }],
  view: (h, model) => h.paint("court", ctx => court(ctx, model, h.tick))
})
export const WebPong = Browser.scene(PongLogic).make({
  view: (h, model) => h.div(h.viewport(Court, { label: "..." }), ...)
})
Effect.runFork(BrowserHost.run(WebPong, {}, element))

// After — examples/pong/court.ts
export const CourtView = Canvas.scene(CourtLogic).make({
  size: [800, 360],
  view: (h, model) => h.paint("court", ctx => court(ctx, model, h))
})
export const CourtScreen = Screen.scene(CourtLogic).make({
  view: (h, model) => h.div(h.viewport(CourtView, { label: "..." }), ...)
})
// A tree's root is a local scene, which holds the session.
export const TableLogic = Scene.local({ name: "Table" }).logic({
  children: () => ({ court: Session.local(CourtLogic) })
})
export const WebCourt = Screen.scene(TableLogic).make({
  view: h => h.main.children(h.children.court(CourtScreen))
})
Effect.runFork(Screen.run(WebCourt, element, { actions: [Pad] }))
```

Every renderer adapter takes a kernel logic through the same entry point, so `Three.configure(...).scene(logic)`,
`Pixi.configure(...).scene(logic)` and `VGPU.configure(...).scene(logic)` need no change in the adapter packages.

A panel without a `size` has no surface of its own and is drawn inside another panel of the same renderer, in place,
through `h.children` or `h.place`. A child must use its parent's renderer; mixing throws.

## 4. ECS worlds

| Old | New |
| --- | --- |
| `Scene.define({ world: World.define({...}) })` | `Scene.simulation({ world: World.define({...}) })` — simulation tier only |
| `init({ world }) { world.spawn(...) }` | `init: ({ world }) => { world.spawn(...); return model }` — `$.world` in `init` is the **writer** |
| `step({ world, model })` reading the world | `$.world` on every handler is the **reader** |
| `step` / handlers writing the world directly | `$.write(world => void world.spawn(...))`, which lands when the transition is kept |
| `state.world.rows(query)` in a test | `story.model(Scene)` for the model; a view reads `h.world.rows(query)` |
| `System.define(name, { input })` + `inputOf` | `System.define(name, { actions: { push: Pad.push } })` + `input.seats` |
| `World.define(physics)` from `@arcadekit/rapier` | unchanged; the plan is handed to `Scene.simulation({ world })` |

Behaviour that is fixed by the kernel, not by the scene:

- Systems run in **round 0**: the `input`, `decisions` and `intent` phases run before the confirmed facts, timers and
  player messages of the tick; the `physics`…`commit` phases run after the presses and the step. One transaction per
  node per tick, closed before the commit.
- `shares` never sees the world (decision D3): a listener gets the model and props only.
- The world is encoded into the node's checkpoint, decoded on restore, rolled back with the node, and included in the
  fingerprint a peer compares.
- **Changed semantics:** `random.for(key)` inside a world frame is a per-tick stream seeded from the node path and the
  tick, not a stream that persists across ticks. Two runs of one tick draw the same numbers; two ticks do not continue
  one sequence.

## 5. Sessions and the network

| Old | New |
| --- | --- |
| `Multiplayer.host(rules, props, { match, seed })` | `SessionHost.host(Session.online(logic, { room, seats }), { match, signature })` |
| `Multiplayer.client(rules, player, snapshot)` | `SessionHost.join(logic, connection, { match, signature, player })` |
| `ServerHost.open(scene, props, options)` | `SessionHost.host(...)` with the room's own connection handling |
| `ClientHost` | a `Session.online` child plus a `Session.Transport` layer |
| `ClientHost.advance` (0/1/2 steps to a measured lead) | `SessionHost.join(...).advance(frame)`, same pacing and cap |
| `ServerHost` `confirmationDelay` | `SessionHost.host(..., { confirmationDelay })`, half the window by default |
| `host.receive(player, packet)` / `host.confirm()` | the wire does this: `serve(player, connection)` and `advance(frames)` |
| `Seats.make` / `server.claim({ player })` / `Member.serve` | `host.admit({ player?, when? })` gives a `Seat`, and `Seat.serve(connection)` |
| `ServerHost.start` (its own clock) | `SessionHost.host(...)` plus `SessionHost.pace(host)` |
| `host.spectate(connection)` | `host.serve(null, connection)` |
| `membership.ts` presence and `absentAfter` | the seat's scope: the member stays in the roster while a seat holds it |
| nothing | `h.links.<name>` on a view: `{ room, status, member, reason? }` |

A tree joins a room by selecting a `Session.online` child and providing `Session.Transport`:

```ts
const LobbyLogic = Lobby.logic({
  uses: [Race],
  children: () => ({ race: Session.online(RaceLogic, { room: "harbor", seats: 2 }) })
})

const layer = Layer.succeed(Session.Transport)(Session.Transport.of({
  join: (room, { seats }) => Effect.map(openSocket(room), connection => ({ connection, member: "0" }))
}))
```

Design choices this phase made, where the design was silent:

- `Transport.join(room, { seats })` answers with `{ connection, member, seat?, signature?, maxPlayers? }` instead of
  the design's `Effect<void>`, because the tree needs the link and the member the room assigned.
- The room answers **out of tick**. Until it does, the session's subtree is not mounted, `h.get(Scene)` is
  `undefined`, and `h.links.<name>.status` is `"connecting"`.
- A lost link or a desync takes the simulation out of the tree and leaves `status: "lost"` / `"desynced"` with a
  `reason`. Nothing retries by itself: an application retries by unmounting and re-placing the child, which is a new
  node and a new join.
- **A link lives as long as the node that asked for it.** Each join owns a scope: deselecting the session child,
  losing the link, a desync or closing the tree closes that scope and nothing else, which is what leaves the room. A
  join belongs to one life of its node, so a child deselected and selected again while the room is still thinking
  joins once, and the older join can never install itself over the newer one.
- **The client paces itself against the authority.** `advance` takes 0, 1 or 2 ticks of the session per tick of the
  tree to hold the lead the round trip measures, bounded by `maxPrediction` (12 by default). A tick it skips folds
  its frame into the next one it takes, so no press is lost, and a tick it doubles sends a prediction of the frame,
  so no press is repeated. Without this a tree whose clock runs faster than the room's runs away from it.
- **The authority never waits forever.** A tick is confirmed as soon as every member's frame is in, and in any case
  `confirmationDelay` ticks later (half the prediction window by default), so one stalled peer does not freeze the
  match. A member with no live connection is submitted as neutral rather than predicted: a peer that left holds
  nothing down. A link that breaks takes its peer out of the broadcast instead of ending the match for everyone.
- **Both ends must agree on the rate.** The start packet carries the authority's seconds a tick and a peer whose
  clock disagrees is refused at the handshake, because two rates are two simulations and no fingerprint would match.
- **One roster member per machine online.** The room names which station speaks for it (`seat`, default 0); other
  stations of the same machine drive local scenes but not the online session. Couch co-op over one connection would
  need the protocol to carry several members per peer. `h.seats` in a view inside an online session is that one
  station and the member the room gave it, not the roster, which is what a view needs to tell its own player apart.
- **A room seats members, the host holds them.** The members a session was opened with are the match's own and stay
  in its roster whoever holds them; a member admitted beyond them (up to `maxPlayers`) joins the roster from the next
  tick and leaves it when its seat closes. A seat outlives its link, so a reconnect is another `Seat.serve`, and no
  presence flag or reservation window is needed: `host.members` reports `present` from the links and `held` from the
  seats. A match the room has given nobody plays on with neutral frames.
- **The match id is the room name.** A client builds its wire from the room its tree asked for, so a host must name
  its match after that room. A per-process match id (a UUID) would be rejected by the client's first commit.

## 6. Bounded memory

`Running.heard` is now the facts not yet taken; `Running.drain()` takes them once. `Timeline.confirmedInputs` is a
window of the last `retain` confirmed ticks (default 600, ten seconds at 60 Hz), addressed by tick with
`Timeline.inputAt(tick)`, which answers `undefined` past the window. Fingerprints are bounded the same way, and
`verify` of a forgotten tick passes, as it always did for an unknown tick. A caller that indexed
`confirmedInputs[tick - 1]` must use `inputAt(tick)`.

## 7. Pilots, as worked references

- **`examples/pong/court.ts`** — canvas. One `Scene.simulation`, `Canvas.scene(...).make({ size, view })` placed with
  `h.viewport` inside `Screen.scene(...)`, a press read as an action instead of a view trigger, and `h.lerp` for the
  ball. Covered by `test/browser/paint.test.ts`.
- **`test/scene-world.test.ts`** — ECS. A world in a simulation scene: systems in round 0, `$.write`, per-member
  system input, checkpoint, rollback and the fingerprint.
- **`test/scene-online.test.ts`** — online. A tree that joins a room through `Session.Transport`, predicts, hears a
  confirmed event once, and reports a lost link.
- **`test/scene-memory.test.ts`** — bounded memory.

## 8. Every example family, and what it needs

| Family | Constructs | Still missing |
| --- | --- | --- |
| abilities | scene, HTML view | — |
| accessibility | announcements from a view | does not use the scene API (grep: no `Scene.define`, `Browser.scene`, `Canvas.scene` or host); **accessibility announcements** still have no kernel equivalent |
| ai | scene, canvas view | **not yet migrated** |
| animation | scene | uses `Scene.define` and steps it by hand (`examples/animation/animation.ts`); **not yet migrated** and not in any phase-5 list |
| assets | `Asset.*`, canvas view, `Session.open` | **migrated** (`examples/assets/assets.ts`): `withAssets` on a kernel panel, the surface holding the lease, and prepared data as props from a local parent. |
| audio | `Audio.*`, assets | **migrated** (`examples/audio/cues.ts`): `Audio.cue` from `on`, `press` or `step`, and `WebAudio.pauseWhileHidden` |
| camera | `Camera2D` | does not use the scene API (grep); camera nodes work, and a quality-driven camera can read `h.cost` |
| circuit | Pixi, Three, assets | **migrated** (`examples/circuit/*-circuit.ts`): `withAssets` on all four renderers |
| commands | scene, `$.run`, commands | `$.run` takes an Effect or a `Command.Request` in a local scene; feeds are `$.watch` / `$.unwatch` |
| constraints | world, `Input.layout` | — |
| couriers | world | — |
| dialogue | scene | uses `Scene.define` (`examples/dialogue/dialogue.ts`); **not yet migrated** and not in any phase-5 list |
| dominoes | world, Three, rapier | world and Three work; the family itself is **not yet migrated** |
| harbor | kernel already (phase 3) | — |
| input | layouts, rebinding, canvas | **not yet migrated** |
| inspector | `Inspector.*` | **inspector**: node paths and the profiler hook exist (`Probe.timing`), the module does not |
| inventory | scene | — |
| landing | world, canvas | — |
| level | `Level.*`, assets | assets are done; the family is **not yet migrated** |
| lighting | Three | **not yet migrated** |
| multiplayer | `Multiplayer.*` | §5 covers it; the family is **not yet migrated** |
| navigation | scene, canvas | **not yet migrated** |
| outbox | `Outbox.*`, `Policy` | `Policy` reaches a session a tree opens; **the outbox itself** has no kernel equivalent |
| particles | drawing only | does not use the scene API (grep) |
| players | roster, per-player input, `ServerHost` | **migrated** (`examples/players/arena.ts`, `round.ts`): a `Scene.simulation` keyed by `Player.Id` per member, laps banked by the scene above, and eligibility held by each entrant instead of a list saved at launch |
| plugins | `Plugin.*` | **plugins** have no kernel equivalent; its save and restore buttons can use `$.checkpoint` and `Session.local(logic, { resume })`; **not yet migrated** |
| pong | scene, canvas | **migrated** (`examples/pong/court.ts`) |
| profiling | `Inspector.*`, world | inspector (above) |
| progression | scene | — |
| quality | `Quality.*`, camera | `h.cost` reports what the previous draw of the surface took, which is what `Quality.adaptive` samples; the family is **not yet migrated** |
| race | `Policy`, `Replay`, `Session.open` | `Policy` and replay recording both work from a tree |
| rally | `ClientHost`, `ServerHost`, `Multiplayer` | §5 covers the link and the pacing; matchmaking belongs in the `Session.Transport` layer; the family is **not yet migrated** |
| relay | `Session.open`, canvas | — |
| replication | `Multiplayer`, projections | **replication projections and interest** for kernel nodes |
| rink | canvas, layouts | — |
| rollback | `Multiplayer`, `Inspector` | **migrated** (`examples/rollback/*`): the lab hosts a kernel session and two clients in the page and reads prediction, correction and rollback counts out of Coral's own `session.progress()`, so it keeps no copy of the simulation. It carries its own two-lane sprint (`examples/rollback/rollback-scene.ts`) instead of the online race, which still serves `Multiplayer` and `Replica`. `Inspector` has no kernel equivalent, so the page's own readout replaced it, and the last rewind range became the count of mispredicted ticks, which is what `Progress` reports |
| rooms | `Multiplayer`, `ServerHost` | **migrated** (`examples/rooms/*`): one kernel session per room, `teams` in seat order sizes the match, `host.admit` holds every member for the room's lifetime so a dropped page reconnects to its own seat, and the lobby hands its socket to the tree through `Session.Transport`. A replicated projection cannot ride on a room until `Replica` moves onto session hosts |
| server | `ServerHost`, `ClientHost` | **migrated** (`examples/server/server.ts`): `SessionHost.host` with `admit`, `Seat.serve` and `SessionHost.pace` |
| shared | shared scenes | — |
| social | scene | — |
| spatial | world, canvas | — |
| sprites | `Camera2D`, `Level` | does not use the scene API (grep) |
| testing | `Story` | `Story.run` and `Story.simulate` cover the tree |
| timeline | replay | — |
| timers | timers | — |
| turns | scene | — |
| worker | worker transport | **migrated** (`examples/worker/*`): the thread hosts the session on `Transport.port(self)` and paces it, the page joins that match through `Session.Transport` and draws the shoal from the model. `WorkerHost` keeps serving old scenes until phase 6 |

What no kernel scene can express yet, in one list: the outbox, `Inspector`, replication projections and interest, and
plugins.

Done since: a `Policy` runs on the authority of any session a local tree opens, `Screen.run` and `Story.run` take
`policies`; `$.run` in a local scene takes a command ticket as well as an Effect, and `$.watch` / `$.unwatch` hold a
long-lived feed with cleanup on unmount; a tree saves a whole session with `$.checkpoint(name)` and resumes one with
`Session.local(logic, { resume })`, where a checkpoint the logic refuses leaves that subtree unmounted and the link
`rejected`; and a replay is recorded from a tree with `record`, written with `Replay.encodeSession` and scrubbed with
`Replay.run`'s `at` and `seek`.

Closed in this phase: audio (`Audio.cue` driven by `on`, `press` or `step`, with `WebAudio.pauseWhileHidden`),
adaptive quality's frame cost (`h.cost`), on-screen input zones (`Actions.press({ zone })`,
`Actions.pointer(axis, { zone })`), and scene transitions, which now blend: a crossfade follows the scene that
draws the surface's bottom layer, so replacing that scene crossfades on the Canvas 2D adapter and a toast over it does not.
Also closed: asset manifests on a renderer panel (`withAssets` on all four renderers, with the surface owning each
lease and a load failure ending the host with `Asset.LoadError`), the surface size a panel without its own `size`
reads while the commit asks it for children, and the accessible name a view gives a panel it draws with
`h.children.<name>(panel, { label })`.
