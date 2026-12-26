---
title: "Add a HUD in HTML"
topics: [core, browser]
---

This guide builds a HUD from HTML. [Lay out a HUD](/guides/controls/) draws one on the canvas of the game, in the look of the game.

A HUD is a node of the page. It reads the match, and its buttons press the controls of the player who uses it. Its own state, such as an open panel, never enters the game, a save or a replay.

```ts
import { Effect, Option } from "effect"
import { Input, Node, type Player, Session } from "arcadekit"
import { Browser } from "arcadekit/browser"

const Pad = Input.actions("Race", { Boost: Input.button([Input.key("Space")]) })

class Runner extends Node.Service<Runner>()("Runner", {
  make: Effect.fnUntraced(function*({ player }: { readonly player: Player.Id }) {
    const distance = yield* Node.state(0), charges = yield* Node.state(3)
    yield* Node.connect(Node.pressed(Pad.Boost, player), Effect.fnUntraced(function*() {
      if ((yield* charges.get) === 0) return
      yield* charges.update(n => n - 1)
      yield* distance.update(n => n + 12)
    }))
    yield* Node.process(distance.update(n => Math.min(100, n + 1)))
    const finished = Effect.map(distance.get, distance => distance >= 100)
    return { player, hud: Effect.all({ charges: charges.get, finished }) }
  })
}) {}

class Race extends Node.Service<Race>()("Race", {
  make: Effect.fnUntraced(function*() {
    const runners = yield* Node.group("Runners", Runner)
    yield* Node.connect(Node.joined, player => runners.spawn({ player }))
    yield* Node.connect(Node.left, player => runners.free(runner => runner.player === player))
    return { runner: (player: Player.Id) => runners.find(runner => runner.player === player) }
  })
}) {}
const RaceGame = Node.simulation(Race, { input: [Pad] })

const Keys = Input.actions("Hud", { Help: Input.button([Input.key("KeyH")]) })

class Hud extends Node.Service<Hud>()("Hud", {
  make: Effect.fnUntraced(function*({ match, player }: {
    readonly match: Session.MatchOf<typeof RaceGame>
    readonly player: Player.Id
  }) {
    const help = yield* Node.state(false)
    yield* Node.connect(Node.pressed(Keys.Help, player), () => help.update(open => !open))
    const runner = match.read(race => Effect.flatMap(race.runner(player), Option.match({
      onNone: () => Effect.succeed({ charges: 0, finished: false }),
      onSome: runner => runner.hud
    })))
    return {
      player, help: help.get, toggle: help.update(open => !open), boost: Node.press(Pad.Boost, player),
      now: Effect.map(runner, Option.getOrElse(() => ({ charges: 0, finished: false })))
    }
  })
}) {}

const HudView = Browser.node(Hud, Effect.fnUntraced(function*(h, hud) {
  const { charges, finished } = yield* hud.now
  return h.aside(
    h.span.attr("role", "status").children(finished ? "Finished!" : `${charges} boosts left`),
    h.button.disabled(finished || charges === 0).on("click", hud.boost).children("Boost"),
    h.button.on("click", hud.toggle).children("Controls"),
    (yield* hud.help) && h.p("Press Space or the button to accelerate.")
  )
}))
```

The HUD is given the match and the player it belongs to. The race does not know that the HUD exists, so a server runs the same rules without it.

The page adds one HUD for each player at this machine.

```ts
class Page extends Node.Service<Page>()("Page", {
  make: Effect.fnUntraced(function*() {
    const match = yield* Session.add("Match", Session.local(RaceGame, { seats: 2 }))
    const huds = yield* Node.group("Huds", Hud)
    yield* Node.connect(Node.joined, player => huds.spawn({ match, player }))
  })
}) {}

const PageView = Browser.node(Page, h => h.main(...h.nodes(HudView)))

export const play = (element: Element) =>
  Effect.runFork(Effect.scoped(Browser.run(PageView, element, { actions: [Pad, Keys], seats: 2 })))
```

`Node.joined` and `Node.players` on a page are about the players who sit at this machine. They join on the first tick, so do not ask for them in the `make` of the page itself. In an online match `match.seats` says which member of the match each of them plays, once the room has answered.

- **`match.read` gives what is confirmed.** In an online match a score that is shown is never taken back. Use `match.predicted` for a value that has to keep up with [what the player sees](/guides/multiplayer/#show-what-is-confirmed-or-predicted), such as a speed.
- **Offer what the HUD needs.** The runner returns `hud` with two values. The rest of the race can change without touching the HUD.
- **A button either presses a control or changes the HUD.** `Node.press` counts as the player's own press, and the rules decide what it does. `hud.toggle` is a change on this page alone.
- **A HUD needs a node only for state of its own.** A plain `Browser.node(Runner, …)` view, shown with [`h.session`](/guides/page/#show-the-page), can draw the boosts next to the runner.
- **Announce changes, not ticks.** The status text above changes with the number of boosts, so a screen reader stays quiet while the distance grows.
- **The page redraws after a tick.** Effect UI compares the result and updates only the elements that changed.

## Use your own component

Any `Html.component` from `effect/ui/html` works inside a view. Use one for markup that takes props and emits events, such as a slider. Use a node for anything that reads the game, listens to controls or has to be tested with it.

The Effect UI API is experimental in Effect 4.2.1. This checkout uses TypeScript 7.0.2. TypeScript 5.9.3 reports declaration errors even for a standalone `effect/ui/html` import. Projects using 5.9 can use `skipLibCheck` for that dependency check.
