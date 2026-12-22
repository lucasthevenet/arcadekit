# Candidate B: scenes as services

## The model

A scene contract is a Context service whose value is the state the scene shares. Another feature imports the contract, lists it in `uses`, and can then read it, react to its events and send it messages. The requirement stays in the type until an ancestor scene, a sibling or a `Layer` provides it. Controls are services too, so `$.read(Helm).steer` and `on: { Helm: { boost } }` work exactly like reading a scene and reacting to its events. Every scene belongs to one of two realms: `Simulation` scenes tick deterministically and form the checkpoint, and `Local` scenes live on one machine. Input passes through the same focus rule twice, first over the local scenes and then over the simulation. The result of the first pass is the frame that gets recorded, sent and replayed.

## A feature, top to bottom

From `game/scoreboard/Scoreboard.ts`. It is a sibling of the boats and of the course, and `Race` knows nothing about what flows between them.

```ts
export class Scoreboard extends Scene.Simulation<Scoreboard>()("Scoreboard", {
  model: { standings: Schema.Array(Standing) }
}) {}

export const ScoreboardLive = Scoreboard.compose({
  uses: [Scene.many(Boat), Course]
}).logic({
  init: () => ({ standings: [] }),
  on: {
    Boat: {
      LapCompleted: ($, { lap }) => {
        // ...compute standings; $.from is the Player.Id of the boat that emitted
        return lap === $.read(Course).laps ? next.send(Course, new Finish({ player: $.from })) : next
      }
    }
  }
})
```

The steps are always contract, `compose`, `logic`, view:

| Step | Answers | May be skipped |
|---|---|---|
| contract | What is serialized, and which part is public? | no |
| `compose` | What does it use, contain and capture? | when the scene is self-contained |
| `logic` | What does it do? | no |
| `Browser.view` | What does it look like? | for headless scenes |

## Primitives

Shapes are shortened. `api/` has the full types.

```ts
// Contract
Scene.Simulation<Self>()(name, { key?, props?, model?, shares?, messages?, receives?, events? })
Scene.Local<Self>()(name, { ...same })

// Implementation
Contract.compose({ uses?, children?, captures? }).logic({ init, on?, update, step? })
Contract.logic({ init, update, step? })

// Placement, inside `children`
Scene.child(logic, { props?, restart?, owner? })
Scene.each(logic, { keys, props?, owner? })
Scene.simulate(simulationLogic, { props?, driver, restart? })   // only below a local scene
Driver.local({ seats, paused?, seed? }) | Driver.rollback({ room, seats, maxPrediction? })

// Wrappers for `uses`
Scene.many(Boat)             // all instances of a keyed scene, or the controls of every player
Scene.optional(Countdown)    // may be absent

// Controls
Controls.Service<Self>()(name, { steer: Controls.axis(), boost: Controls.trigger(), ... })
Helm.layer([profileForSeat0, profileForSeat1])
Controls.Bindings            // service: nextButton, rebind, reset

// Views, hosts and tests
Browser.view(logic, (h, model) => ...)   // adds h.read, h.place, h.mount, h.viewers
Browser.run(screen, { target, seats })
Story.open(logic, { seats }), Story.replay(simulationLogic, recording)
```

`$` in a handler has `key`, `props`, `model`, `roster`, `tick`, `dt`, `random` and `read`. It returns a chain of `set`, `evolve`, `emit`, `send`, `after` and `cancel`. `run` exists only in local scenes. `$.from` exists only where a sender does.

`model` and `shares`, and `messages` and `receives`, work like Effect UI's `shares` and `receives`: the second names the public part of the first. `shares` is a list of field names, so there is no projection function to write and no second schema.

## The six problems

### 1. Composition

- Logic declares children as a function of its own state. `cond && Scene.child(...)` is a conditional child: `countdown` in `game/race/Race.ts`, `inventory` in `game/boat/BoatLive.ts`.
- `Scene.each` places one instance per key: `boats` in `Race.ts`.
- Views declare children with `h.mount`: the HUD in `game/race/RaceView.ts`. Only `Local` scenes can be mounted. A headless run has no views, so a view must not be able to create simulation state (negative case 16).
- `h.place` shows a child the logic selected. Placing is only drawing: `RaceView.ts` places each boat once per pane, and there is still one boat.
- `Scene.simulate` keeps the running simulation when only driver options change, such as `paused`. Another kind of driver or another `restart` starts a new one.
- `Menu` and `Settings` are reused by `Title` and `Pause` without either knowing the other.

### 2. Cross-scene dependencies

`uses` brings a scene into scope for `read`, `on` and `send`. A parent's own children are in scope without being listed, with the cardinality they were placed with: `each` gives a map, a conditional child may be undefined.

| In the game | Code |
|---|---|
| Boat reads the course | `$.read(Course)` in `BoatLive.ts` |
| Scoreboard hears every boat | `on: { Boat: { LapCompleted } }` in `Scoreboard.ts` |
| Scoreboard messages the course | `.send(Course, new Finish(...))` in `Scoreboard.ts` |
| Inventory messages the boat it is in | `.send(Boat, new UseItem(...))` in `Inventory.ts` |
| HUD reads one of several boats | `h.read(Boat).get(h.key)` in `Hud.ts` |
| Message to one of several instances | `$.send(Boat, playerId, message)` |

**What `uses` resolves to.** Start at the reader. Look at its children, then at each ancestor and that ancestor's children, nearest first. The first match wins. `Inventory` therefore gets the boat that contains it, and `Scoreboard` gets the race's collection.

**How the type is discharged.** `Requires = (needs of uses − provided by children) ∪ (needs of children − provided by children or self)`. Unconditional children provide `Course`, `each` provides `Many<Boat>`, and a conditional child provides nothing. A scene that needs `Course` unconditionally cannot sit beside a conditional one (negative case 12).

### 3. Controls and bindings

- A controls contract names actions: `trigger`, `hold`, `axis` or `vector`. Scenes never mention a physical key.
- A trigger is an event, not a value. `$.read(Helm).boost` does not exist (negative case 22), so no scene re-derives press edges.
- `Helm.layer([...])` binds each seat. Every feature exports its own layer. `Browser.run` keeps `Helm` in its `R` until that layer is provided, so an unbound control does not compile.
- `owner` on a placement says whose controls a subtree reads. A scene that uses `Helm` cannot be placed without one (negative case 13).
- `Settings.ts` is the whole rebinding screen: `nextButton(seat)`, then `rebind(seat, action, button)`. The service saves through `KeyValueStore` and swallows the press.

### 4. Focus and propagation

A scene that captures nothing only listens, and an action reaches every listener. `captures` keeps actions inside a scene's own subtree. That is the whole vocabulary:

| Scene | `captures` | Effect |
|---|---|---|
| Inventory | `[Ui, Helm.steer]` | Only its owner's. `Helm.throttle` still reaches the boat. |
| Countdown | `[Helm]` | Every player's helm, for as long as it exists. |
| Pause, Settings | `"all"` | Modal. |

An action nobody captures reaches ancestors with no bubbling code. A `global: true` trigger cannot be captured, so `System.screenshot` and `System.pause` always reach `Game` (negative case 23).

### 5. State ownership

- The HUD banner is `Hud`'s model, cleared by a timer. Menu cursors, the open settings screen and the listening state are models of local scenes.
- A view is a function of the model and shared state. It has no `set`, and models are readonly (negative case 18). It can only send messages.
- Effects such as screenshots, storage and loading run from local scenes. A simulation step has no `run` (negative case 9).

### 6. Scalability

- A feature imports contracts of its neighbours and logic of its own children. `Boat.ts` is a contract on its own because `Inventory`, `Scoreboard` and `Hud` need it. A contract nobody else imports stays in one file with its logic.
- `uses` belongs to the implementation, so contract modules never import each other to declare a dependency.
- Adding `Inventory` touched `Boat` only. `Race`, `Game` and `main.ts` do not mention it.
- `main.ts` merges layers for controls and platform services. It lists no scenes.

## Tick semantics

One algorithm runs both realms. `S(t)` is the committed state after tick `t`. `model/kernel.ts` implements it in about 190 lines, without timers, random streams or player messages.

**A simulation tick** takes `S(t-1)`, the roster and one frame per player:

1. **Roster.** Apply membership changes carried by the tick.
2. **Focus.** Resolve every (player, action) pair against `S(t-1)`. Focus does not change again during the tick, so a scene that opens on this tick starts capturing on the next one.
3. **Round 0.** Each scene handles, in this order: due timers by due tick and key, triggers by player slot and declaration order, admitted player messages by player slot and submission order, then `step`.
4. **Rounds 1 to n.** Everything sent or emitted in round `k` is delivered in round `k + 1`. A recipient's inbox is sorted by the sender's position in the tree and then by the order the sender issued it. Tree position is depth first, parents before children, children in declaration order. Rounds continue until nothing is in flight.
5. **Children.** Evaluate `children` from the settled models, top down. Unselected instances stop. New instances run `init`, and their own children are evaluated in the same pass.
6. **Commit** `S(t)`, the events and the receipts.

**Reads.** `$.model` is live within a scene's turn. `$.read(Other)` sees the other scene as it was when the current round began. In `step` that is the end of the previous tick, for every scene alike. No scene can observe how far another one got in the same round, so visiting scenes in any order gives the same result. The runnable model checks this by running the log in reverse order.

**Delivery.**

- `send` reaches one instance. If it is absent the message is dropped and the frame carries an `Undelivered` receipt.
- `emit` reaches every scene whose `on` names the event and whose `uses` or children resolve to the emitter. The set is evaluated once, against the tree at the start of the tick.
- An instance removed in step 5 has received everything sent to it during the tick.
- More than 64 rounds fails the tick with `TickFailed`, and `S(t-1)` stays committed. Two scenes that keep answering each other are a bug, and it fails identically on every machine.

**Init** cannot read other scenes, so there is no initialization order to get wrong. It gets `props`, `key`, `roster` and `random`.

**Random.** Each instance draws from a stream derived from the seed, its path and its mount serial. Adding a scene does not disturb the numbers another scene draws.

Example from the runnable model, where both boats finish on the same tick:

```text
round 1  Race/Boat:a -> Race/Scoreboard  {"tag":"LapCompleted","lap":1}
round 1  Race/Boat:b -> Race/Scoreboard  {"tag":"LapCompleted","lap":1}
round 2  Race/Scoreboard -> Race/Course  {"tag":"Finish","player":"a"}
round 2  Race/Scoreboard -> Race/Course  {"tag":"Finish","player":"b"}
```

## Input routing

**Rule.** For one action of one player:

1. Candidates are the live scenes whose `captures` includes the action and whose owner is that player or nobody.
2. The frontmost candidate wins. To find it, walk the tree with parents before children and siblings from oldest to newest. The last candidate on the walk is the frontmost. A child is in front of its parent, and whatever opened last is in front of what was already there.
3. With a winner, only listeners in the winner's subtree receive the action. Without one, every listener does. A listener is a scene that uses the controls and whose owner is that player or nobody.
4. A blocked trigger does not fire. A blocked hold reads `false`, and a blocked axis or vector reads zero. When a capture ends, continuous actions resume at their physical value. A trigger pressed while blocked is not delivered later.
5. Global triggers skip steps 1 to 3 and reach every listener.

Declaration order never decides who is modal. The mount serial in step 2 is part of the checkpoint.

**Two passes.**

```text
devices -> bindings -> [local focus] -> frame -> [simulation focus] -> scenes
                            |             |
                       local scenes   recorded, sent, predicted, replayed
```

- **Local pass.** It runs over the local tree, with the simulation root as one node in it. If a local scene captures an action and the simulation is outside its subtree, the action is neutral in the frame. This is how `Pause` silences this machine's boats, online or not.
- **Simulation pass.** It runs inside the tick, from the frame and `S(t-1)`. `Inventory` and `Countdown` are resolved here, so every peer gets the same answer.
- **Between them.** Local captures are in front of simulation captures. A local scene does not receive an action that the simulation currently captures.

**The frame** of a player holds a press count per trigger and one quantized value per continuous action, for the controls used by simulation scenes in the sender's current state. Missing controls decode as neutral. `System` is used only by `Game`, so it never leaves the machine.

**Messages from people.** A view of a simulation scene, or a local scene using one, can only send `Message.player` messages. They are appended to the next frame of the local owner of that scene, or of the first local seat if the scene has no owner. The simulation rejects a player message whose target is owned by someone else.

## A local tick

Local scenes tick on the machine's own clock at the same rate. One turn of the loop:

1. Sample devices and apply bindings. A pending `nextButton` takes its press here.
2. Run the local focus pass.
3. Run the rounds above for local scenes. Round 0 starts with results of finished effects, then confirmed simulation events, then timers, triggers, view messages and `step`.
4. Re-evaluate local children, including the driver options.
5. Hand each driver this tick's frame. `Driver.local` advances one tick unless `paused`. `Driver.rollback` sends the frame, predicts one tick and applies corrections.
6. Render the local state and the latest simulation state.

Local scenes read the **predicted** simulation state and receive **confirmed** events, each exactly once and in tick order. A rolled back lap can therefore never flash a banner. Offline, a tick is confirmed as soon as it commits, so its events arrive on the next local tick.

Local scenes mounted by a view are nodes under the scene whose view mounted them. Their identity is the placement of that view, the contract and the key.

## What is in the checkpoint

| In the checkpoint | Local only |
|---|---|
| Models, props, keys and owners of `Simulation` scenes | All `Local` scenes: `Game`, `Title`, `Menu`, `Pause`, `Settings`, `Hud` |
| Mount serials, timers, random streams | Local focus, device state, seats |
| Tick, seed, roster | Bindings and their saved overrides |
| | View tree, renderer resources, running effects |

The types enforce the line in one direction. A simulation cannot use, place or message a local scene, or use an Effect service (negative cases 8, 9 and 10). A local scene can read a simulation, and can only affect it through a frame.

- **Restore** starts at the root and asks each committed model for its `children`. That finds the logic for every saved node again, so there is no scene registry. This works because `S(t)` is always settled.
- **Rollback** restores the checkpoint of the last confirmed tick and runs the corrected frames. Local state stays where it is.
- **Replay** needs the root props, seed, roster changes and frames. It needs neither local scenes nor bindings, and a recording stays valid after a rebinding.
- **Pause.** `paused` is an option of `Driver.local` only, because only that driver owns its clock. `Driver.rollback({ paused })` does not compile (negative case 24). `Game.ts` opens the same `Pause` scene in both modes.
- **Server authority.** `Scene.Simulation` logic runs without a local tree. `Session`, `Multiplayer`, `Policy`, ECS `world` and renderers keep their roles and take simulation logic as their input.
- **Headless.** `Story.open(GameLive)` runs the real tree and presses actions, not keys. `game/story.ts` covers the brief's scenario online, where pausing must not stop the match. `hudAlone` runs one feature with its neighbour stubbed by `Layer.succeed(Scene.many(Boat), new Map(...))`.

## What this deletes

| Today | Replaced by |
|---|---|
| `onEmit` and relay messages | `on`, from any scene in scope |
| `Scene.define({ children })` returning `Scene.child` bindings with `status` | `children` in `compose` |
| `Scene.Status` | Not selecting the child, `captures`, or `Driver.local({ paused })` |
| `scene.spec.input`, `$.input`, `$.inputOf` | `$.read(Helm)` and `Scene.many(Helm)` |
| `profiles`, `triggers` and `onPress` on views and placements | `Helm.layer` and `on` |
| Screen `extension` | `Local` scenes |
| `Ui.overlay`, `Ui.mount`, `Ui.custom` | `h.mount` of a `Local` scene |
| `(scene, { instance: number })` addressing | Contract and key |
| `Child.join`, `cancelJoin`, `leave` | `Scene.simulate` with a driver |
| Commands and `subscriptions` in simulation logic | `run` in local scenes, and `Policy` on confirmed events |
| `prepared` data and `withPreparation` | A local scene loads, then passes props to `Scene.simulate` |

## Where this departs from the starting hypothesis

- **`uses` is in `compose`, not in the contract.** With dependencies in the contract, two features that talk to each other create a cycle between contract modules, and TypeScript rejects the classes as self-referential. It is also the wrong owner: `Layer` carries requirements, `Context.Service` does not.
- **There is no separate port.** The contract is the port. A second declaration would repeat the name, events and messages.
- **No mailbox phase.** A single mailbox at the end of a tick makes a chain of three scenes take three ticks. Rounds settle it in one and keep a defined order.

## Alternatives rejected

- **Providing child implementations with `Layer`,** as `Feature.Service` does. Every scene then needs an entry in some layer list, which is the wiring file we want to avoid. It would also let configuration outside the checkpoint change the simulation. A parent imports its children's logic instead. Layers still provide controls, services and test stubs.
- **`children`, `uses` and `on` in a single object.** It reads slightly better, and we tried it. TypeScript does not use the inferred result of `children` when it types nested `on` handlers, so `$` became `any`. `compose` first and `logic` second infers without annotations.
- **Reads that see the latest value.** Results then depend on scene order, and reordering `children` changes the game.
- **Consuming input by handling it,** as DOM events do. Adding a listener would silently take input from another feature. Capturing is explicit here.
- **Focus derived from declaration order.** That is today's rule, and `EVIDENCE.md` shows what it costs.
- **One realm with a `replicated: false` flag.** A flag cannot stop a simulation scene from reading a local one. The realm is in the type.
- **Recording raw device input.** Replays would depend on bindings and on local menus.
- **Predicted events for local scenes.** Useful for sounds, but each consumer would have to handle retraction. Views can already derive immediate feedback from predicted state.

## Known weak points

1. **One physical button can mean two actions.** If `Ui.confirm` and `Helm.boost` share a button, an open inventory captures one and the boat still gets the other, because the simulation does not know about buttons. Harbor Rush avoids the overlap in its bindings. A development host should warn when one press has two listeners, but the types cannot catch it.
2. **Types name contracts, not instances.** Two unconditional children with the same contract under one parent compile, and `read` would be ambiguous. This has to be a runtime error. `optional` also adds no requirement, so a scene that is never placed goes unnoticed.
3. **Confirmed events lag online.** A HUD banner appears one network round trip after the lap while the speed next to it is predicted.
4. **Type errors about requirements are long.** The useful part, such as `Property 'missing' is missing in type ... required in type '{ readonly missing: Course; }'`, comes last.
5. **Simulations lose commands.** A scene that runs effects during the simulation today must be split into a simulation and a local scene or policy.

## Verification

```text
$ pnpm exec tsc -p design/rendering-api/candidates/b/tsconfig.json; echo "exit $?"
exit 0
```

`game/negative.ts` has 25 `@ts-expect-error` cases. The errors behind them were read one by one with the directives removed.

```text
$ node --experimental-strip-types design/rendering-api/candidates/b/model/run.ts
== who hears an action
countdown  a Helm.throttle -> ["Race/Countdown"]
front to back -> Race/Boat:b, Race/Boat:a/Inventory, Race/Boat:a, Race/Scoreboard, Race/Course, Race
inventory  a Helm.steer -> ["Race/Boat:a/Inventory"]
inventory  b Helm.steer -> ["Race","Race/Course","Race/Scoreboard","Race/Boat:b"]
inventory  a Ui.confirm -> ["Race/Boat:a/Inventory"]
ok   a's inventory takes a's steer only
== messages on the final tick
round 1  Race/Boat:a -> Race/Scoreboard  {"tag":"LapCompleted","lap":1}
round 1  Race/Boat:b -> Race/Scoreboard  {"tag":"LapCompleted","lap":1}
round 2  Race/Scoreboard -> Race/Course  {"tag":"Finish","player":"a"}
round 2  Race/Scoreboard -> Race/Course  {"tag":"Finish","player":"b"}
a {"x":9,"turned":1,"fuel":1,"open":false,"lapped":true}
b {"x":9,"turned":3,"fuel":0,"open":false,"lapped":true}
Course {"laps":1,"finished":["a","b"]}
== determinism
ok   visiting scenes in reverse changes nothing
ok   replay from the start
ok   replay from a serialized checkpoint while the inventory is open
predicted a {"x":4,"turned":0,"fuel":0,"open":false,"lapped":false}
ok   the prediction was wrong
ok   restoring tick 2 and replaying corrected frames converges
== local focus, before a frame exists
playing  Helm.throttle -> ["Game","Game/Race"]
paused   Helm.throttle -> ["Game/Pause/Settings"]
ok   the frame of a paused machine is neutral
```

The API is declarations only. Nothing here has run except `model/`.
