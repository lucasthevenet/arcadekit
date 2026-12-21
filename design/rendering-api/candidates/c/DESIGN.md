# Candidate C: a scene contract is an address

## The model

A scene contract (`Scene.define`) is already a typed, importable value that every feature can name, so it becomes the address of the scene. Logic lists the contracts it `uses`, and can then read them, send to them and listen to them, wherever they sit in the surrounding tree. The tree stops carrying data. It answers three questions: who is alive (`children`), who can be named (scope), and who gets input (`captures`). A contract marked `local: true` holds presentation state. Everything else is simulation, and a simulation can neither name nor contain a local scene, so the checkpoint boundary is written on the contract and checked by the compiler.

The premise this replaces is the one in EVIDENCE.md's History: a tree whose only edges are props down and mapped events up. Every relay, wrapper message, numeric instance id and closure variable in that file is a fact travelling along an edge the tree did not have.

## Four ideas

| Idea | Where it is written | Problems it removes |
| --- | --- | --- |
| **The contract is the address.** `uses` on a logic, `at(key)` for one instance | `.logic({ uses: [Course, Boat] })` | 1, 2, 6 |
| **`local: true`** marks presentation state, and views may declare local scenes | `Scene.define({ local: true })`, `HudView.of(seat)` | 1, 5 |
| **`captures`** says which controls a live scene withholds from the rest of the tree | `.logic({ captures: [Ui, Drive.steer] })` | 4 |
| **`Input.controls`** declares a named control once, with its default sources | `Input.controls("Drive", { steer: Input.axis([...]) })` | 3 |

These ideas need a few words around them. Here is the full vocabulary, since "four ideas" should not hide the count.

```ts
// Contract: what others may know. A leaf module, so contracts never import each other in a cycle.
Scene.define({ name, local?, key?, props?, model?, messages?, events?, input?, clock? }): Contract<D>
Contract.at(key)      // one instance: Boat.at(player)
Contract.optional     // in `uses`: may be absent, so reads are `Model | undefined`

// Logic: how it behaves
Contract.logic({ uses?, init?, children?, captures?, press?, update?, on?, step?, subscriptions?, invariants? }): Logic
Logic.of(key?, props?, { hold?, session? })   // declare an instance, in `children`

// The turn `$` adds three verbs to today's set, evolve, emit, run
$.read(scene)            // Course → Model.  Boat.at(p) → Model | undefined.  Boat → ReadonlyMap<Player.Id, Model>
$.send(scene, message)   // Course → it.     Boat.at(p) → that one.           Boat → every boat
$.input.steer            // typed by the contract's `input`

// Views
h.read(scene)            // the same verb, over the same `uses`
h.place(BoatView)        // every boat.  BoatView.at(p) → one.  Only what the logic declared.
h.place(HudView.of(p))   // start a local scene that lives while this view returns it

// Input
Input.controls(name, { axis | vector | button })
Input.seat(1, source)    // a keyboard source for another local seat
Input.Bindings           // a built-in local scene: send Rebind or Reset, read overrides, hear Rebound
Input.label(bindings, control, player)
```

`of` declares, `at` addresses. The bare name means "it" for a single scene and "all of them" for a keyed one, in `read`, `send` and `place` alike.

A whole feature reads top to bottom, with no annotation and no wiring (`game/scoreboard/scoreboard.ts`):

```ts
export const ScoreboardLogic = Scoreboard.logic({
  uses: [Boat, Course],
  init: $ => $.players.map(player => ({ player, lap: 0, tick: 0 })),
  on: {
    Boat: {
      LapCompleted: ($, { lap }, player) => {
        const ranked = $.set(...)
        return lap === $.read(Course).laps ? ranked.send(Course, new Finish({ player })) : ranked
      }
    }
  }
})
```

## The six problems

**1. Composition.** `children` returns a list of `Logic.of(...)`, with `&&` for conditions and `map` for groups (`race/logic.ts:12-17`). An instance is identified by contract and key, and lives while the list names it. Props are live: a kept child sees the parent's new props on the next tick (`boat/logic.ts:10` passes `items` to `Inventory`). Views place what logic declared, and declare local scenes with `of` (`race/view.ts:19,22`). A scene can have several screens (`BoatView` and `BoatPanel` in `boat/view.ts`), and can be drawn in every split-screen viewport, because a placement never carries input.

**2. Dependencies.** `BoatLogic` reads `Course` without props (`boat/logic.ts:6,26`). `Scoreboard` hears every `Boat` and sends `Finish` to `Course` (`scoreboard.ts:12-20`). `PauseMenu` sends `Leave` to `Game`, three levels up and on the far side of a simulation (`pause/pause.ts:36`). None of their parents take part.

**3. Controls.** `Drive` belongs to the boat, `Ui` to the menus, `System.pause` to pause, `Shell.screenshot` to the app. Each has one stable id, used on the wire, in recordings and in storage. `press: { boost }` fires once per press. `$.input.steer` is continuous. Rebinding is `$.send(Input.Bindings, new Input.Rebind({ control, player }))` (`settings/settings.ts:24`): the bindings scene waits for the next input that fits the control's kind, binds it to that player's seat and persists it.

**4. Focus.** `Countdown` captures `Drive` from everyone (`countdown.ts:11`). `Inventory` captures `Ui` and `Drive.steer` from its own player, because it lives inside that player's boat (`boat/inventory.ts:21`). `PauseMenu` and `Settings` are modals: `captures: true`. `pause` and `screenshot` are `global: true`, so no scene can hold them back. Anything nobody captures reaches every scene that lists it, ancestors included.

**5. State ownership.** The lap banner is `Hud`'s model (`hud/hud.ts`), declared from `Race`'s view and absent from its logic. Open menus and cursors are models too. Views have no setter, `model` is readonly, and handlers in a simulation's view can only submit `Message.player`.

**6. Scalability.** Every parent names its direct children and nothing else. `Game` knows `Title` and `Race`. `Race` does not know inventories, settings or menus exist. A new local feature is one folder and one line in one view. `app/main.ts` provides services and lists no scene.

## Semantics

### Tree, order and scope

- **Tree order** is parent first, then children in list order, with nested arrays flattened.
- **Resolving** contract `C` from instance `X` goes level by level: `X`'s children, then the children of `X`'s parent (`X` and its siblings), then of its grandparent, and so on. The root itself is the last level. The first level that holds a live `C` answers. `C.at(key)` then picks one from that level. So a boat sees its own race, and `Boat` inside `Boat` means all boats.
- Scope never looks down into a sibling: a nested scene is private to its parent. Inside a simulation, the walk stops at the simulation root. From a local scene, it continues through to the local scenes above.
- A scene a view declares is in scope for its own descendants only. If two local scenes must talk, declare them from a local logic.
- **The owner** of an instance is the player in its key, or else the owner of its parent. The rule applies when `key` is `Player.Id`. A scene with no owner belongs to everyone.

### Simulation and local

| | Simulation | Local (`local: true`) |
| --- | --- | --- |
| Rooted at | a contract with a `clock` | the app root |
| Declared by | simulation logic, or a local logic for the root | local logic, or any view |
| May `uses` | simulation scenes inside the same root | anything in scope, plus `Input.Bindings` |
| Checkpointed, recorded, rolled back, replicated | yes | never |
| Exists without a view | yes | only if a local logic declares it |
| Sends to a simulation | any message | `Message.player` only |

A simulation root must be closed: everything it needs is declared inside it. The compiler reports what is missing at its `.logic` call.

### One simulation tick

`tick(state, frames) → state` is pure. `frames` holds one frame per player slot: the values of non-neutral controls by id, plus the player messages submitted since the last tick. A button is `{ held, pressed }`, where `pressed` is the edge found when sampling, so a tap shorter than a tick is not lost.

1. **Route.** For each player `p` and control `c`, take the live scenes that capture `c` and whose owner is `p` or nobody. The last in tree order wins. Only the winner's subtree sees `c` from `p`; every other scene sees the neutral value and no press. With no winner, every scene that lists `c` in `input` and is owned by `p` or nobody sees it. A `global` control skips this step. Captures are read from the last commit, so a scene that opens on tick `t` captures from `t + 1`.
2. **Deliver.** Due timers, in tree order. Then player messages, by slot and then submission order. Then presses, by tree order, then the order of `input`, then slot. A message to a scene with an owner is dropped unless that owner sent it. A message to an instance that no longer exists is dropped. Both drops are traced.
3. **Step.** Each live scene steps once, in tree order.
4. **Settle.** Every `emit` and `send` so far is in one queue, in call order. Deliver from the front. An event goes to each scene that listens and whose scope resolves to the emitter, in tree order. A message goes to the instances it addresses. What a handler emits or sends goes to the back. Past 64 hops the tick fails with `TickFailed`.
5. **Commit.** Check models and invariants, then evaluate `children` from the root down. Kept instances get new props. Dropped ones go, along with their subtree and timers. New ones run `init`, seeded from the parent's seed, name, key and tick. They first step on `t + 1`. The new state is published whole.

**Reads.** `$.model` is current, including earlier handlers in the same tick. `$.read` always returns the last commit (`t - 1`), in every phase. The result does not depend on which sibling runs first. An event therefore carries the facts it reports: `LapCompleted` has `lap`, because `$.read(Boat)` still shows the old one.

**Order.** Sibling order can only matter where one scene receives two messages in the same tick, such as a photo finish. There it is tree order, on every machine.

`$.input` in an owned scene is the owner's sample. In a scene with no owner, it combines all players: any held button, the strongest axis, the lower slot on a tie. `$.inputOf(player)` reads one. Both see input after routing.

`hold: true` in `of` keeps an instance drawn and checkpointed but skips it in every phase. A held scene captures nothing, and mail to it is dropped.

### One local tick

Local scenes run the same five phases on their own tree, once per simulation tick (at 60 Hz when no simulation is running).

1. Sample the devices once. Seat `n` uses gamepad `n` and the keyboard sources marked `Input.seat(n, ...)`. Unmarked keyboard, mouse and touch sources belong to seat 0. While a text field has DOM focus, keyboard sources are neutral. Clicking a button or a canvas changes nothing, because input does not depend on DOM focus. While `Input.Bindings` is listening for a player, that seat's input goes to it and nowhere else, `global` controls included.
2. Route over the local tree. A control that a local scene captures stays out of the frame, unless the simulation is inside that scene's subtree.
3. Build the frames from what is left, plus the messages local scenes and views queued since the last tick, each addressed by path (`Race/Boat("ana")/Inventory`). **These frames are what is recorded and sent.**
4. Advance the simulation.
5. Run the local scenes. Then evaluate the views once: the `of` placements they return are the local children that live. Animation frames between ticks draw, but cannot add or remove a scene.

Local reads see the newest state, which online is predicted. Local `on` handlers hear each simulation event once, when its tick is confirmed. Offline, that is immediately. So reads are fresh and events are final.

A local scene's message to a simulation arrives in the next frame. Its sender is the player who pressed or who owns the scene, or else seat 0.

### Checkpoint

The checkpoint holds the root's name, version, props, seed, tick and roster. For each instance in tree order, it holds name, key, model, random state and timers. It leaves out whatever it can derive (child props, captures, scope) and whatever cannot exist at a commit: the queue is always empty there. It never holds a local scene, a binding, a device or a pending command.

### Rollback, replay, headless, multiplayer

- **Rollback** restores a confirmed state and runs `tick` over corrected frames. Local scenes are not run again. A missing remote frame is predicted by repeating held values, with `pressed` cleared and no messages.
- **Replay** is the start checkpoint plus the frames. Pause, menus and bindings acted before the frame existed, so a recording made with Pause open replays without Pause.
- **Simulation captures are enforced by the rules.** `Countdown` and `Inventory` route inside `tick`, so a modified client that sends throttle during the countdown still does not move.
- **Headless.** `Session.open(RaceLogic, ...)` runs the simulation alone, on a server or in a worker. `Story.start(GameView, ...)` also evaluates views, as pure functions, and so runs Hud, Pause and Settings with no DOM (`race.story.ts`).
- **Online** is one option on the declaration: `RaceLogic.of(props, { session: Session.join(...) })` (`app/logic.ts:16-18`). The runtime joins when the child appears and leaves when it goes. If joining fails or the session closes, the parent hears `Ended`. `Race` itself is unchanged, and Pause cannot pause it, because Pause has no way to.

## How the types carry it

As with Effect UI's `Shared<Name>`, `uses` adds `InScope<"Course">` to the logic's `R`. Declaring the scene, or being it, discharges the requirement, and no Layer can. `R` flows through `children`, `h.place` and the HTML tree along with ordinary services, and `Browser.run` accepts only a screen with no `InScope` left. A keyed or `.optional` use becomes `InScope<"Boat?">`, which a conditional child satisfies. A plain `uses: [Countdown]` is refused when the parent declares it with `&&`. That is what makes `$.read(Course)` safe to type as `Model`, with no `undefined`.

`game/negative.ts` has 18 refused programs. I removed the directives and read each error: all 18 fail for the reason in their comment. The scope errors name the scene, as in `NotInScope<"Course">` and `NotAChild<"Inventory">`.

## What it deletes

| Existing API | Replaced by |
| --- | --- |
| `children` on `define`, `Scene.child`, `onEmit`, binding names | `children` on `logic` returning `Logic.of(...)`, and `on` |
| `join`, `cancelJoin`, `leave` commands | the `session` option, while declared |
| `Scene.Status` (active, paused, sleeping) | `captures` for input, the view for visibility, `hold` for time |
| `Match`, `Match.player`, `{ instance: number }`, inputs keyed by scene name | `Session` with paths: `story.read(Boat.at(ana), Inventory)` |
| Screen `extension`: `h.local`, screen `init`, `update` and `messages` | a local scene |
| `Ui.overlay`, `Ui.custom`, `Ui.mount`, `Handle` | a local scene placed by a view |
| `h.children.<name>(screen, { profiles })`, child placement state | `h.place(screen)` |
| `Input.layout`, `profile`, `pair`, `rebind`, `press`, `release`, `repeat`, `onPress`, `triggers` | `Input.controls` and `Input.Bindings` |
| Bubbling commands by tag name, "last active child" focus, canvas focus plumbing | `captures` |

Two more could follow. A `Policy` such as `Audio.on(Race, Boosted, ...)` is a local scene with `on` and `$.run`, and needs no installation at the root. Per-instance recording frames become one frame per slot.

Unchanged: `Message`, `Event`, `Tick`, `Player.Id`, `Command`, `Subscription` and the device source constructors, which the prototype imports from `packages/`. The prototype omits `world`, `prepared`, `version` and `Scene.resources`, which keep their current places.

### Evidence, revisited

| Workaround | Now |
| --- | --- |
| Empty `Lobby` and `Pause` scenes, `paused` on every variant | `Pause` owns `open`; nothing else knows |
| Relaying a sibling's fact through the parent's model, props and a new key | `$.read`, `on` |
| Bumping a counter to restart a child | give the scene a real key, such as a round number |
| Re-declaring a child's profile, root owning all shortcuts | each feature owns its controls |
| Network clients reading raw DOM events | sampling is the same; only the session differs |
| Closure variables written from `onEmit` in views | a local scene's model |
| `awaitExit` races between game and HUD, HUD unmounted by pause | one tree |

## Departures from the starting hypothesis

- **`Scene.Status` is not deleted for free.** Its input and visibility jobs vanish, but frozen time is a real need, for example an offline menu that stops the world. `hold` keeps that one boolean. Harbor Rush does not use it, because the brief's pause blocks input only.
- **Four ideas, not four names.** `on`, `press`, `read`, `send`, `of`, `at` and `optional` are new words too. I kept them because each replaces a longer construct in the table above, and the same verb works in logic, views and tests.

## Alternatives rejected

- **Placement decides the domain** (a scene is local if a view declares it, with no `local` flag). It saves a word, but the same contract would then change its timing, authority and event semantics depending on a line in another file, and `Boat.logic({ uses: [Pause] })` could not be refused where it is written.
- **A separate shared key**, as in `Component.sharedKey`. Effect UI needs one because a component's definition brings its implementation. A scene contract does not, so the key would be a second name for the same thing.
- **Contracts resolved by Layer**, as in `Feature.Service`. Every feature would export a Layer that merges its children's Layers: a second tree mirroring the first. Two logics of one contract already cover substitution, since scope, events and types only see the contract. A fake course is `Course.logic({ init: () => fixture, ... })`.
- **An event bus.** It loses which race or boat an event came from, has no compile-time check that anyone emits it, and needs filtering by id.
- **Focus as state** (`$.focus(scene)`, a focus stack). It has to be saved, restored and kept consistent with the tree. `captures` is derived from the tree on each tick.
- **First handler consumes input**, as in DOM bubbling. Whether the boat steers would depend on whether an unrelated camera scene also listens to `steer`. Sharing is the default, and exclusion is explicit.
- **Mail delivered next tick.** It avoids the hop limit, but it puts a mailbox in the checkpoint and adds a tick per hop. `RaceOver` would come three ticks after the last `LapCompleted` instead of in the same one.
- **Reads of mid-tick state.** Fresher by one tick, but then sibling order changes results, and features written apart cannot be reordered safely.

## Known limits

1. **Reads are one tick old.** A handler that needs a sibling's value from this very tick must get it from the event or message. The compiler cannot catch someone who forgets.
2. **Captures work on controls, not keys.** `Ui.confirm` and `Drive.boost` both default to pad South. With the inventory open, pressing it confirms and boosts, because the brief captures only `ui.*` and `steer`. The simulation never sees which key was pressed, so the fix is to capture `Drive.boost` too.
3. **Imports are the wiring.** A parent imports its children's logic by value, so swapping an implementation at deploy time or loading a scene lazily needs a change in the parent.
4. **`$.read` exposes the whole model.** The contract's `model` is public, so readers couple to its shape. There is no projection like Effect UI's `shares.value`.
5. **Scope is typed by name.** Two different contracts with the same `name` would satisfy each other's requirement. The runtime has to reject that when the tree is built.
6. **A view reads through its logic's `uses`.** `RaceLogic` lists `Boat` only so that `RaceView` can follow it with a camera.
7. **Confirmed events lag online.** The HUD's lap banner arrives a round trip late. A scene that wants it sooner can watch the predicted `lap` instead.
8. **Some errors are long.** Reading a scene missing from `uses` prints both full contract types before the useful part.

## Verification

The type prototype, under `strict`, `exactOptionalPropertyTypes` and `noUncheckedIndexedAccess` (an unused `@ts-expect-error` would fail it):

```
$ pnpm exec tsc --version
Version 7.0.2
$ pnpm exec tsc -p design/rendering-api/candidates/c/tsconfig.json; echo $?
0
```

`api/` is declarations, so `race.story.ts` typechecks but does not run. `model/` runs instead. It implements routing, delivery of presses, step, settle and commit in 150 lines, and drives the same story over 900 ticks. It does not model timers, player messages, live props, `hold` or random state.

```
$ node --experimental-strip-types design/rendering-api/candidates/c/model/run.ts
Routing
ok   the countdown captures Drive until the commit of its last tick
ok   a boost press fires once and only for its player
ok   the open inventory hears Ana's menu keys
ok   it withholds Ana's steering, and not her throttle
ok   it does not touch Bo
ok   pause passes an open inventory and blocks both boats from the next tick
ok   closing it returns input from the next tick
ok   both boats see the other as of the last commit, whoever steps first
ok   the topmost modal hears the press, and the one below does not
ok   back closes one modal at a time
ok   a global press passes both
Settling (the tick both boats finish lap 2)
     Boat(ana) emits LapCompleted to Scoreboard
     Boat(bo) emits LapCompleted to Scoreboard
     Scoreboard sends Finish to Course
     Scoreboard sends Finish to Course
     Course emits AllHome to Race
ok   mail is delivered first in, first out
ok   three hops settle in one tick
ok   a message loop fails the tick instead of hanging it
Replay and rollback
ok   the recording replays without the pause scene
ok   the checkpoint contains no trace of Pause
ok   19 predicted ticks were wrong, and the confirmed race is identical
ok   a predicted frame never repeats a press
ok   moving Scoreboard before the boats and Course after them changes nothing
```

I also broke the model on purpose, one rule at a time: no countdown capture, inventory capturing throttle, no ownership, no global controls, first captor winning, no exemption for the captor's subtree, reads of mid-tick state, repeated predicted presses, presses while held, last-in-first-out mail, no local routing, no hop limit. The first eleven each fail a check. Without the hop limit, the run never ends.
