import { strict as assert } from "node:assert"
import { it } from "@effect/vitest"
import { Deferred, Effect, Option, Result, Schema } from "effect"
import { Input, Policy, Session } from "arcadekit"
import { Dialogue } from "arcadekit/dialogue"
import { Quest } from "arcadekit/quests"
import { Replay } from "arcadekit/replay"
import { Save } from "arcadekit/save"
import {
  Claimed, context, FerryGame, lamps, Log, night, Radio, Watch
} from "./fixtures/dialogue/dialogue.ts"
import { present } from "../packages/arcadekit/src/internal/kernel/players.js"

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
const answer = (reply: typeof Radio.reply.Type) => Watch.Answer({ reply })

/** The keepers earn one badge per claimed quest, whatever they do. */
const honest = ({ log, badges }: typeof night.Type) =>
  assert.equal(badges, Log.ids.filter(quest => Log.status(log, quest) === "Completed").length)

/** Hand one keeper's turns to a session, one a tick as the page does, and take the facts those ticks confirmed. */
const turn = (
  game: Pick<Session.Running, "press" | "tick" | "drain"> & { readonly state: { readonly model: typeof night.Type } },
  ...inputs: readonly Input.Pressable[]
) =>
  Effect.gen(function*() {
    for (const input of inputs) {
      game.press("0", input)
      yield* game.tick()
      honest(game.state.model)
    }
    return game.drain().map(fact => fact.tag)
  })

it.effect("a mid-quest save resumes at the same prompt, including rejected and repeated answers", () => Effect.gen(function*() {
  const [a, b, c] = lamps.map(lamp => Watch.Signal({ lamp }))
  const game = yield* Session.run(Session.local(FerryGame), {})
  assert.deepEqual(yield* turn(game, answer(help), a!, a!, answer(bell)),
    ["Answered", "Accepted", "Flashed", "QuestBlocked", "RadioBlocked"])
  const saved = game.state.model
  assert.equal(Log.status(saved.log, "Beacons"), "Active")
  assert.equal(Radio.view(saved.radio, context(saved)).choices[0]!.enabled, false)
  const profile = Save.define("ferry", { version: 1, schema: night })
  const model = yield* Effect.gen(function*() {
    yield* profile.write({ slot: "dock", value: saved, expectedRevision: 0 })
    return Option.getOrThrow(yield* profile.read("dock")).value
  }).pipe(Effect.provide(Save.memory))
  // A session resumed from the checkpoint stands exactly where the saved one does, and goes on the same way.
  const resumed = yield* Session.run(Session.local(FerryGame, { resume: game.checkpoint() }), {})
  assert.deepEqual(resumed.state.model, model)
  const batch = [b!, c!, answer(bell), answer(bell)] as const
  assert.deepEqual(yield* turn(resumed, ...batch), ["Flashed", "Flashed", "Answered", "Claimed", "RadioBlocked"])
  const after = resumed.state.model
  assert.equal(after.badges, 1)
  assert.equal(Log.status(after.log, "Crossing"), "Available")
  yield* turn(game, ...batch)
  assert.equal(resumed.checkpoint(), game.checkpoint())
}))

it.effect("a late question retracts a predicted quest reward before the confirmed authority policy runs", () =>
  Effect.gen(function*() {
    const rewards: string[] = []
    const paid = yield* Deferred.make<void>()
    const reward = Policy.onConfirmed(FerryGame, Claimed, ({ message }) =>
      Effect.gen(function*() {
        rewards.push(message.quest)
        yield* Deferred.succeed(paid, undefined)
        return []
      }))
    // Two keepers share the radio. This machine is the authority, so it predicts and runs the policies it confirms.
    const game = yield* Session.run(Session.online(FerryGame, { room: "pier", seats: 2 }), {
      role: "authority", policies: [reward], record: true, checkpointInterval: 1
    })
    game.line.enroll(1, present(["0", "1"]))
    /** Three ticks of the second keeper: what they say, every buoy at once, and the bell. */
    const second = (says: readonly Input.Pressable[], bell: Input.Pressable) => Effect.gen(function*() {
      for (const inputs of [says, lamps.map(lamp => Watch.Signal({ lamp })), [bell]]) {
        for (const input of inputs) game.press("1", input)
        yield* game.tick({ "1": Input.neutral })
      }
    })

    // Ticks 1 to 3 as the room first sees them: the second keeper lights every buoy and rings the bell.
    yield* second([answer(help)], answer(bell))
    assert.equal(game.state.model.badges, 1)
    assert.equal(game.progress().confirmed, 0)

    // The first keeper's question for tick 1 arrives late. Confirming those ticks runs them again with the real
    // frame, which retracts the reward before the policy ever sees it.
    game.press("0", answer({ node: "welcome", turn: 0, choice: "ask" }))
    game.line.submit(1, "0", game.outgoing("0", Input.neutral))
    for (const tick of [2, 3]) game.line.submit(tick, "0", Input.neutral)
    yield* game.confirm(3)
    assert.equal(game.state.model.badges, 0)
    assert.deepEqual(game.progress(), {
      confirmed: 3, predicted: 3, rollbacks: 1, mispredicted: 1, corrected: { tick: 1, depth: 3 }, missing: []
    })
    assert.deepEqual(rewards, [])
    assert.equal(game.state.model.radio.node, "passengers")
    // Only the question stands: the help the second keeper offered is stale, and the lamps have no orders to follow.
    assert.deepEqual(game.drain().map(fact => fact.tag),
      ["Answered", "RadioBlocked", "WaitForOrders", "WaitForOrders", "WaitForOrders", "RadioBlocked"])

    // The second keeper answers again from the line the question left behind, and that claim is confirmed.
    yield* second(
      [answer({ node: "passengers", turn: 1, choice: null }), answer({ ...help, turn: 2 })], answer({ ...bell, turn: 3 })
    )
    for (const tick of [4, 5, 6]) game.line.submit(tick, "0", Input.neutral)
    yield* game.confirm(6)
    yield* Deferred.await(paid)
    assert.deepEqual(rewards, ["Beacons"])
    assert.equal(game.state.model.badges, 1)

    // A replay of the recorded frames reaches the same commit, and never runs the policy.
    rewards.length = 0
    const tape = yield* Replay.decode(Replay.encode(game.recording()!))
    const again = yield* Replay.run(FerryGame, tape)
    assert.equal(again.checkpoint, game.checkpoint())
    assert.deepEqual(again.diverged, [])
    assert.deepEqual(rewards, [])
  }))
