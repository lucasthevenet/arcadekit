# Candidate A: one tree, contracts as keys

## 1. The model

An application is one tree of scenes. A scene is a **contract** (what others may know) plus **logic** (behavior) plus an optional **view**. The contract is also the typed key: a scene lists the contracts it touches in `uses`, and the nearest enclosing scope that has such a scene resolves it, whether that is an ancestor or a child an ancestor selected. Scenes come in two tiers. `Scene.define` makes a **simulation** scene, which is replicated, checkpointed and re-run by rollback. `Scene.local` makes a **local** scene, which is the shell, HUD and menus of one machine. Logic selects children of the simulation. Views may add local children only. Input is a set of named actions that travel through the tree from front to back until a scene captures them, first through local scenes and then, inside the tick, through simulation scenes. A modal is a scene that captures, so **focus is not state: it follows from which scenes exist**.

Three rules carry most of the design:

1. Nothing crosses a scene boundary inside a tick. Reads see the last commit. Messages and events arrive next tick.
2. Local scenes may see the simulation. The simulation cannot see local scenes. The only way in is a player's frame.
3. Later siblings are in front, and children are in front of their parent.

## 2. Primitives

Full signatures are in `api/`. With `Message.make`, `Message.player`, `Event.make` and `Player.Id`, which exist today, this is everything a game author meets.

| Primitive | Purpose |
| --- | --- |
| `Scene.define({ name, key?, props?, model?, messages?, events?, input?, captures?, shares? })` | Contract of a simulation scene |
| `Scene.local({ ...same })` | Contract of a local scene |
| `contract.logic({ uses?, children?, init, update, press?, on?, step? })` | Behavior. `children` returns named children, arrays of keyed children, or `false` |
| `Scene.child(logic, { key?, props? })` | Select a child of the same tier |
| `Scene.optional(contract)` | A `uses` entry that may be absent |
| `Session.local(logic, { seats, seed?, frozen?, key?, props? })`, `Session.online(logic, { room, ... })` | Mount a simulation under a local scene |
| `Input.actions(name, controls)`, `Input.axis(sources)`, `Input.button(sources, { global?, repeat? })` | Declare controls and their default bindings next to the feature |
| `Input.Bindings` | Built-in local scene that owns every seat's bindings |
| `Browser.scene(logic).make({ view })`, `h.children.<name>(view)`, `h.place(localView, options)` | View. Draw a selected child, or declare a local one |
| `Browser.run(view, element)`, `Story.run(view)`, `Story.scene(logic, { stubs })`, `Replay.run(logic, recording)` | Hosts |

`$` in handlers is one object for every handler: `model`, `props`, `key`, `tick`, `dt`, `input`, `random`, the reads `get` and `all`, and the transitions `set`, `evolve`, `emit`, `send`, `after`, `cancel`, `run`. Transitions are immutable and chain. Returning `$` changes nothing.

```ts
// boat/boat.ts (abridged)
export const BoatLogic = Boat.logic({
  uses: [Course, Scene.optional(Inventory)],
  children: ({ model }) => ({ bag: model.bag && Scene.child(InventoryLogic) }),
  init: ...,
  press: { boost: $ => $.evolve({ boost: 45 }), inventory: $ => $.evolve({ bag: open => !open }) },
  on: { Inventory: { Closed: $ => $.evolve({ bag: false }) } },
  step: $ => { const buoy = $.get(Course).next($.model.rounded); ... }
})
```

### Contracts

- `key` makes a scene a collection. Reads, sends and `Scene.child` then require a key of that type, and a read may give `undefined`. There are no runtime instance numbers in the public API.
- `key: Player.Id` also makes that player the **owner** of the scene and its subtree. Only the owner's input and player messages reach it.
- `shares` is the public projection of model and props. Without it nobody can read the scene.
- Every message in `messages` is accepted from any scene that has the contract in scope. Privacy is module privacy: `hud/hud.ts` does not export `HideBanner`, so nobody else can construct it.
- `Message.player` marks a message an outsider may submit. Views of simulation scenes and local scenes can send no other kind to a simulation. The handler gets the submitter as `$.player`.

`uses` and `children` belong to the logic, not the contract. Contracts therefore never import each other's logic, and two scenes may use each other without an import cycle or a circular type. A contract imports at most controls and schemas.

### Requirements

`uses: [Course]` adds `Scene.InScope<"Course">` to the logic's requirement type. This is `Component.Shared<Name>` from Effect UI under another name: a tree removes it and a Layer never does. A scene removes the requirements it and its unconditional children provide. A conditional child is not certain, so a required dependency on it does not compile (`negative.ts`, case 4); the reader writes `Scene.optional`. An array is certain because an empty collection still reads as an empty map.

The same channel carries Effect services from `$.run` and `Session.Transport`. `AppView` infers `Desktop | Transport | InScope<"Bindings">`. The host removes the last, and `Browser.run` rejects any other `InScope` by naming the missing scene.

## 3. The six problems

**Composition.** `race/race.ts` selects `course`, `boats`, `scoreboard` and a conditional `countdown` in logic, and places `HudView` and `PauseView` in its view. `Menu` is reused by `title/title.ts` and `pause/pause.ts`, and `Settings` by the same two. Each keeps its own model and lifetime. Boats follow the roster because `children` receives `players`; there is no `RosterChanged` handler to write.

**Cross-scene dependencies.** `boat/boat.ts` reads its sibling `Course`. `scoreboard/scoreboard.ts` handles `LapCompleted` from every boat, knows which by `$.from`, and sends `Course` a `Finish`. `hud/hud.ts` reads one boat with `h.get(Boat, h.key)`. None of these edges passes through `Race`, which only selects the scenes. `Race` itself reads `Course` for one thing it owns: when the race is over.

**Controls.** `boat/controls.ts` declares `Sail` with default bindings, including a second keyboard seat. `press.boost` fires once per press; `$.input.steer` is continuous. `settings/settings.ts` rebinds by sending `Input.Listen` to `Input.Bindings`, which is a scene like any other. Persistence is a Layer, `Input.layerBindings`, over Effect's `KeyValueStore`.

**Focus.** `Inventory` captures `[Ui, Sail.steer]` for its owner. `Countdown` captures `[Sail]` for everyone. `PauseMenu` and `Settings` capture `"all"` and stack. `pause` and `screenshot` are `global`, so `"all"` lets them through to `Pause` and to the root.

**State ownership.** The HUD banner is model plus a timer in `HudLogic`. No view in the game holds state, and the model a view receives is read-only.

**Scalability.** The largest list of scenes in the game is Race's four children, which are Race's own design. Adding a feature that watches boats means adding a module and one line where it is placed. `Pause` reaches the root with `$.send(App, new ToTitle())` from three levels down, without any relay. A team tests one scene with `Story.scene` and stubs (`story.ts`, `boatAlone`).

## 4. Tick semantics

### Host tick

A host tick runs these stages in order. The local clock runs at the root's rate. Catching up runs several host ticks.

1. **Sample** devices through bindings into one raw sample per seat.
2. **Local routing** (section 5) over the local scenes committed at the previous host tick. What is left becomes each seat's **player frame**, together with the player messages local scenes sent in the previous host tick.
3. **Simulation.** Each session consumes its frames and advances: one new tick, preceded by a rollback and re-run when late remote frames arrived.
4. **Local tick.** Every local scene runs once, with the same handler order as below.
5. **Local commit.** Local `children` are evaluated, then views are evaluated for the local children they place. New nodes run `init`; missing ones are disposed.

Rendering happens between host ticks and never affects any of this.

### Simulation tick

Tick `T` is a pure function of the committed state `S` of `T-1`, the frames of `T` and the roster of `T`.

1. **Route** the frames over the tree in `S`.
2. **Run every node** in tree order (parents before children, siblings in declaration order). In each node:
   1. mail sent in `T-1`, in the order it was sent;
   2. player messages addressed to it, by roster slot, then submission order;
   3. due timers, by due tick, then by the order they were scheduled;
   4. presses, by roster slot, then by the order of `input`;
   5. `step`.
3. **Commit.** Store the new models. From the root down, evaluate `children` with the new model, props and roster. A child with the same name in the parent, the same logic and the same key keeps its node. Anything else is a new node, which runs `init` and first ticks at `T+1`. Unselected nodes disappear with their mail and timers.

What this means for a handler:

- `$.model` is the scene's own latest value. Handlers of one tick see each other's changes.
- `$.get(X)` always reads `S`, even if `X` already ran in this tick. **Node order therefore cannot be observed through reads**, and adding a sibling cannot change what another scene sees.
- `send` and `emit` append to one outbox. Their order is (sender's position in the tree, call order), which is also the delivery order at `T+1`.
- `init` has `props`, `key` and `random` but no `get`. Siblings are born together, so there is no order to rely on. The first `step` sees everything.
- `random` is a stream per node, seeded by the session's seed, the node's path and its birth tick. Adding a scene does not shift another scene's draws.
- `props` are live. They are re-evaluated on every commit. Only `init` treats them as initial values. To restart a scene, change its key.

### Scope resolution

To resolve contract `C` for node `n`, start at `n` and walk up. At each node `a`:

1. if `a` has selected children with contract `C`, they are the answer;
2. otherwise, if `a` itself has contract `C`, it is the answer;
3. otherwise continue with the parent. A simulation scene stops at the session's root.

Resolution uses the tree in `S`. A scene without a key may appear once per scope. The types reject it in an array; two names holding the same contract are rejected at commit. An event reaches exactly the nodes that list the emitter's contract in `uses` and whose resolution includes that emitter.

A message is bound to the node it resolved to, by path and birth tick. If that node is gone at delivery the message is dropped, even if a new node has the same key. Sending to an absent optional scene does nothing.

### Example

From `model/harbor.ts`, which implements the rules above:

```
sent 24, handled 25: Boat.LapCompleted(2) from 0 to Race/Scoreboard
sent 25, handled 26: Finish(0) from - to Race/Course
```

Each hop costs one tick, so a lap reaches the course two ticks (33 ms at 60 Hz) after the boat crossed the line. The cost is fixed and visible in the code: one `send` or `emit` is one tick.

## 5. Input routing

Actions have one global id (`sail.steer`). Bindings map physical sources to actions per **seat**. A seat is a station on this machine; a **player** is a member of a session's roster. `Session` maps one to the other. Local handlers get `$.seat`, simulation handlers get `$.player`. Outside a session, a seat's player id is its number.

### One pass, front to back

The **front-to-back order** visits a node's children from last to first, each with its subtree, and then the node. Children placed by a view come after, and so in front of, children selected by logic.

For each player and each action, visit the nodes in that order, skipping nodes owned by another player. While the action is still open, a node:

1. **receives** it if the action is in its `input`;
2. **takes the press** if the action is a button that went down on this tick and the node has a `press` handler for it. The action then closes for everything behind, until the button is released;
3. **stops** it if the node's `captures` covers the action. Actions marked `global` are covered only when named.

A node behind reads neutral: `0` or `false`. An action nobody in front handles or captures reaches the ancestors, because ancestors are behind. This is the bubbling of unhandled input. There is no separate capture phase and no `stopPropagation` call. Two sibling HUD elements may both read an axis, because reading does not close it.

An unowned node merges players: a button is down if any player holds it, and the strongest axis wins (on a tie, the lowest roster slot). Its `press` handler runs once per player who pressed.

### Latches

Each node keeps one integer per player and button it listens to: `0` is up, `n > 0` is held for `n` ticks, `-1` is held but not this node's until it is released. A held button becomes `-1` when the node is blocked, or when the node is born while the button is down. A press is the change to `1`, plus the repeats of `repeat`.

So a press belongs to whoever saw it go down. Confirming in a menu does not fire the boost bound to the same key behind it, and the press that opens a menu does not choose its first item. Lines 5, 6 and 13 of the model's trace show this. Axes have no latch and return as soon as they are open.

### Two stages

Local scenes route first, on the device's machine. The whole simulation is the last listener of that pass, with its own latches. Its result is the player frame. Frames are then routed through simulation scenes inside the tick, on every peer, with the same function (`route` in `model/kernel.ts`).

| | Local stage | Simulation stage |
| --- | --- | --- |
| Harbor Rush scenes | `Settings`, `PauseMenu`, `Pause`, `Menu`, root | `Countdown`, `Inventory`, `Boat` |
| Input | Raw sample per seat | Recorded frame per player |
| Focus depends on | Local tree | Tree in `S` |
| Latches | Local memory | Checkpoint |

This is why both requirements hold at once. Opening `Pause` online neutralizes this machine's frames and nothing else, so remote boats sail on. A mispredicted `Inventory` is corrected by rollback, because whether it captured `steer` is recomputed from the corrected tree.

The other local input rules:

- While `Input.Bindings` is listening for a seat, that seat produces no actions. The next source of the matching kind becomes the binding, and it stays `-1` until released.
- `captures: "all"` also makes the views behind it inert. Clicks there send nothing.
- Keyboard input is read from the document, not from a focused element, so an HTML button cannot steal it. Text fields keep their keys.
- A frame is a sparse record of action id to value. Ids are strings on first use and interned per connection. No scene lists the controls of its descendants, and actions no simulation scene listens to are not sent.

## 6. What is in the checkpoint

**Simulation checkpoint:** tick, seed, root props, roster, mail in flight, and for each node its path, birth tick, encoded model, timers, random state and latches. The tree's shape is not trusted from the checkpoint: restoring evaluates `children` and fails with `InvalidCheckpoint` if the paths differ. `shares`, props below the root and scope resolution are derived.

**Local only:** every local scene's model and timers, bindings, raw samples and local latches. Bindings have their own store. Nothing else survives a reload.

**How local scenes observe a simulation that may be corrected:**

- `$.get(Boat, id)` in a local scene reads the latest predicted commit. It can change after a rollback, as a drawing does.
- `on: { Boat: ... }` in a local scene fires **once per confirmed event**, in tick order. In a local session that is the same host tick. Online it waits for confirmation, so a banner never shows a lap that did not happen.
- A local child placed by the view of a simulation scene is identified by path and key. Re-running ticks does not evaluate views. Only the tree after the correction does, so a boat that vanished and returned inside a rollback keeps its local children.
- A view may draw the same selected child several times, as split screen does. A local child placed twice under one path is one scene.

**Why the simulation cannot depend on local state.** `uses` and `children` of a simulation scene accept only simulation contracts, a view of one can place only local scenes, and the only messages accepted from outside are `Message.player`. These are type errors, tested in `negative.ts`, cases 7 and 8.

### Rollback, replay, headless, multiplayer

- **Rollback** restores `S` at the first wrong tick and runs the tick function again. Mail in flight is part of `S`, so messages between scenes need no special case. `model/harbor.ts` runs a peer with input arriving 1, 4 and 9 ticks late and gets the same checkpoint as the straight run.
- **Replay** needs the logic and the recording. Frames are recorded after the local stage, so a replay has no pause menu, no bindings and no devices.
- **Servers** run `RaceLogic`. They never import a view, and local scenes are only reachable from views and local logic.
- **Headless with presentation.** `Story.run(AppView)` evaluates views for the children they place and paints nothing. This is how the test in `story.ts` opens `Pause`, although `Race`'s logic has never heard of it. Views must be pure, which Effect UI already requires.
- **Effects.** `$.run` in a simulation starts when its tick is confirmed. Its result re-enters as a recorded message. A replay reads the result from the recording, so `Replay.run` has no service requirements.
- **Membership.** A player who leaves at `T` has neutral input at `T`, and their boat is unselected in that commit. A player who joins has a boat from `T+1`.
- **Authority.** A player message to a scene owned by another player is dropped by every peer.
- **Offline pause.** A race keeps ticking behind the pause menu, as the brief asks. A game that wants to stop time sets `frozen` on `Session.local`. `Session.online` has no such option.

A local scene that sends a player message speaks for its owner. Without an owner it speaks for the seat whose press or message it is handling, and otherwise for the first seat.

## 7. The tier of a child declared in a view

It is always local. A view runs on one machine, only when there is something to draw, and may depend on `h.seats` and other local facts. If it could register a simulation scene, two peers would run different simulations, a server would have to run views, and the checkpoint would depend on layout. So placement has the weaker power and `h.place` rejects simulation views.

The tier is declared on the contract rather than inferred from position. The starting hypothesis allowed either. Inference failed on the root: `Game` is local, because two peers do not share a title screen, and yet `Race` below it is not. With position alone, `Race` would inherit "local". Declaring it also tells the reader of a contract what it may depend on.

## 8. Departures from the starting hypothesis

- **No separate shared key.** Effect UI needs `Component.sharedKey` because a component's definition contains its implementation options. ArcadeKit already splits contract from logic, so the contract is the key.
- **Scopes contain children, not only ancestors.** Effect UI resolves ancestors. `Boat` and `Course` are siblings, so a pure ancestor rule would force `Race` to re-share `Course`, which is the relay this redesign should remove.
- **One pass instead of a focus path with capture and bubble.** A focus path has one leaf. In split screen a boat, a HUD and a countdown listen at the same time, for several players. Ordering all nodes from front to back handles that and still gives modals and bubbling.

## 9. What it deletes

| Today | Replaced by |
| --- | --- |
| `Scene.child`'s `onEmit` and relay messages | `uses` and `on` |
| `Scene.Status` | Not placing a child (hidden), `captures` (no input), `Session.local({ frozen })` (no ticks) |
| `Match`, `Composition.Inputs`, `{ instance: number }`, the hidden `instanceInputs` symbol | Contract plus key |
| `extension` of `Presentation.host`, `h.local` | A local scene |
| `Ui.mount` and HUD overlays | `h.place` |
| `Input.layout`, `profile`, `pair`, `profiles` and `onPress` per placement | `Input.actions`, seats, `press` |
| `Input.rebind` plus view-local rebinding | `Input.Bindings` |
| `$.inputOf`, `$.players[n].input`, `RosterChanged` bookkeeping | A scene keyed by `Player.Id` |
| `Session.start` around a view, `join`, `leave`, `Hosted` | `Session.local` and `Session.online` as children |

Kept as they are: `Message.make`, `Event.make`, schemas, clocks, random streams, commands and subscriptions, physical binding sources, renderers and interpolation, prepared data. Subscriptions, prepared data and renderer viewports are left out of the prototype because nothing here changes them.

## 10. Alternatives rejected

- **Deliver events in the same tick until quiet.** Reactions would be faster by a tick or two. But results would depend on sibling order, cycles would need a limit, and a scene could run its handlers after its own `step`. Next-tick mail is one sentence to explain.
- **Read live state of nodes that already ran.** Saves a tick for some readers, chosen by declaration order. Moving a line in `children` would change gameplay.
- **Children in views may be simulation scenes.** See section 7.
- **Focus as explicit state** (`focus: "inventory"` or a focus manager). It can disagree with the tree and must be replicated and restored. Existence cannot be out of date.
- **`captures` as a function of the model.** It covers a menu that hides itself but keeps its state. It also brings back a "closed but present" modal, which is the flag this design removes. Splitting `Pause` from `PauseMenu` costs one small scene and says the same thing.
- **A press handler that can decline.** Routing would then depend on running handlers, so it could not be computed from `S` alone.
- **`reads: { course: Course }` with local names**, as in Effect UI. Views and handlers would say `reads.course`, but `send` and `on` still need the contract, so each dependency would have two names.
- **A `Context.Service` per scene.** A Layer resolves by construction, not by position in a tree. It cannot express "my race's course" when two exist or when it changes while the scene lives.
- **Mapping presses to messages** (today's `onPress: { Space: new Boost() }`). It adds a message class per button. `press` handles it directly, and messages are left for communication.

## 11. Limits

1. **Latency per hop.** Long chains between scenes add up. Logic that must be atomic belongs in one scene.
2. **Front means later in the declaration.** A view can paint in another order, and then the modal that captures is not the one on top. The host can warn in development; the types cannot.
3. **Focus between visible siblings has no primitive.** Two panels side by side need a parent that selects a small input scene inside the active one.
4. **The simulation cannot block a local scene.** A cutscene that must not be paused shares that fact, and `Pause` has to read it.
5. **Scope is checked by name.** As in Effect UI, two contracts with one name satisfy each other in the types. The runtime compares identity and throws.
6. **Type errors name the scene but are long,** because they print the whole logic type.

## 12. Checks

`game/negative.ts` has 33 `@ts-expect-error` cases. An unused one fails the build. The game has no explicit handler, model or requirement annotation.

```
$ pnpm exec tsc -p design/rendering-api/candidates/a/tsconfig.json; echo "exit $?"
exit 0
```

`game/story.ts` is typechecked but cannot run, because the API is declarations only. The behavior it describes runs in the model, for a reduced Harbor Rush. The model covers routing, latches, scope, mail, commit, replay and rollback. It leaves out timers, player messages, random streams and roster changes:

```
$ node --experimental-strip-types --no-warnings design/rendering-api/candidates/a/model/harbor.ts
tick  boat 0 (x heading boosts)  boat 1         inventory  pause   what happened
   1  0 0 0                        0 0 0          -          -       countdown
   2  0 0 0                        0 0 0          -          -       countdown
   3  0 0 0                        0 0 0          -          -       countdown ends
   4  0 0 0                        0 0 0          -          -       Go is in the mail
   5  1 1 0                        1 1 0          -          -       racing, boost still held
   6  2 2 0                        2 2 0          -          -       boost released
   7  3 3 1                        3 3 0          -          -       boost pressed
   8  4 4 1                        4 4 0          index 0    -       0 opens inventory
   9  5 4 1                        5 5 0          index 1    -       0 steers the menu, 1 the boat
  10  6 4 1                        6 6 0          index 1    open    1 pauses
  11  6 4 1                        6 6 0          index 1    open    paused
  12  6 4 1                        6 6 0          index 1    -       0 resumes with confirm
  13  7 4 1                        7 7 0          index 1    -       confirm still held
  14  8 4 1                        8 8 0          index 1    -       confirm released
  15  9 4 1                        9 9 0          index 1    -       confirm uses the item
  16  10 4 1                       10 10 0        -          -       Used is in the mail
  17  11 5 1                       11 11 0        -          -       0 steers the boat again

replay matches: true

mail in flight on the confirmed timeline
  sent 3, handled 4: Countdown.Go(null) from - to Race
  sent 14, handled 15: Boat.LapCompleted(1) from 0 to Race/Scoreboard
  sent 16, handled 17: Boat.LapCompleted(1) from 1 to Race/Scoreboard
  sent 24, handled 25: Boat.LapCompleted(2) from 0 to Race/Scoreboard
  sent 25, handled 26: Finish(0) from - to Race/Course
  sent 27, handled 28: Boat.LapCompleted(2) from 1 to Race/Scoreboard
  sent 28, handled 29: Finish(1) from - to Race/Course
finish order: ["0","1"]
delay 1: 30 rollbacks, same checkpoint: true
delay 4: 30 rollbacks, same checkpoint: true
delay 9: 30 rollbacks, same checkpoint: true
```
