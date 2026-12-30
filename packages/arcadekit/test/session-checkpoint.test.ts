/** A checkpoint as untrusted text: what is refused, and what a refusal leaves behind. */
import { Effect, Option, Schema, SchemaGetter } from "effect"
import { describe, expect, it } from "@effect/vitest"
import { Message, Node, Player } from "arcadekit"
import { Story } from "arcadekit/testing"

const you = Player.Id.make("0"), other = Player.Id.make("1")

class Add extends Message.player("Slate.Add", { by: Schema.Int }) {}
class Later extends Message.player("Slate.Later", { by: Schema.Int }) {}
class Added extends Message.make("Added", { by: Schema.Int }) {}

class Tally extends Node.Service<Tally>()("Tally", {
  props: Schema.Struct({ player: Player.Id, cap: Schema.Int }),
  make: Effect.fnUntraced(function*({ player, cap }) {
    const n = yield* Node.state(0, { schema: Schema.Int })
    yield* Node.connect(Player.of(player).told(Add), ({ by }) => n.update(n => Math.min(cap, n + by)))
    return { n: n.get }
  })
}) {}
/** Adds to its total some time after it was asked to. */
class Clerk extends Node.Service<Clerk>()("Clerk", {
  make: Effect.fnUntraced(function*() {
    const total = yield* Node.state(0, { schema: Schema.Int }), next = yield* Node.state(0, { schema: Schema.Int })
    const later = yield* Node.timer("0.1 seconds", Effect.flatMap(next.get, by => total.update(n => n + by)))
    yield* Node.connect(Player.anyone.told(Later), ({ data: { by } }) =>
      Effect.all([next.set(by), later.start(), Node.announce(new Added({ by }))]))
    return { total: total.get }
  })
}) {}
class Board extends Node.Service<Board>()("Board", {
  make: Effect.fnUntraced(function*() {
    const clerk = yield* Clerk.add("Clerk")
    const tallies = yield* Node.group("Tallies", Tally)
    yield* Node.connect(Player.joined, ({ id: player }) => tallies.spawn({ player, cap: 9 }))
    return { total: clerk.total, tallies: Effect.flatMap(tallies.all, all => Effect.forEach(all, tally => tally.n)) }
  })
}) {}
const Boards = Node.simulation(Board, { accepts: [Add, Later], emits: [Added] })

const saved = Effect.gen(function*() {
  const story = yield* Story.simulate(Boards, { seed: 3, roster: [you, other] })
  story.raise(you, new Later({ by: 2 }))
  story.raise(you, new Add({ by: 4 }))
  story.tick(2)
  return story
})

interface Knot {
  id: number
  type: string
  name: string
  props: unknown
  cells: unknown[]
  children: Knot[]
  born?: Record<string, unknown>
}
/** A checkpoint as a forger sees it. */
type Loose = Record<string, unknown> & { players: unknown, tree: Record<string, unknown> & { root: Knot } }

describe("a checkpoint", () => {
  it.effect("is refused by other rules than it was saved with", () => Effect.gen(function*() {
    const save = (yield* saved).checkpoint(), next = yield* Story.simulate(Node.simulation(Board, { accepts: [Add, Later], emits: [Added], version: 2 }))
    expect(() => next.restore(save)).toThrow("InvalidCheckpoint: expected version 2 of Board, found version 1")
  }))

  it.effect("carries on exactly where it was saved, pending timers included", () => Effect.gen(function*() {
    const live = yield* saved, copy = yield* Story.simulate(Boards, { roster: [you, other] })
    copy.restore(live.checkpoint())
    expect(copy.checkpoint()).toBe(live.checkpoint())
    live.tick(6)
    copy.tick(6)
    expect(copy.read(board => board.total)).toBe(2)
    expect(copy.read(board => board.tallies)).toEqual([4, 0])
    expect(copy.checkpoint()).toBe(live.checkpoint())
  }))

  const clerk = ({ tree }: Loose) => tree.root.children[0]!, group = ({ tree }: Loose) => tree.root.children[1]!
  const first = (state: Loose) => group(state).children[0]!, second = (state: Loose) => group(state).children[1]!
  const seat = (id: string, slot: number) => ({ id, slot, here: true })
  const broken: Readonly<Record<string, (state: Loose) => void>> = {
    "another format": state => { state["format"] = 4 },
    "no format": state => { delete state["format"] },
    "another game": state => { state["game"] = "Bored" },
    "a field nobody knows": state => { state["extra"] = 1 },
    "a field nobody knows in the tree": state => { state.tree["extra"] = 1 },
    "a field nobody knows in a node": state => { Object.assign(first(state), { extra: 1 }) },
    "a negative tick": state => { state["tick"] = state.tree["tick"] = -1 },
    "a fractional tick": state => { state["tick"] = state.tree["tick"] = 1.5 },
    "a tick that is not the tree's": state => { state["tick"] = 3 },
    "a tick that lasts no time": state => { state.tree["dt"] = 0 },
    "a seed past 32 bits": state => { state["seed"] = 2 ** 32 },
    "a random state that is not one": state => { state.tree["random"] = 2 ** 32 },
    "players that are not a list": state => { state.players = "0" },
    "a player twice": state => { state.players = state.tree["players"] = [seat("0", 0), seat("0", 1)] },
    "two players in one slot": state => { state.players = state.tree["players"] = [seat("0", 0), seat("1", 0)] },
    "players that are not the tree's": state => { state.players = [seat("0", 0)] },
    "no nodes": state => { Object.assign(state.tree, { root: null }) },
    "another root": state => { state.tree.root.type = "Bored" },
    "a child of another class": state => { clerk(state).type = "Tally" },
    "a child the game does not add": state => {
      const id = Number(state.tree["next"])
      state.tree["next"] = id + 1
      state.tree.root.children.push({ ...clerk(state), id, name: "Boss" })
    },
    "a child twice": state => { state.tree.root.children.push(clerk(state)) },
    "a group member twice": state => { group(state).children.push(first(state)) },
    "group members in another order": state => { group(state).children.reverse() },
    "another id than the node was given": state => { clerk(state).id = 40 },
    "an id that is given out again": state => { state.tree["next"] = second(state).id },
    "a node made after the save": state => { first(state).born!["tick"] = 99 },
    "a group member that does not say when it was made": state => { delete first(state).born },
    "a value of the wrong type": state => { clerk(state).cells[0] = "2" },
    "props of the wrong type": state => { first(state).props = { player: "0", cap: "9" } },
    "props with a field too many": state => { first(state).props = { player: "0", cap: 9, cheat: 1 } },
    "a value too few": state => { clerk(state).cells.pop() },
    "a value too many": state => { clerk(state).cells.push(1) },
    "a timer already due": state => { clerk(state).cells[2] = { left: 0, every: 0 } },
    "a timer that is none": state => { clerk(state).cells[2] = "soon" },
    "a timer with a field too many": state => { clerk(state).cells[2] = { left: 3, every: 0, cheat: true } },
    "a part that nothing uses": state => { state.tree["servers"] = { Physics9D: null } }
  }

  it.effect.each(Object.keys(broken))("refuses %s and keeps the game it had", name => Effect.gen(function*() {
    const story = yield* saved, before = story.checkpoint()
    const state = JSON.parse(before) as Loose
    broken[name]!(state)
    expect(JSON.stringify(state)).not.toBe(before)
    expect(() => story.restore(JSON.stringify(state))).toThrow(expect.objectContaining({ _tag: "InvalidCheckpoint" }))
    expect(story.checkpoint()).toBe(before)
  }))

  /** A schema, a value it holds, and what the checkpoint says for it. */
  const held: Readonly<Record<string, readonly [Schema.ConstraintCodec<unknown, unknown>, unknown, unknown]>> = {
    "a bigint": [Schema.BigInt, 3n, "3"],
    "a bigint far inside": [Schema.Record(Schema.String, Schema.Array(Schema.BigInt)), { a: [1n, 2n] }, { a: ["1", "2"] }],
    "an Infinity": [Schema.Number, -Infinity, "-Infinity"],
    "an Infinity where null fits too": [Schema.NullOr(Schema.Number), Infinity, "Infinity"],
    "an undefined that has to be there": [Schema.UndefinedOr(Schema.Int), undefined, null],
    // What JSON holds is saved and read as it always was, also where the form of a bigint or an undefined looks the same.
    "a null where undefined fits too": [Schema.NullOr(Schema.UndefinedOr(Schema.Int)), null, null],
    "a text that could be a bigint": [Schema.Union([Schema.BigInt, Schema.String]), "3", "3"],
    "a text that could be a number": [Schema.Union([Schema.Number, Schema.String]), "Infinity", "Infinity"]
  }

  /** A game that keeps one value, in its own state and in the props of a node that joined. */
  const keeping = <A>(schema: Schema.ConstraintCodec<A, unknown>, value: A) => {
    class Coin extends Node.Service<Coin>()("Coin", {
      props: Schema.Struct({ held: schema }), make: ({ held }) => Effect.succeed({ held })
    }) {}
    class Safe extends Node.Service<Safe>()("Safe", {
      make: Effect.fnUntraced(function*() {
        const held = yield* Node.state(value, { schema })
        const coins = yield* Node.group("Coins", Coin)
        yield* Node.connect(Player.joined, () => coins.spawn({ held: value }))
        return { held: held.get, coins: Effect.map(coins.all, all => all.map(coin => coin.held)) }
      })
    }) {}
    return Node.simulation(Safe)
  }

  it.effect.each(Object.keys(held))("gives back %s", name => Effect.gen(function*() {
    const [schema, value, written] = held[name]!
    const story = yield* Story.simulate(keeping(schema, value), { roster: [you] })
    story.tick()
    const text = story.checkpoint(), { tree: { root } } = JSON.parse(text) as Loose
    expect(root.cells).toEqual([written])
    expect(root.children[0]!.children[0]!.props).toEqual({ held: written })
    story.restore(text)
    expect(story.read(safe => safe.held)).toEqual(value)
    expect(story.read(safe => safe.coins)).toEqual([value])
    expect(story.checkpoint()).toBe(text)
  }))

  it.effect("refuses a bigint that would come back as text, and a text that would come back as a bigint", () => Effect.gen(function*() {
    const either = Schema.Union([Schema.BigInt, Schema.String])
    const pair = yield* Story.simulate(keeping(Schema.Struct({ one: either, other: either }), { one: 3n, other: "gold" }))
    expect(() => pair.checkpoint()).toThrow(/same form in JSON/)
    const beside = yield* Story.simulate(keeping(Schema.Struct({ one: either, other: Schema.BigInt }), { one: "3", other: 1n }))
    expect(() => beside.checkpoint()).toThrow(/same form in JSON/)
  }))

  it.effect("leaves an undefined field out, also beside a bigint and where null fits too", () => Effect.gen(function*() {
    const Hunt = Schema.Struct({
      bounty: Schema.Union([Schema.Int, Schema.BigInt]), target: Schema.optional(Schema.NullOr(Schema.Int))
    })
    for (const bounty of [3, 3n]) {
      const story = yield* Story.simulate(keeping(Hunt, { bounty, target: undefined }))
      story.restore(story.checkpoint())
      expect(story.read(safe => safe.held)).toStrictEqual({ bounty })
    }
  }))

  it.effect("asks for a schema where JSON does not hold a value, and names the node", () => Effect.gen(function*() {
    class Vault extends Node.Service<Vault>()("Vault", { make: () => Effect.asVoid(Node.state(3n)) }) {}
    class Bank extends Node.Service<Bank>()("Bank", { make: () => Vault.add("Vault") }) {}
    const story = yield* Story.simulate(Node.simulation(Bank))
    expect(() => story.checkpoint()).toThrow(/^Bank\/Vault: .*Give Node\.state a `schema`/)
  }))

  it.effect("carries a bigint that waits for a timer", () => Effect.gen(function*() {
    class Bank extends Node.Service<Bank>()("Bank", {
      make: Effect.fnUntraced(function*() {
        const due = yield* Node.state(Option.some(5n), { schema: Schema.Option(Schema.BigInt) }), paid = yield* Node.state("")
        yield* Node.after("0.05 seconds", Effect.flatMap(due.get, coins =>
          paid.set(`${typeof Option.getOrThrow(coins)} ${Option.getOrThrow(coins)}`)))
        return { paid: paid.get }
      })
    }) {}
    const story = yield* Story.simulate(Node.simulation(Bank), { roster: [you] })
    story.restore(story.checkpoint())
    story.tick(3)
    expect(story.read(bank => bank.paid)).toBe("bigint 5")
  }))

  it.effect("refuses text that is not JSON", () => Effect.gen(function*() {
    const story = yield* saved
    expect(() => story.restore("{")).toThrow(expect.objectContaining({ _tag: "InvalidCheckpoint" }))
  }))
})

it.effect("runs a codec at the boundary only, never between two ticks", () => Effect.gen(function*() {
  let encoded = 0, decoded = 0
  const Level = Schema.String.pipe(Schema.decodeTo(Schema.Int, {
    decode: SchemaGetter.transform((text: string) => (decoded++, Number(text))),
    encode: SchemaGetter.transform((level: number) => (encoded++, String(level)))
  }))
  class Climb extends Node.Service<Climb>()("Climb", {
    make: Effect.fnUntraced(function*() {
      const level = yield* Node.state(1, { schema: Level })
      yield* Node.process(level.update(n => n + 1))
      return { level: level.get }
    })
  }) {}
  const story = yield* Story.simulate(Node.simulation(Climb))
  story.tick(5)
  expect([encoded, decoded]).toEqual([0, 0])
  const text = story.checkpoint()
  expect(text).toContain("\"cells\":[\"6\"]")
  expect([encoded, decoded]).toEqual([1, 0])
  story.restore(text)
  expect(story.read(climb => climb.level)).toBe(6)
  expect([encoded, decoded]).toEqual([1, 1])
}))
