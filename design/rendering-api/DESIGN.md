# ArcadeKit scenes: one tree, contracts as keys

This is the design to implement. It answers [BRIEF.md](BRIEF.md) and stands on its own. `api/` holds the public types, `game/` holds Harbor Rush written against them, and `model/` is a small runnable implementation of the rules in sections 4 to 8. The package now ships this design, and `test/scene-kernel.test.ts` runs the checks of `model/` against the shipped kernel. Where a name here differs from the package, the package is right.

## 1. The model

An application is one tree of scenes. A scene is a **contract** (what others may know about it), a **logic** (what it does) and an optional **view** (what it looks like). The contract is also the address of the scene: a logic lists the contracts it touches in `uses`, and can then read them, handle their events and send them messages, wherever they sit in the surrounding tree. Scenes come in two **tiers**. `Scene.simulation` makes a scene that every peer runs, that is saved in checkpoints and re-run by rollback. `Scene.local` makes a scene of one machine: shell, menus, HUD. Input is a set of named **actions**. A scene that lists an action in `captures` keeps it inside its own subtree for as long as it exists, so a modal is a scene that captures, and focus is never stored.

Five rules carry the rest:

1. What scenes tell each other in a tick is delivered in that tick, in ordered rounds.
2. A read shows the other scene as it was when the current round began.
3. Only `captures` keeps input from a scene. Handling a press does not use it up.
4. Local scenes may see the simulation. The simulation cannot see local scenes. The only way in is a player's frame.
5. A view may add local scenes. Only logic adds simulation scenes.

## 2. A feature, top to bottom

The scoreboard is a sibling of the boats and of the course. `Race` selects all three and knows nothing about what passes between them. From `game/scoreboard/scoreboard.ts`:

```ts
export const Scoreboard = Scene.simulation({
  name: "Scoreboard",
  model: Schema.Struct({ laps: Schema.Record(Player.Id, Schema.Int) })
})

export const ScoreboardLogic = Scoreboard.logic({
  uses: [Boat, Course],
  init: () => ({ laps: {} }),
  on: {
    Boat: {
      LapCompleted: ($, { lap }) => {
        const next = $.evolve({ laps: laps => ({ ...laps, [$.from]: lap }) })
        return lap === $.get(Course).laps ? next.send(Course, new Finish({ player: $.from })) : next
      }
    }
  }
})

export const ScoreboardView = Browser.scene(ScoreboardLogic).make({ view: (h, model) => h.ol(...) })
```

Nothing here is annotated. `$.from` is a `Player.Id` because `Boat` is keyed by one, `lap` comes from the event, and `$.get(Course)` is the type `Course` chose to share.

## 3. Primitives

Shapes are shortened. `api/` has the full types.

```ts
// Contract: a value other modules import
Scene.simulation({ name, key?, props?, model?, messages?, events?, input?, captures?, shares? })
Scene.local({ ...same })
Event.make(tag, fields)          // a fact a scene emits
Message.make(tag, fields)        // an intent any scene in scope may send
Message.player(tag, fields)      // a player may submit it to a simulation scene
Message.authority(tag, fields)   // only the session authority may submit it, such as a policy's result

// Logic: one call
Contract.logic({ uses?, children?, owner?, init, update, press?, on?, step? })
Scene.optional(contract)                                   // in `uses`: may be absent
Scene.child(logic, { key?, props? })                       // in `children`, same tier
Session.local(logic, { seats, seed?, frozen?, key?, props? })   // a simulation below a local scene
Session.online(logic, { room, seats?, key?, props? })

// Input
Input.actions(name, { steer: Input.axis(sources), boost: Input.button(sources, { global?, repeat? }) })
Input.Bindings                                             // built-in local scene that owns every binding

// Views, hosts, tests
Browser.scene(logic).make({ uses?, view: (h, model) => ... }) // h.get, h.all, h.seats
h.children.<name>(view, { key? })                          // draw a child that logic selected
h.place(localView, { key?, props? })                       // add a local child from the view
Browser.run(view, element)
Story.run(view), Story.scene(logic, { stubs }), Replay.run(logic, recording)
```

Every handler gets one object, `$`:

| | Members |
| --- | --- |
| Own state | `model`, `props`, `key`, `tick`, `dt`, `random()`, `input` |
| Others | `get(Course)`, `get(Boat, key)`, `all(Boat)` |
| Transitions | `set(model)`, `evolve(patch)`, `emit(event)`, `send(scene, message, key?)`, `after(key, ticks, message)`, `cancel(key)` |
| Local scenes only | `run(effect)` |
| Where they exist | `from` in `on`; `player` or `seat` in `press` and in handlers of player messages |

Transitions are immutable and chain. A handler returns the last one, or `$` to change nothing.

**Contracts.** `key` makes a scene a collection: selecting, reading and sending then take a key, and a read may give `undefined`. `key: Player.Id` also makes that player the owner (section 7). `shares` is the public projection of model and props; without it nobody can read the scene. It returns data and pure helpers, as `game/course/contract.ts` does with `next` and `lapOf`. A message is private when its class is not exported (`HideBanner` in `game/hud/hud.ts`).

**`uses` belongs to the logic,** not to the contract. Contract modules therefore never import each other to declare a dependency, and two features can use each other without an import cycle.

A view reads what its logic uses. It may list more scenes in a `uses` of its own, because a view decides nothing: the board of a simulation can read this machine's camera, which the simulation itself may never depend on. Nothing promises those scenes are mounted, so every such read may be `undefined`.

**Requirements.** `uses: [Course]` adds `Scene.InScope<"Course">` to the logic's requirement type, next to the services its effects need. This is Effect UI's `Component.Shared<Name>`: a tree removes it and a `Layer` never does. A scene's own needs are met by its unconditional children. Its children's needs are met by those and by the scene itself. A conditional child is not certain, so depending on it takes `Scene.optional`. Neither is a session, because its room may not have answered and a checkpoint it resumes from may be refused. An array is certain, because an empty collection still reads as an empty map. `Browser.run`, `Replay.run` and `Story` accept only a tree with no `InScope` left, and the error names the missing scene.

## 4. The six problems

**Composition.** `game/race/race.ts` selects `countdown`, `course`, `boats` and `scoreboard` in logic, with `&&` for the conditional one and `players.map` for the keyed ones. Its view places `HudView` and `PauseView`, which its logic has never heard of. `Menu` is reused by `title/title.ts` and `pause/pause.ts`, and `Settings` by the same two. Each instance has its own model and lifetime. Boats follow the roster because `children` receives `players`.

**Cross-scene dependencies.** `boat/boat.ts` reads its sibling `Course`, and `$.all(Boat)` in a boat is its rivals. `scoreboard/scoreboard.ts` hears every boat and sends `Course` a `Finish`. `course/course.ts` answers with `Won`, and `Race` ends. `hud/hud.ts` reads one of several boats with `h.get(Boat, h.key)`. `pause/pause.ts` sends `App` a `ToTitle` from three levels down. No parent relays any of it.

**Controls.** `boat/controls.ts` declares `Sail` with its default bindings, including a second keyboard seat. `press.boost` runs once per press, and `$.input.steer` is continuous. `settings/settings.ts` rebinds by sending `Input.Listen` to `Input.Bindings`, a scene like any other, and shows the result by reading it. A Layer, `Input.layerBindings`, saves bindings to Effect's `KeyValueStore`.

**Focus.** `Inventory` captures `[Ui, Sail.steer]` from its owner. `Countdown` captures `[Sail]` from everyone. `PauseMenu` and `Settings` capture `"all"` and stack. `System.pause` and `System.screenshot` are `global`, so they pass every modal, up to `Pause` and to the root. Input nobody captures reaches every scene that lists it, ancestors included.

**State ownership.** The lap banner is the model of `HudLogic` plus a timer. Cursors, the open settings screen and the pending rebind are models too. No view holds state, and the model a view receives is read-only.

**Scalability.** The longest list of scenes in the game is Race's four children. A new feature that watches boats is one module and one line where it is placed. `app/app.ts` provides services and lists no scene but its own two. A team tests one scene with `Story.scene` and stubs (`boatAlone` in `game/story.ts`).

## 5. The tick

### One simulation tick

Tick `T` is a pure function of the committed state `S(T-1)`, the roster of `T` and one frame per member. The nodes that run are the nodes of `S(T-1)`, and that set does not change during the tick.

1. **Admit.** Frames and messages of anyone who is not in the roster are ignored. A member without a frame is neutral.
2. **Route** input over `S(T-1)` (section 6). The result holds for the whole tick.
3. **Round 0.** Each scene handles, in this order:
   1. due timers, by the text of their key;
   2. player messages addressed to it, by slot, then in the order they were submitted;
   3. presses, by slot, then in the order of `input`;
   4. `step`.
4. **Rounds 1, 2, ...** Everything sent or emitted in round `k` is delivered in round `k + 1`. Each scene's inbox is sorted by the sender's position in the tree, then by the order in which the sender issued it. The rounds end when nothing is in flight. If anything is left after round 64, the tick fails.
5. **Commit.** Evaluate `children` from the root down with the settled models, the props and the roster of `T`. A child with the same contract, key and logic under the same parent keeps its node. Any other child is a new node: it runs `init` and first ticks at `T + 1`. Nodes that are no longer selected disappear with their timers.

**Tree order** is a parent first, then its children in the order `children` returns them, then the ones its view places.

**Failure.** `TickFailed` leaves `S(T-1)` committed and stops the session. Two scenes that never stop answering each other are a bug, and it fails on the same tick on every machine.

### What a handler sees

- `$.model` is the scene's own latest value, including what earlier handlers did in this tick.
- `$.get` and `$.all` show other scenes **as they were when the current round began**. In round 0 that is the last commit, for everyone alike. A handler of `LapCompleted` runs in a later round, so it sees the boat's new lap.
- No scene can tell which scene ran before it in a round. Visiting them in any order gives the same bytes, and the model checks exactly that.
- `init` has `props`, `key` and `random`, and no reads. Siblings are created together, so there is no order to rely on.
- `random` is a stream per node, seeded by the session's seed, the node's path and its mount serial. Adding a scene does not shift another scene's draws.
- `props` are live and re-evaluated on every commit. Only `init` treats them as initial values. To restart a scene, change its key.

### Delivery

- `send` reaches one node. If an optional scene or a member of a collection is absent, the message is dropped, and development builds log it.
- `emit` reaches every scene that lists the emitter's contract in `uses`, handles the event in `on`, and finds that emitter when it looks the contract up.
- A scene that is removed at the commit has received everything sent to it during the tick. Nothing is in flight between ticks, so no checkpoint holds a mailbox.
- `after(key, ticks, message)` waits at least one tick. Scheduling the same key again replaces the timer. A timer cancelled by an earlier handler of the same tick does not fire.

### Looking up a contract

Look at the reader's own children, then at the children of each ancestor, nearest first, and finally at the root itself. The first level that has the contract answers with every node of that contract on it. **The reader is never part of the answer.**

- From a scoreboard, `Boat` is the race's boats.
- From a boat, `Boat` is its rivals.
- From an inventory inside a boat, `Boat` is the whole fleet, and `$.get(Boat, id)` picks one.
- From a menu inside a menu, `Menu` is the outer one, unless it has a menu of its own.

A simulation scene stops at its session's root. A local scene continues through it to the local scenes above. Two children of one parent with the same contract need different keys. The types require a key in arrays, and two entries that clash are rejected at the commit.

### Example

Two boats finish on the same tick. The first check in `model/run.ts` asserts these deliveries:

```text
round 1  Race/Boat:a      -> Race/Scoreboard  Boat.LapCompleted
round 1  Race/Boat:b      -> Race/Scoreboard  Boat.LapCompleted
round 2  Race/Scoreboard  -> Race/Course      Finish
round 2  Race/Scoreboard  -> Race/Course      Finish
round 3  Race/Course      -> Race             Course.Won
```

The race is over in the commit of the tick in which the boats crossed the line, and the photo finish goes to the lowest slot.

### One host tick

Local scenes run the same five steps on their own machine, at the rate of the root. A host tick is:

1. Sample the devices through the bindings into one raw frame per seat.
2. Route the raw frames over the local tree. What is left, plus the player messages local scenes sent on the previous host tick, is each player's frame.
3. Advance every session: roll back and re-run if late frames arrived, then run one new tick.
4. Run the local scenes. Round 0 starts with the simulation events confirmed in step 3, then timers, then messages from views and results of effects, then presses, then `step`.
5. Commit the local tree. This also evaluates views for the local children they place.

Drawing happens between host ticks and cannot change a scene.

## 6. Input

### From devices to a frame

An action has one id, such as `sail.steer`, which names it in frames, recordings and saved bindings. Bindings map physical sources to actions per **seat**. A seat is a station on this machine, and a **player** is a member of a session's roster. The session maps one to the other. Outside a session a seat's player id is its number.

```ts
interface Frame {
  actions: Record<ActionId, number | { held: boolean; pressed: boolean }>  // absent means neutral
  groups: ActionId[][]                                                     // press groups, see below
  messages: PlayerMessage[]
}
```

The press is found when the device is sampled. A tap shorter than a tick is `{ held: false, pressed: true }`, so it is not lost. Several taps within one tick are one press. A `repeat` button is `pressed` again on its repeat ticks. `$.input.boost` is true on every tick the button was down for any part of.

An action is included if a simulation scene in the sender's current tree lists or captures it. The frame is the truth for every peer, so this filter cannot make peers disagree.

### Who receives an action

For one action of one player:

1. A `global` action reaches every scene that lists it. Capturing one does not compile.
2. Otherwise find the **captors**: live scenes whose `captures` covers the action. A scene owned by a player captures only that player's actions.
3. If there are several, the winner is found from the outside in:
   1. Take the captors that no other captor contains.
   2. Among those, **a captor without an owner beats a player-owned one. Then the most recently mounted wins. Then the later in tree order.**
   3. Keep only the captors inside that one's subtree and repeat from 1. The captor that wins with nothing left inside it wins the action.
4. With a winner, only the winner and its subtree receive the action. Everybody else reads `0` or `false` and gets no press. Without a winner, every scene that lists it receives it.

Step 3 uses the **mount serial**, the tick of the commit that created the node, which is part of the checkpoint. Tree order only separates captors of the same commit, and it puts a child in front of its parent. Declaration order decides nothing else: `Race` declares `countdown` first, and it still blocks the boats. The preference for an unowned captor is for late joiners: a race-wide dialog must also hold for a player whose inventory opened after it. It reaches outside the dialog's own subtree only, so a panel the dialog places for a player takes that player's actions back, while the dialog keeps every player it has no panel for. The descent follows the winner alone, so a captor inside a captor that lost receives nothing.

Routing uses the last commit. A scene that opens on tick `T` captures from `T + 1`. When a capture ends, held values return at once, and a press made meanwhile is not delivered later.

### Handling a press

- Every scene a press reaches handles it. A tutorial that listens for `boost` does not take it from the boat.
- **A scene handles at most one press of each action per tick.** When a scene hears several players, that is the press of the lowest slot.
- A scene that hears several players reads the strongest axis, the lowest slot on a tie, and a button as down if any of them holds it.

### Press groups

`Ui.confirm` and `Sail.boost` are both pad South in Harbor Rush. The inventory captures `ui.*` but not `boost`, so without more information one press would use an item and also boost the boat. Only the sampler knows that it was one button, so it records it: on the tick a physical button goes down, the actions it drives for that seat form a press group in the frame.

- If a captor receives an action of the group, the press belongs to that captor. "Receives" means that a scene in its subtree lists the action and hears this player. If several captors qualify, the winner is chosen as in step 3 above.
- Every action of the group that this captor does not capture is blocked, except global ones.
- The block lasts until the blocked action is released, so using the last item does not turn a held South into a held boost.
- If no captor receives an action of the group, nothing is blocked. With the inventory closed, South boosts.

The blocked actions are the only state routing keeps. They are in the checkpoint for the simulation, and in memory for the local pass.

### Two passes

```text
devices -> bindings -> [local captures] -> frame -> [simulation captures] -> scenes
                              |              |
                        local scenes    recorded, sent, predicted, replayed
```

Both passes use the same function. In the local pass the simulation is one more listener. If a local scene captures an action and the session is outside its subtree, the action is missing from the frame. That is how `Pause` silences this machine's boats, online or not, while remote boats sail on. `Countdown` and `Inventory` are resolved in the second pass, on every peer, so a modified client cannot steer during the countdown.

Other rules of the local pass:

- While `Input.Bindings` listens for a seat, that seat produces no actions. The next source of the matching kind becomes the binding.
- `captures: "all"` also makes views outside the captor's subtree inert, so a click there sends nothing.
- Keyboard input is read from the document and not from a focused element, so an HTML button cannot steal it. Text fields keep their keys.

## 7. Who a scene belongs to

**A player.** A scene keyed by `Player.Id` belongs to that player, and so does its subtree. It hears that player only, captures from that player only, and accepts player messages from nobody else.

**The seat that opened it.** This applies to local scenes that no player owns. The handler of a press or a click runs for one seat, and whatever it sends and emits still runs for that seat in later rounds. A new local scene belongs to the seat that last changed its parent's model on that tick. If no seat did, or if parent and child are mounted together, it belongs to whoever the parent belongs to. Such a scene still captures **every** seat's input, but only its own seat's input reaches its handlers. So when player 2 pauses, player 1's stick can neither steer nor move the menu's cursor, and only player 2 chooses.

**Nobody.** These scenes are shared: every simulation scene without a player key, the root, a local scene whose logic says `owner: "shared"`, and a local scene placed by the view of a shared simulation scene, because a session belongs to its roster. `Title` is `"shared"`: whoever quit the last race opened it, and everybody may use it. `Pause` is shared because Race's view places it, so any seat can press pause again.

This is why a modal does not fire twice:

| Two seats confirm | On the same tick | On consecutive ticks |
| --- | --- | --- |
| A modal one seat opened | Only the owner's press is heard | Only the owner's press is heard |
| A shared modal | One press per tick, lowest slot | The first closes it, since its event settles within the tick |

A local scene that sends a player message speaks for the player who owns it, or else for the seat it belongs to, or else for the seat its handler runs for, or else for the first seat.

## 8. Checkpoint, rollback, replay

### What is saved

| In the checkpoint | Local only |
| --- | --- |
| Tick, seed, root props, roster | Every local scene: `App`, `Title`, `Menu`, `Pause`, `Settings`, `Hud` |
| Per node, in tree order: path, mount serial, model, timers, random state | Bindings, which have their own store |
| Per player: actions blocked until release | Raw frames, local blocked actions, seats |

Everything else is derived: logic, props below the root, owners, captures, `shares` and scope. **Restoring** starts at the root and asks each saved model for its `children`, which finds the logic of every node again without a registry. If the paths differ it fails with `InvalidCheckpoint`. Nothing is in flight at a commit, so there is nothing else to save.

### How local scenes see a simulation that may be corrected

- Reads show the **predicted** state. It can change after a rollback, as a drawing does.
- `on` hears each **confirmed** event once, in tick order. In a local session that is the same host tick. Online it waits for confirmation, so the HUD never shows a banner for a lap that did not happen.
- A local child placed by a simulation's view is identified by path and key. Only the tree after a correction is evaluated, so a boat that vanished and returned within a rollback keeps its local children.

### Rollback, replay, headless, multiplayer

- **Rollback** restores the state before the first wrong tick and runs the same function over corrected frames. A frame that has not arrived is predicted by repeating held values, with every `pressed` cleared and without groups or messages. A prediction therefore never repeats a press.
- **Replay** needs the logic and the recording: seed, props, roster changes and frames. Frames are recorded after the local pass, so a replay has no pause menu, bindings or devices, and stays valid after a rebinding. It needs no services, because a simulation starts no effects.
- **Headless.** Servers run `RaceLogic` and never import a view. `Story.run(AppView)` evaluates views for the children they place and paints nothing, which is how `game/story.ts` opens a `Pause` that Race's logic does not know. `story.tap(seat, source)` presses a physical button, which is what exercises press groups and rebinding.
- **Roster.** It is part of each tick's input and has fixed slots, as today. A player who joins on `T` is a member during `T`, gets a boat in the commit of `T`, and that boat first ticks at `T + 1`. The boat of a player who leaves on `T` runs `T` with neutral input and is gone from the commit. If the player returns, the boat is a new node with a new mount serial. A disconnected member who keeps a slot stays in the roster with neutral input.
- **Authority.** Every peer drops a player message whose target belongs to another player, is gone, or does not list that message as a `Message.player`.
- **Offline pause.** A race keeps ticking behind the pause menu, as the brief asks. A game that wants to stop time sets `frozen` on `Session.local`. `Session.online` has no such option.

### Effects that follow a simulation fact

`$.run` does not exist in a simulation scene. If every peer started the effect, it would run several times. If one did, the others could not know the result. So a local scene hears the confirmed event, runs the effect and submits the result as a player message, which is an ordinary recorded input:

```ts
export const CrewLogic = Crew.logic({ // Scene.local, keyed by player
  uses: [Boat, Scene.optional(Countdown)],
  on: { Countdown: { Go: $ => $.run(Effect.map(Profile.use(profile => profile.boatName), name => new Loaded({ name }))) } },
  update: { Loaded: ($, { name }) => $.send(Boat, new Rename({ name }), $.key) }
})
```

An effect that belongs to the match and not to a player, such as submitting a score, stays a `Policy`. It runs on the authority for confirmed events, as it does today. When its result must reach the simulation, the policy returns a `Message.authority`. Only the session authority may submit one. It enters the next frame beside the player messages, so it is recorded and replayed like any other input, and replay never runs the policy.

## 9. Discarded transitions

`$.evolve({ boost: 45 })` without `return` compiles and does nothing, because types cannot see an unused value. Two checks cover it:

- **In development, the runtime** remembers the last transition a handler made from `$`. If the handler returns something else, the tick fails with `Boat.press.boost discarded a transition`. This catches a missing `return`, a returned `$` after a change, and `next.emit(...)` followed by `return next`.
- **A lint rule** reports a statement that is only a call chain starting at `$`. It covers what the runtime check cannot see: in `$.evolve(a); return $.evolve(b)` the last transition is the returned one, and `a` is lost. The stock `no-unused-expressions` rule is not enough, because it skips calls.

Create a transition in the branch that returns it. `const hit = $.evolve(...)` followed by `return dead ? $ : hit` fails the runtime check when `dead` is true.

## 10. What it deleted

| Before | Replaced by |
| --- | --- |
| `Scene.define` | `Scene.simulation` and `Scene.local`, so neither tier is the unmarked default |
| `children` on `define`, `onEmit`, relay messages | `children` on `logic`, `uses` and `on` |
| `Scene.Status` | Not selecting a child, `captures`, or `frozen` on a local session |
| `Match`, `Composition.Inputs`, `{ instance: number }`, the hidden `instanceInputs` symbol | Contract plus key |
| `extension` of `Presentation.host`, `h.local` | A local scene |
| `Ui.mount`, `Ui.overlay`, `Ui.custom` | `h.place` |
| `Input.layout`, `profile`, `pair`, `profiles`, `triggers` and `onPress` per placement | `Input.actions`, seats, `press` |
| `Input.rebind` plus view-local rebinding | `Input.Bindings` |
| `$.inputOf`, `$.players[n].input`, `RosterChanged` bookkeeping | A scene keyed by `Player.Id` |
| "Last active child" focus, bubbling by message tag, canvas focus plumbing | `captures` |
| Commands and subscriptions in simulation logic | `$.run` in local scenes, or a `Policy` |
| `Session.start` around a view, `join`, `cancelJoin`, `leave`, `Hosted` | `Session.local` and `Session.online` as children |

`Message`, `Event`, `Player.Id`, schemas, clocks, random streams, `Policy`, physical binding sources, renderers and interpolation keep their current roles. The prototype leaves out what does not change.

**Prepared data.** A commit is synchronous, so a simulation scene never waits for a loader. It receives prepared data through its props or through the start data of its `Session`, which the local parent loads before it selects the session. `withPrepared` keeps serving fixtures. Only a local scene may load its own data asynchronously. It is mounted at the first commit after its data is ready, which no peer has to agree on.

**The ECS world.** A world stays inside its scene, and its transaction covers one handler as it does today. `shares` projects the model and props only. A scene that wants others to see world data copies it into its model.

## 11. Alternatives rejected

- **Deliver messages on the next tick.** It needs no round limit, but each hop costs a tick, mail enters the checkpoint, and a modal stays alive while its choice is in the mail, so a second player can choose again.
- **Reads that always show the last commit.** A handler of `LapCompleted` would then read the old lap from the boat that just finished it.
- **Reads that show live values.** Results would depend on which scene ran first, and moving a line in `children` would change the game.
- **The last declared modal is in front.** A modal declared first and opened later would be unreachable, and a sibling declared after a captor would still get input.
- **The first handler consumes a press,** as in DOM bubbling. Adding a listener would silently take input from another feature.
- **Focus as state** (a focus stack or manager). It can disagree with the tree, and it must be saved and restored. Existence cannot be out of date.
- **`captures` as a function of the model.** It brings back a modal that is present but closed. `Pause` and `PauseMenu` are two small scenes instead.
- **Physical buttons in the frame.** Routing could then see shared buttons without press groups, but recordings would depend on bindings.
- **Simulation scenes placed by views.** Two peers would run different simulations, and a server would have to run views.
- **The tier inferred from where a scene is placed.** `Boat.logic({ uses: [Pause] })` could not be refused where it is written, and the same contract would change its timing with a line in another file.
- **Contracts provided by a `Layer`.** A Layer resolves by construction, not by position. It cannot express "my race's course" when there are two, and every feature would need an entry in a list.
- **Controls as services.** Reading `Helm` like a scene is uniform, but it brings one central list of binding layers.
- **A second call for dependencies** (`compose({ uses, children }).logic({ ... })`), which would put a scene's own children in scope without listing them. One word per child in `uses` is cheaper than a step per scene.
- **Predicted events for local scenes.** They would suit sounds, but every consumer would have to handle retraction.

## 12. Known limits

1. **`step` sees siblings as of the last commit.** A scene that needs a sibling's value from this tick must handle an event.
2. **A capturing panel must sit inside the dialog it should survive.** An unowned captor still beats player-owned captors outside its own subtree, so an inventory that opens beside a race-wide dialog hears nothing while the dialog is up. Only a panel within the dialog's subtree takes its player's actions back.
3. **Shared scenes drop simultaneous presses.** A ready check needs one scene per player, or one player's press is lost when two press on the same tick.
4. **One scene can still make two choices.** Its owner can press `confirm` and `back` on the same tick, or press `confirm` again if the modal stays open for a closing animation. Such a modal needs a flag in its model.
5. **Two actions of one press group that the same scene captures both arrive.** That is a conflict within one feature's bindings.
6. **Front is not what is painted on top.** A view can draw an older modal over a newer one. The host can warn in development.
7. **Two visible panels side by side have no focus primitive.** Their parent selects a small input scene inside the active one.
8. **The simulation cannot keep input from local scenes.** An open `Inventory` does not stop a local scene that lists `ui.confirm`. That scene can read `Scene.optional(Inventory)`.
9. **Confirmed events are late online,** by up to a round trip. A view that needs to react at once can use predicted state.
10. **Scope is checked by name in the types.** Two contracts with one name satisfy each other. The runtime compares identity and throws.
11. **Local scenes placed by a view are not certain.** The types cannot count on them, so another scene lists them as `Scene.optional`.
12. **Requirement errors are long.** The useful part, such as `OutOfScope<"Course">`, comes last.

## 13. Checks

### Types

```text
$ pnpm exec tsc -p design/rendering-api/tsconfig.json; echo "exit $?"
exit 0
```

The options include `strict`, `exactOptionalPropertyTypes` and `noUncheckedIndexedAccess`. `game/negative.ts` has 41 `@ts-expect-error` cases, and an unused one fails the build. I removed the directives and read the errors: each case fails for the reason in its comment. `game/story.ts` typechecks and cannot run, because the API is declarations only.

### Model

`model/kernel.ts` runs both tiers with one `tick`. `host.ts` adds sampling, the local pass, recording and a rollback peer. `model/checks.ts` holds the checks as data: a name and a `run` that takes a `KernelDriver`, the smallest kernel surface they need. `model/driver.ts` defines that interface and the driver over the model, and the production kernel implements it as the second driver in phase 2 of [PLAN.md](PLAN.md). `run.ts` prints the list under Node, and `test/scene-kernel.test.ts` runs the same list under vitest. The long race has 48 ticks and three players: one joins on 14, one leaves on 26 with an inventory open, and a shared button, timers and player messages are in use.

```text
$ node --experimental-strip-types design/rendering-api/model/run.ts
ok   a photo finish crosses four scenes in one tick, one round per hop, and the lowest slot wins
ok   an inbox is sorted by the sender's place in the tree, then by call order
ok   64 rounds settle, and a 65th fails the tick and leaves the last commit alone
ok   a listener that handles LapCompleted and reads the boat sees the new lap
ok   in round 0 every scene reads the last commit, whichever ran first
ok   scope: a boat sees its rivals and not itself, and what is inside it sees the whole fleet
ok   scope: own children come first, then the nearest ancestor's, so the innermost of a kind finds the one around it
ok   visiting scenes in reverse gives the same bytes on every tick and the same events
ok   declaring listeners and captors in another order changes no scene
ok   the countdown, declared first, blocks both boats until the commit that removes it
ok   an inventory takes its owner's steering and menu keys, and nothing else
ok   the modal opened last is in front, wherever it is declared
ok   two modals of one commit: the later in tree order is in front
ok   a race-wide modal beats the inventory of a player who joined after it opened
ok   a player's panel inside a race-wide dialog keeps that player's input inside the panel
ok   handling a press does not consume it: a sibling and an ancestor hear it too
ok   when a capture ends, held values return and a press made meanwhile does not
ok   a tap shorter than a tick is still a press
ok   a held button is pressed once, and a prediction repeats the hold and not the press
ok   confirm and boost on one button: the open inventory confirms and the boat does not boost
ok   without a captor the same button boosts
ok   the press stays with the captor until release, although the captor is gone
ok   a local captor keeps the whole group out of the frame
ok   a global action passes every capture and every group
ok   an owned modal: two seats confirm on the same tick, and one choice fires
ok   an owned modal: two seats confirm on consecutive ticks, and only the owner's choice fires
ok   an owned modal hears only the seat that opened it, and still takes every seat's input
ok   a shared modal takes one press per tick, from the lowest slot
ok   `owner: "shared"` lets another seat choose, and still fires one choice
ok   a scene opened by a chain of events belongs to the seat whose press started it
ok   a race that one seat started can be paused by another, and the title one seat returned to serves everybody
ok   a player who joins mid-race gets a boat at that commit, and it sails from the next tick
ok   a player who leaves takes the boat, the open inventory inside it and the timers along
ok   a player who returns gets a new boat, and frames of non-members are ignored
ok   a timer fires on its tick, and scheduling its key again moves it
ok   round 0 runs timers in key order, then messages, presses and step, and a timer can cancel a later one
ok   a player message reaches a scene of its sender, and is dropped by a scene another player owns
ok   a message no player may submit, and one to a scene that is gone, are dropped
ok   a handler that drops a transition fails with its name
ok   another scene's draws do not shift this scene's random stream
ok   replaying the inputs from the start gives the same checkpoint
ok   replaying from the serialized checkpoint of any tick does too
ok   a checkpoint whose tree does not follow from its models is rejected
ok   a pause menu empties this machine's frames, and its confirm button does not boost
ok   the recording replays the race without the pause menu
ok   a HUD hears the laps of its own player, once each
ok   rollback with 1 ticks of input delay converges, and each event is confirmed once
ok   rollback with 4 ticks of input delay converges, and each event is confirmed once
ok   rollback with 9 ticks of input delay converges, and each event is confirmed once
```

The same list runs in `pnpm test`:

```text
$ pnpm exec vitest run --project unit test/scene-kernel.test.ts
 Test Files  1 passed (1)
      Tests  49 passed (49)
```

The model leaves out `repeat`, `shares`, views, `Input.Bindings`, effects, reads across the session boundary, and the filter that keeps unlisted actions out of a frame.

### Sabotage

`model/sabotage.ts` breaks one rule at a time in a temporary copy and expects a named check to fail. All 50 are caught, and every check is broken by at least one of them. The first run missed two, which showed that two checks were too weak. Both were strengthened.

| Check that fails | Rules broken, one at a time |
| --- | --- |
| a photo finish crosses four scenes in one tick, one round per hop, and the lowest slot wins | nothing sent is delivered within the tick |
| an inbox is sorted by the sender's place in the tree, then by call order | inboxes are not sorted |
| 64 rounds settle, and a 65th fails the tick and leaves the last commit alone | no round limit; a round limit of 63 |
| a listener that handles LapCompleted and reads the boat sees the new lap | reads stay at the last commit in later rounds |
| in round 0 every scene reads the last commit, whichever ran first | reads see live models |
| scope: a boat sees its rivals and not itself, and what is inside it sees the whole fleet | a lookup may answer the reader itself |
| scope: own children come first, then the nearest ancestor's, so the innermost of a kind finds the one around it | a lookup skips the reader's children |
| the countdown, declared first, blocks both boats until the commit that removes it | a capture blocks only what is declared before it |
| an inventory takes its owner's steering and menu keys, and nothing else | a player hears everybody's input |
| the modal opened last is in front, wherever it is declared | tree order decides instead of recency |
| two modals of one commit: the later in tree order is in front | the earlier in tree order wins a tie |
| a race-wide modal beats the inventory of a player who joined after it opened | unowned does not beat player-owned |
| a player's panel inside a race-wide dialog keeps that player's input inside the panel | an unowned captor beats player-owned captors inside its subtree too |
| handling a press does not consume it: a sibling and an ancestor hear it too | handling a press consumes it |
| a tap shorter than a tick is still a press | sampling misses short taps |
| a held button is pressed once, and a prediction repeats the hold and not the press | a press is any tick a button is held; a prediction repeats the press |
| confirm and boost on one button: the open inventory confirms and the boat does not boost | no press groups |
| the press stays with the captor until release, although the captor is gone | a group is blocked for one tick only |
| a local captor keeps the whole group out of the frame | the local pass does not filter groups |
| a global action passes every capture and every group | global actions can be captured; a group blocks global actions |
| an owned modal: two seats confirm on the same tick, and one choice fires | only the captor hears, not its subtree; every seat operates every modal, and every press counts |
| an owned modal: two seats confirm on consecutive ticks, and only the owner's choice fires | every seat operates an owned modal |
| an owned modal hears only the seat that opened it, and still takes every seat's input | an owned modal takes only its owner's input |
| a shared modal takes one press per tick, from the lowest slot | a shared modal handles every press |
| `owner: "shared"` lets another seat choose, and still fires one choice | `owner: "shared"` is ignored |
| a scene opened by a chain of events belongs to the seat whose press started it | events do not carry the seat that caused them |
| a race that one seat started can be paused by another, and the title one seat returned to serves everybody | a session belongs to the seat that started it |
| a player who joins mid-race gets a boat at that commit, and it sails from the next tick | a commit uses the old roster |
| a player who leaves takes the boat, the open inventory inside it and the timers along | a player who leaves keeps the boat |
| a player who returns gets a new boat, and frames of non-members are ignored | the frames of non-members count |
| a timer fires on its tick, and scheduling its key again moves it | timers fire a tick late; scheduling a key again adds a timer |
| round 0 runs timers in key order, then messages, presses and step, and a timer can cancel a later one | timers run in scheduling order; a cancelled timer still fires |
| a player message reaches a scene of its sender, and is dropped by a scene another player owns | any player may message any scene |
| a message no player may submit, and one to a scene that is gone, are dropped | any message may be submitted |
| a handler that drops a transition fails with its name | no check for discarded transitions |
| another scene's draws do not shift this scene's random stream | random streams depend on the scenes mounted before |
| replaying the inputs from the start gives the same checkpoint | mount serials live outside the checkpoint |
| replaying from the serialized checkpoint of any tick does too | held buttons blocked by a group are not saved |
| a checkpoint whose tree does not follow from its models is rejected | a checkpoint is trusted without looking at its tree |
| a pause menu empties this machine's frames, and its confirm button does not boost | no local pass |
| the recording replays the race without the pause menu | the recording is taken before local routing |
| a HUD hears the laps of its own player, once each | a HUD hears every player's laps |
| rollback with 4 ticks of input delay converges, and each event is confirmed once | late frames do not correct the past |
| rollback with 9 ticks of input delay converges, and each event is confirmed once | local scenes hear predicted events |

## 14. Origins

Three candidates answered the brief independently. [JUDGE.md](JUDGE.md) compares them and [SYNTHESIS.md](SYNTHESIS.md) records the decisions.

- **[Candidate A](candidates/a/DESIGN.md), the base:** contracts as keys, `uses` on the logic, `InScope` requirements, `shares`, the two constructors for the tiers, one `logic()` call, actions with default bindings beside the feature, `Input.Bindings` as a scene, sessions as children, `h.children` and `h.place`, and most of the game.
- **[Candidate B](candidates/b/DESIGN.md):** same-tick rounds with sorted inboxes and the limit of 64, reads as of the round's start, captures that block everything outside a subtree, the most recent captor in front, the ban on capturing a global action, no effects in simulation scenes, and the scope lookup.
- **[Candidate C](candidates/c/DESIGN.md):** presses that handling does not consume, `{ held, pressed }` in frames, the check that reorders siblings, and the error for placing a child that logic already selects.
- **The judge:** unowned captors before player-owned ones, the model's roster, timer and player message checks, and the name `Scene.simulation`.
- **The synthesis:** press groups, scenes that belong to the seat that opened them, one press per action per tick, and the check for discarded transitions.
- **Found while building this version:** a press group blocks until release, and that block is in the checkpoint. A scene does not satisfy its own requirement, since the lookup skips the reader. `Story.scene` accepts more than one stub, which A's types refused. The discard check needs the lint rule for the case in section 9.

## 15. Open questions for the implementation

- Should `uses` include a scene's own children implicitly, if a later TypeScript version infers `children` into `on` within one call?
- Should declaring and addressing an instance be spelled `Logic.of(key, props)` and `Contract.at(key)`?
- Should `shares` be limited to data, so that an inspector can serialize it?
