/** What players tell a game: who hears it, what a frame and a recording hold, and what a game refuses. */
import { strict as assert } from "node:assert"
import { readFileSync } from "node:fs"
import { it } from "@effect/vitest"
import { Effect, Option, Schema } from "effect"
import { Input, Message, Node, Player, Seat, Session } from "arcadekit"
import { Browser } from "arcadekit/browser"
import { Replay } from "arcadekit/replay"
import { Story } from "arcadekit/testing"

const Table = Input.actions("Table", { Lift: Input.button() })
const TableKeys = Input.bind(Table, { Lift: [Input.key("Space")] })
class Play extends Message.player("Table.Play", { card: Schema.String, on: Schema.optionalKey(Schema.Int) }) {}
class Bid extends Message.player("Table.Bid", { coins: Schema.BigInt }) {}
class Dealt extends Message.authority("Dealt", { card: Schema.String }) {}

class Bot extends Node.Service<Bot>()("Bot", {
  make: Player.drive(Effect.gen(function*() {
    if (yield* Player.here) return undefined
    const tick = yield* Node.tick
    return tick % 5 === 0 ? [new Play({ card: `bot ${tick}` })] : []
  }))
}) {}
class Hand extends Node.Service<Hand>()("Hand", {
  make: Effect.gen(function*() {
    const played = yield* Node.state<readonly string[]>([]), coins = yield* Node.state(0)
    yield* Bot.add("Bot")
    yield* Node.connect(Node.told(Play), ({ card, on }) => played.update(all => [...all, on === undefined ? card : `${card} on ${on}`]))
    yield* Node.connect(Node.told(Bid), bid => coins.update(all => all + Number(bid.coins)))
    yield* Node.connect(Input.pressed(Table.Lift), () => played.update(all => all.slice(0, -1)))
    return { played: played.get, coins: coins.get }
  })
}) {}
class Trick extends Node.Service<Trick>()("Trick", {
  make: Effect.gen(function*() {
    yield* Input.capture("all")
    yield* Node.after("0.1 seconds", Node.free)
  })
}) {}
class Match extends Node.Service<Match>()("Match", {
  make: Effect.gen(function*() {
    const log = yield* Node.state<readonly string[]>([]), tricks = yield* Player.group("Tricks", Trick)
    const hands = yield* Player.each("Hands", Hand)
    yield* Node.connect(Player.anyone.told(Play), ({ by, data }) => log.update(all => [...all, `${by} plays ${data.card}`]))
    yield* Node.connect(Player.anyone.told(Bid), ({ by, data }) => data.coins > 90n ? tricks.spawn(by) : Effect.void)
    yield* Node.connect(Node.told(Dealt), ({ card }) => log.update(all => [...all, `dealt ${card}`]))
    return { log: log.get, hands: Effect.flatMap(hands.all, Effect.forEach(hand => Effect.all({ played: hand.played, coins: hand.coins }))) }
  })
}) {}
const Game = Node.simulation(Match, { input: [Table], accepts: [Play, Bid, Dealt], players: 3 })

const [one, two] = [Player.Id.make("0"), Player.Id.make("1")]

it.effect("plays a recording from before there were messages of players, with the same commits", () => Effect.gen(function*() {
  // Made when `Table.Play` and `Table.Bid` were choices of the group: `Input.choice({ card: Schema.String, … })`.
  const text = readFileSync(new URL("./fixtures/recordings/choices.json", import.meta.url), "utf8")
  const tape = yield* Replay.decode(text), end = yield* Replay.run(Game, tape)
  assert.deepEqual(end.diverged, [])
  assert.ok(tape.ticks.filter(({ checkpoint }) => checkpoint !== undefined).length >= 3)
  // The same game played now makes the same recording, letter by letter.
  const game = yield* Session.run(Game, { people: 2, fill: 3, seed: 7, record: true, checkpointInterval: 10 })
  for (let tick = 1; tick <= 40; tick++) {
    if (tick % 3 === 0) game.tell(one, new Play({ card: `a${tick}` }))
    if (tick === 9 || tick === 14) game.tell(one, new Play({ card: `also a${tick}`, on: tick }))
    if (tick % 4 === 0) game.tell(two, new Play({ card: `b${tick}` }))
    if (tick === 6 || tick === 20) game.tell(two, new Bid({ coins: tick === 20 ? 9_007_199_254_740_993n : 6n }))
    if (tick === 17 || tick === 33) game.press(two, Table.Lift)
    if (tick === 25) game.submit(new Dealt({ card: "wild" }))
    yield* game.tick()
  }
  assert.equal(Replay.encode(game.recording()!) + "\n", text)
  assert.deepEqual(game.read(match => match.hands).map(({ played, coins }) => [played.length, coins]), [
    [15, 0], [7, 9_007_199_254_740_998], [8, 0]
  ])
  assert.ok(game.read(match => match.log).includes("dealt wild"))
}))

it("puts a message in a frame as its data, below its tag and in order", () => {
  const frame = Input.raise(Input.neutral, new Play({ card: "Fox" }), Table.Lift, new Bid({ coins: 3n }), new Play({ card: "Hare", on: 1 }))
  assert.deepEqual(frame.actions, {
    "Table.Play": [{ card: "Fox" }, { card: "Hare", on: 1 }], "Table.Lift": { held: false, pressed: true }, "Table.Bid": [{ coins: "3" }]
  })
  assert.throws(() => Input.raise(Input.neutral, Play as never), TypeError)
  assert.throws(() => Input.raise(Input.neutral, new Dealt({ card: "Fox" }) as never), TypeError)
})

/** The hands of a table, with a pause that holds back what it is told to. */
const table = (held: "all" | readonly [typeof Play]) => {
  class Pause extends Node.Service<Pause>()("Pause", { make: Input.capture(held) }) {}
  class Seated extends Node.Service<Seated>()("Seated", {
    make: Effect.gen(function*() {
      const said = yield* Node.state<readonly unknown[]>([]), hear = (what: unknown) => said.update(all => [...all, what])
      yield* Node.connect(Node.told(Play), hear)
      yield* Node.connect(Node.told(Bid), hear)
      yield* Node.connect(Input.pressed(Table.Lift), () => hear("lift"))
      return { said: said.get }
    })
  }) {}
  class Room extends Node.Service<Room>()("Room", {
    make: Effect.gen(function*() {
      const seats = yield* Player.each("Seats", Seated), pauses = yield* Player.group("Pauses", Pause)
      const first = yield* Node.state<readonly unknown[]>([])
      yield* Node.connect(Player.of(one).told(Play), ({ card }) => first.update(all => [...all, card]))
      yield* Node.connect(Node.told(Dealt), () => pauses.spawn(one))
      return { said: Effect.flatMap(seats.all, Effect.forEach(seat => seat.said)), first: first.get }
    })
  }) {}
  return Node.simulation(Room, { input: [Table], accepts: [Play, Bid, Dealt] })
}

for (const [name, held, left] of [
  ["everything", "all", []], ["one message", [Play], [new Bid({ coins: 1n }), "lift"]]
] as const) {
  it.effect(`a capture of ${name} holds back that of its player and leaves the rest`, () => Effect.gen(function*() {
    const story = yield* Story.simulate(table(held as "all"), { roster: [one, two] })
    story.submit(new Dealt({ card: "" }))
    story.tick()
    for (const player of [one, two]) {
      for (const act of [new Play({ card: "Fox" }), new Bid({ coins: 1n }), Table.Lift]) story.raise(player, act)
    }
    story.tick()
    assert.deepEqual(story.read(room => room.said), [left, [new Play({ card: "Fox" }), new Bid({ coins: 1n }), "lift"]])
    assert.deepEqual(story.read(room => room.first), [])
  }))
}

it.effect("gives a node an instance of the class, that nobody can change", () => Effect.gen(function*() {
  const story = yield* Story.simulate(table("all"), { roster: [one, two] })
  story.tell(two, new Play({ card: "Fox" }))
  story.tell(one, new Play({ card: "Hare", on: 2 }))
  const [[mine], [other]] = story.read(room => room.said) as [[Play], [Play]]
  assert.ok(mine instanceof Play && other instanceof Play)
  assert.deepEqual([mine.on, other.card, Object.isFrozen(mine)], [2, "Fox", true])
  assert.deepEqual(story.read(room => room.first), ["Hare"])
}))

it("refuses a game in which an action and a message have one name, or that lists a message of its own", () => {
  class Lift extends Message.player("Table.Lift") {}
  class Own extends Message.make("Own") {}
  assert.throws(() => Node.simulation(Match, { input: [Table], accepts: [Play, Bid, Dealt, Lift] }), /Table\.Lift is the name of an action and of a message/)
  assert.throws(() => Node.simulation(Match, { input: [Table], accepts: [Own] } as never), /Own is neither a Message\.player nor a Message\.authority/)
  assert.throws(() => Node.simulation(Match, { input: [Table], accepts: [Play, Play, Bid, Dealt] }), /same tag/)
})

it.effect("refuses to send for a player what the game does not take from one", () => Effect.gen(function*() {
  class Shout extends Message.player("Table.Shout") {}
  const story = yield* Story.simulate(Game, { roster: [one] }), session = yield* Session.run(Game)
  for (const host of [story, session]) assert.throws(() => host.tell(one, new Shout() as never), /Match does not list Table\.Shout in accepts/)
  assert.throws(() => story.tell(one, new Dealt({ card: "Fox" }) as never), TypeError)
}))

it.effect("a page passes a message on for the seat of a branch, or for the one it names", () => Effect.gen(function*() {
  class Ask extends Node.Service<Ask>()("Ask", { make: Effect.succeed({ yes: Seat.tell(new Play({ card: "Fox" })) }) }) {}
  class Page extends Node.Service<Page>()("Page", {
    make: Effect.gen(function*() {
      const match = yield* Session.add("Match", Game)
      yield* Seat.each("Asks", Ask)
      return { match, second: Seat.of(Seat.Id.make(1)).tell(new Play({ card: "Hare" })) }
    })
  }) {}
  const story = yield* Story.run(Browser.node(Page, h => h.p("cards"))).pipe(Effect.provide(Input.layerSeats([{ controls: [TableKeys] }, { controls: [TableKeys] }])))
  yield* story.tick()
  yield* story.click(Ask, ask => ask.yes)
  yield* story.click(Page, page => page.second)
  yield* story.click(Page, new Play({ card: "Owl" }))
  yield* story.tick()
  yield* story.tell(1, new Play({ card: "Rat" }))
  yield* story.tick()
  const log = yield* story.read(page => page.match.read(match => match.log))
  assert.deepEqual(log, Option.some(["0 plays Fox", "0 plays Owl", "1 plays Hare", "1 plays Rat"]))
}))
