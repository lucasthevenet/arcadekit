---
title: "Signals and messages"
topics: [core]
---

The parts of a game have to tell each other things. A storm slows a boat down, a boat finishes a lap, the page plays a sound for it. This table says which way to use.

| What you want to say | Use | Who hears it |
| --- | --- | --- |
| "Do this", to a node you know | A method the node offers | That node |
| "This happened", and you do not care who listens | `Node.signal` | Every node that connects to it |
| "A player pressed this" | `Input.pressed`, which is a signal | Every node that [listens to the control](/guides/input/#decide-who-receives-input) |
| "The player wants this", with data such as a card | A `Message.player` | The match, in every node that connects to [`Node.told`](/guides/input/#send-what-carries-data) |
| "This happened", to the world outside the game | `Node.announce` with a message | The page, a policy, a server |
| "Here is the answer", from outside to the game | A `Message.authority` | Every node that connects to `Node.told` |

`Message.make`, `Message.player` and `Message.authority` differ in who speaks: the game, a player, or whoever runs the match. A game lists what it says in `emits`, and what it hears in `accepts`.

Ask who should know whom. A regatta knows its boats, so it calls their methods. A boat does not know what a finished lap means to the regatta, so it only says that it happened.

## Call a method

A node offers what `make` returns. A method is an Effect in there, or a function that returns one.

```ts
import { Effect, Schema } from "effect"
import { Input, Message, Node, Player } from "arcadekit"

const Sail = Input.actions("Sail", { Boost: Input.button() })

class Boat extends Node.Service<Boat>()("Boat", {
  make: Effect.gen(function*() {
    const x = yield* Node.state(0), lap = yield* Node.state(0), speed = yield* Node.state(60)
    const lapped = yield* Node.signal<number>()

    yield* Node.connect(Input.pressed(Sail.Boost), () => x.update(x => x + 12))
    yield* Node.process(Effect.gen(function*() {
      const step = (yield* speed.get) * (yield* Node.delta)
      yield* x.update(x => x + step)
      if ((yield* x.get) < 100) return
      yield* x.set(0)
      yield* lap.update(lap => lap + 1)
      yield* lapped.emit(yield* lap.get)
    }))

    return { x: x.get, lapped, slow: speed.set(30) }
  })
}) {}
```

Whoever has the boat can `yield* boat.slow`. The method runs at once, and the next line already sees the change. A boat changes its state itself, so everything that may happen to a boat is written in the boat.

## Listen to a signal

`Node.signal<number>()` declares a signal that brings a number. `lapped.emit(3)` tells everyone who listens, in the order they joined, before the next line runs.

```ts
class LapCompleted extends Message.make("LapCompleted", { player: Player.Id, lap: Schema.Int }) {}

class Regatta extends Node.Service<Regatta>()("Regatta", {
  make: Effect.gen(function*() {
    const banner = yield* Node.state("")
    const hide = yield* Node.timer("2 seconds", banner.set(""))

    const boats = yield* Player.each("Boats", Boat, {
      wire: (boat, { id }) => Node.connect(boat.lapped, Effect.fn(function*(lap) {
        yield* banner.set(`${id} finished lap ${lap}`)
        yield* hide.start()
        yield* Node.announce(new LapCompleted({ player: id, lap }))
      }))
    })

    yield* Node.after("20 seconds", Effect.flatMap(boats.all, Effect.forEach(boat => boat.slow)))
    return { banner: banner.get }
  })
}) {}
```

`Node.connect` takes the signal and what to do. Where the signal comes from depends on where the node is.

| The signal belongs to | Connect to |
| --- | --- |
| A child you added | `turret.fired` |
| The branch of each player | The signal of the branch, in `wire` of `Player.each`, as above |
| The members of a group | The signal of the member, in the third argument of `Node.group` |
| A node above | `Effect.map(Regatta, regatta => regatta.started)`, an Effect that finds it |

A connection ends with the node that made it, and so does one to a member that is gone. There is nothing to clean up.

A signal is a moment. A node that connects later does not hear what was said before. Keep what stays true, such as "the race has started", in a state.

Two signals that answer each other forever stop the game with an error after 256 calls.

## Announce it to the page

A signal stays inside the game. `Node.announce` tells everything outside of it. Declare the message with `Message.make`, and list it in `emits`.

```ts
const Game = Node.simulation(Regatta, { input: [Sail], emits: [LapCompleted] })
```

A page hears it from the match.

```ts
import { Session } from "arcadekit"

class Page extends Node.Service<Page>()("Page", {
  make: Effect.gen(function*() {
    const laps = yield* Node.state(0)
    const match = yield* Session.add("Match", Game)
    yield* Node.connect(match.heard(LapCompleted), ({ lap }) => laps.set(lap))
    return { match, laps: laps.get }
  })
}) {}
```

A message leaves the game when its tick is **confirmed**, and then once. In an online match the machine first predicts a tick and may have to correct it. [A sound](/guides/audio/) for an announced lap never plays for a lap that was taken back.

In a test, `story.emitted` holds what the game announced.

```ts
import { Story } from "arcadekit/testing"

const race = Effect.gen(function*() {
  const story = yield* Story.simulate(Game, { roster: [Player.Id.make("ada")] })
  story.tick(100)
  return { banner: story.read(regatta => regatta.banner), said: story.emitted.map(fact => fact.tag) }
})
console.log(Effect.runSync(race)) // { banner: "ada finished lap 1", said: ["LapCompleted"] }
```

A page cannot call a method of a node in the game. What a machine may do to a match is what its player may do, so a page presses one of the player's controls with [`Input.press`](/guides/page/#press-a-control-from-the-page).

## Ask a service

The rules cannot wait for a server. When they need an answer from one, a **policy** hears the announced message, does the work and returns the answer. The answer is a `Message.authority`. Only the machine that hosts the match can send one, so no player can forge it.

```ts
import { Context } from "effect"
import { Policy } from "arcadekit"

class Judge extends Context.Service<Judge, {
  readonly score: (map: string) => Effect.Effect<number>
}>()("guide/Judge") {}

class Played extends Message.make("Played", { map: Schema.String }) {}
class Scored extends Message.authority("Scored", { points: Schema.Int }) {}

class Round extends Node.Service<Round>()("Round", {
  make: Effect.gen(function*() {
    const points = yield* Node.state<number | null>(null)
    yield* Node.after("1 second", Node.announce(new Played({ map: "dunes" })))
    yield* Node.connect(Node.told(Scored), scored => points.set(scored.points))
    return { points: points.get }
  })
}) {}
const RoundGame = Node.simulation(Round, { emits: [Played], accepts: [Scored] })

export const judging = Policy.onConfirmed(RoundGame, Played, Effect.fn(function*({ message }) {
  const judge = yield* Judge
  return [new Scored({ points: yield* judge.score(message.map) })]
}))
```

Install it where the page starts, with `Browser.run(view, element, { policies: [judging] })`. The program provides the `Judge`. The game keeps running while the policy works, and the answer enters the next tick after it is ready. It is recorded with the input, so a [replay](/guides/replay/) never asks the service again.

The answer travels as JSON, encoded with the schema of the message, so a field can be a `bigint` or a class.

In a match with several players, only the machine that hosts it runs policies. They take messages one at a time, in order. A policy that fails stops the match, and so does one that falls 64 messages behind. Handle an expected failure inside the policy, and return `[]` when there is nothing to say. Give the service a key such as the ID of the match, so that a repeated request changes nothing. [Durable results](/guides/outbox/) covers a result that must survive a crash.
