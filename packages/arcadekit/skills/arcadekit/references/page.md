# Build the page and own its resources

The page is a tree of nodes too. It runs on one machine, so its nodes may wait, call services and hold sessions. Everything in [Write the nodes](./nodes.md) works there as well.

| Only on a page | Use |
| --- | --- |
| `Session.add(name, session, { frozen, seats, input })` | Hold a game for as long as this node lives |
| `Node.follow(Run, RunView, { in: match })` | [Draw that game](./browser.md) |
| `Node.fork(effect)` | Run something that waits, beside the page. It ends with the node. |
| `Input.press(input)` in the branch of a seat, `Seat.of(Seat.first).press(input)` | Do what the player could do themselves |
| `Seat.each`, `Seat.follow`, `Seat.group` | [A part of the page for each person](#give-each-person-a-part) at this machine |

## Choose how a game runs

| Need | Entry point | Who advances it |
| --- | --- | --- |
| A test or tool | `yield* Story.simulate(Game, options)` | The caller |
| A headless run with policies or a recording | `yield* Session.run(Game, options)` | The caller, with `yield* session.tick()` |
| Play in a browser | `Session.add("Match", Game, options)` in a node, under `Browser.run(view, element)` | The browser host |
| Network play | `Session.add("Match", Game, { at: Session.room("cove"), ...options })` | The client, ahead of the server. See [Multiplayer](./multiplayer.md). |
| A dedicated server | `Room` from `arcadekit/server` | The server |

## Switch screens

Each screen is a node in a group. Opening one spawns it and frees the others. A freed screen is gone with its state, its timers, its forked Effects and its session. There is no push or pop. A restart is a new node.

The screens ask for a contract, so that they need not know the page or each other.

```ts
// src/game/campaign.ts
import { Effect } from "effect"
import { Node } from "arcadekit"
import type { CourseId } from "../run/course.ts"

export interface Outcome {
  readonly course: CourseId
  readonly millis: number
  readonly cleared: boolean
}

/** Which screen is open. The screens ask for this node to go on to another one. */
export class Campaign extends Node.Contract<Campaign, {
  readonly toHarbor: Effect.Effect<void>
  readonly sail: (course: CourseId) => Effect.Effect<void>
  readonly toResults: (outcome: Outcome) => Effect.Effect<void>
}>()("Campaign") {}
```

```ts
// src/game/page.ts
import { Effect } from "effect"
import { Node } from "arcadekit"
import { Harbor } from "../harbor/harbor.ts"
import { recordBest } from "../profile/best-times.ts"
import { RunEnded } from "../run/run.ts"
import { Campaign } from "./campaign.ts"
import { Results } from "./results.ts"
import { Voyage } from "./voyage.ts"

export const CampaignPage = Node.implement(Campaign, {
  make: Effect.gen(function*() {
    const harbor = yield* Node.group("Harbor", Harbor)
    // This node outlives the voyage, so the record is still written after the screen has changed.
    const voyage = yield* Node.group("Voyage", Voyage, ({ run }) =>
      Node.connect(run.heard(RunEnded), ({ course, millis, cleared }) =>
        cleared ? Node.fork(recordBest(course, millis)) : Effect.void))
    const results = yield* Node.group("Results", Results)
    const clear = Effect.all([harbor.free(), voyage.free(), results.free()])
    yield* harbor.spawn()
    return {
      toHarbor: Effect.andThen(clear, Effect.asVoid(harbor.spawn())),
      sail: course => Effect.andThen(clear, Effect.asVoid(voyage.spawn({ course }))),
      toResults: outcome => Effect.andThen(clear, Effect.asVoid(results.spawn(outcome)))
    }
  })
})
```

The harbor holds a session of its own, only to look at.

```ts
// src/harbor/harbor.ts
import { Effect } from "effect"
import { Node, Seat, Session } from "arcadekit"
import { Campaign } from "../game/campaign.ts"
import { Menu } from "../run/controls.ts"
import type { CourseId } from "../run/course.ts"
import { Traffic, TrafficGame } from "./traffic.ts"
import { TrafficView } from "./traffic-view.ts"

export class Harbor extends Node.Service<Harbor>()("Harbor", {
  make: Effect.gen(function*() {
    const course = yield* Node.state<CourseId>("cove")
    const traffic = yield* Session.add("Traffic", TrafficGame)
    yield* Node.follow(Traffic, TrafficView, { in: traffic })
    yield* Node.connect(Seat.anyone.pressed(Menu.Switch), () => course.update(now => now === "cove" ? "strait" : "cove"))
    yield* Node.connect(Seat.anyone.pressed(Menu.Confirm), Effect.fn(function*() {
      yield* (yield* Campaign).sail(yield* course.get)
    }))
    return { course: course.get }
  })
}) {}
```

## Hold a game

A voyage is one attempt at a course. The session stands still while there is a pause menu. Nobody keeps a second flag for that.

```ts
// src/game/voyage.ts
import { Effect } from "effect"
import { Node, Seat, Session } from "arcadekit"
import { Menu } from "../run/controls.ts"
import type { CourseId } from "../run/course.ts"
import { Run, RunEnded, RunGame } from "../run/run.ts"
import { RunView } from "../run/run-view.ts"
import { Campaign } from "./campaign.ts"
import { PauseMenu } from "./pause-menu.ts"

export class Voyage extends Node.Service<Voyage>()("Voyage", {
  make: Effect.fn(function*({ course }: { readonly course: CourseId }) {
    const pause = yield* Node.group("Pause", PauseMenu)
    const run = yield* Session.add("Run", RunGame, {
      props: { course },
      frozen: Effect.map(pause.all, menus => menus.length > 0)
    })
    yield* Node.follow(Run, RunView, { in: run })
    yield* Node.connect(Seat.anyone.pressed(Menu.Pause), () => pause.spawn())
    yield* Node.connect(run.heard(RunEnded), Effect.fn(function*(outcome) {
      const campaign = yield* Campaign
      yield* campaign.toResults(outcome)
    }))
    return { run }
  })
}) {}
```

| What the page knows of a match | Use |
| --- | --- |
| `match.heard(Message)` | A signal for each announcement, once it is confirmed |
| `match.read(root => ...)` | Ask the confirmed game something. An `Option`, because an online match may not be there yet. |
| `match.predicted(root => ...)` | The same about the tick the player sees. See [Multiplayer](./multiplayer.md). |
| `match.model` | What the game `shows` |
| `match.players`, `match.mine`, `match.link` | Who plays, who of them sits here, and how the connection is |
| `match.checkpoint`, `match.recording` | For a [save or a replay](./persistence.md) |

The page cannot change a game. It does what a player could do. A view raises input with `.on("click", Helm.Lamp)` and a node with `Input.press(Helm.Lamp)`, and the game hears it as that player's. A game cannot ask for a node of the page, so a menu never affects a replay.

To hand a match to a HUD, pass it as a prop of type `Session.MatchOf<typeof RunGame>`.

## Open a modal

A node with `Seat.anyone.capture` takes those actions away from every node that is neither itself nor below it, for as long as it exists. `"all"` takes everything. The nodes behind it keep running and read neutral input. Nobody asks whether a menu is open.

```ts
// src/game/pause-menu.ts
import { Effect } from "effect"
import { Node, Seat } from "arcadekit"
import { Menu } from "../run/controls.ts"

export class PauseMenu extends Node.Service<PauseMenu>()("PauseMenu", {
  make: Effect.gen(function*() {
    yield* Seat.anyone.capture("all")
    yield* Node.connect(Seat.anyone.pressed(Menu.Confirm), () => Node.free)
    yield* Node.connect(Seat.anyone.pressed(Menu.Pause), () => Node.free)
    return {}
  })
}) {}
```

To pause when the player opens another tab or goes to another window, connect to `Browser.away` in the node that opens the menu. Open only one, because they can leave again while it is open:

```ts
yield* Node.connect(Browser.away, () =>
  Effect.flatMap(pause.all, menus => menus.length > 0 ? Effect.void : pause.spawn()))
```

Do not listen to `blur` or `visibilitychange` yourself. A hidden page runs no ticks except two last ones, in which its nodes and its rooms hear of it. For a match that waits without a menu, use `frozen: Effect.map(Browser.focused, focused => !focused)`.

The capture is one rule and `frozen` is another. A chat box captures and lets the race go on. In an online match `frozen` [asks the room for a pause](./multiplayer.md). Without one the pause menu only captures. A key that was down when a capture began has to be released before it counts again.

## Give each person a part

A seat is a place at this machine, with devices and bindings of its own. Every node in the branch of a seat has its controls: `Input.read`, `Input.pressed`, `Input.press`, `Input.capture` and `Input.bindings` name nobody.

| Need | Use |
| --- | --- |
| A HUD for each person who plays | `yield* Seat.each("Huds", Hud, { in: match, props: seat => ({ ... }) })`. `Player.Me` is whom they play. |
| A HUD that follows a node of the game | `yield* Seat.follow(Boat, BoatHud, { in: match })`. It follows the boats of the people here only. |
| Something for each seat without a match | `Seat.each("Places", Place)`. `Seat.Me` has the `id`. |
| The menu of whoever opened it | `const menus = yield* Seat.group("Menus", Menu)`, then `menus.spawn(by)` |
| Hear or read everybody | `Seat.anyone.pressed(Menu.Pause)`, which brings `{ by }`, and `Seat.anyone.read(Group)` |
| A seat you name | `Seat.of(seat)`, with `read`, `pressed`, `press`, `capture` and `bindings` |

`in` takes a match whose game runs here, local or online. A match of a replicated view does not compile there. In the view of a branch a click counts for its seat.

## Call services

Call a service with `Node.fork(effect)`. What a game announces reaches the page once it is confirmed, so a request made there is made once, even if the network rolled the game back.

In Beacon Run a clear tries to [save a personal best](./persistence.md). The page forks that itself, because a fork ends with its node and the voyage is gone by then. The results appear at once, and a failed write leaves the player free to play again.

- Put the answer into a `Node.state` of the node, so that its view can show it. Avoid claiming a record was saved until the write succeeds.
- Handle every error before `Node.fork`. It takes an Effect that cannot fail.
- When only the latest request counts, make each request a node in a `Node.group`, and call `free()` on the group before `spawn`. An answer of a node that was freed is never heard. Read [overlapping requests](https://arcadekit.dev/guides/page/#decide-what-overlapping-requests-do).
- When the rules themselves need an answer, such as a server's approval, use a `Policy` that returns a `Message.authority`. The game hears it with `Node.told`.

A service a node needs appears in the type of the finished program. Provide its Layer once, [at the entry](./layout.md). For one match, use `Effect.provideService` around its `Session.add` or `Session.watch`.

## Bind resources to the right lifetime

- **Data required by the rules.** Load it in a node of the page, and spawn the node that holds the session once the data is there, with the data as a prop.
- **Art and sound.** The node that uses art loads it. See [Load art and play sounds](./browser.md).
- **The whole application.** Acquire it in the scope around `Browser.run`.

Read [Build the page around a game](https://arcadekit.dev/guides/page/).
