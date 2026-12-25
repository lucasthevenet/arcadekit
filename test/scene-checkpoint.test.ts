/** Checkpoint format 5 as untrusted text: what is refused, by what, and what a refusal leaves behind. */
import { Effect, Schema, SchemaGetter } from "effect"
import { describe, expect, it } from "@effect/vitest"
import { Input, Message, Player, Scene } from "arcadekit"
import { Story } from "arcadekit/testing"

const you = Player.Id.make("0")

const Slate = Input.actions("Slate", { Add: Input.choice({ by: Schema.Int }), Later: Input.choice({ by: Schema.Int }) })
class Tick extends Message.make("Tick", { by: Schema.Int }) {}
class Added extends Message.make("Added", { by: Schema.Int }) {}

const Tally = Scene.simulation({
  name: "Tally", key: Player.Id, props: Schema.Struct({ cap: Schema.Int }), model: Schema.Struct({ n: Schema.Int }),
  input: { Add: Slate.Add }
})
const TallyLogic = Tally.logic({ init: () => ({ n: 0 }), on: { Add: ($, { by }) => $.evolve({ n: n => n + by }) } })
const Board = Scene.simulation({
  name: "Board", model: Schema.Struct({ total: Schema.Int, open: Schema.Boolean }),
  input: { Later: Slate.Later }, accepts: [Tick], emits: [Added]
})
const BoardLogic = Board.logic({
  init: () => ({ total: 0, open: true }),
  children: ({ model, players }) => ({
    tallies: model.open ? players.map(player => Scene.child(TallyLogic, { key: player, props: { cap: 9 } })) : []
  }),
  on: {
    Tick: ($, { by }) => $.evolve({ total: n => n + by }),
    Later: ($, { by }) => $.after("later", 5, new Tick({ by })).emit(new Added({ by }))
  }
})

const saved = () => Effect.gen(function*() {
  const story = yield* Story.simulate(BoardLogic, { seed: 3, roster: [you] })
  story.raise(you, Slate.Later({ by: 2 }))
  story.raise(you, Slate.Add({ by: 4 }))
  story.tick(2)
  return story
})

type Loose = Record<string, unknown> & { nodes: Record<string, unknown>[] }

describe("scene checkpoint", () => {
  it.effect("carries on exactly where it was saved, pending timers included", () => Effect.gen(function*() {
    const live = yield* saved(), copy = yield* Story.simulate(BoardLogic, { roster: [you] })
    copy.restore(live.checkpoint())
    expect(copy.checkpoint()).toBe(live.checkpoint())
    live.tick(6)
    copy.tick(6)
    expect(copy.model(Board)).toEqual({ total: 2, open: true })
    expect(copy.checkpoint()).toBe(live.checkpoint())
  }))

  const broken: Readonly<Record<string, (state: Loose) => void>> = {
    "another format": state => { state["format"] = 4 },
    "no format": state => { delete state["format"] },
    "another scene": state => { state["scene"] = "Bored" },
    "a field nobody knows": state => { state["extra"] = 1 },
    "a negative tick": state => { state["tick"] = -1 },
    "a fractional tick": state => { state["tick"] = 1.5 },
    "a seed past 32 bits": state => { state["seed"] = 2 ** 32 },
    "a roster that is not a list": state => { state["roster"] = "0" },
    "a member twice": state => { state["roster"] = ["0", "0"] },
    "no nodes": state => { state.nodes = [] },
    "a root under another name": state => { state.nodes[0]!["path"] = "Bored" },
    "a child the model does not select": state => { state.nodes[0]!["model"] = { total: 0, open: false } },
    "a child the model selects and the save lacks": state => { state.nodes.pop() },
    "a node twice": state => { state.nodes.push(state.nodes[1]!) },
    "children before their parent": state => { state.nodes.reverse() },
    "another key than the path says": state => { state.nodes[1]!["key"] = "9" },
    "a model of the wrong shape": state => { state.nodes[0]!["model"] = { total: "2", open: true } },
    "a model with a field too many": state => { state.nodes[0]!["model"] = { total: 2, open: true, cheat: 1 } },
    "a node mounted after the save": state => { state.nodes[1]!["mounted"] = 99 },
    "a random state that is not one": state => { state.nodes[0]!["random"] = -1 },
    "a timer already due": state => { state.nodes[0]!["timers"] = [{ key: "later", due: 1, tag: "Tick", body: { _tag: "Tick", by: 1 } }] },
    "a timer for no message": state => { state.nodes[0]!["timers"] = [{ key: "later", due: 9, tag: "Tock" }] },
    "a timer for input, which only a player gives": state => {
      state.nodes[0]!["timers"] = [{ key: "later", due: 9, tag: "Later", body: { by: 1 } }]
    },
    "a timer whose message has another tag": state => {
      state.nodes[0]!["timers"] = [{ key: "later", due: 9, tag: "Tick", body: { _tag: "Added", by: 1 } }]
    },
    "a timer whose message has a field too many": state => {
      state.nodes[0]!["timers"] = [{ key: "later", due: 9, tag: "Tick", body: { _tag: "Tick", by: 1, cheat: true } }]
    },
    "one timer key twice": state => {
      const timer = { key: "later", due: 9, tag: "Tick", body: { _tag: "Tick", by: 1 } }
      state.nodes[0]!["timers"] = [timer, timer]
    }
  }

  it.effect.each(Object.keys(broken))("refuses %s and keeps the game it had", name => Effect.gen(function*() {
    const story = yield* saved(), before = story.checkpoint()
    const state = JSON.parse(before) as Loose
    broken[name]!(state)
    expect(JSON.stringify(state)).not.toBe(before)
    expect(() => story.restore(JSON.stringify(state))).toThrow(expect.objectContaining({ _tag: "InvalidCheckpoint" }))
    expect(story.checkpoint()).toBe(before)
  }))

  /** A field of a model, a value it holds, and what the checkpoint says for it. */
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

  it.effect.each(Object.keys(held))("gives back %s", name => Effect.gen(function*() {
    const [field, value, written] = held[name]!
    const Safe = Scene.simulation({ name: "Safe", model: Schema.Struct({ held: field }) })
    const story = yield* Story.simulate(Safe.logic({ init: () => ({ held: value }) }), { roster: [you] })
    const text = story.checkpoint()
    expect((JSON.parse(text) as Loose).nodes[0]!["model"]).toEqual({ held: written })
    story.restore(text)
    expect(story.model(Safe)).toEqual({ held: value })
    expect(story.checkpoint()).toBe(text)
  }))

  it.effect("refuses a bigint that would come back as text, and a text that would come back as a bigint", () => Effect.gen(function*() {
    const Either = Schema.Union([Schema.BigInt, Schema.String])
    const Pair = Scene.simulation({ name: "Pair", model: Schema.Struct({ one: Either, other: Either }) })
    const Beside = Scene.simulation({ name: "Beside", model: Schema.Struct({ one: Either, other: Schema.BigInt }) })
    const pair = yield* Story.simulate(Pair.logic({ init: () => ({ one: 3n, other: "gold" }) }), { roster: [you] })
    expect(() => pair.checkpoint()).toThrow(/same form in JSON/)
    const beside = yield* Story.simulate(Beside.logic({ init: () => ({ one: "3", other: 1n }) }), { roster: [you] })
    expect(() => beside.checkpoint()).toThrow(/same form in JSON/)
  }))

  it.effect("leaves an undefined field out, also beside a bigint and where null fits too", () => Effect.gen(function*() {
    const Hunt = Scene.simulation({
      name: "Hunt",
      model: Schema.Struct({ bounty: Schema.Union([Schema.Int, Schema.BigInt]), target: Schema.optional(Schema.NullOr(Schema.Int)) })
    })
    for (const bounty of [3, 3n]) {
      const story = yield* Story.simulate(Hunt.logic({ init: () => ({ bounty, target: undefined }) }), { roster: [you] })
      story.restore(story.checkpoint())
      expect(story.model(Hunt)).toStrictEqual({ bounty })
    }
  }))

  it.effect("carries a bigint in a message that a timer still holds", () => Effect.gen(function*() {
    class Paid extends Message.make("Paid", { coins: Schema.BigInt }) {}
    const Bank = Scene.simulation({ name: "Bank", model: Schema.Struct({ paid: Schema.String }), accepts: [Paid] })
    const story = yield* Story.simulate(Bank.logic({
      init: $ => {
        $.after("pay", 3, new Paid({ coins: 5n }))
        return { paid: "" }
      },
      on: { Paid: ($, { coins }) => $.set({ paid: `${typeof coins} ${coins}` }) }
    }), { roster: [you] })
    story.restore(story.checkpoint())
    story.tick(3)
    expect(story.model(Bank)).toEqual({ paid: "bigint 5" })
  }))

  it.effect("refuses a member twice in a scene with no children", () => Effect.gen(function*() {
    const Lone = Scene.simulation({ name: "Lone" })
    const story = yield* Story.simulate(Lone.logic({}), { roster: [you] })
    const forged = JSON.stringify({ ...JSON.parse(story.checkpoint()) as object, roster: [you, you] })
    expect(() => story.restore(forged)).toThrow(/twice/)
  }))

  it.effect("refuses text that is not JSON", () => Effect.gen(function*() {
    const story = yield* saved()
    expect(() => story.restore("{")).toThrow(expect.objectContaining({ _tag: "InvalidCheckpoint" }))
  }))
})

it.effect("runs a codec at the boundary only, never between two ticks", () => Effect.gen(function*() {
  let encoded = 0, decoded = 0
  const Level = Schema.String.pipe(Schema.decodeTo(Schema.Int, {
    decode: SchemaGetter.transform((text: string) => (decoded++, Number(text))),
    encode: SchemaGetter.transform((level: number) => (encoded++, String(level)))
  }))
  const Climb = Scene.simulation({ name: "Climb", model: Schema.Struct({ level: Level }) })
  const story = yield* Story.simulate(Climb.logic({ init: () => ({ level: 1 }), step: $ => $.evolve({ level: n => n + 1 }) }))
  story.tick(5)
  expect([encoded, decoded]).toEqual([0, 0])
  const text = story.checkpoint()
  expect(text).toContain("\"level\":\"6\"")
  expect([encoded, decoded]).toEqual([1, 0])
  story.restore(text)
  expect(story.model(Climb)).toEqual({ level: 6 })
  expect([encoded, decoded]).toEqual([1, 1])
}))
