import { strict as assert } from "node:assert"
import { it } from "@effect/vitest"
import { Deferred, Effect, Option, Result, Schema } from "effect"
import { Simulation, Policy } from "arcadekit"
import { Dialogue } from "arcadekit/dialogue"
import { Multiplayer } from "arcadekit/multiplayer"
import { Quest } from "arcadekit/quests"
import { Save } from "arcadekit/save"
import { Answer, Claimed, context, Ferry, lamps, Log, Radio, Signal } from "../examples/dialogue.ts"

const ok = Result.getOrThrow
function failed<A, E>(result: Result.Result<A, E>) {
  assert.ok(Result.isFailure(result))
  return result.failure
}
const Talk = Dialogue.define({
  name: "Store", initial: "shop",
  context: Schema.Struct({ coins: Schema.Int }),
  nodes: {
    shop: { speaker: "Mira", text: "A ticket?", choices: [
      { id: "ask", text: "How much?", to: "price", once: true },
      { id: "buy", text: "Buy", to: "exit", when: ({ coins }) => coins >= 2 }
    ] },
    price: { text: "Two coins.", next: "shop" },
    exit: { text: "Safe travels!" }
  }
})
const rich = { coins: 2 }, poor = { coins: 1 }
const start = Talk.initial()

it("dialogue rechecks world conditions, retains authored order and never consumes a blocked choice", () => {
  const line = Talk.view(start, rich)
  assert.equal(line.speaker, "Mira")
  assert.deepEqual(line.choices.map(c => c.reply.choice), ["ask", "buy"])
  const buy = line.choices[1]!.reply
  assert.ok(line.choices[1]!.enabled)
  assert.equal(Talk.view(start, poor).choices[1]!.enabled, false)
  const error = failed(Talk.respond(start, buy, poor))
  assert.ok(Schema.is(Talk.failure)(error))
  assert.equal(error._tag, "Unavailable")
  const end = ok(Talk.respond(start, buy, rich))
  assert.ok(Talk.view(end, rich).ended)
  assert.equal(Talk.view(end, rich).next, null)
  assert.equal(Talk.view(start, rich).ended, false)
  assert.ok(Object.isFrozen(line.choices[0]!.reply))
  assert.throws(() => Talk.view(start, { coins: 1.5 }))
})

it("returning to a line invalidates outstanding replies and remembers one-time choices after a save", () => {
  const before = Talk.view(start, rich)
  const ask = before.choices[0]!.reply
  const price = ok(Talk.respond(start, ask, rich))
  const next = Talk.view(price, rich).next!
  assert.deepEqual(next, { node: "price", turn: 1, choice: null })
  const again = ok(Talk.respond(price, next, rich))
  const saved = Schema.decodeUnknownSync(Talk.schema)(JSON.parse(JSON.stringify(again)))
  assert.deepEqual(Talk.view(saved, poor).choices.map(c => c.text), ["Buy"])
  assert.deepEqual(failed(Talk.respond(saved, before.choices[1]!.reply, rich)), { _tag: "Stale", turn: 2 })
  assert.deepEqual(failed(Talk.respond(saved, { ...ask, turn: 2 }, rich)), { _tag: "AlreadyUsed" })
  assert.equal(ok(Talk.respond(saved, Talk.view(saved, rich).choices[0]!.reply, rich)).node, "exit")
})

it("the same choice ID can be used once per node, including in a loop without world context", () => {
  const echo = Dialogue.define({ name: "Echo", initial: "left", nodes: {
    left: { text: "Hello?", choices: [{ id: "again", text: "Again", to: "right", once: true }] },
    right: { text: "Hello!", choices: [{ id: "again", text: "Again", to: "left", once: true }] }
  } })
  let cursor = echo.initial()
  for (let i = 0; i < 2; i++) cursor = ok(echo.respond(cursor, echo.view(cursor).choices[0]!.reply))
  assert.equal(echo.view(cursor).ended, true)
  assert.equal(cursor.used.length, 2)
  const solo = Dialogue.define({ name: "Sign", initial: "here", nodes: { here: { text: "Closed" } } })
  assert.ok(solo.view(solo.initial()).ended)
  assert.equal(Schema.is(solo.reply)({ node: "here", turn: 0, choice: null }), false)
})

it("malformed graphs, mismatched replies and corrupt one-time history fail validation", () => {
  const define = (node: unknown) => Dialogue.define({ name: "Example", initial: "a", nodes: { a: node as never } })
  const edge = { id: "e", text: "Hi", to: "a" }
  for (const changes of [
    { text: "" }, { next: "missing" }, { choices: [] }, { choices: [edge, edge] }, { choices: [edge], next: "a" },
    { choices: [{ ...edge, once: 1 }] }, { choices: [{ ...edge, to: "b" }] }, { choices: [{ ...edge, when: true }] }
  ]) assert.throws(() => define({ text: "Line", ...changes }))
  assert.throws(() => Dialogue.define({ name: "X", initial: "a", nodes: { a: { text: "A" }, b: { text: "B" } } }))
  for (const bad of [
    { node: "price", turn: 1, choice: "buy" }, { node: "shop", turn: -1, choice: "ask" },
    { node: "exit", turn: 2, choice: null }, { node: "shop", turn: 0, choice: "go" }
  ]) {
    assert.equal(Schema.is(Talk.reply)(bad), false)
    assert.throws(() => Talk.respond(start, bad as never, rich))
  }
  const item = { node: "shop", choice: "ask" }
  for (const patch of [
    { turn: -1 }, { node: "exit" }, { used: [item] }, { turn: 2, used: [item, item] },
    { turn: 1, used: [{ ...item, choice: "buy" }] }, { dialogue: "Wrong" }
  ]) assert.equal(Schema.is(Talk.schema)({ ...start, ...patch }), false)
})

const Jobs = Quest.define({
  name: "Winter", quests: {
    Bake: { objectives: { bread: 4, cake: 1 } }, Pack: { objectives: { box: 1 } },
    Ship: { requires: ["Bake", "Pack"], objectives: { parcel: 2 } }
  }
})
const bread = { quest: "Bake", objective: "bread" } as const

it("all prerequisites require a claim, and rewards cannot be claimed twice", () => {
  let s = Jobs.initial()
  assert.deepEqual(Jobs.view(s, "Ship").missing, ["Bake", "Pack"])
  const locked = failed(Jobs.accept(s, "Ship"))
  assert.deepEqual(locked, { _tag: "Locked", quest: "Ship", requires: "Bake" })
  assert.ok(Schema.is(Jobs.failure)(locked))
  assert.equal(failed(Jobs.advance(s, bread))._tag, "NotActive")
  s = ok(Jobs.accept(s, "Bake"))
  assert.equal(failed(Jobs.accept(s, "Bake"))._tag, "AlreadyActive")
  s = ok(Jobs.advance(s, bread, 2))
  assert.equal(failed(Jobs.claim(s, "Bake"))._tag, "NotReady")
  s = ok(Jobs.advance(s, bread, Number.MAX_SAFE_INTEGER))
  assert.equal(Jobs.view(s, "Bake").objectives[0]!.current, 4)
  const full = failed(Jobs.advance(s, bread))
  assert.ok(Schema.is(Jobs.failure)(full))
  assert.deepEqual(full, { _tag: "ObjectiveComplete", ...bread })
  s = ok(Jobs.advance(s, { quest: "Bake", objective: "cake" }))
  assert.equal(Jobs.status(s, "Bake"), "Ready")
  assert.equal(Jobs.status(s, "Ship"), "Locked")
  s = ok(Jobs.claim(s, "Bake"))
  assert.equal(Jobs.view(s, "Bake").objectives[0]!.current, 4)
  for (const op of [Jobs.claim, Jobs.accept, Jobs.abandon]) assert.equal(failed(op(s, "Bake"))._tag, "AlreadyCompleted")
  assert.deepEqual(Jobs.view(s, "Ship").missing, ["Pack"])
  s = ok(Jobs.accept(s, "Pack"))
  s = ok(Jobs.advance(s, { quest: "Pack", objective: "box" }))
  assert.equal(Jobs.status(s, "Ship"), "Locked")
  s = ok(Jobs.claim(s, "Pack"))
  assert.equal(Jobs.status(s, "Ship"), "Available")
  assert.equal(Jobs.status(ok(Jobs.accept(s, "Ship")), "Ship"), "Active")
})

it("abandoning a quest clears only its own unclaimed counters", () => {
  const initial = Jobs.initial()
  const active = ok(Jobs.accept(ok(Jobs.accept(initial, "Pack")), "Bake"))
  const part = ok(Jobs.advance(active, bread, 2))
  assert.equal(part.entries.Pack, active.entries.Pack)
  const reset = ok(Jobs.abandon(part, "Bake"))
  assert.equal(Jobs.status(reset, "Bake"), "Available")
  assert.equal(Jobs.status(reset, "Pack"), "Active")
  assert.deepEqual(ok(Jobs.accept(reset, "Bake")), active)
  assert.equal(Jobs.status(initial, "Pack"), "Available")
  assert.ok(Object.isFrozen(part.entries.Bake))
})

it("a journal rejects cycles, missing prerequisites, impossible counts and mismatched objective IDs", () => {
  const rule = { objectives: { n: 1 } }
  assert.throws(() => Quest.define({ name: "X", quests: {} }))
  assert.throws(() => Quest.define({ name: "X", quests: { A: { objectives: {} } } }))
  for (const n of [0, -1, 1.5, NaN, Number.MAX_SAFE_INTEGER + 1]) {
    assert.throws(() => Quest.define({ name: "X", quests: { A: { objectives: { n } } } }))
    assert.throws(() => Jobs.advance(Jobs.initial(), bread, n))
  }
  assert.throws(() => Quest.define({ name: "X", quests: {
    A: { ...rule, requires: ["B"] }, B: { ...rule, requires: ["A"] }
  } }))
  assert.throws(() => Quest.define({ name: "X", quests: { A: { ...rule, requires: ["B" as never] } } }))
  assert.throws(() => Quest.define({ name: "X", quests: { A: rule, B: { ...rule, requires: ["A", "A"] } } }))
  assert.equal(Schema.is(Jobs.objective)({ quest: "Bake", objective: "box" }), false)
  assert.throws(() => Jobs.advance(Jobs.initial(), { quest: "Ship", objective: "bread" } as never))
  const s = Jobs.initial()
  const decode = Schema.decodeUnknownSync(Jobs.schema, { onExcessProperty: "error" })
  for (const patch of [
    { Ship: "Completed" }, { Ship: { parcel: 0 } }, { Bake: { bread: 1 } }, { Bake: { bread: 5, cake: 1 } },
    { Pack: { box: -1 } }, { Pack: { box: 0, surprise: 1 } }, { Extra: null }
  ]) assert.throws(() => decode({ ...s, entries: { ...s.entries, ...patch } }))
  assert.throws(() => Jobs.view({ ...s, journal: "Other" } as never, "Ship"))
})

const help = { node: "welcome", turn: 0, choice: "help" } as const
const bell = { node: "lights", turn: 1, choice: "bell" } as const
const answer = (reply: typeof Radio.reply.Type) => new Answer({ reply })

it.effect("a mid-quest save resumes at the same prompt, including rejected and repeated actions", () => Effect.gen(function*() {
  const [a, b, c] = lamps.map(lamp => new Signal({ lamp }))
  const begin = Ferry.step(Ferry.initial({}), { actions: [answer(help), a!, a!, answer(bell)].map(Ferry.local) })
  assert.deepEqual(begin.receipts.map(r => r._tag === "Rejected" ? r.reason._tag : r._tag),
    ["Accepted", "Accepted", "QuestBlocked", "RadioBlocked"])
  const saved = begin.state.model
  assert.equal(Log.status(saved.log, "Beacons"), "Active")
  assert.equal(Radio.view(saved.radio, context(saved)).choices[0]!.enabled, false)
  const profile = Save.define("ferry", { version: 1, schema: Ferry.spec.model })
  const model = yield* Effect.gen(function*() {
    yield* profile.write({ slot: "dock", value: saved, expectedRevision: 0 })
    return Option.getOrThrow(yield* profile.read("dock")).value
  }).pipe(Effect.provide(Save.memory))
  const resume = yield* Ferry.restore(Ferry.checkpoint(begin.state))
  assert.deepEqual(resume.model, model)
  const batch = { actions: [b!, c!, answer(bell), answer(bell)].map(Ferry.local) }
  const frame = Ferry.step(resume, batch)
  assert.deepEqual(frame.receipts.map(r => r._tag), ["Accepted", "Accepted", "Accepted", "Rejected"])
  assert.equal(frame.state.model.badges, 1)
  assert.equal(Log.status(frame.state.model.log, "Crossing"), "Available")
  assert.equal(Ferry.checkpoint(frame.state), Ferry.checkpoint(Ferry.step(begin.state, batch).state))
}))

it.effect("a late question retracts a predicted quest reward before the confirmed authority policy runs", () =>
  Effect.gen(function*() {
    const rewards: string[] = []
    const paid = yield* Deferred.make<void>()
    const policy = Policy.on(Ferry, Claimed).make(({ event }) => Effect.gen(function*() {
      rewards.push(event.quest)
      yield* Deferred.succeed(paid, undefined)
    }))
    const rules = Multiplayer.bind(Multiplayer.define(Simulation.fromScene(Ferry).pipe(Simulation.withPolicy(policy)), {
      maxPlayers: 2, input: {}, hashInterval: 1
    }), ["first", "second"])
    const host = yield* Multiplayer.host(rules, {}, { match: "pier" })
    const snapshot = yield* host.snapshot("first")
    const first = yield* Multiplayer.client(rules, "first", snapshot)
    const second = yield* Multiplayer.client(rules, "second", yield* host.snapshot("second"))
    yield* first.player.send(answer({ node: "welcome", turn: 0, choice: "ask" }))
    const ask = yield* first.step()
    for (const command of [help, ...lamps, bell]) yield* second.player.send(typeof command === "string" ? new Signal({ lamp: command }) : answer(command))
    const light = yield* second.step()
    yield* host.receive("second", light.packet)
    yield* host.step()
    assert.equal(yield* host.read(s => s.predicted.model.badges), 1)
    const correction = yield* host.receive("first", ask.packet)
    assert.deepEqual(correction.rollback, { from: 1, through: 1 })
    assert.equal(yield* host.read(s => s.predicted.model.badges), 0)
    const packet = yield* host.confirm()
    yield* first.receive(packet)
    yield* second.receive(packet)
    assert.deepEqual(rewards, [])
    assert.equal(yield* second.read(s => s.predicted.model.radio.node), "passengers")
    const answers = [
      { node: "passengers", turn: 1, choice: null }, { ...help, turn: 2 }, ...lamps, { ...bell, turn: 3 }
    ] as const
    for (const command of answers) yield* second.player.send(typeof command === "string" ? new Signal({ lamp: command }) : answer(command))
    const retry = yield* second.step()
    yield* host.receive("second", retry.packet)
    yield* host.step()
    const confirmed = yield* host.confirm()
    yield* first.receive(confirmed)
    yield* second.receive(confirmed)
    yield* second.receive(confirmed)
    yield* Deferred.await(paid)
    assert.deepEqual(rewards, ["Beacons"])
    assert.equal(yield* first.read(s => s.predicted.model.badges), 1)
    assert.equal(yield* first.checkpoint, yield* host.checkpoint)
    assert.equal(yield* second.checkpoint, yield* host.checkpoint)
  }))
