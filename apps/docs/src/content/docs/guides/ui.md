---
title: "Add a HUD in HTML"
topics: [core, browser]
---

This guide builds a HUD from HTML. [Lay out a HUD](/guides/controls/) draws one on the canvas of the game, in the look of the game.

A HUD is a node of the page. It reads the match, and its buttons press the controls of the player who uses it. Its own state, such as an open panel, never enters the game, a save or a replay.

```ts
import { Effect, Option } from "effect"
import { Input, Node, Player, Seat, Session } from "arcadekit"
import { Browser } from "arcadekit/browser"

const Pad = Input.actions("Race", { Boost: Input.button() })

class Runner extends Node.Service<Runner>()("Runner", {
  make: Effect.gen(function*() {
    const distance = yield* Node.state(0), charges = yield* Node.state(3)
    yield* Node.connect(Input.pressed(Pad.Boost), Effect.fn(function*() {
      if ((yield* charges.get) === 0) return
      yield* charges.update(n => n - 1)
      yield* distance.update(n => n + 12)
    }))
    yield* Node.process(Effect.flatMap(Node.delta, dt => distance.update(n => Math.min(100, n + 60 * dt))))
    const finished = Effect.map(distance.get, distance => distance >= 100)
    return { hud: Effect.all({ charges: charges.get, finished }) }
  })
}) {}

class Race extends Node.Service<Race>()("Race", {
  make: Effect.gen(function*() {
    const runners = yield* Player.each("Runners", Runner)
    return { runner: runners.of }
  })
}) {}
const RaceGame = Node.simulation(Race, { input: [Pad] })

const Keys = Input.actions("Hud", { Help: Input.button() })

class Hud extends Node.Service<Hud>()("Hud", {
  make: Effect.fn(function*({ match }: { readonly match: Session.MatchOf<typeof RaceGame> }) {
    const { id } = yield* Player.Me
    const help = yield* Node.state(false)
    yield* Node.connect(Input.pressed(Keys.Help), () => help.update(open => !open))
    const runner = match.read(race => Effect.flatMap(race.runner(id), Option.match({
      onNone: () => Effect.succeed({ charges: 0, finished: false }),
      onSome: runner => runner.hud
    })))
    return {
      help: help.get, toggle: help.update(open => !open), boost: Input.press(Pad.Boost),
      now: Effect.map(runner, Option.getOrElse(() => ({ charges: 0, finished: false })))
    }
  })
}) {}

const HudView = Browser.node(Hud, Effect.fn(function*(h, hud) {
  const { charges, finished } = yield* hud.now
  return h.aside(
    h.span.attr("role", "status").children(finished ? "Finished!" : `${charges} boosts left`),
    h.button.disabled(finished || charges === 0).on("click", hud.boost).children("Boost"),
    h.button.on("click", hud.toggle).children("Controls"),
    (yield* hud.help) && h.p("Press Space or the button to accelerate.")
  )
}))
```

The HUD is given the match. `Player.Me` is the player it belongs to, and `Input.pressed` and `Input.press` are about their controls. The race does not know that the HUD exists, so a server runs the same rules without it.

The page keeps one HUD for each person at this machine.

```ts
class Page extends Node.Service<Page>()("Page", {
  make: Effect.gen(function*() {
    const match = yield* Session.add("Match", RaceGame)
    yield* Seat.each("Huds", Hud, { in: match, props: () => ({ match }) })
  })
}) {}

const PageView = Browser.node(Page, h => h.main(...h.nodes(HudView)))

const Left = [Input.bind(Pad, { Boost: [Input.key("Space")] }), Input.bind(Keys, { Help: [Input.key("KeyH")] })] as const
const Right = [Input.bind(Pad, { Boost: [Input.key("Enter")] }), Input.bind(Keys, { Help: [Input.key("KeyJ")] })] as const
const controls = Input.layerSeats([{ controls: Left }, { controls: Right }])

export const play = (element: Element) =>
  Effect.runFork(Browser.run(PageView, element).pipe(Effect.provide(controls), Effect.scoped))
```

A [seat](/guides/input/#several-players-on-one-machine) is a place at this machine. `Seat.each` with `in` gives a branch to each seat that plays in the match. In a room the HUDs come once the room has said who plays whom. Every node in such a branch has the controls of its seat.

When the HUD should live as long as a node of the game, follow that node. `Seat.follow(Runner, RunnerHud, { in: match })` is [`Node.follow`](/guides/page/#show-the-page) for the runners of the people at this machine alone. The HUD gets what the runner offers, as a follower does, and ends with it.

- **`match.read` gives what is confirmed.** In an online match a score that is shown is never taken back. Use `match.predicted` for a value that has to keep up with [what the player sees](/guides/multiplayer/#show-what-is-confirmed-or-predicted), such as a speed.
- **Offer what the HUD needs.** The runner returns `hud` with two values. The rest of the race can change without touching the HUD.
- **A button either presses a control or changes the HUD.** `Input.press` counts as the player's own press, and the rules decide what it does. `hud.toggle` is a change on this page alone.
- **A HUD needs a node only for state of its own.** A plain `Browser.node(Runner, …)` view, shown with [`h.session`](/guides/page/#show-the-page), can draw the boosts next to the runner.
- **Announce changes, not ticks.** The status text above changes with the number of boosts, so a screen reader stays quiet while the distance grows.
- **The page redraws after a tick.** Effect UI compares the result and updates only the elements that changed.

## Use your own component

Any `Html.component` from `effect/ui/html` works inside a view. Use one for markup that takes props and emits events, such as a slider. Use a node for anything that reads the game, listens to controls or has to be tested with it.

The Effect UI API is experimental in Effect 4.2.1. This checkout uses TypeScript 7.0.2. TypeScript 5.9.3 reports declaration errors even for a standalone `effect/ui/html` import. Projects using 5.9 can use `skipLibCheck` for that dependency check.
