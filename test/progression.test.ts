import { strict as assert } from "node:assert"
import { it } from "@effect/vitest"
import { Deferred, Effect, Option, Result, Schema } from "effect"
import { Simulation, Policy } from "arcadekit"
import { Multiplayer } from "arcadekit/multiplayer"
import { Progression } from "arcadekit/progression"
import { Save } from "arcadekit/save"
import { air, canExtend, LeveledUp, Move, ReefRunner, Respec, Train, won } from "../examples/progression.ts"

const Track = Progression.define({
  name: "Pilot",
  levels: [
    { xp: 0, points: 1, unlocks: ["Hangar"] }, { xp: 10 }, { xp: 35, points: 2, unlocks: ["Sky", "Dash"] },
    { xp: 80, points: 1 }, { xp: 100, points: 2, unlocks: ["Orbit"] }
  ],
  skills: {
    Lift: { costs: [1, 2, 3] },
    Turn: { costs: [1], level: 2 },
    Glide: { costs: [1, 2], level: 3, requires: { Lift: 1 } },
    Spin: { costs: [2], requires: { Lift: 2, Turn: 1 } }
  }
})
const ok = Result.getOrThrow
function failed<A, E>(result: Result.Result<A, E>): E {
  assert.ok(Result.isFailure(result))
  assert.ok(Schema.is(Track.failure)(result.failure))
  return result.failure
}
const start = Track.initial()
const full = Track.initial(100)

it("XP crosses every threshold in order, handles exact boundaries and grants each unlock once", () => {
  assert.deepEqual(Track.view(start), { level: 1, floor: 0, next: 10, remaining: 10, points: 1, earned: 1, spent: 0 })
  assert.ok(Track.unlocked(start, "Hangar"))
  assert.equal(Track.gain(start, 0).state, start)
  const below = Track.gain(start, 9)
  assert.deepEqual(below.levels, [])
  assert.equal(Track.view(below.state).remaining, 1)
  const exact = Track.gain(below.state, 1)
  assert.deepEqual(exact.levels, [2])
  assert.equal(exact.points, 0)
  assert.equal(Track.unlocked(exact.state, "Sky"), false)
  const leap = Track.gain(exact.state, 90)
  assert.deepEqual(leap, {
    state: full, gained: 90, overflow: 0, levels: [3, 4, 5], points: 5, unlocks: ["Sky", "Dash", "Orbit"]
  })
  assert.equal(leap.state.ranks, start.ranks)
  assert.deepEqual(Track.view(full), { level: 5, floor: 100, next: null, remaining: 0, points: 6, earned: 6, spent: 0 })
  assert.equal(Track.unlocked(leap.state, "Orbit"), true)
  const capped = Track.gain(leap.state, 100)
  assert.equal(capped.state, leap.state)
  assert.deepEqual(capped, { state: full, gained: 0, overflow: 100, levels: [], points: 0, unlocks: [] })
  assert.equal(Track.view(start).level, 1)
  assert.ok(Object.isFrozen(leap.levels) && Object.isFrozen(leap.unlocks))
})

it("level-only tracks and safe integer caps work without optional systems", () => {
  const cap = Number.MAX_SAFE_INTEGER
  const small = Progression.define({ name: "Pass", levels: [{ xp: 0 }, { xp: cap - 1 }, { xp: cap }] })
  const gain = small.gain(small.initial(cap - 2), cap)
  assert.equal(gain.gained, 2)
  assert.equal(gain.overflow, cap - 2)
  assert.deepEqual(gain.levels, [2, 3])
  assert.ok(Schema.is(small.schema)(gain.state))
  assert.equal(Schema.is(small.schema)({ ...gain.state, ranks: { Extra: 1 } }), false)
  assert.equal(Schema.is(small.skill)("Skill"), false)
  assert.equal(Schema.is(small.unlock)("Unlock"), false)
  const solo = Progression.define({ name: "One", levels: [{ xp: 0, unlocks: ["Free"] }] })
  assert.ok(solo.unlocked(solo.initial(), "Free"))
  assert.equal(solo.gain(solo.initial(), 1).overflow, 1)
})

it("status and train agree on gates, missing ranks, price and maximum rank", () => {
  function denied(s: typeof start, skill: typeof Track.skill.Type) {
    const status = Track.status(s, skill)
    assert.equal(status.ready, false)
    const failure = failed(Track.train(s, skill))
    assert.deepEqual(status.failure, failure)
    return failure
  }
  assert.deepEqual(denied(start, "Glide"), { _tag: "LevelRequired", skill: "Glide", level: 3 })
  assert.deepEqual(denied(full, "Spin"), { _tag: "Prerequisite", skill: "Spin", requires: "Lift", rank: 2 })
  const lift = ok(Track.train(start, "Lift"))
  assert.equal(Track.status(lift, "Lift").cost, 2)
  assert.deepEqual(denied(lift, "Lift"), { _tag: "InsufficientPoints", skill: "Lift", needed: 2, available: 0 })
  const upgrade = Track.gain(lift, 100).state
  assert.equal(Track.view(upgrade).points, 5)
  assert.equal(Track.view(upgrade).spent, 1)
  const max = ok(Track.train(ok(Track.train(upgrade, "Lift")), "Lift"))
  assert.equal(Track.view(max).points, 0)
  assert.equal(Track.status(max, "Lift").cost, null)
  assert.deepEqual(denied(max, "Lift"), { _tag: "MaxRank", skill: "Lift" })
  assert.equal(start.ranks.Lift, 0)
})

it("refund returns the last rank's price and preserves every dependent skill", () => {
  assert.deepEqual(failed(Track.refund(full, "Lift")), { _tag: "NotLearned", skill: "Lift" })
  let s = ok(Track.train(full, "Lift"))
  s = ok(Track.train(s, "Glide"))
  s = ok(Track.train(s, "Lift"))
  const before = Track.view(s)
  const lower = ok(Track.refund(s, "Lift"))
  assert.equal(Track.view(lower).points, before.points + 2)
  assert.deepEqual(failed(Track.refund(lower, "Lift")), { _tag: "RequiredBy", skill: "Lift", dependent: "Glide", rank: 1 })
  assert.deepEqual(Track.respec(lower), full)
  assert.equal(Track.respec(full), full)
  assert.equal(Track.gain(Track.respec(s), 1).points, 0)
  assert.equal(Track.unlocked(Track.respec(s), "Orbit"), true)
  assert.equal(Track.view(ok(Track.refund(lower, "Glide"))).points, 5)
})

it("branches can share prerequisite ranks and compete for the last point", () => {
  const skills = {
    A: { costs: [1, 1] },
    B: { costs: [1], requires: { A: 1 } },
    C: { costs: [1], requires: { A: 2 } },
    D: { costs: [1], requires: { B: 1, C: 1 } },
    E: { costs: [5] }
  }
  const tree = Progression.define({ name: "Tree", levels: [{ xp: 0, points: 5 }], skills })
  let s = tree.initial()
  for (const id of ["A", "A", "B", "C", "D"] as const) s = ok(tree.train(s, id))
  assert.equal(tree.view(s).points, 0)
  assert.equal(tree.status(s, "E").ready, false)
  assert.ok(tree.status(tree.respec(s), "E").ready)
  assert.throws(() => Progression.define({ name: "TooSmall", levels: [{ xp: 0, points: 4 }], skills }), /D exceeds/)
})

it("invalid definitions and unsafe edits fail early, and a definition copies mutable input", () => {
  const levels = [{ xp: 0, points: 2, unlocks: ["Home"] }]
  const skills = { A: { costs: [1] }, B: { costs: [1], requires: { A: 1 } } }
  const saved = Progression.define({ name: "Mutable", levels, skills })
  levels[0]!.unlocks[0] = "Away"
  skills.A.costs[0] = 3
  skills.B.requires.A = 0
  assert.deepEqual(saved.levels[0]!.unlocks, ["Home"])
  assert.equal(saved.get("A").costs[0], 1)
  assert.equal(saved.status(saved.initial(), "B").ready, false)
  assert.ok(Object.isFrozen(saved.get("B").requires))
  const bad = (patch: object) => Progression.define({ name: "Bad", levels: [{ xp: 0, points: 5 }], ...patch })
  for (const levels of [
    [], [{ xp: 1 }], [{ xp: 0 }, { xp: 0 }], [{ xp: 0 }, { xp: 2 }, { xp: 1 }],
    [{ xp: 0 }, { xp: 1.5 }], [{ xp: 0, points: -1 }],
    [{ xp: 0, points: Number.MAX_SAFE_INTEGER }, { xp: 1, points: 1 }],
    [{ xp: 0, unlocks: ["X"] }, { xp: 5, unlocks: ["X"] }]
  ]) assert.throws(() => bad({ levels }))
  for (const rule of [
    { costs: [] }, { costs: [-1] }, { costs: [0] }, { costs: [1], level: 2 },
    { costs: [1], requires: { Missing: 1 } }, { costs: [1], requires: { A: 2 } },
    { costs: [1], requires: { A: 0 } }, { costs: [1], requires: { B: 1 } }
  ]) assert.throws(() => bad({ skills: { A: { costs: [1] }, B: rule } }))
  assert.throws(() => bad({ skills: {
    A: { costs: [1], requires: { B: 1 } }, B: { costs: [1], requires: { A: 1 } }
  } }), /cycle/)
  for (const n of [-1, NaN, Infinity, 0.1, Number.MAX_SAFE_INTEGER + 1]) {
    assert.throws(() => Track.gain(start, n))
    assert.throws(() => Track.initial(n))
  }
  assert.throws(() => Track.initial(101))
  assert.throws(() => Track.unlocked(full, "Missing" as never))
  assert.throws(() => Track.train(full, "Missing" as never))
})

it("restore rejects overspending, invalid prerequisites, unknown IDs and impossible ranks", () => {
  const read = Schema.decodeUnknownSync(Track.schema)
  const invalid = [
    { ...full, track: "Other" }, { ...full, xp: 101 }, { ...full, xp: -1 }, { ...full, ranks: {} },
    { ...full, ranks: { ...full.ranks, Extra: 0 } }, { ...full, ranks: { ...full.ranks, Lift: 4 } },
    { ...full, ranks: { ...full.ranks, Lift: -1 } }, { ...full, ranks: { ...full.ranks, Lift: 1.5 } },
    { ...full, ranks: { ...full.ranks, Glide: 1 } }, { ...start, ranks: { ...start.ranks, Turn: 1 } },
    { ...full, ranks: { ...full.ranks, Lift: 3, Turn: 1 } }
  ]
  for (const bad of invalid) {
    assert.throws(() => read(bad))
    assert.throws(() => Track.view(bad as typeof start))
  }
})

it.effect("durable saves rebuild the unspent balance, including after a partial refund", () =>
  Effect.gen(function*() {
    const pilot = ok(Track.train(ok(Track.train(full, "Lift")), "Glide"))
    const profile = Save.define("pilot", { version: 1, schema: Track.schema })
    yield* profile.write({ slot: "pilot", value: pilot, expectedRevision: 0 })
    const read = Option.getOrThrow(yield* profile.read("pilot")).value
    assert.deepEqual(Track.view(read), Track.view(pilot))
    assert.equal(Track.view(ok(Track.refund(read, "Glide"))).points, 5)
    assert.deepEqual(Track.train(read, "Lift"), Track.train(pilot, "Lift"))
  }).pipe(Effect.provide(Save.memory)))

const move = (to: number) => new Move({ to })
const tank = new Train({ skill: "Tank" })
const fins = new Train({ skill: "Fins" })
const magnet = new Train({ skill: "Magnet" })

it.effect("one catch can cross two levels, and backtracking or changing upgrades never duplicates rewards", () => Effect.gen(function*() {
  const start = ReefRunner.initial({})
  const first = ReefRunner.step(start, { actions: [move(1), tank, fins, move(9)].map(ReefRunner.local) })
  assert.deepEqual(first.receipts.map(r => r._tag === "Rejected" ? r.reason._tag : r._tag),
    ["Accepted", "Accepted", "Blocked", "NeedFins"])
  const surface = ReefRunner.step(first.state, { actions: [new Respec(), tank, new Respec(), tank].map(ReefRunner.local) })
  assert.equal(air(surface.state.model), 15)
  const catchUp = ReefRunner.step(surface.state, { actions: [2, 9, 10, 9, 16].map(move).map(ReefRunner.local) })
  assert.deepEqual(catchUp.events.flatMap(e => e._tag === "LeveledUp" ? [e.level] : []), [3, 4])
  assert.equal(catchUp.state.model.diver.xp, 50)
  const resume = yield* ReefRunner.restore(ReefRunner.checkpoint(catchUp.state))
  const finish = { actions: [tank, ...[23, 22, 23, 24, 31, 32, 33, 34, 33].map(move)].map(ReefRunner.local) }
  const arrived = ReefRunner.step(resume, finish)
  assert.ok(won(arrived.state.model))
  assert.equal(arrived.state.model.diver.xp, 80)
  assert.equal(air(arrived.state.model), 6)
  assert.equal(arrived.receipts.at(-1)!._tag, "Rejected")
  assert.deepEqual(arrived.events.flatMap(e => e._tag === "Unlocked" ? [e.reward] : []), ["Vault"])
  assert.equal(ReefRunner.checkpoint(arrived.state), ReefRunner.checkpoint(ReefRunner.step(catchUp.state, finish).state))
}))

it("a magnet picks up neighbors, and an empty tank stops movement until capacity increases", () => {
  const start = ReefRunner.initial({})
  const quick = ReefRunner.step(start, { actions: [move(1), fins, move(9), move(16), magnet, move(23)].map(ReefRunner.local) })
  assert.equal(quick.state.model.diver.xp, 50)
  assert.equal(quick.state.model.remaining.includes(22), false)
  const tired = ReefRunner.step(start, { actions: Array.from({ length: 13 }, (_, i) => move(1 - i % 2)).map(ReefRunner.local) })
  assert.equal(air(tired.state.model), 0)
  assert.ok(canExtend(tired.state.model))
  assert.equal(tired.receipts[12]!._tag, "Rejected")
  assert.equal(tired.state.model.diver.xp, 10)
  const extended = ReefRunner.step(tired.state, { actions: [tank, move(1), new Respec(), tank].map(ReefRunner.local) })
  assert.equal(air(extended.state.model), 3)
  assert.equal(extended.state.model.diver.xp, 10)
  const exhausted = ReefRunner.step(extended.state, { actions: [move(0), move(1), move(0), new Respec()].map(ReefRunner.local) })
  assert.equal(canExtend(exhausted.state.model), false)
})

it.effect("a competing upgrade rolls back predicted movement and XP before confirmed level rewards run", () =>
  Effect.gen(function*() {
    const paid: number[] = []
    const done = yield* Deferred.make<void>()
    const rewards = Policy.on(ReefRunner, LeveledUp).make(({ event }) => Effect.gen(function*() {
      paid.push(event.level)
      if (paid.length === 2) yield* Deferred.succeed(done, undefined)
    }))
    const rules = Multiplayer.bind(Multiplayer.define(Simulation.fromScene(ReefRunner).pipe(Simulation.withPolicy(rewards)), {
      maxPlayers: 2, input: {}, hashInterval: 1
    }), ["first", "second"])
    const host = yield* Multiplayer.host(rules, {}, { match: "reef" })
    const snapshot = yield* host.snapshot("first")
    const first = yield* Multiplayer.client(rules, "first", snapshot)
    const second = yield* Multiplayer.client(rules, "second", yield* host.snapshot("second"))
    yield* second.player.send(move(1))
    yield* host.receive("second", (yield* second.step()).packet)
    yield* host.step()
    const point = yield* host.confirm()
    yield* first.receive(point)
    yield* second.receive(point)
    yield* first.player.send(new Train({ skill: "Tank" }))
    const late = yield* first.step()
    yield* second.player.send(new Train({ skill: "Fins" }))
    yield* second.player.send(move(9))
    yield* host.receive("second", (yield* second.step()).packet)
    yield* host.step()
    yield* second.player.send(move(16))
    yield* host.receive("second", (yield* second.step()).packet)
    yield* host.step()
    assert.equal(yield* host.read(s => s.predicted.model.diver.xp), 40)
    const correction = yield* host.receive("first", late.packet)
    assert.deepEqual(correction.rollback, { from: 2, through: 3 })
    const corrected = yield* host.read(s => s.predicted.model)
    assert.equal(corrected.position, 1)
    assert.equal(corrected.diver.xp, 10)
    assert.equal(corrected.diver.ranks.Tank, 1)
    assert.ok(corrected.remaining.includes(16))
    for (let i = 0; i < 2; i++) {
      const packet = yield* host.confirm()
      yield* first.receive(packet)
      yield* second.receive(packet)
    }
    assert.equal(paid.includes(3), false)
    for (const stop of [2, 9, 16]) yield* second.player.send(move(stop))
    const route = yield* second.step()
    yield* host.receive("second", route.packet)
    yield* host.step()
    const packet = yield* host.confirm()
    yield* first.receive(packet)
    yield* second.receive(packet)
    yield* Deferred.await(done)
    assert.deepEqual(paid, [2, 3])
    assert.equal(yield* first.checkpoint, yield* host.checkpoint)
    assert.equal(yield* second.checkpoint, yield* host.checkpoint)
  }))
