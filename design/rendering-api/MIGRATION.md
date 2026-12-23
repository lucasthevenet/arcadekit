# Migration: the old runtime to the scene tree

This is the working record of phase 5, which moved one example family at a time while both APIs existed. The names are
the final ones: phase 6 deleted the old runtime, folded `Actions` into `Input` and renamed `Screen` to `Browser`.
Readers of the package want [the published guide](../../apps/docs/src/content/docs/guides/migration.md) instead.

## 1. The scene

| Old | New |
| --- | --- |
| `Scene.define({ name, clock, model, ... })` then `.logic({...})` | `Scene.simulation({ name, model, ... })` then `.logic({...})`, or `Scene.local(...)` for a scene of one machine |
| `clock: Tick.fixed(60)` on the scene | the host owns the clock: `Browser.run(view, el, { clock: Tick.fixed(60) })` |
| a scene as the root of the app | the root is always a `Scene.local`; it holds a `Session.local(logic)` or `Session.online(logic, ...)` child |
| `Composition.define` / `Composition.children` | `children` on the logic: `children: ({ model }) => ({ name: cond && Scene.child(ChildLogic) })` |
| `scene.initial({})`, `scene.step(state)`, `scene.checkpoint`, `scene.restore` | `Story.simulate(logic)` in a test, `Session.run(Session.local(logic), {})` headless |
| `Session.open(scene, props)` | `Session.run(Session.local(logic, { props }), {})`, or a `Session.local` child of a local scene |
| `Multiplayer.define/bind/host/client` | `Session.online(logic, { room, seats })` plus a `Session.Transport` layer, or `SessionHost.host/join` directly |
| `$.every(key, n, msg)` | `$.after(key, n, msg)` set again from the message's own handler, which also lets the last one stop |
| `$.after` in `init` | `$.after` in `init` **(new in this phase)**: the delay counts from the commit that mounts the node, not from the start of the session |
| a view that stops calling `step` to pause | `frozen` on `Session.local` is live **(new in this phase)**: the tree selects its own session with the clock stopped |
| `$.random.for(key)` | one `$.random()` per node: a draw that must not move another's goes in its own scene, which has its own stream |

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
| `Input.layout({ turn: Input.button() })` | `Input.actions("court", { turn: Input.button([Input.key("Space")]) })` |
| `Input.key("Space")` | `Input.key("Space")` |
| `Input.pad("south")` | `Input.pad("south")` |
| `Input.axis({ keys: ["KeyA", "KeyD"] })` | `Input.axis([Input.keys("KeyA", "KeyD")], { steps })` |
| `Input.mouse()` | `Input.press({ device: "mouse" })` **(new in this phase)** |
| `Input.touch()` | `Input.press({ device: "touch" })` **(new in this phase)** |
| `Input.any(a, b)` as a press trigger | one `Input.button([a, b])`: any listed source holds it |
| `Input.wheel("y")` | `Input.wheel("y")` **(new in this phase)**, clamped to ±1 per 100 px |
| `Input.zone(...)` (a region of the surface) | `Input.press({ device, zone })` and `Input.pointer("x", { zone })` **(new in this phase)**: a zone is a region in fractions of the surface from its top left. `{ surface: true }` **(new in this phase)** reads the position inside the canvas the event landed on, which is what picking needs |
| `profiles: [{ triggers: [Input.press(src, new Msg())] }]` on a renderer view | declare the action on the scene (`input: { ... }`) and act in `step`/`press` |
| `$.input.turn` in a scene | `$.input.turn` (unchanged); `h.actions.turn` in an HTML view, `h.input.turn` in a renderer view (`h.input` is the HTML element of that name) |
| `inputOf(player, action)` in a system | `input.seats` on the system context, when it declares `actions` |

A press trigger on a view is gone: the old `profiles` turned a device event into a message. In the new kernel the
scene lists the action and reads it, so routing, ownership and rollback all see it.

## 3. Views

| Old | New |
| --- | --- |
| `Browser.scene(Logic).make({ view })` | `Browser.scene(Logic).make({ view })` |
| `Canvas.scene(Logic).make({ size, profiles, view })` | `Canvas.scene(Logic).make({ size, view })` — `profiles` is gone, see §2 |
| `h.viewport(Court, { label })` | `h.viewport(CourtView, { label })` — unchanged in shape; the panel is now built from the same kernel logic |
| `h.children.x(part)` in a renderer view | `h.children.x(panel)` — unchanged |
| `Composition` slots in a view | `h.children.<name>(childView)` and `h.place(localView, { key, props })` |
| `h.tick` | `h.tick`, on a renderer view and on an HTML view alike **(HTML added in this phase)** |
| `h.alpha`, interpolation by hand | `h.alpha` and `h.lerp(m => m.x)`, which reads between the previous commit and this one |
| `BrowserHost.run(Screen, props, element)` | `Browser.run(view, element, { actions, seats, clock })` |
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
export const CourtScreen = Browser.scene(CourtLogic).make({
  view: (h, model) => h.div(h.viewport(CourtView, { label: "..." }), ...)
})
// A tree's root is a local scene, which holds the session.
export const TableLogic = Scene.local({ name: "Table" }).logic({
  children: () => ({ court: Session.local(CourtLogic) })
})
export const WebCourt = Browser.scene(TableLogic).make({
  view: h => h.main.children(h.children.court(CourtScreen))
})
Effect.runFork(Browser.run(WebCourt, element, { actions: [Pad] }))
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
- **A message body that travelled is decoded again.** A body in a frame is JSON by the time a peer or a recording
  hands it back, so the kernel turns it into its message class before a handler sees it, and a payload with a schema
  of its own survives the wire and a replay. A body that does not fit its schema is dropped on every peer alike and
  the tick goes on, because one malformed packet must not end the match for everyone.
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
  `h.viewport` inside `Browser.scene(...)`, a press read as an action instead of a view trigger, and `h.lerp` for the
  ball. Covered by `test/browser/paint.test.ts`.
- **`test/scene-world.test.ts`** — ECS. A world in a simulation scene: systems in round 0, `$.write`, per-member
  system input, checkpoint, rollback and the fingerprint.
- **`test/scene-online.test.ts`** — online. A tree that joins a room through `Session.Transport`, predicts, hears a
  confirmed event once, and reports a lost link.
- **`test/scene-memory.test.ts`** — bounded memory.

## 8. Every example family, and what it needs

| Family | Constructs | Still missing |
| --- | --- | --- |
| abilities | scene, HTML view | **migrated** (`examples/abilities/abilities.ts`): the keeper's aim is local, the canvas panel belongs to the local node and reads the garden through the session |
| accessibility | announcements from a view | **migrated** (`examples/accessibility/`): a local scene draws the garden, and `Accessibility.mount` keeps the page root around it; **accessibility announcements** still have no kernel equivalent |
| ai | scene, canvas view | **migrated** (`examples/ai/ai.ts`): picking a flower is `Input.press({ surface: true })` with `Input.pointer(axis, { surface: true })` |
| animation | scene | **migrated** (`examples/animation/animation.ts`): the `Ledge` local scene opens, freezes and replaces the session |
| assets | `Asset.*`, canvas view, `Session.open` | **migrated** (`examples/assets/assets.ts`): `withAssets` on a kernel panel, the surface holding the lease, and prepared data as props from a local parent. |
| audio | `Audio.*`, assets | **migrated** (`examples/audio/cues.ts`): `Audio.cue` from `on`, `press` or `step`, and `WebAudio.pauseWhileHidden` |
| camera | `Camera2D` | **migrated** (`examples/camera/`): one local scene with a canvas panel; a quality-driven camera can read `h.cost` |
| circuit | Pixi, Three, assets | **migrated** (`examples/circuit/*-circuit.ts`): `withAssets` on all four renderers |
| commands | scene, `$.run`, commands | **migrated** (`examples/commands/commands.ts`): `init` asks for the first forecast with `$.after`, and `step` keeps the station's feed under its key |
| constraints | world, rapier 2D | **migrated** (`examples/constraints/constraints.ts`): the walk system reads `actions: { walk }`, and the page is the `Trail` local scene |
| couriers | world | **migrated** (`examples/couriers/couriers.ts`) |
| dialogue | scene | **migrated** (`examples/dialogue/dialogue.ts`): the ferry's view sends the answers, and the `Desk` local scene turns keys into them |
| dominoes | world, Three, rapier 3D | **migrated** (`examples/dominoes/dominoes.ts`): the camera is a local scene the page places, and the Three.js view reads it through its own `uses` |
| harbor | kernel already (phase 3) | — |
| input | layouts, rebinding, canvas | **migrated** (`examples/input/input.ts`): per-seat default sources on the action, `Input.Bindings` for rebinding; an axis cannot be rebound by listening, and a zone is a fraction of the page rather than of the canvas |
| inspector | `Inspector.*` | **migrated** (`examples/inspector/inspector.ts`): `Inspect.mount` watches a `Browser.attach` handle or a `Session.Running`, with the whole tree, its worlds, its history and its profile. `Browser.Handle.clock` pauses, steps and reports what a tick and a frame cost |
| inventory | scene | **migrated** (`examples/inventory/inventory.ts`): the shop owns the items, the local bench holds the selection until the shop says how the attempt ended |
| landing | world, canvas | **migrated** (`examples/landing/`): a kernel simulation holds the solver's world, and `Physics2D.Contact` reaches `update` like any other message. `test/scene-physics.test.ts` covers rollback and restore |
| level | `Level.*`, assets | **migrated** (`examples/level/level.ts`): spawned links live in a world resource because `$.write` runs after the handler, and a `Dispatcher` local scene loads maps with `$.run` |
| lighting | Three | **migrated** (`examples/lighting/lighting.ts`): the renderer's own background is mirrored into a module value the view writes |
| multiplayer | `Multiplayer.*` | **migrated** (`examples/multiplayer/multiplayer.ts`): a `SessionHost.host` over `Session.online` and two joined peers in one process, see §5 |
| navigation | scene, canvas | **migrated** (`examples/navigation/navigation.ts`): one simulation with a cursor, surface-relative pointer actions for picking |
| outbox | `Outbox.*`, `Policy` | **migrated** (`examples/outbox/outbox.ts`): its own `Crossing` simulation, and `Policy.onConfirmed` commits the parcel on the authority; the page is the `Pier` local scene, which asks the store through effects |
| particles | drawing only | **migrated** (`examples/particles/`): the `NightBloom` local scene changes the pool through effects |
| players | roster, per-player input, `ServerHost` | **migrated** (`examples/players/arena.ts`, `round.ts`): a `Scene.simulation` keyed by `Player.Id` per member, laps banked by the scene above, and eligibility held by each entrant instead of a list saved at launch |
| plugins | `Plugin.*` | **migrated** (`examples/plugins/plugins.ts`) with no new API: a plugin is a scene a build selects, `uses` is its dependency, and a checkpoint from a build with the kite is refused by one without it. Lost: dependency versions, `owns`, capability and host claims, one schedule from several packages, and a `build` fingerprint in a recording |
| pong | scene, canvas | **migrated** (`examples/pong/court.ts`) |
| profiling | `Inspector.*`, world | **migrated** (`examples/profiling/profiling-view.ts`): Peg Drop under `Inspect.mount` with the profile tab and the collision overlay; `bench/profiling.ts` measures `Profile.attach` against a bare session |
| progression | scene | **migrated** (`examples/progression/progression.ts`): the reef is the game, the local scene keeps the last thing it said |
| quality | `Quality.*`, camera | **migrated** (`examples/quality/quality.ts`): the view samples `h.cost` into `Quality.adaptive` and `Canvas.configure({ resolution })` reads the chosen step |
| race | `Policy`, `Replay`, `Session.open` | **migrated** (`examples/race/race.ts`, `ranked.ts`): `Policy.onConfirmed` sees the event alone, so the event carries the run id |
| rally | `ClientHost`, `ServerHost`, `Multiplayer` | **migrated** (`examples/rally/*`): one `Scene.simulation` for the track, keyed `Racer` per member, under a local root that holds the practice as `Session.local` and the match as `Session.online`. Matchmaking is an Effect service the root runs as a keyed feed, so cancelling it releases the reservation, and the socket it reserved reaches the tree through `Session.Transport`. Practice stays playable through the search and is `frozen` while the match connects, so the view can draw it until `h.links.race` reads `live`. The feed is also how the root hears that the match is over: a local scene cannot read `h.links`, and with two sessions of one contract `$.get` is ambiguous, so the end of the link comes back as a message, which also says whether there was a match at all — a room the page never reached leaves its practice alone (COVERAGE.md finding 2) |
| relay | scene, canvas | **migrated** (`examples/relay/relay.ts`) |
| replication | `Multiplayer`, projections | **migrated** (`examples/replication/replication.ts`): `Replica.define(...).project(logic, …)` on `SessionHost.host({ replication })`, shown by `Session.replica` |
| rink | canvas | **migrated** (`examples/rink/rink.ts`) |
| rollback | `Multiplayer`, `Inspector` | **migrated** (`examples/rollback/*`): the lab hosts a kernel session and two clients in the page and reads prediction, correction and rollback counts out of Coral's own `session.progress()`, so it keeps no copy of the simulation. The `Lab` local scene advances that harness one tick at a time. It carries its own two-lane sprint (`examples/rollback/rollback-scene.ts`) instead of the online race. The page's own readout replaced the inspector, and the last rewind range became the count of mispredicted ticks, which is what `Progress` reports |
| rooms | `Multiplayer`, `ServerHost` | **migrated** (`examples/rooms/*`): one kernel session per room, `teams` in seat order sizes the match, `host.admit` holds every member for the room's lifetime so a dropped page reconnects to its own seat, and the page is one local scene: a visit to the lobby is a feed that owns the socket, and the race joins over it through `Session.Transport`. |
| server | `ServerHost`, `ClientHost` | **migrated** (`examples/server/server.ts`): `SessionHost.host` with `admit`, `Seat.serve` and `SessionHost.pace` |
| shared | shared scenes | — |
| social | scene | **migrated** (`examples/social/social.ts`): the chat panel is a `Scene.local`, its inbox a feed under the party's key, so joining another party retires the first and leaving stops it. `subscriptions` became `$.watch`/`$.unwatch`; the post keeps its `Command.serial` lane. `party.ts` and `socket.ts` are not scenes and did not change |
| spatial | world, canvas | **migrated** (`examples/spatial/spatial.ts`): a system moves the satellites from a clock resource, because `$.write` lands after the handler and the step indexes where they are now |
| sprites | `Camera2D`, `Level` | **migrated** (`examples/sprites/`): the `Cart` local scene |
| testing | `Story` | **migrated** (`examples/testing/`): the `Airfield` local scene steps the harness through effects |
| timeline | `Timeline` | **migrated** (`examples/timeline/`): the `Theater` local scene |
| timers | timers | **migrated** (`examples/timers/timers.ts`): `init` schedules, each `Rise` sets the next one, and the sky is its own scene so that its draws leave the stars alone |
| turns | scene | **migrated** (`examples/turns/turns.ts`): the bot plays in `step`, and the local table covers the cards between rounds |
| worker | worker transport | **migrated** (`examples/worker/*`): the thread hosts the session on `Transport.port(self)` and paces it, the page joins that match through `Session.Transport` and draws the shoal from the model. |

What no kernel scene can express yet, in one list: nothing on this list is left. The outbox, plugins, the inspector and replication projections all have a kernel form.

Done since: a projection of a committed session reaches one member alone (`Replica.define(contract).project(logic,
options)` reads a `Replica.Commit`, `SessionHost.Options.replication` serves every connection one, and
`Session.replica(definition.scene, { room })` shows it in a tree with `h.links` like any other session); a `Policy` runs on the authority of any session a local tree opens, `Browser.run` and `Story.run` take
`policies`; `$.run` in a local scene takes a command ticket as well as an Effect, and `$.watch` / `$.unwatch` hold a
long-lived feed with cleanup on unmount; a tree saves a whole session with `$.checkpoint(name)` and resumes one with
`Session.local(logic, { resume })`, where a checkpoint the logic refuses leaves that subtree unmounted and the link
`rejected`; and a replay is recorded from a tree with `record`, written with `Replay.encode` and scrubbed with
`Replay.run`'s `at` and `seek`.

Closed in this phase: audio (`Audio.cue` driven by `on`, `press` or `step`, with `WebAudio.pauseWhileHidden`),
adaptive quality's frame cost (`h.cost`), on-screen input zones (`Input.press({ zone })`,
`Input.pointer(axis, { zone })`), and scene transitions, which now blend: a crossfade follows the scene that
draws the surface's bottom layer, so replacing that scene crossfades on the Canvas 2D adapter and a toast over it does not.
Also closed: the inspector. `arcadekit/inspector` reads a tree through `Browser.attach`'s handle or a bare
`Session.Running`, with no hook of its own: the per-tick `watch` seam on a session, a tree and a host hands it the
`Probe` the kernel already fills, so a page nobody watches pays one call a tick. One tool watches one tree at a time.
Also closed: asset manifests on a renderer panel (`withAssets` on all four renderers, with the surface owning each
lease and a load failure ending the host with `Asset.LoadError`), the surface size a panel without its own `size`
reads while the commit asks it for children, and the accessible name a view gives a panel it draws with
`h.children.<name>(panel, { label })`.
