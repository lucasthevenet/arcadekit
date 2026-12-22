# Coverage: what the old-runtime tests protected, and what protects it now

Phase 6 deleted `Scene.define` and everything in [DESIGN.md](DESIGN.md) section 10. This file is the inventory that
made the deletion safe: one row per `it`/`test` of every test file that exercised the old runtime, with the rule the
case protected and what carries that rule on the kernel. A heading names a file as it was. A disposition names a file
as it is now.

Scope of the grep: `Scene.define`, `Browser.scene`, `Input.layout` / `profile` / `pair` / `profiles` / `triggers`,
`Session.start` / `open` / `join`, `onEmit`, `Match`, `Ui.`, `h.local`, and any import of `examples/{race,relay,rink,
couriers,multiplayer}`. 48 files, 239 cases.

Dispositions:

- **kept as is** — the module under test survives phase 6 (`Tick`, `Player.Id`, `ecs`, `math`, `spatial`, `Command`).
- **rewritten in `<file>`** — the rule survives in another shape; the case is rewritten there.
- **covered by `<file>: <test>`** — a named kernel test already asserts it. Every such claim names a test whose
  assertion was read, not a test whose title sounded right.
- **gone because `<reason>`** — the rule itself does not exist on the kernel. Each cites a DESIGN.md section.
- **deleted** — the case ran the old runtime only: its family was migrated, and what it protected is covered elsewhere
  or given up in the findings below.

`scene-kernel.test.ts` runs the 49 conformance checks of `model/checks.ts` against the production kernel; rows that
cite it name the check as DESIGN.md section 13 lists it.

## Rules the kernel does not keep

These are findings, not rows. Each is a rule an old test asserted that nothing on the kernel asserts, because the
kernel has no equivalent. They are listed before the tables because they are what phase 6 gave up.

Two rules the first version of this inventory missed are closed: a model or props that break their own schema fail the
tick with `InvalidState`, and what a commit holds is frozen. `test/scene-invariants.test.ts` covers both. The old
runtime did both on every commit, and no old test asserted either by name.

### 1. `Scene.Status`: a paused or sleeping subtree

**What goes.** A child with `status: "paused"` or `"sleeping"` keeps its model, its tick count, its random stream and
the *remaining duration* of its timers while its siblings keep ticking, refuses player messages with `Inactive`, and
resumes on the exact tick it stopped at. It survives a checkpoint, and a checkpoint whose saved `status` was tampered
with is refused.

**What DESIGN.md offers instead** (section 10): "not selecting a child, `captures`, or `frozen` on a local session".
None of the three is the same rule. Deselecting a child destroys its model and its timers and gives the next
selection a new mount serial (section 5, Commit). `captures` only takes input away (section 6). `frozen` on
`Session.local` stops a *whole session*, not one node, and `Session.online` has no such option (section 8, Offline
pause). So **pausing one subtree while the rest of the simulation keeps running, and resuming it where it stopped,
has no kernel expression at all.**

**Was asserted by:** `tree.test.ts` "each parent owns its children…", `composition.test.ts` "Pausing keeps the
original instance…" and "parallel scenes sample their own controls…", `bound.test.ts` "status preserves a subtree…",
`player-logic.test.ts` "a paused lane keeps its remaining timer duration across restore",
`checkpoint.test.ts` "a restored tree and uninterrupted play agree across nested covers…",
`player-definition.test.ts` "nested onEmit reactions, child identity and random streams survive a checkpoint",
`replay.test.ts` "composed playback checks declared children, active siblings, sleeping children…",
`browser/presentation.test.ts` "a paused child keeps its canvas and a sleeping child resumes the same game",
`browser.test.ts` "a sleeping scene is omitted and a replacement never interpolates from its predecessor".

### 2. Hosting an already-open session on a child node

**What goes.** `Scene.child(Logic).join(effect)` attaches a session the caller already holds to a node of a running
tree, `cancelJoin()` detaches it, the local child stays playable while the join is pending, a failed join is reported
and keeps the local child, two bindings of one logic join independently, and a restored checkpoint comes back
*unhosted* with the local model intact.

**What DESIGN.md offers instead** (section 10): `Session.local` and `Session.online` as children. `Session.online`
joins a room through `Session.Transport`, which is always a *new* join, and MIGRATION.md section 5 pins a link to one
life of the node that asked for it. **There is no way to hand the tree a session you already hold**, so "practice
locally while matchmaking, then take over the same node" is gone.

**What the migrated rally does instead.** `examples/rally/rally.ts` keeps *two* sessions side by side: the practice
is a `Session.local` that stays selected and is `frozen` once a room is known, and the match is a `Session.online`
selected beside it. The view draws the match only once `h.links.race` reads `live`, so practice is playable until the
link is up and holds its last frame behind it. What is still gone: the practice model does not *become* the match's,
and a page cannot report a pending join on the node the local child is on — the two are separate nodes with separate
models. `test/rally.test.ts` asserts the pair.

**Was asserted by:** `tree.test.ts` "hosted children use the latest onEmit…" and "a failed join keeps the local
child…", `bound.test.ts` "two bindings of one scene can join independently…", `browser.test.ts` "graphical parents see
the pending and hosted states of a join and restore the local view", `game.test.ts` (both cases).

### 3. Asynchronous preparation of a simulation scene

**What goes.** `Scene.prepare`, `Scene.withPreparation`, `Scene.resources`, `Scene.withPrepared`, the `prepared` field
of a spec, `state.pending`, `state.lastTransition`, `Session.TransitionFailed`, retry-by-key, "only the final model of
a tick acquires children", "a superseded load is interrupted and cannot steal focus", and "a pending selection is
excluded from the checkpoint".

**What DESIGN.md offers instead:** decision D1 (PLAN.md) makes asynchronous loading local-only; a simulation scene
receives prepared data as props from the local scene above it (DESIGN.md section 10, "Prepared data"). A local scene's
`$.run` and `$.watch` carry the *effect* part — `scene-feeds.test.ts` and `scene-local.test.ts` assert the lifetimes.
Two pieces have no equivalent:

- **Per-node resources for a simulation node** (`Scene.resources`): acquiring a lease *for a simulation node*, keyed
  to its identity, released when it is deselected and re-acquired on restore. Panels have this for assets
  (`browser/scene-assets.test.ts`), nodes do not.
- **A reason why a child failed to mount.** `lastTransition` told the tree *why*. On the kernel only a session reports
  one, through `h.links.<name>.reason` (MIGRATION.md section 5); an ordinary child that cannot mount simply is not
  there.

**Was asserted by:** all 8 of `transitions.test.ts`, 5 of `assets-scenes.test.ts`, `bound.test.ts` "a conditional
child owns its preparation, resources and confirmed policies…" and "a pending selection can be saved, interrupted,
retried by key…", `pipeable.test.ts` (both), `checkpoint.test.ts` "checkpoints keep the committed tick, exclude
pending work…" and "all members validate before leasing resources…" and "interrupting restore releases even a
suspended resource acquisition", `commands.test.ts` "scene replacement retires the previous owner…",
`replay.test.ts` "async preparations replay at the recorded boundary without I/O…", `ui.test.ts` "a HUD for base
logic observes configured sessions and configured children".

### 4. `invariants` on a scene (closed)

The kernel had no equivalent, and seven examples declare one. `Scene.simulation` and `Scene.local` now take
`invariants: { Rule: ({ model, props, world }) => boolean }`. Every commit is held to them, the first one included. A
broken rule raises `Scene.InvariantViolation` with the scene, the tick and the rule, and leaves the commit before it
standing. A checkpoint that breaks one is refused. Tested in `scene-invariants.test.ts`.

### 5. 2D vector actions, and the analog shaping pipeline

**What goes.** `Input.vector({ steps })` — a two-axis control with a radial clamp, a radial dead zone, bounded
keyboard diagonals, no `-0`, and an integer pair on the wire. And the whole shaping vocabulary:
`Input.analog(src, { deadZone, curve, quantize, invert })`, `Input.threshold`, `Input.strongest`, `Input.delta`,
`Input.chord`, `Input.any`, `Input.repeat`/`Input.release` as triggers, `Input.touchAxis`, `Input.padValue`.

**What the kernel has** (`input/actions.ts`): `axis(sources, { steps, seats })` and `button(sources, { repeat,
global, seats })` only, over `key`, `keys`, `pad`, `padAxis`, `pointer`, `press`, `wheel`. The strongest source wins
an axis and any source holds a button, so `any` and `strongest` are folded in, and `repeat` moved onto the button.
`padAxis("LeftX", { deadZone, curve })` keeps the dead zone and the response curve, applied when the device is
sampled, because `step` cannot tell a drifting stick from a key. **A two-axis vector with a radial clamp and a radial
dead zone, a chord of two buttons, and a per-tick pointer delta have no kernel equivalent.**

**Was asserted by:** `input-layout.test.ts` (all 3), `input.test.ts` "sticks rescale dead zones, apply curves and
quantize…", "taps are ordered between ticks, chords fire on the combined edge…", "pointer positions persist and
deltas accumulate for exactly one tick", "touch zones follow each contact independently…", "invalid bindings fail at
setup…", `player-frames.test.ts` "freezes every layer of a sampled frame, including vector controls…" and "a stored
driver follows the member across slots…", `browser/input.test.ts` (all 4).

### 6. `Player.RosterChanged`

**What goes.** One ordered, deduplicated notification per tick carrying `{ slot, previous, current }`, delivered
before the due timers of that tick, that a scene *handles*; forged notifications are refused at the boundary and
cannot be submitted locally or arrive in a packet.

**What DESIGN.md offers instead** (section 10): "a scene keyed by `Player.Id`". A member joining or leaving now shows
as a keyed child appearing or disappearing at the commit (section 8, Roster). That covers *state* per member. It does
not cover **reacting** to a change: a node that disappears runs nothing on the way out, so "save this member's score
as they leave" has nowhere to go. The roster itself is still validated per tick (`scene-session.test.ts` "raising the
seat count admits a player and lowering it lets one leave").

**Was asserted by:** `dynamic-roster.test.ts` "derives one ordered roster notification before due timers…" and "a
player cannot put a membership change in an input packet", `player-frames.test.ts` "a stored driver follows the member
across slots…", `seat-views.test.ts` (through `Duel`).

### 7. Per-scene `version`, and the checkpoint check that rests on it

**What goes.** `Scene.define({ version: n })`, rejected when `n < 1`, included in the checkpoint and in the
multiplayer signature, so that restoring a saved game into changed rules fails with `InvalidCheckpoint` and a client
built against a different version is refused at the rollback handshake.

**What the kernel has:** checkpoint format 5 re-derives the tree from `children` and refuses a mismatch (DESIGN.md
section 8), and a world refuses a changed system plan (`scene-world-rollback.test.ts` "refuses a checkpoint whose
systems are no longer the ones that saved it"). **A change to a model's meaning that keeps its shape is no longer
detected**, because nothing carries an author-declared version.

**Was asserted by:** `checkpoint.test.ts` "all members validate before leasing resources…" (the `version: 2` case),
`player-logic.test.ts` "a child version mismatch fails at the rollback handshake", `simulation.test.ts` "checkpoint
identity, schema, RNG state and game invariants are all rechecked", `ecs-replay.test.ts` "restore rejects malformed
rows, slot references, unknown keys and incompatible plans".

### 8. Tickets: knowing that the message you sent was confirmed

**What goes.** `session.send(msg)` answers with a `Ticket`, and `ticket.awaitConfirmed` resolves to the receipt
`{ tick, message, player }` of the tick that committed it, fails with `Closed` when the session stops, and
`InputFull` when the queue is full. Views, HUDs and the online tests all hang off this.

**What the kernel has:** a view raises a message and that is the end of it. `send` reaches one node and "if an
optional scene or a member of a collection is absent, the message is dropped, and development builds log it"
(DESIGN.md section 5, Delivery); an unauthorized player message is dropped by every peer (section 8, Authority).
**Nothing tells the sender which tick accepted its message, or that it was dropped.** For a local scene `$.run`
returns a result as a message, which covers "my effect finished" but not "the simulation accepted my input".

**Was asserted by:** `session.test.ts` "enqueue is bounded and each ticket confirms the corresponding outcome",
`player.test.ts` "local and online player handles use the same declarations…", `player-frames.test.ts` "binds queued
and sampled commands once…", all 8 of `review-780.test.ts`, `ui.test.ts` (all 4), `tree.test.ts` "each parent owns its
children…".

### 9. Reading another member's controls from a shared node

**What goes.** `$.inputOf(member)` and `$.players[n].input` on a scene every member shares: one node reads the
controls of a *particular* member, follows that member across slots and disconnections, and reads neutral for an
unknown or absent one.

**What DESIGN.md offers instead** (section 10): a scene keyed by `Player.Id`. A system still reads every member
(`scene-world.test.ts` "gives every system the routed actions of each member" asserts `seats.reduce(...)` over the
roster). A *scene* no longer can: `$.input` is the routed value for this node alone. The "one shared node, several
drivers" pattern needs one node per member.

**Was asserted by:** `player-frames.test.ts` "a stored driver follows the member across slots…" and "binds queued
and sampled commands once…", `player-logic.test.ts` "maps child events into parent messages…", `dynamic-roster.test.ts`
"validates membership, forbids absent senders…".

### 10. Replication projections, and an external widget attached to a running tree

Was named as open in MIGRATION.md section 8. The projection half is **closed**: `Replica.define(contract)` now also
answers `project(logic, options)`, whose options read a `Replica.Commit` of a committed kernel session (its root model,
its roster, and the model of any scene of the simulation by contract) instead of an old scene's state. The publisher,
the receiver, the codecs, the deltas, the keyframes and `Interest.*` are the same module. `SessionHost.Options`
takes one as `replication` and then serves *every* connection a projection, never the checkpoint and never a commit,
and `Session.replica(definition.scene, { room })` shows what arrives as one node of a local tree.

- `Replica.define` / `Replica.player` / `Replica.receiver` — a per-member projection of a scene's model, with the
  guarantee that no packet carries another member's private data. On the kernel this is
  `test/scene-replica.test.ts`, which reads every packet of every connection of a whole match, the first one and a
  reconnect's included, and the second case of that file shows the same assertions catching an unprojected host.
- `Ui.custom` / `Ui.mount` / `Presentation.attach` — foreign code (a non-Effect-UI widget) observes a session's
  selected props, follows the active instance and closes with it. DESIGN.md section 10 maps `Ui.mount`, `Ui.overlay`
  and `Ui.custom` to `h.place`, which is a *local scene inside the tree*; it does not let code outside the tree
  attach to one. `ui.test.ts` and `presentation.test.ts` protect that.

### 11. Smaller rules that simply end

| Rule | Where it dies |
| --- | --- |
| A scene declares its own `clock: Tick.fixed(n)`, and a child may not disagree ("Conflicting child clock") | The host owns the clock (MIGRATION.md section 1). `scene-link.test.ts` "refuses a peer whose clock runs at another rate" keeps only the online handshake. |
| `onEmit` as a function or a tag map, looked up lazily, validated against the parent's declared messages, `undefined` to ignore | Replaced by `uses` + `on`, which delivers in the next round, not inside the child's turn (DESIGN.md section 5). The validation has no analogue because there is no callback to validate. |
| `state.current` — the "active" scene, i.e. the last active child | "Focus as state" is rejected outright (DESIGN.md section 11). |
| `Session.open(...).read/changes/events`, `Replay.record(session)`, `Session.restore` as caller-facing API | The tree owns the session (DESIGN.md section 10). `scene-session.test.ts` and `scene-replay-tree.test.ts` carry the equivalents through `Session.run` and `Story`. |
| `Scene.Scene.initial/step/checkpoint/restore` as a public pure API, with "Expected state from this scene" identity checks | `Story.simulate` and `Session.run`. **A consequence:** nothing exposes a node's ECS world to a headless test. I added `Story.simulate(...).world(contract, key?)` for exactly that; see "Added to the kernel" below. |
| `Replay.branch(logic, tape, tick, { prepare })` — replacing prepared data on a branch | Gone with D1 (finding 3). |
| `Session.start` + `Game.viewport`/`Game.play`: one mount swaps the live session behind it, two mounts borrow one session | A link lives as long as the node that asked for it (MIGRATION.md section 5). |
| `Input.pair(profile, { gamepad, seat })` seat claiming, "Duplicate profile", a claimed pad retiring another seat's queued edges | `Input.sampler({ actions, seat, bindings, pad })` is per seat, so claiming is the station's job. The *conflict* rules have no owner. |

### 12. Found while moving the examples and deleting the old modules

| What a game could do | What it does now |
| --- | --- |
| Learn of a roster change on the tick it happens | A scene sees the new roster one commit later. |
| Give a message a deadline with `within` | A late press or message still happens in the next open tick. The client's own prediction does not move it forward, so it can flicker. A frame the network loses is gone. |
| Draw in a worker through `OffscreenCanvas` | A tree draws on the page. |
| Turn interpolation of a replicated peer on or off, or read its traffic from the peer | `Replica` has no `interpolate` or `sample`. A view can still blend two commits with `h.lerp`. |
| Resize a surface's logical size, or mount on a canvas the page owns | The size is fixed when the surface opens, and a tree owns its canvas. |
| Drive a Three device or preview by hand, or nest Three views on one surface | A tree drives its own surfaces, one scene graph each. |
| Swap a whole profile of controls | `Input.Bindings` holds one set per seat. |
| Rebind an axis by listening for it | Listening answers with a button. An axis is set with `Input.bind`. |
| Place a zone on part of the page by layout | A zone is a fraction of the page or of the surface. |
| Give a viewport `input: false` | Use CSS on the element. |
| Run code when an element mounts | A scene starts work in `init`. |
| Use named random streams with `$.random.for(key)` in a scene | Systems keep them. A scene has one stream. |
| Stop a replay after `maxTicks`, or tag it with a `build` | The recording ends where it ends, and the checkpoints in it show a change of rules. |
| Give plugins dependency versions, ownership and capability claims as scenes | `Plugin.assemble` still offers them. |
| Get a runtime error for a mandatory `uses` nobody provides | It is a type error only. |
| Read a link's status in logic, or tell two sessions of one contract apart | Views read `h.links`. Logic sees neither. |
| Set the clock of a whole-tree test | `Story.run` runs at the default rate. `Browser.attach` takes a `clock`. |
| Stop the host when an HTML view throws | The error is logged and the host goes on. |
| See scrubbing redraw the canvas, watch one tree with several tools, or list a failed tick | The inspector shows the data of the chosen tick. One tool watches at a time. |

### Added to the kernel

One gap blocked a surviving rule outright, so I closed it, small and additive:

- **`Story.world(contract, key?)`** on `Story` (headless simulation) and `Story.Local` (whole tree), answering the
  committed ECS world of that node, or `undefined`. Without it a headless test cannot read rows, entities,
  components or resources at all, so roughly 25 ECS cases below could only have been rewritten by projecting
  everything they assert into the model first. `Node.world` was already on the committed state
  (`internal/kernel/program.ts`), so this reads it and adds nothing to the tick. Tested in
  `test/scene-world.test.ts` ("a headless story reads the committed world of a node"), which fails without it.

---

## test/tree.test.ts — 10 cases

`onEmit`, `Scene.Status`, hosted children, `state.current`, checkpoint `parentId`.

| Test | Rule it protects | On the kernel | Disposition |
| --- | --- | --- | --- |
| onEmit dispatches parent messages in order and skips undefined without duplicating receipts | A child's events reach the parent as messages, in emission order, `undefined` ignored, and the child's own receipts are not duplicated onto the parent | `uses` + `on`, one round later; inboxes sorted by sender position then call order | rewritten in `test/scene-rounds.test.ts` (ordering and the extra round); the `undefined`/receipt half is **gone because `onEmit` has no analogue** (DESIGN.md §10) |
| looks up the child handler only when its event is emitted | The `onEmit` map is read lazily, so a getter runs once per emission | — | gone because `onEmit` has no analogue (DESIGN.md §10) |
| onEmit cannot inject an undeclared message or a player submission | A child callback may not forge a message the parent never declared, nor a `Message.player` | `on` handlers are the parent's own code and can only return its own transitions; `Message.player` is refused by type | covered by `test/scene-api.contract.ts` (the `Accepts<From, C>` cases) and `test/scene-authority.test.ts: accepts a policy result from the authority and from nobody else` |
| each parent owns its children and consumes emitted facts in the same boundary | Pausing a child keeps its node and makes it `Inactive`; resuming restores the same id; a finished child is replaced | finding 1 | gone because `Scene.Status` has no per-node analogue (DESIGN.md §10) |
| nested overlays survive cold restore and replay retains child callbacks | A checkpoint with a forged `parentId` is refused; a restored tree and a live one agree; a branch at tick 1 equals the saved checkpoint | Format 5 re-derives the tree from `children` and refuses a mismatch | covered by `test/scene-world.test.ts: saves, restores and replays the world with its node` (paths and models agree after restore) and `test/scene-replay-tree.test.ts: refuses a tick the recording does not hold and logic the recording is not of` |
| hosted children use the latest onEmit and replay confirmed facts without a new acquisition | finding 2 | — | gone because an already-open session cannot be handed to a node (DESIGN.md §10) |
| a failed join keeps the local child and reports the failure | finding 2, plus `lastTransition` as a diagnostic | A lost link leaves the subtree unmounted with a reason on `h.links` | partly covered by `test/scene-online.test.ts: takes the simulation out of the tree when the link is lost, and says why`; the "keeps the local child as a fallback" half is **gone** (finding 2) |
| cold restore validates event handlers derived from the parent | A checkpoint restored into a parent whose `onEmit` differs is refused | — | gone because `onEmit` has no analogue (DESIGN.md §10) |
| a bound scene restores its own paused children without registering its levels at the root | A nested `paused` child round-trips through a checkpoint and a replay | finding 1 | gone because `Scene.Status` has no per-node analogue (DESIGN.md §10) |
| retains local slots in restored scenes and newly mounted children | Every node of a restored tree sees the same roster, and a newly mounted child sees it too | The roster is per-tick input with fixed slots, evaluated at the commit | covered by `test/scene-session.test.ts: raising the seat count admits a player and lowering it lets one leave` |

## test/composition.test.ts — 6 cases

| Test | Rule it protects | On the kernel | Disposition |
| --- | --- | --- | --- |
| parent messages need no events and Race facts remain observable | A parent reacts to a child without the child declaring the parent; a session's `events` stream reports `[tick, scene, tag]` for each confirmed fact | `uses` on the logic, so contracts never import each other; the tree hears confirmed events in `on` | rewritten in `test/scene-rounds.test.ts`; the `events` stream half is covered by `test/scene-memory.test.ts: delivers each confirmed event of a session to the tree above it exactly once` |
| Pausing keeps the original instance and resuming restores it without an extra tick | finding 1, and resuming costs no tick | — | gone because `Scene.Status` has no per-node analogue (DESIGN.md §10) |
| parallel scenes sample their own controls and preserve local visibility across overlays | Two sibling scenes each sample their own `input`; `sleeping` and `paused` siblings keep their ids across overlay changes | Routing gives each node its own `$.input` after captures | input half rewritten in `test/scene-rounds.test.ts`; the status half is **gone** (finding 1) |
| match-owned policies continue after their source has exited | A policy owned by the match keeps running after the scene that emitted the event is gone | A policy runs on the authority for confirmed events, outside the tick | covered by `test/scene-policy.test.ts: hears each confirmed event once, however long the tree runs` |
| a failure in one sibling commits no tickets, events or policies from another | A thrown handler fails the tick atomically: the previous checkpoint stands, no receipt, no event, no policy | `TickFailed` leaves `S(T-1)` committed and stops the session | covered by `test/scene-kernel.test.ts: 64 rounds settle, and a 65th fails the tick and leaves the last commit alone`; the receipt half is **gone** (finding 8) |
| invalid topology and duplicate names fail at entry | Two children with one contract name are refused; a child with a conflicting clock is refused | Duplicate contract+key is rejected at the commit (DESIGN.md §5); the clock check is gone (finding 11) | duplicate half rewritten in `test/scene-rounds.test.ts`; clock half **gone** (MIGRATION.md §1) |

## test/composition.contract.ts — 44 `@ts-expect-error` cases, no runtime assertions

| Group | Rule it protects | Disposition |
| --- | --- | --- |
| Seed, checkpoint, `status` literal, child props, required props (lines 32–57) | A restored game keeps its seed; a checkpoint is a string; statuses are a closed set; child props are checked where the child is placed | props half covered by `test/scene-api.contract.ts` (`Placement<S>`); seed, checkpoint and `status` **gone** (findings 1 and 11) |
| Child events and `onEmit` shape (59–101) | A child exposes only its declared facts; an `onEmit` map must cover every tag; a callback gets the event alone, must be synchronous and may only produce the parent's own non-player, non-engine messages | gone because `onEmit` has no analogue (DESIGN.md §10). The shape it is replaced by — `on` keyed by scene name then event tag, over `Emitters<Used<U>>` — is checked in `test/scene-api.contract.ts` |
| Policy and preparation targeting (105–109, 170–172) | A policy or preparation may only name a scene inside this game, and missing services are a type error | policy half covered by `test/scene-api.contract.ts`; preparation half **gone** (finding 3) |
| View composition (126–144, 152, 177–200) | A child without a surface size cannot be a root; a binding takes the right logic; only declared names exist; the host owns the tick driver; a view's second argument is the model; shortcuts target the parent's or child's messages | rewritten in `test/scene-api.contract.ts` — `h.children.<name>`, `AlreadySelected<Name>` and `Helper<S, U, B, V>` cover the same ground |

## test/scene-composition.test.ts — 3 cases

Named for the new API but written on `Scene.define`.

| Test | Rule it protects | On the kernel | Disposition |
| --- | --- | --- | --- |
| one selector gives direct, session and replay steps the same named and conditional children | One `children` selector drives a direct step, a session and a replay identically, including a conditional child's first tick | `children` on the logic, evaluated at every commit from the root down | rewritten in `test/scene-rounds.test.ts` |
| a corrected prediction never mounts, confirmed work runs once, and replay stays offline | A child that only ever existed in a rolled-back prediction never acquires resources, starts commands or runs policies; a replay starts none of them | Local scenes hear confirmed events, never predicted ones (DESIGN.md §8); a replay needs no services | covered by `test/scene-policy.test.ts: hears each confirmed event once, however long the tree runs` and `test/scene-memory.test.ts: hands each confirmed fact to the tree exactly once and keeps none after`; the resource/command half is **gone** (finding 3) |
| named children keep their scope across pauses, release removed siblings and expose prepared state on entry | A named child keeps its scope while paused; a removed sibling releases its resources; `prepared` is readable in `init` | findings 1 and 3 | gone because `Scene.Status` and simulation-side preparation have no analogue (DESIGN.md §10, PLAN.md D1) |

## test/transitions.test.ts — 8 cases

Every case is about asynchronous preparation of a simulation scene (finding 3).

| Test | Rule it protects | Disposition |
| --- | --- | --- |
| loading uses the opening services, leaves the source live and commits at the next boundary | A load runs with the services the session was opened with, the old scene keeps ticking, and the new one commits on a tick boundary | gone (finding 3); the local analogue is covered by `test/scene-local.test.ts: delivers an effect's result to the life of the scene that started it, and to no later one` |
| a failed routed load cleans up, preserves the old scene and can be retried | A failed load releases what it acquired, reports `TransitionFailed` and leaves the previous scene playable | gone (finding 3) |
| superseding a load interrupts its work and a late completion cannot steal focus | A second selection interrupts the first; a late completion cannot install itself | gone (finding 3); the *session* analogue is covered by `test/scene-link.test.ts: joins once for a child deselected and selected again while the first join is pending` |
| only the final model of a tick acquires children | Children are acquired from the model the tick settled on, not from an intermediate one | covered by `test/scene-kernel.test.ts: in round 0 every scene reads the last commit, whichever ran first` for the read rule; the acquisition rule is **gone** (finding 3) |
| a failed initial preparation releases resources before returning an error | — | gone (finding 3) |
| closing the outer scope cancels an outstanding child load | — | gone (finding 3); the feed analogue is covered by `test/scene-feeds.test.ts: stops a pending ticket when the scene that started it unmounts` |
| invalid child props fail preparation and keep the previous instance playable | Props that fail their codec are caught where the child is placed | covered by `test/scene-api.contract.ts` at the type level; at runtime **gone** (finding 3) |
| retiring an instance does not block the next tick and shutdown joins its finalizer | A slow finalizer does not stall the tick, and shutdown waits for it | gone (finding 3); for feeds covered by `test/scene-feeds.test.ts: stops the feed when the scene unmounts, and the next life starts without one` |

## test/bound.test.ts — 5 cases

| Test | Rule it protects | On the kernel | Disposition |
| --- | --- | --- | --- |
| a conditional child survives unchanged keys and restores and replays without a registry | A child keeps its node while its key is unchanged, gets a new one when the key changes, and a checkpoint with a forged key is refused — with no registry of logics | "A child with the same contract, key and logic under the same parent keeps its node" (DESIGN.md §5); restore re-derives the tree from `children` | rewritten in `test/scene-rounds.test.ts` |
| two bindings of one scene can join independently and retain their input addresses | finding 2 | — | gone because an already-open session cannot be handed to a node (DESIGN.md §10) |
| a conditional child owns its preparation, resources and confirmed policies without a registry | finding 3, plus a policy that follows a conditional child | A policy runs on confirmed events wherever the emitter sits | policy half covered by `test/scene-policy.test.ts: runs on the confirmed event and submits its result into the simulation`; preparation and resources **gone** (finding 3) |
| status preserves a subtree, suppresses input and survives save and replay | finding 1, plus "a tampered `status` is refused by restore" | — | gone because `Scene.Status` has no per-node analogue (DESIGN.md §10) |
| a pending selection can be saved, interrupted, retried by key and verified without loading | finding 3 | — | gone (PLAN.md D1) |

## test/input-profiles.test.ts — 5 cases

| Test | Rule it protects | On the kernel | Disposition |
| --- | --- | --- | --- |
| claims explicit devices and merges other sources by strength for each local seat | A seat claims a gamepad; unclaimed sources merge by strength; duplicate profiles, an out-of-range seat and two claims of one pad are refused | `Input.sampler({ seat, pad })` is per seat and the strongest source wins an axis | strength half rewritten in `test/actions.test.ts`; the claiming and conflict rules are **gone** (finding 11) |
| keeps unchanged bindings held and ignores existing presses after a change | After a rebind, an unchanged binding stays held and a key already down does not count as a fresh press | `Input.Bindings` is a scene; a rebind builds a new sampler, and a press already down is not re-delivered | covered by `test/browser/screen.test.ts: a rebind is saved, and the next run starts from it` for the persistence half; the held/press half is covered by `test/actions.test.ts: a rebind keeps what is held and presses nothing by itself` and `test/browser/input.test.ts: the button that opened a rebind is not its answer` |
| latches pad taps, drops pending commands on unplug and resolves command conflicts in list order | A pad tap shorter than a tick survives; unplugging drops queued edges; two profiles claiming one source resolve in list order | A tap shorter than a tick is `{ held: false, pressed: true }` | tap half covered by `test/scene-kernel.test.ts: a tap shorter than a tick is still a press`; unplug rewritten in `test/browser/input.test.ts`; the "command conflicts in list order" rule is **gone** (there are no per-profile commands) |
| round trips data-only binding patches and rejects mismatched controls | A saved binding is data, round-trips through JSON, and a source of the wrong kind for its control is refused | `Input.Binding` and `Input.bind` | rewritten in `test/actions.test.ts` |
| shares keyboard shortcuts across pad assignments and retires queued edges when a pad is claimed | — | — | gone (finding 11) |

## test/input-layout.test.ts — 3 cases

| Test | Rule it protects | Disposition |
| --- | --- | --- |
| completes partial input and keeps bounded vectors stable across the wire | A partial sample is completed with neutrals; a vector is radially clamped, never `-0`, and round-trips at every `steps` | the scalar half (`steps` quantization, clamping, codec round-trip) is rewritten in `test/actions.test.ts`; the **vector** half is gone (finding 5) |
| applies a radial dead zone and bounds keyboard diagonals | — | gone (finding 5) |
| uses integer vector packets and the same sample for prediction, rollback and replay | One sample serves prediction, rollback and replay | the "one sample everywhere" rule is covered by `test/scene-session.test.ts: corrects a tick that arrives after it was predicted` and `test/scene-link.test.ts: keeps the later hold and a press of either sample`; the **integer vector packet** is gone (finding 5) |

## test/input.contract.ts — 8 `@ts-expect-error` cases

| Group | Rule it protects | Disposition |
| --- | --- | --- |
| `Input.pad("South", 1)`, `rebind` against the layout, a button needs a digital source, unknown names, `chord` needs buttons, pad axis vs button names | A binding must match its control's kind and the layout's names | rewritten in `test/scene-api.contract.ts` — `axis(sources: readonly AxisSource[])` and `button(sources: readonly ButtonSource[])` make the kind check structural, and `Buttons<G>` makes `press` reject an axis. The `chord` case is **gone** (finding 5) |
| `Canvas.scene(...).make({ profiles: [{ triggers: [...] }] })` with an unregistered message | A view trigger may only send a declared message | gone because view triggers are gone (MIGRATION.md §2: "A press trigger on a view is gone") |
| `BrowserInput.open(...)` preserves literal command types | A reader's command type is inferred, not widened | gone with `BrowserInput` (phase 4 replaced it with the sampler and the local pass) |

## test/input.test.ts — 9 cases

| Test | Rule it protects | Disposition |
| --- | --- | --- |
| taps are ordered between ticks, chords fire on the combined edge and repeats use ticks | Several edges within one tick keep their order; a chord fires on the combined edge; `repeat` is measured in ticks | repeat half rewritten in `test/actions.test.ts` (`Input.button({ repeat })`); ordering covered by `test/scene-kernel.test.ts: a held button is pressed once, and a prediction repeats the hold and not the press`; **chords gone** (finding 5) |
| a button combined across devices stays held until the last source releases | Any listed source holds a button | covered by `test/actions.test.ts: a button let go and pressed again between two ticks is a second press, although both ticks see it held` |
| sticks rescale dead zones, apply curves and quantize before threshold crossings | A stick at rest reads 0 inside its dead zone, leaves it from 0 and follows its curve | covered by `test/actions.test.ts`: a resting stick reads nothing inside its dead zone, and leaves it from zero. `threshold` is gone (finding 5) |
| a gamepad disconnect cancels that pad without dropping another player's press | Unplugging one seat's pad does not touch another seat's press | rewritten in `test/browser/input.test.ts` (per-seat samplers) |
| touch zones follow each contact independently until lift or cancellation | Each contact keeps its zone until lift or cancel | rewritten in `test/browser/input.test.ts` — `Input.press({ device: "touch", zone })` and `Input.pointer("x", { zone })` |
| pointer positions persist and deltas accumulate for exactly one tick | A pointer position persists; a delta lasts one tick | position half rewritten in `test/actions.test.ts`; **delta gone** (finding 5); the wheel's one-tick life is rewritten in `test/browser/input.test.ts` |
| local seats sample separate keyboards, analog triggers and pad slots into individual frames | Two seats on one machine produce separate frames | rewritten in `test/actions.test.ts` — `Input.sampler({ seat, pad })` and `seats` defaults on a control |
| sampled input and one-shot commands can feed a predicting client and replay headlessly | A sampled frame drives prediction and replays | covered by `test/scene-link.test.ts: carries every press group and every message once` and `test/scene-session.test.ts: records the result as an input and replays it without running the policy` |
| invalid bindings fail at setup and the input queue is bounded | A malformed binding throws at declaration; the input queue is bounded | declaration half rewritten in `test/actions.test.ts` (`steps`, `repeat`, `seat` validation); the bounded queue is **gone** (finding 8) |

## test/seat-views.test.ts — 4 cases

`Replica` + `ServerHost` + `Seats`.

| Test | Rule it protects | Disposition |
| --- | --- | --- |
| seats precede the match and private views expose only the confirmed member's hand | A per-member projection never leaks another member's private model, nor the checkpoint or seed; a spectator sees only the public part | covered by `test/scene-replica.test.ts: is told its own part of the survey and nothing of another member's` and `test/replication.e2e.mjs: two pilots and a spectator are each told their own survey…` |
| scoped seats outlive a round, reject copied handles and can be reissued after release | A seat handle is scoped, cannot be copied, and is reissued after release | the reissue half is covered by `test/replication.e2e.mjs: two pilots and a spectator are each told their own survey` (a pilot gives its seat up to watch and takes it back); the rest went with `Seats` |
| a private publisher cannot follow a replacement into a new hand | A projection bound to a member refuses a replacement in that slot | covered in part by `test/scene-replica.test.ts: is told its own part of the survey…` — a kernel projection is opened per connection and named by its member, and a receiver refuses a packet made for another member; a *replacement in the same slot* is a new member on the kernel, so the case cannot arise |
| a public contract cannot silently omit an authorized command | A public replica contract must declare every command it authorizes | deleted — no kernel equivalent (finding 10) |

## test/player.test.ts — 2 cases

| Test | Rule it protects | On the kernel | Disposition |
| --- | --- | --- | --- |
| local and online player handles use the same declarations and sender-aware replay | One player handle serves a local and an online session; a packet whose payload carries a forged sender or an undeclared message is refused; a replay knows who sent what | A player message says who submitted it (`Submitted<S, A>`); every peer drops a message whose target belongs to another player or that is not a `Message.player` | covered by `test/scene-session.test.ts: drops an authority message that arrives from an ordinary player` and `test/scene-authority.test.ts: accepts a policy result from the authority and from nobody else`; the **ticket** half is gone (finding 8) |
| the pure tick rejects missing or forged dispatch context | A dispatch must bind a player; a trusted message may not carry one | `Submitted<S, A>` gives `{ player }` only to `Message.player` handlers | covered by `test/scene-api.contract.ts` (the `Submitted` cases) |

## test/player-definition.test.ts — 4 cases

| Test | Rule it protects | On the kernel | Disposition |
| --- | --- | --- | --- |
| nested onEmit reactions, child identity and random streams survive a checkpoint | Two children of one logic draw from independent random streams; a changed key restarts the subtree; a forged child key is refused on restore | "`random` is a stream per node, seeded by the session's seed, the node's path and its mount serial" (DESIGN.md §5) | random half covered by `test/scene-kernel.test.ts: another scene's draws do not shift this scene's random stream`; key half rewritten in `test/scene-rounds.test.ts`; `onEmit` and `status: "paused"` halves **gone** (findings 1, 11) |
| rejects obsolete child options and leaves subscriptions to a session | Unknown options on `Scene.child` and `Scene.define` throw by name; a logic has no `children` on `$` | `Exact<S, P>` rejects an option that names nothing; `Picks<T>` constrains `children` | covered by `test/scene-api.contract.ts` (the `Exact` and `Record<Exclude<keyof O, keyof Options>, never>` cases) |
| keeps a child's own session controls independent of parent input | A child samples its own controls, not its parent's | Routing gives each node its own `$.input` | rewritten in `test/scene-rounds.test.ts` |
| rejects a different fixed clock | — | — | gone (finding 11, MIGRATION.md §1) |

## test/player-logic.test.ts — 8 cases

The two relay cases moved to `test/players-arena.test.ts` with the `players` family.

| Test | Rule it protects | Disposition |
| --- | --- | --- |
| maps child events into parent messages before the parent step and preserves ignored facts | A child's facts reach the parent *before* the parent's `step` of the same tick; an ignored fact still shows in `childEvents` | rewritten in `test/scene-rounds.test.ts` for the ordering rule (the kernel gives one round per hop, so a listener handles in round 1 and the parent's `step` ran in round 0 — **the ordering changes**, and that is the assertion change); the `childEvents` shape is gone with `onEmit` |
| an untyped event map with a missing handler fails only when that tag is emitted | — | gone because `onEmit` has no analogue (DESIGN.md §10) |
| checks messages returned by child onEmit for untyped callers | — | gone because `onEmit` has no analogue (DESIGN.md §10) |
| a paused lane keeps its remaining timer duration across restore | finding 1, specifically that a paused node's *timer durations* survive | gone because `Scene.Status` has no per-node analogue (DESIGN.md §10) |
| the relay preserves a disconnected runner and replaces it on a fresh admission | A disconnected member keeps its slot and its state; a vacancy removes it; a replacement starts fresh | moved to `test/players-arena.test.ts: carries each runner through a checkpoint and starts the next holder of a member at the line` |
| both onEmit forms agree on a late slot 63 correction and replay | — | deleted, gone with `onEmit` |
| a child version mismatch fails at the rollback handshake | finding 7 | gone because a scene has no `version` (DESIGN.md §3 `Options`) |
| worker frames keep named child events separate from arena facts and transfer checkpoint state | `WorkerHost` | deleted |
| distinguishes player messages with the same tag and a different encoded payload | A build signature separates two messages with one tag and different payloads | deleted; the kernel's analogue is the handshake signature in `test/scene-link.test.ts: refuses a peer whose clock runs at another rate` |
| the same relay rules run locally, reset the finisher and preserve the other runner | `examples/players/arena.ts` behaviour | moved to `test/players-arena.test.ts: banks a lap in the arena and resets the runner that finished it` |

## test/player-logic.contract.ts — 27 `@ts-expect-error` cases

| Group | Rule it protects | Disposition |
| --- | --- | --- |
| `onEmit` callback and map typing, parent message vocabulary, player and engine impersonation | — | gone because `onEmit` has no analogue (DESIGN.md §10) |
| `inputOf` / `players[n].input` typing | finding 9 | gone (DESIGN.md §10) |
| Player message typing (`$.player.slot`, `$.player.member`) | A `Message.player` handler gets the sender; a trusted one does not | covered by `test/scene-api.contract.ts` (the `Submitted`/`Pressed` cases) |

## test/player-frames.test.ts — 7 cases

| Test | Rule it protects | Disposition |
| --- | --- | --- |
| validates player IDs and preserves their string representation | `Player.Id` rejects empty and over-long values and round-trips | kept as is — `Player.Id` keeps its role (DESIGN.md §10) |
| a stored driver follows the member across slots, disconnects and restore, never a replacement | findings 6 and 9 | gone because `inputOf` and `RosterChanged` have no analogue (DESIGN.md §10) |
| limits inputOf to the controls declared by each ECS system | A system reads only the actions it declares, and neutral for a member it has none for | covered by `test/scene-world.test.ts: gives every system the routed actions of each member` and `: refuses a world on a local scene and a system that reads an action the scene does not list` |
| binds queued and sampled commands once, preserving order and slot inputs through replay | A message submitted out of band and one sampled in a frame are each delivered once, in submission order, and replay reproduces both | "player messages addressed to it, by slot, then in the order they were submitted" (DESIGN.md §5) | covered by `test/scene-kernel.test.ts: round 0 runs timers in key order, then messages, presses and step, and a timer can cancel a later one` and `test/scene-link.test.ts: carries every press group and every message once`; the **ticket** half is gone (finding 8) |
| freezes every layer of a sampled frame, including vector controls and command payloads | A frame and everything in it is frozen before a handler sees it | rewritten in `test/actions.test.ts` for the scalar frame; the **vector** half is gone (finding 5) |
| validates local frames, neutralizes absent slots and preserves slot zero shorthand | A frame for an absent slot is neutral; a message from an absent sender is refused | "Frames and messages of anyone who is not in the roster are ignored. A member without a frame is neutral." (DESIGN.md §5) | covered by `test/scene-kernel.test.ts: a player who returns gets a new boat, and frames of non-members are ignored` |
| reconciles late controls and a command from slot 63 without packing scene controls | A late frame from a high slot corrects the past | covered by `test/scene-session.test.ts: corrects a tick that arrives after it was predicted` and `: re-runs the predictions that rested on a confirmed tick` |

## test/dynamic-roster.test.ts — 4 cases

| Test | Rule it protects | Disposition |
| --- | --- | --- |
| validates membership, forbids absent senders and installs the roster before messages | The roster of a tick is validated (slot count, order, no present vacancy, no duplicate member) and installed before the tick's messages | covered by `test/scene-session.test.ts: raising the seat count admits a player and lowering it lets one leave` and `: carries the roster changes a replay needs`; the detailed shape checks are **rewritten in `test/scene-roster.test.ts`** |
| a player cannot put a membership change in an input packet | A peer cannot forge a roster change in its frame | covered by `test/scene-link.test.ts: drops a peer that sends nonsense and goes on with the match` |
| allocates decimal slot labels up to capacity | `Multiplayer.bind` names 64 slots | deleted |
| derives one ordered roster notification before due timers without a receipt or a synthetic join | finding 6 | gone because `RosterChanged` has no analogue (DESIGN.md §10) |

## test/update.test.ts — 6 cases

| Test | Rule it protects | On the kernel | Disposition |
| --- | --- | --- | --- |
| commits random draws and timers even when an attempt leaves the model unchanged | A handler that returns `$` still commits its random draws and its timers | Transitions are immutable and chain; a handler returns the last one | rewritten in `test/scene-rounds.test.ts` |
| keeps destructured update methods bound to their own result | A destructured `set`/`emit` stays bound; only the returned transition counts | "In development a handler that returns something older fails with its name" (DESIGN.md §9) | covered by `test/scene-kernel.test.ts: a handler that drops a transition fails with its name` — **note the assertion changes**: the old runtime silently discarded the lost transition, the kernel fails the tick |
| allows a stateless scene with no identity handlers | A scene with no model is legal and its model reads `{}` | `{} extends S["model"] ? { init?: Init<S> }` | covered by `test/scene-api.contract.ts` (the optional-`init` case) |
| checks update output at the JavaScript boundary | A handler that returns a Promise or an Effect fails by name | rewritten in `test/scene-rounds.test.ts` |
| shares the scene event registry across handlers and rejects duplicate registrations | Two handlers emit from one registry; a duplicate event declaration throws | rewritten in `test/scene-rounds.test.ts` |
| reports retired message and scene options to callers without TypeScript | Unknown options throw by name at declaration | covered by `test/scene-api.contract.ts` plus the `Record<Exclude<keyof O, keyof Options | "shares">, never>` guard; the runtime half is **rewritten in `test/scene-rounds.test.ts`** |

## test/commands.test.ts — 5 cases, test/commands.contract.ts — 8 cases

`Command` and `Subscription` keep their roles; `$.run` and `$.watch` are the kernel's way in.

| Test | Rule it protects | Disposition |
| --- | --- | --- |
| a latest reply replaces uninterruptible work and maps typed errors | `Command.latest` keeps the newest answer per key | kept as is — the `Command` module survives; `$.run` takes a ticket (MIGRATION.md §8) |
| serial starts the next job after release, and overflow is explicit | `Command.serial`, and a full queue is an error | kept as is |
| bounded parallel execution, drop and keyed cancellation | `Command.parallel`, `dropWhileBusy`, `cancel` | kept as is |
| stable subscription keys retain one stream and release on removal | One stream per key, released on removal | kept as is — the case drives `Command.open`/`Subscription` directly, with no scene; the kernel's own lane rules are additionally covered by `test/scene-feeds.test.ts: keeps one lane per key, so a newer ticket replaces the answer of an older one` and `: delivers until the scene unwatches it` |
| scene replacement retires the previous owner even for the same scene type | A replaced node's command owner is retired even when the logic is the same | deleted (covered by `test/scene-feeds.test.ts: stops the feed when the scene unmounts, and the next life starts without one` and `: stops a pending ticket when the scene that started it unmounts`, both verified) |
| `commands.contract.ts` (8 type cases) | A command's services and failures must be handled before dispatch; a subscription produces messages through a stream | kept as is for the `Command`/`Subscription` half; the `Session.open(Radio, {})` cases are **rewritten in `test/scene-api.contract.ts`** against `Scene.Closed<R>` |

## test/scene-commands.test.ts — 2 cases

| Test | Rule it protects | Disposition |
| --- | --- | --- |
| pure steps describe work and only the committed session starts it | A pure step only *describes* a command; nothing runs until the session commits the tick | covered by `test/scene-feeds.test.ts: keeps one lane per key…` and `test/scene-local.test.ts: delivers an effect's result to the life of the scene that started it, and to no later one`. **Note:** on the kernel a simulation scene has no `$.run` at all, so the rule becomes structural |
| a child owns subscriptions and pending commands until replacement | A child's feeds and pending commands end with the child | covered by `test/scene-feeds.test.ts: stops the feed when the scene unmounts, and the next life starts without one` and `: stops a pending ticket when the scene that started it unmounts` |

## test/checkpoint.test.ts — 6 cases

| Test | Rule it protects | Disposition |
| --- | --- | --- |
| a restored tree and uninterrupted play agree across nested covers, parallel scenes and new instances | A restored tree and a live one stay byte-identical through status changes, key changes and new mounts | the restore/replay agreement is covered by `test/scene-world.test.ts: saves, restores and replays the world with its node` and `test/scene-replay-tree.test.ts: reads back and lands on the same commit the tree reached`; the **status** half is gone (finding 1) |
| checkpoints keep the committed tick, exclude pending work and never replay confirmed policies | A checkpoint holds the committed tick only; pending loads are excluded; a restored session does not re-run already-confirmed policies | the policy half is covered by `test/scene-session.test.ts: records the result as an input and replays it without running the policy`; the **pending** half is gone (finding 3) |
| a single-scene session restores its props, clock and state with a new input queue | A checkpoint restored into a different logic is refused | covered by `test/scene-save.test.ts: leaves the session unmounted and says why when the checkpoint is not this logic's` |
| all members validate before leasing resources and a failed restore unwinds every owner | 25 malformed-checkpoint shapes are each refused before anything is leased, and a failing lease unwinds the rest | the malformed-shape half is **rewritten in `test/scene-checkpoint.test.ts`** against format 5 (flat node list, blocked actions per player); the leasing half is **gone** (finding 3); the `version: 2` case is **gone** (finding 7) |
| interrupting restore releases even a suspended resource acquisition | — | gone (finding 3) |
| the saved pause menu still routes through to the same results as uninterrupted play | finding 1 | gone (DESIGN.md §10) |

## test/simulation.test.ts — 9 cases

| Test | Rule it protects | Disposition |
| --- | --- | --- |
| absolute time produces exactly 60 ticks at common refresh rates | `Tick.driver` yields a fixed rate whatever the display does, and `backlog: "retain"` keeps what a local driver drops | kept as is — PLAN.md phase 6 keeps `Tick.ts`. Also covered end to end by `test/browser/screen.test.ts: the clock runs at the fixed rate whatever the display does` |
| clock limits, reset and interpolation have explicit semantics | `Tick.fixed(0)` and a fractional `maxSteps` are refused; `alpha` is explicit | kept as is |
| wire messages require the exact tag and reject extra fields | A decoded message must match its tag exactly | rewritten in `test/scene-checkpoint.test.ts` (the kernel decodes frames and messages at the wire) — the entry point moves from `Scene.decodeMessage` to the session's wire codec |
| checkpoint identity, schema, RNG state and game invariants are all rechecked | A tampered checkpoint is refused on identity, schema, RNG state **and invariants** | identity/schema/RNG half rewritten in `test/scene-checkpoint.test.ts`; the invariant recheck is covered by `scene-invariants.test.ts`: "refuses a checkpoint that breaks a rule"; `version` and `hz` are gone (findings 7, 11) |
| only the scene that issued a snapshot can use it directly | A state belongs to one logic ("Expected state from this scene") | gone with the public pure API (finding 11); the kernel's analogue is "a checkpoint that does not follow from this logic", covered by `test/scene-save.test.ts: leaves the session unmounted and says why when the checkpoint is not this logic's` |
| seeded draws survive a checkpoint and held input resets every tick | A seeded stream round-trips a checkpoint; held input is re-read, not latched | covered by `test/scene-kernel.test.ts: replaying from the serialized checkpoint of any tick does too` and `test/scene-session.test.ts: repeats a held button and never its press` |
| encoded data is decoded once at the boundary | A codec runs once, at the boundary, not per handler | rewritten in `test/scene-checkpoint.test.ts` |
| dynamic callers cannot bypass protocol checks | A missing handler, an undeclared outcome and a suspended step each throw by name | rewritten in `test/scene-rounds.test.ts` |
| a no-props scene accepts only an empty record and keeps unchanged subtrees | A props codec rejects anything but `{}`; untouched model subtrees keep their identity | props half covered by `test/scene-api.contract.ts` (`Placement<S>`); the structural-sharing half is **rewritten in `test/scene-rounds.test.ts`** |

## test/ui.test.ts — 4 cases, test/presentation.test.ts — 1, test/presentation.contract.ts — 11

| Test | Rule it protects | Disposition |
| --- | --- | --- |
| a HUD for base logic observes configured sessions and configured children | One HUD definition attaches to a leaf session and to a child of a tree | gone because foreign code cannot attach to a tree (finding 10) |
| HUD selects props, preserves the mount while racing, sends intents and closes with the session | A HUD sees only the props it selected, keeps its mount across ticks, sends intents and closes with the session | gone (finding 10); the in-tree analogue is covered by `test/scene-local.test.ts: lets a view read the children its own logic always selects from its very first commit` |
| HUD follows active instances and ignores old controls after pause and replacement | findings 1 and 10 | gone (DESIGN.md §10) |
| input overflow fails the overlay independently of the session | An overlay's input overflow does not take the session down | gone (findings 8, 10) |
| `presentation.test.ts`: dispatches the original message to the producing sibling and detaches without stopping it | A snapshot addresses a *particular* sibling node, and detaching the presentation leaves the session running | the addressing half is covered by `test/scene-paint.test.ts: a view of a simulation node places a local child on the committed model` (paths identify nodes); the detach half is **gone** (finding 10) |
| `presentation.contract.ts` (11 type cases) | A parent cannot forge a child's player input; two hosts cannot mix; a screen message cannot shadow a game message or the dispatch envelope; `h.local` state is typed | the host and child-name checks are **rewritten in `test/scene-api.contract.ts`** (`Helper<S, U, B, V>`, `AlreadySelected<Name>`); `h.local` and screen-local messages are **gone** (DESIGN.md §10: `h.local` → a local scene) |

## test/game.test.ts — 2 cases, test/game.contract.ts — 8 type checks

Imports `examples/multiplayer` and `ClientHost`/`ServerHost`.

| Test | Rule it protects | Disposition |
| --- | --- | --- |
| practice stays playable until a valid snapshot arrives and resumes fresh after disconnect | One mount keeps practice playable while a join is in flight, swaps to the online session, and falls back to a fresh practice on disconnect — all without remounting the view | deleted, gone (finding 2 and `Session.start`, finding 11) |
| two views can borrow a live session without acquiring its clock or stopping it | Two mounts share one running session; closing one does not stop it | deleted, gone (a link lives as long as the node that asked for it, MIGRATION.md §5) |
| `game.contract.ts` | `Game.play`/`Game.viewport` compose services, errors and successes | deleted — `Game` goes with `Session.start` (DESIGN.md §10) |

## test/property.test.ts — 6 cases

`Property` drives `Scene.define`'s pure API and `invariants`. Its kernel form is `SceneProperty`, and all six cases have a counterpart in `test/scene-property.test.ts`.

| Test | Rule it protects | Disposition |
| --- | --- | --- |
| arbitraries follow the scene's message classes, legal controls and supplied seed | Generated scenarios only ever produce declared messages, legal control values and the given seed | rewritten in `test/scene-property.test.ts` against `Story.simulate` — the generator's shape changes from `{ input, messages }` batches to `Input.Frame` per member, and that is the assertion change |
| a falsification shrinks to a single message and replays with the original tick and cause | A failing property shrinks to the smallest input and replays deterministically from a token | rewritten in `test/scene-property.test.ts`; the `invariant` hook stays a caller-supplied predicate and the rules the scene declares are checked too |
| custom generation can exclude internal timer messages while checking restored branches | A custom generator can exclude engine messages; checkpoint branches are checked | rewritten in `test/scene-property.test.ts` |
| typed scene invariant failures during initialization and steps are shrinkable | A broken rule is a typed failure a property can shrink | rewritten in `test/scene-property.test.ts` |
| checkpoint checks detect a restored branch that diverges after loading | A restored branch that drifts from the live one is reported with its phase and tick | rewritten in `test/scene-property.test.ts` — format 5 round-trips are the same check |
| invalid generation settings fail early and a zero-tick scenario only initializes | Bad settings throw at setup; a zero-tick scenario runs `init` alone | rewritten in `test/scene-property.test.ts` |

## test/ecs.test.ts — 5 cases, test/ecs.contract.ts — 31 type checks

The ECS semantics survive unchanged (`Scene.simulation({ world })`, `$.write`, `$.world`, DESIGN.md §10 "The ECS
world", MIGRATION.md §4). What changes is the harness: `scene.initial/step/checkpoint` becomes `Story.simulate`, and
reading the world needs the `Story.world` I added. The rewrites landed **in each ECS file itself**; none of
`test/ecs*.test.ts` uses `Scene.define` any more.

| Test | Rule it protects | Disposition |
| --- | --- | --- |
| decision facts spawn before motion, system facts drive the model and the existing story cursor | Systems of the decision phases run before motion; a system's message reaches the scene's own `update` | covered by `test/scene-world.test.ts: runs its systems in round 0, around the messages and the step`; the row-level assertions are **rewritten in `test/ecs.test.ts` (in place)** using `story.world(Couriers)` |
| a system fact can route a live game, and a replacement owns a fresh world | A system's fact can change the parent's selection, and a re-selected child gets a fresh world | rewritten in `test/ecs.test.ts` (in place) (the parent reacts through `uses` + `on` instead of `onEmit`, one round later — the assertion change) |
| entity identity is world-local, generation-safe and stable across immutable snapshots | — | kept as is — pure `World` API, no `Scene` involved beyond `Course.initial` |
| same-phase structural changes wait for the barrier and later phases see them | A structural change inside a phase lands at the barrier | rewritten in `test/ecs.test.ts` (in place) (`Scene.simulation({ world })` + `story.world`) |
| resource access, sparse values, inputs, frequency and system order are explicit | Resources, `System.every`, `System.when`, `System.after` and declared inputs | rewritten in `test/ecs.test.ts` (in place); the system-input half is covered by `test/scene-world.test.ts: gives every system the routed actions of each member` |
| `ecs.contract.ts` (31 type cases) | Query aliasing, component kinds, resource access and system declarations are typed | kept as is for the `ecs` half; the few `Scene.define({ world })` lines are **rewritten in `test/ecs.test.ts` (in place)** |

## test/ecs-systems.test.ts — 10 cases

| Test | Rule it protects | Disposition |
| --- | --- | --- |
| compilation orders phases and dependencies and rejects ambiguous schedules | `System.plan` orders by phase then dependency and refuses cycles, duplicates, unordered writes and phase reversals | kept as is — pure `System`/`World` API |
| systems must declare compatible scene inputs and facts | A system's events and actions must be declared by the scene that hosts its world | covered by `test/scene-world.test.ts: refuses a world on a local scene and a system that reads an action the scene does not list`; the event half is **rewritten in `test/ecs-systems.test.ts` (in place)** |
| rows, resources, commands, and scene writers expire and no read aliases allow writes | Borrowed rows, resources and writers expire at the end of their callback | rewritten in `test/ecs-systems.test.ts` (in place) (`init`'s writer and `$.write`'s writer both expire) |
| chunk and row kernels agree on holes, multiple blocks and a tail without exposing live buffers | — | kept as is |
| a throwing kernel leaves no partial updates and the session keeps its last checkpoint | A throwing system leaves no partial write, and the session keeps its previous checkpoint | rewritten in `test/ecs-systems.test.ts` (in place); the session half is covered by `test/scene-kernel.test.ts: 64 rounds settle, and a 65th fails the tick and leaves the last commit alone` |
| packed fields validate on ingestion, and invalid runtime callbacks cannot bypass synchrony | — | kept as is for the field half; the "a system must be synchronous" half is **rewritten in `test/ecs-systems.test.ts` (in place)** |
| delivers system output in order after return, with no external receipts | A system's sends and emits are delivered in order *after* it returns, and produce no receipt | rewritten in `test/ecs-systems.test.ts` (in place); the "no receipt" clause is **gone** (finding 8) |
| does not route output events back to update | An output event is never an update handler | covered by `test/scene-api.contract.ts` (`update` is keyed by `Tagged<S["message"]>` alone) |
| late game messages observe a frozen gameplay model and cannot hide an asynchronous step | A late-phase system's message sees the model the step settled on | rewritten in `test/ecs-systems.test.ts` (in place) |
| packed chunks use native integer widths and reject non-finite float writes atomically | — | kept as is |

## test/ecs-replay.test.ts — 3 cases, test/ecs-relations.test.ts — 4 cases

| Test | Rule it protects | Disposition |
| --- | --- | --- |
| `ecs-replay`: a checkpoint preserves slot reuse order, codecs, resources, random draws and subsequent motion | A world's free list, codecs, resources and per-tick random draws round-trip a checkpoint and keep producing the same motion | rewritten in `test/ecs-replay.test.ts` (in place) using `story.checkpoint()`/`story.restore()` and `story.world`. **Note the semantic change** MIGRATION.md §4 records: `random.for(key)` inside a world frame is now per-tick, not a stream across ticks |
| `ecs-replay`: restore rejects malformed rows, slot references, unknown keys and incompatible plans | 11 malformed world shapes and an incompatible plan are refused | covered by `test/scene-world-rollback.test.ts: refuses a checkpoint whose systems are no longer the ones that saved it` for the plan half; the malformed-shape half is **rewritten in `test/ecs-replay.test.ts` (in place)** |
| `ecs-replay`: branching from the same state shares no writes, commands or cached query results | Two branches of one state share nothing | rewritten in `test/ecs-replay.test.ts` (in place) |
| `ecs-relations`: one outgoing link, many links, deterministic reverse lookup and parent cycle checks | — | kept as is — pure `World` API; only the `scene.initial({}).world` harness changes, **rewritten in `test/ecs-relations.test.ts` (in place)** |
| `ecs-relations`: deletion computes the complete cascade, checks surviving references and clears dangling edges | — | kept as is (same harness note) |
| `ecs-relations`: relation checkpoints restore new identities and reject cycles or absent endpoints | Links round-trip a checkpoint and a forged link is refused | rewritten in `test/ecs-relations.test.ts` (in place) |
| `ecs-relations`: systems can follow only declared relations and link edits are deferred | — | kept as is (same harness note) |

## test/replay.test.ts — 9 cases, test/replay.contract.ts — 7 type checks

| Test | Rule it protects | Disposition |
| --- | --- | --- |
| record, encode, verify and seek preserve ordered facts, receipts, inputs and policy isolation | A recording round-trips and replays to the same commit, with facts in order and policies not re-run | covered by `test/scene-replay-tree.test.ts: reads back and lands on the same commit the tree reached` and `test/scene-session.test.ts: records the result as an input and replays it without running the policy`; the **receipt** half is gone (finding 8) |
| the first divergence names the field and tick even when later checkpoints match their own hashes | A divergence report names the earliest differing field and tick | rewritten in `test/scene-replay-tree.test.ts` against replay format 9 |
| a bounded recorder rotates whole intervals, owns immutable snapshots and detaches on scope close | A recorder's window is bounded and rotates whole intervals | covered by `test/scene-memory.test.ts: keeps only the retained window of confirmed input and fingerprints` |
| composed playback checks declared children, active siblings, sleeping children and the original match clock | finding 1, plus the per-scene clock (finding 11) | gone (DESIGN.md §10) |
| async preparations replay at the recorded boundary without I/O, including failed and superseded requests | finding 3 | gone (PLAN.md D1) |
| corrupt ticks, unknown messages and mismatched checkpoints report typed errors | A corrupt recording reports a typed error naming what is wrong | covered by `test/scene-replay-tree.test.ts: refuses a tick the recording does not hold and logic the recording is not of` |
| failed ticks and queued messages never enter the recording, and capture failures stay outside gameplay | A failed tick is not recorded, and a recorder's own failure does not reach the simulation | rewritten in `test/scene-replay-tree.test.ts` |
| snapshot and recording comparisons use canonical field order and identify the earliest differing input | Comparison is canonical, so field order never produces a false difference | rewritten in `test/scene-replay-tree.test.ts` |
| full world tracing pinpoints an individual ECS field and replays through entity retirement | A divergence inside a world names the component field | rewritten in `test/scene-replay-tree.test.ts`; the world-fingerprint half is covered by `test/scene-world.test.ts: notices a world that a rollback changed, even when the models agree` |
| `replay.contract.ts` (7 type cases) | `Replay.verify`/`branch`/`seek` are typed to their logic | rewritten in `test/scene-api.contract.ts`; the `{ prepare }` case is **gone** (finding 3) |

## test/session.test.ts — 9 cases

| Test | Rule it protects | Disposition |
| --- | --- | --- |
| enqueue is bounded and each ticket confirms the corresponding outcome | finding 8 | gone because there is no ticket (DESIGN.md §5 Delivery) |
| policies obtain services from the caller and publish the finish once | A policy runs with the caller's services and fires once per confirmed event | covered by `test/scene-policy.test.ts: runs on the confirmed event and submits its result into the simulation` and `: hears each confirmed event once, however long the tree runs` |
| a slow policy never suspends the tick and a full queue leaves the next tick intact | A policy runs outside the tick; a full policy queue does not corrupt the next tick | covered by `test/scene-policy.test.ts`: "never holds up the game, and its answer lands whenever it is ready" and "stops the match when it fails, and when it falls too far behind". Phase 4 ran the policy inside the tick, so a slow one did stop the game; phase 5 found that and fixed it |
| scope exit interrupts running work and closes pending tickets | Closing the scope interrupts policies and feeds | covered by `test/scene-feeds.test.ts: stops a pending ticket when the scene that started it unmounts` and `test/scene-link.test.ts: closes the tree's links when the tree itself goes` |
| policy errors propagate to awaitExit and stop accepting input | A failing policy stops the session | rewritten in `test/scene-policy.test.ts` |
| a broken invariant stops the session with the previous checkpoint | A broken rule stops the tick and leaves the last commit | covered by `scene-invariants.test.ts`: "stops the tick that breaks a rule and keeps the commit before it" |
| state streams start immediately, coalesce updates and end on stop | A `changes` stream starts with the current state, coalesces and ends on stop | gone with the caller-facing session API (finding 11); a view reads the committed model each host tick instead, covered by `test/scene-paint.test.ts: the commit asks each view once a host tick, whatever else reads the tree` |
| independent event subscribers see facts from their own subscription time | Two subscribers each start at their own cursor | gone (finding 11) |
| an event stream reports lag at the exact missing cursor and the match continues | A lagging subscriber is told where it fell behind, and the match goes on | gone (finding 11); the tree's own delivery is exactly-once and unbounded-free, covered by `test/scene-memory.test.ts: hands each confirmed fact to the tree exactly once and keeps none after` |

## test/managed-session.test.ts — 4 cases

`Session.start` — a session that owns a clock driver.

| Test | Rule it protects | Disposition |
| --- | --- | --- |
| direct scenes, definitions and restored runs agree across clock owners | A directly stepped scene, a managed one and a restored one agree | covered by `test/scene-session.test.ts: only a local session owns its clock and its seats` |
| sampler, policy and tick failures terminate the driver and close pending tickets | A failing sampler or policy stops the driver | rewritten in `test/scene-policy.test.ts` for the policy half; the **sampler** and **ticket** halves are gone (findings 8, 11) |
| managed compositions keep scene routing, pause and restore on tick boundaries | findings 1 and 11 | gone (DESIGN.md §10) |
| closing a managed scope interrupts a blocked sampler and closes queued tickets | — | gone (findings 8, 11) |

## test/assignment.test.ts — 5 cases, test/assignment.contract.ts — 4 type checks

`ClientHost.join` handshakes.

| Test | Rule it protects | Disposition |
| --- | --- | --- |
| one definition serves independent matches with frozen runtime seat orders | One definition serves two matches with frozen seat orders | deleted |
| a failed handshake releases connection and acquisition resources before returning | A failed join releases the link and whatever it acquired | deleted; the kernel analogue is covered by `test/scene-link.test.ts: leaves the room when its session child is deselected` |
| cancellation during connect or first receive releases only acquired resources | — | deleted |
| a sampler failure closes the joined session and releases the link exactly once | — | deleted |
| a closed input device is a sampler failure even while the session is open | — | deleted |
| `assignment.contract.ts` | `ClientHost.join` is typed to its definition | deleted |

## test/race.test.ts — 5 cases

The `race` fixture's own behaviour. Migrated in place to `Scene.simulation` + `Story`.

| Test | Rule it protects | Disposition |
| --- | --- | --- |
| a boost is legal on the exact cooldown boundary | The cooldown boundary is inclusive, and each refusal emits its own fact | rewritten in `test/race.test.ts` against `Story.simulate(RaceLogic)` — `Story.make`'s fluent cursor becomes `story.submit` + `story.tick` + `story.model`/`story.events` |
| two intents in a tick see each other's changes and get separate receipts | Two messages in one tick each see the other's effect | covered by `test/scene-kernel.test.ts: round 0 runs timers in key order, then messages, presses and step, and a timer can cancel a later one`; rewritten in `test/race.test.ts`; the **receipt** half is gone (finding 8) |
| an overshoot emits both facts in order and clamps before checking invariants | Two facts of one tick keep their order, and the model is clamped before the invariant runs | ordering rewritten in `test/race.test.ts`; the **invariant** clause is gone (finding 4) |
| a successful story scope cannot leave work unobserved | A story fails if a message was never stepped or an event never claimed | gone — `Story.simulate` has no strict cursor; this is a `Story.make` rule, and `Story.make` goes with `Scene.define`. **Reported as a loss:** the new `Story` will not notice an unasserted event |
| all 5,565 two-boost schedules agree with an arithmetic oracle across a checkpoint | Every schedule of two boosts matches a closed-form oracle, across a checkpoint at a varying tick | rewritten in `test/race.test.ts` against `Story.simulate` + `story.checkpoint`/`story.restore` |

## test/pipeable.test.ts — 2 cases

| Test | Rule it protects | Disposition |
| --- | --- | --- |
| a prepared leaf keeps its handle and reacquires only resources on restore | finding 3 | deleted (gone, PLAN.md D1) — verified: `Scene.simulation` has no `prepared` option at all (`contract.ts`'s `allowed` list) |
| child policies and preparations follow the decorated subtree through cold restore | A policy attached to one of two identical children follows that child alone | deleted (policy half covered by `test/scene-policy.test.ts: runs on the confirmed event and submits its result into the simulation`, verified; preparation half gone, finding 3). The whole file is old-only, so phase 6 deletes it entire |

## test/transforms.test.ts — 7 cases

`spatial`/`math` is the runtime worker's family; only the harness of the last case is mine.

| Test | Rule it protects | Disposition |
| --- | --- | --- |
| child-first views resolve ancestors once and provide independent spatial snapshots | — | kept as is |
| keepWorld reparenting preserves shear and queues the matrix with the link | — | kept as is |
| deferred writes copy their inputs and validate presence when structural edits commit | — | kept as is |
| invalid graph edits, singular parents and missing transforms never corrupt a previous snapshot | — | kept as is |
| deep child-first chains do not depend on the JS call stack | — | kept as is |
| a system reads typed borrowed rows after motion and restores a graph with fresh handles | A transform graph round-trips a scene checkpoint and comes back with fresh entity handles | rewritten in place — `Scene.define({ world })` becomes `Scene.simulation({ world })` and the harness becomes `Story.simulate` + `story.world`; every assertion is unchanged |
| 3D reparenting retains rotations, reflections and nonuniform scales | — | kept as is |

## test/review-780.test.ts — 8 cases

Delivery regressions of `Multiplayer`, `ClientHost` and `ServerHost`, over `examples/server`.

| Test | Rule it protects | Disposition |
| --- | --- | --- |
| an overtaking retry must not invalidate a packet delivered before its deadline | A retry that overtakes its original must not invalidate the original | deleted; the kernel analogue is covered by `test/scene-link.test.ts: holds a tick open for a frame that is only a little late` |
| an in-flight command from the previous join cannot settle a different ticket | finding 8 | deleted, gone |
| one lost input preceding an idle renderer must not look like a slow network | A lost frame followed by an idle renderer does not inflate the measured lead | deleted; covered on the kernel by `test/scene-link.test.ts: stays within a bounded lead when its clock runs <faster/slower>` |
| a single Serve press at join survives the server example's network warmup | A press made while the snapshot is still crossing the link is not lost | deleted; covered by `test/scene-link.test.ts: loses no press on a tick it skips and repeats none on a tick it doubles` |
| a fresh ClientHost may not execute a resume ahead of an accepted pause | — | deleted, gone (finding 8) |
| identical messages in different seat generations cannot settle one another's tickets | finding 8 | deleted, gone |
| a retry cannot schedule Pause behind an earlier packet's deadline-bound Resume | — | deleted, gone (finding 8) |
| a single retry spans predicted and future ticks without backdating sampled input | A retry never backdates sampled input | deleted; covered by `test/scene-link.test.ts: keeps a press for the next tick it takes when it skips one` |

## test/assets-scenes.test.ts — 5 cases

Every case was old-only, so phase 6 deleted the whole file. Each claim below was verified by reading the kernel test
it names.

| Test | Rule it protects | Disposition |
| --- | --- | --- |
| prepared input is validated before init, shared across ticks, encoded and restored without a fetch | `prepared` is validated before `init`, shared by every tick, saved in the checkpoint and restored without a fetch | deleted (gone for a simulation scene, finding 3); the panel analogue is covered by `test/browser/scene-assets.test.ts: a panel with a size has its manifest on its very first draw, and gives it back with the surface` |
| headless stories and single-scene games can supply explicit typed fixtures | A test can hand a scene explicit prepared data | deleted (gone, finding 3) — the kernel's route is props from a local parent, covered by `test/scene-session.test.ts: gives the root its props in the session and in its replay` |
| failed preparation preserves the lobby, retry commits on a boundary and exit releases the lease | finding 3 | deleted (gone); the lease half is covered by `test/browser/scene-assets.test.ts: a manifest that fails to load ends the host with the store's own error` |
| superseding a pending scene cancels its last download and leaves the old scene playable | finding 3 | deleted (gone); the lease half is covered by `test/browser/scene-assets.test.ts: a panel removed from the tree while its manifest loads leaves no lease behind` |
| invalid preparation configuration or output fails entry and cleans up resources | finding 3 | deleted (gone, PLAN.md D1) |

## test/browser/input.test.ts — 4 cases

Real Chromium input through `BrowserInput.open`.

| Test | Rule it protects | Disposition |
| --- | --- | --- |
| pointer capture follows the cursor outside the canvas and wheel deltas last one tick | A drag keeps reporting after the cursor leaves the surface; a wheel notch lasts exactly one tick | rewritten in `test/browser/input.test.ts` against `Input.pointer`/`Input.wheel` and a station sampler. `Input.wheel` is documented as "clamped to ±1 per 100 px" (MIGRATION.md §2), so the **expected value changes** from `-0.75` to the clamped notch |
| two touches retain their zones until cancelled | Each contact keeps its zone until lift or cancel | rewritten in `test/browser/input.test.ts` against `Input.pointer("x", { zone })` and `Input.press({ device: "touch", zone })` |
| keyboard bindings respect focus and release the canvas on scope exit | Keys reach the surface only while it has focus, a text field keeps its keys, and the surface's `tabindex`/`touch-action` are restored on unmount | "Keyboard input is read from the document and not from a focused element… Text fields keep their keys" (DESIGN.md §6) — **the rule inverts**: the kernel reads the document, so the focus half is gone and the text-field half is covered by `test/browser/screen.test.ts: text typed into a field stays in the field`. The attribute-restoration half is rewritten in `test/browser/input.test.ts` |
| held gamepad buttons do not fire again on focus and unplugging resets the axis | A button already held when focus returns is not a fresh press; unplugging resets the axis | rewritten in `test/browser/input.test.ts` |

## test/browser/host.test.ts — 1 case

| Test | Rule it protects | Disposition |
| --- | --- | --- |
| the focused canvas accepts keyboard input and releases it on unmount | `BrowserHost.mountEffect` focuses a canvas, steers the rink and restores its attributes | covered by `test/browser/input.test.ts: unmounting gives the page back its keys, its frames and its elements` and `test/browser/paint.test.ts: unmounts and remounts its surface with the tree` |

## test/browser/presentation.test.ts — 10 cases

`Presentation.host` for HTML + Canvas over the old tree.

| Test | Rule it protects | Disposition |
| --- | --- | --- |
| a browser view can attach to a configured root without acquiring its resources again | A view attaches to a session already open, without re-acquiring | gone (finding 10) |
| the HTML tree can be removed for ten ticks during a single search | The simulation keeps running while its HTML is detached | covered by `test/scene-link.test.ts: keeps its match while its page is hidden and lets go of what it held` |
| two cameras draw the same tick, one handles input, and changing a view preserves the game | Two surfaces draw one commit; swapping a view does not restart the game | covered by `test/browser/paint.test.ts: draws a kernel scene on a real canvas, between commits, under a 30 Hz clock` and `test/scene-paint.test.ts: the commit asks each view once a host tick, whatever else reads the tree`; two cameras over one game are also covered by `test/browser/paint.test.ts: shows one scene through several cameras and keeps each canvas when they trade places`; a viewport that takes no input is **gone** (use CSS) |
| device acquisition failures reach the browser runner and release the tree | A failing device takes the host down and releases the tree | covered by `test/browser/input.test.ts: a renderer the machine does not have fails the run and leaves nothing mounted` |
| two placements of the same child logic isolate held controls and player commands by instance | Two placements of one logic keep separate held controls | covered by `test/scene-paint.test.ts: a view inside a session places a child on the action its own simulation hears` and `test/browser/input.test.ts: two placements of one scene hear only their own player` |
| an instance rejects two active control profiles and releases both canvases | — | gone with `profiles` (MIGRATION.md §2) |
| the active camera can change without a new game | — | covered by `test/browser/paint.test.ts: unmounts and remounts its surface with the tree` |
| a paused child keeps its canvas and a sleeping child resumes the same game | finding 1 | gone (DESIGN.md §10) |
| local messages stay on one keyed screen while a game button dispatches once | `h.local` state is per keyed screen, and a button dispatches once | gone for `h.local` (DESIGN.md §10 → a local scene); the surviving half is covered by `test/browser/screen.test.ts: a click in a player's own view speaks for that player` |
| screen registration rejects duplicate, reserved, player and game tags at runtime | A screen may not shadow a reserved, player or game message tag | gone with screen-local messages (DESIGN.md §10) |

## test/browser.test.ts — 27 cases

The old `Browser`/`Canvas` host: stacks, profiles, crossfades, assets, joins.

| Test | Rule it protects | Disposition |
| --- | --- | --- |
| direct Canvas painting passes the model and contextual helper, skipping null nodes | A view gets the model and a helper, and `null` nodes are skipped | rewritten in `test/browser/paint.test.ts` (already partly covered by `: draws a kernel scene on a real canvas, between commits, under a 30 Hz clock`) |
| exposes committed child state to a single Canvas view | A view reads its children's committed state | covered by `test/scene-local.test.ts: lets a view read the children its own logic always selects from its very first commit` |
| places named Canvas children in view order and exposes their state on the same helper | `h.children.<name>` draws in view order | covered by `test/browser/paint.test.ts: a panel drawn with h.children takes an accessible name, as h.viewport does` and `test/scene-paint.test.ts: a panel drawn inside another reads that surface's size while the commit asks it for children` |
| interpolation, visibility changes and explicit stop | `h.alpha`/`h.lerp` read between commits; hiding the page does not advance time | covered by `test/browser/paint.test.ts: draws a kernel scene on a real canvas, between commits, under a 30 Hz clock` and `test/scene-link.test.ts: keeps its match while its page is hidden and lets go of what it held` |
| background time is excluded when a browser suspends every hidden animation frame | A hidden page does not accumulate a backlog | covered by `test/scene-link.test.ts: keeps its match while its page is hidden and lets go of what it held` |
| a paired profile routes held controls and a single tap to its own local slot | A paired profile's held controls and taps go to its own seat | covered by `test/devices.test.ts` and `test/browser/input.test.ts: two placements of one scene hear only their own player` |
| a message consumes a key edge once across multiple ticks and cleans up with its scope | A key edge produces one message, once | covered by `test/scene-kernel.test.ts: a held button is pressed once, and a prediction repeats the hold and not the press` |
| interrupting a Layer cancels the scheduled frame and removes listeners | Interrupting the host cancels the frame and removes listeners | rewritten in `test/browser/paint.test.ts` |
| derives profiles per mount from committed state without replaying a held command | — | gone with `profiles` (MIGRATION.md §2) |
| a stage supports parent commands and changes profiles on focus | — | gone with `profiles` (MIGRATION.md §2) |
| the scoped standalone reader shares the host's overflow and cleanup semantics | — | gone with `BrowserInput` and the bounded queue (findings 8, 11) |
| a missing drawing context reports a typed startup error | A surface without a 2D context fails with a typed error | rewritten in `test/browser/paint.test.ts` |
| one animation loop follows the stack and clears stale controls across a catch-up frame | One loop per host; a catch-up frame clears stale controls | covered by `test/browser/screen.test.ts: the clock runs at the fixed rate whatever the display does` |
| a restored host draws the saved stack immediately, binds its foreground and resets frame timing | A restored host draws at once and resets its frame timing | covered by `test/scene-save.test.ts: autosaves and resumes after a reload` |
| a sleeping scene is omitted and a replacement never interpolates from its predecessor | finding 1, plus "a replacement does not interpolate from its predecessor" | the interpolation half is covered by `test/browser/paint.test.ts: crossfades in real pixels when one scene replaces another on a surface`; the **sleeping** half is gone (finding 1) |
| nested placements share one surface, preserve draw order and distinguish repeated logic after restore | Nested panels share one surface and keep their order through a restore | covered by `test/scene-paint.test.ts: a panel drawn inside another reads that surface's size while the commit asks it for children` and `test/browser/scene-assets.test.ts: two panels that share one asset hold two leases, and one ending leaves the other's value` |
| a crossfade holds pixels while the outgoing scene releases its owner | A crossfade holds the outgoing pixels while it releases | covered by `test/browser/paint.test.ts: crossfades in real pixels when one scene replaces another on a surface` and `: a crossfade follows the scene behind: a toast fades nothing, and a new level fades under a score` |
| view assets are isolated per mount and remain leased until a replacement commits | — | covered by `test/browser/scene-assets.test.ts: the surface releases a panel it stopped drawing and acquires it again when it returns` and `: a panel that remounts holds a lease of its own, and the ones before the last are gone` |
| a live view swap keeps the same child, its input and the previous picture until ready | Swapping a view keeps the child, its input and the last picture | rewritten in `test/browser/paint.test.ts` |
| duplicate placements are rejected on mount before the surface starts | A duplicate placement is refused before the surface starts | a child the logic already selects cannot be placed again, a type error in `test/scene-api.contract.ts`. Drawing one child twice is now allowed: `test/browser/paint.test.ts: gives a child drawn twice on one surface keys of its own` |
| a failed candidate leaves the previous placement and its shortcuts playable | finding 3 | gone (PLAN.md D1) |
| graphical parents see the pending and hosted states of a join and restore the local view | finding 2 | gone (DESIGN.md §10) |
| a custom renderer shares the host clock, with a single scene's assets and resize | A third-party renderer shares the host clock and resize | covered by `test/browser/scene-renderers.test.ts: the canvas adapter puts the kernel scene's pixels on the surface` |
| a failed first view releases the device and input before the outer scope closes | — | rewritten in `test/browser/paint.test.ts` |
| a viewport owns one animation loop, clears old edges and leaves the session clock alone | `h.viewport` owns one loop and does not touch the session clock | covered by `test/browser/paint.test.ts: runs the migrated pong pilot: the canvas moves and a tap reverses the paddle` |
| opening a viewport borrows a frame and scopes device and assets without starting another game | A viewport borrows a frame rather than starting a second game | covered by `test/browser/scene-assets.test.ts: a panel with a size has its manifest on its very first draw, and gives it back with the surface` |
| isolates immediate paint operations, including failed draws | A failed draw does not leak canvas state into the next | kept as is — a pure `Canvas` drawing rule, no `Scene` involved |

## Suites whose modules stay, ported in phase 5

These files protect `physics`, `ecs`, `navigation`, `inventory`, `abilities`, `ai`, `level`, `spatial`, `audio`,
`commands` and `@arcadekit/three` — modules phase 6 kept — but they drove them through an old scene. Each case below
was ported in place to `Scene.simulation` + `Story.simulate` (or `Session.run(Session.online(...))`) with every
assertion kept, or moved unchanged into a `legacy-*` file that phase 6 deleted whole.

### test/constraints.test.ts — 5 cases

| Test | Disposition |
| --- | --- |
| joints hold, break and restore with their anchors and motor state | rewritten in place |
| a kinematic character slides, steps and stops against its own filter | rewritten in place |
| a 3D character sweep keeps its filter and ends on the floor | rewritten in place |
| a pinned body survives a config change, a despawn and a respawn in one run | rewritten in place — the old `step(state)` mutations become `$.write(world => …)` |
| two branches of one solver agree after a restore | rewritten in place — two `Story.simulate`, one restored from the other's checkpoint |

### test/physics2d.test.ts — 10 cases, test/legacy-physics2d.test.ts — 1 case

| Test | Disposition |
| --- | --- |
| a sensor admits the ball, a solid stops it and mid-contact restore preserves each tick | rewritten in place over `examples/landing/landing.ts`. The forged-engine-message assertions are **gone** (an engine message is a type error for `story.submit`; covered by `test/scene-kernel.test.ts: a message no player may submit, and one to a scene that is gone, are dropped`) |
| collision masks are mutual and sensor transitions are ordered across substeps | rewritten in place |
| a failed solver input or later system cannot advance the last published state | rewritten in place — `Input.layout` becomes `Input.actions` and `story.hold` |
| restore rejects corrupted snapshots | rewritten in place — the Rapier resource now sits at `nodes[0].world.resources[0]`, and `story.restore` throws instead of failing an Effect |
| invalid dimensions, collision groups, settings and undeclared contact events fail early | rewritten in place; the "missing engine producer" check had **no kernel equivalent** and was added to `Scene.simulation` (see the bug note in the phase-5 report) |
| the other five 2D cases | rewritten in place |
| a sleeping Rapier world resumes mid-contact on a new engine with the same future solver bytes | deleted (finding 1: `Scene.Status` sleeping) |

### test/physics3d.test.ts — 11 cases, test/legacy-physics3d.test.ts — 1 case

| Test | Disposition |
| --- | --- |
| nine solver, query, compound, mask, impulse, recycling, failure and validation cases | rewritten in place |
| a late push rewinds the 3D host and client to the same solver, poses and contact history | **written anew on the kernel** over `examples/dominoes/dominoes.ts` and `Session.online`, modelled on `test/scene-physics.test.ts: a prediction the solver has to re-simulate lands on the same bytes as a match that never guessed`; the old `Multiplayer` version is deleted |
| the full domino chain finishes from a mid-turn checkpoint on a fresh engine and resets | rewritten in place on the kernel dominoes example |

### test/abilities.test.ts, test/ai.test.ts, test/inventory.test.ts, test/navigation.test.ts, test/level.test.ts, test/transforms.test.ts — one case each

| Test | Disposition |
| --- | --- |
| `abilities`: ECS actors keep separate timers and typed targets in checkpoint and durable save codecs | rewritten in place |
| `ai`: agents sharing a tree keep independent ECS cursors after checkpoint and restore | rewritten in place |
| `inventory`: ECS owners and durable profiles preserve exact slots on restore | rewritten in place |
| `navigation`: a scene can branch and resume an in-flight search stored as an ECS resource | rewritten in place |
| `level`: spawn bindings survive ECS restore and unloading never removes a recycled slot | rewritten in place — `prepared` becomes `props`, supplied by `Story.simulate(logic, { props })` |
| `transforms`: a system reads typed borrowed rows after motion and restores a graph with fresh handles | rewritten in place (already recorded above) |

### test/timers.test.ts — 4 cases, test/legacy-timers.test.ts — 5 cases

| Test | Disposition |
| --- | --- |
| one-shot and recurring timers run in key order before player messages and restore typed payloads | deleted. Recurring timers (`$.every`) are gone; key order is covered by `test/scene-kernel.test.ts: round 0 runs timers in key order, then messages, presses and step, and a timer can cancel a later one` |
| scheduled messages are replay evidence and never consume an input ticket | deleted, gone (`Replay`, findings 8 and 10) |
| malformed timer queues and random cursors fail checkpoint validation | deleted (covered by `test/scene-checkpoint.test.ts`, which has five timer-shape cases and "a random state that is not one") |
| named streams start from the seed and are isolated from other streams and default draws | deleted, gone (`$.random.for` has no kernel form) |
| invalid delays, leaks and failed ticks cannot mutate a published queue or cursor | deleted. Delay validation is **gone** — the kernel's `after` clamps with `Math.max(1, ticks)` instead of throwing; the "a failed tick leaves the commit alone" half is covered by `test/scene-kernel.test.ts: 64 rounds settle, and a 65th fails the tick and leaves the last commit alone` |
| a timer payload crosses a checkpoint through its own codec | **added** to `test/timers.test.ts`: `test/scene-timers.test.ts` only schedules a payload-free message, so no kernel test covered a non-identity timer codec |
| the three kernel Starfall cases | kept as is |

### test/audio.test.ts — 11 cases, test/legacy-audio.test.ts — 5 cases

| Test | Disposition |
| --- | --- |
| a confirmed cue is delivered once per fact even for reused event objects and repeated policy registration | deleted. Repeated `Scene.withPolicy` registration is gone (finding 11); the fact-identity half is **added** to `test/audio.test.ts: one cue per fact, even when the same event object is emitted twice` (kernel `emit` takes one event, so the old `$.emit(bell, bell)` becomes `.emit(bell).emit(bell)`) |
| a scene loop ends on replacement while a match-owned finish cue lives through results | deleted. The cue half is covered by `test/scene-audio.test.ts: a cue outlives the scene that started it and the tree releases it at the end`; a match-owned looping resource is gone (finding 3) |
| a stalled clip cannot block the next policy and stopping the match aborts the load | deleted. Abort-on-scope-close is covered by `test/assets.test.ts`; policy ordering under `Scene.withPolicy` is gone |
| a failed cue reports the error without terminating the match | deleted (covered by `test/scene-audio.test.ts: a cue whose clip cannot load reports the failure and leaves the tree ticking`) |
| policy confirmations match event positions across a scene replacement | deleted (covered by `test/scene-audio.test.ts: a scene that is replaced hears nothing of its old session and cues its new one`) |
| the ten mixer, voice, music, gesture and driver cases | kept as is — no `Scene` involved |

### test/browser/lighting.test.ts — 1 case, test/browser/legacy-lighting.test.ts — 4 cases

| Test | Disposition |
| --- | --- |
| surface tint samples the configured background in linear color | rewritten in place on the kernel: `Three.configure({ graph, background }).scene(logic)` placed with `h.viewport` and run with `Browser.run` |
| a preview and a borrowed session draw the same depth edge across resize, recovery and remount | deleted, NOT ported. It needs a detached preview the test resizes itself (`view.resize`) and that survives WebGL context loss and restoration — the kernel panel owns its own surface and exposes no typed equivalent |
| shared shader branches run once per placement, in front of earlier panels and behind the HUD | deleted, NOT ported — it nests one scene's Three view inside its parent's on a single surface (`h.children.left(Board)`), which I could not express on a kernel Three panel |
| a color-only surface runs once and restores the caller's target and state when a uniform throws | deleted, NOT ported — it drives a renderer the test owns through `adapter.open(canvas, size, time)` and `device.present(batches, focus, time)`. The kernel path returns a `Brush` with no `adapter`, and the panel's own `open(canvas)` is not on the `Painted` type |
| rebinding a retained camera releases its graph and preserves translucent panel blending | deleted, NOT ported — same caller-driven device as above |

## test/legacy-rally.test.ts — 3 cases

The kernel rally lives in `test/rally.test.ts`; these three are what only the old runtime can state.

| Test | Rule it protects | Disposition |
| --- | --- | --- |
| the public Rally program releases searches before connecting and owns one view and party | `Game.play` acquires the view, the party and each search once and releases each once; a search scope closes before the link opens; a restored checkpoint comes back unhosted at tick 0 | the acquire/release half is **rewritten in `test/rally.test.ts`** ("keeps practice playable through a search…", "gives the room and the party back when the page leaves and then goes away"); on the kernel the search feed also carries the end of the match, so the reservation is held until the match is over rather than released before the link opens; the unhosted-restore half is **gone** (finding 2) |
| a save during search keeps practice and abandons the request | a checkpoint taken mid-search restores with practice intact and the request dropped | the practice half is **rewritten in `test/rally.test.ts`** ("keeps practice playable through a search…"); a checkpoint of a *pending join* is **gone** (finding 2) — a local scene is in no checkpoint (DESIGN.md §10) |
| only a committed join can replace practice, even when both maps have identical props | a failed join keeps practice and reports it; `cancelJoin` after success keeps practice; messages to a replaced instance fail | the first two are **rewritten in `test/rally.test.ts`** ("keeps practice when the room refuses the page…", "stays in practice when a room arrives after the search was called off"); addressing a replaced instance by handle is **gone** (DESIGN.md §10) |

## test/legacy-social.test.ts — 2 cases

The kernel panel lives in `test/social.test.ts`; the party itself (`examples/social/party.ts`) is not a scene and its
case stays there untouched.

| Test | Rule it protects | Disposition |
| --- | --- | --- |
| delivers a private invite before a rollback snapshot and keeps RPC alive across matches | a recording, a checkpoint, the stats and a profile of a *gameplay* session never contain a private chat marker, while a recorded UI session does | the gameplay half is `ServerHost` / `ClientHost` / `Profiler`, and **deleted** with them; the positive control is **gone** because the kernel records sessions and not local scenes, so a local panel is in no recording at all (DESIGN.md §10) — the stronger rule holds by construction |
| confirms 64 player tickets alongside a party broadcast and replays gameplay alone | `Multiplayer` tickets at 64 players, and a replay that holds no party traffic | **deleted** with `Multiplayer` (finding 8 covers tickets) |
