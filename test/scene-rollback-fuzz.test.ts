/**
 * Random arrival orders against a clean run.
 *
 * A client keeps a prediction that ran with the frames its tick is confirmed with, instead of running the tick again.
 * That is only sound if every other case is marked stale. So each seed plays one match twice: once with every frame
 * in order, and once with late, repeated and out of order frames, a changing roster and messages. Each confirmed
 * checkpoint, world included, and each confirmed event must be the same.
 */
import { Effect, Schema } from "effect"
import { expect, it } from "@effect/vitest"
import { Input, Event, Message, Scene, Session } from "arcadekit"
import { Component, Field, Phase, Prefab, Query, System, World } from "arcadekit/ecs"

const Position = Component.struct("Position", { x: Field.f32() })
const Mover = Prefab.make("Mover", { position: Position })
const movers = Query.make({ write: { position: Position } })
const Pad = Input.actions("rollback-fuzz", { push: Input.axis([Input.keys("KeyA", "KeyD")], { steps: 4 }) })

class Spawn extends Message.player("Spawn", { input: { n: Schema.Int } }) {}
class Spawned extends Event.make("Spawned", { n: Schema.Int }) {}

const Drift = System.define("Drift", { phase: Phase.motion, query: movers, actions: { push: Pad.push } })
  .make(({ rows, seats }) => {
    const total = seats.reduce((sum, seat) => sum + seat.input.push, 0)
    rows.forEach(row => { row.position.x += total })
  })

const Patch = Scene.simulation({
  name: "Patch",
  world: World.define({ components: [Position], systems: [Drift] }),
  input: { push: Pad.push },
  model: Schema.Struct({ spawned: Schema.Int, roll: Schema.Finite }),
  messages: [Spawn],
  events: [Spawned]
})
const PatchLogic = Patch.logic({
  init: ({ world }) => {
    world.spawn(Mover, { position: { x: 0 } })
    return { spawned: 0, roll: 0 }
  },
  update: {
    Spawn: ($, { n }) =>
      $.write(world => void world.spawn(Mover, { position: { x: n } }))
        .evolve({ spawned: count => count + 1 })
        .emit(new Spawned({ n }))
  },
  step: $ => $.evolve({ roll: $.random() })
})

const length = 40
const everyone = ["0", "1", "2"] as const
const me = "1"

function generator(seed: number) {
  let state = seed
  const next = () => {
    state = (state * 1664525 + 1013904223) >>> 0
    return state / 2 ** 32
  }
  return { next, below: (limit: number) => Math.floor(next() * limit) }
}

const open = () =>
  Session.run(Session.online(PatchLogic, { room: "patch", seats: 3 }), { role: "client", authority: "0" })

/** What one member's frame looks like once it has crossed a network. */
const received = (frame: Input.Frame): Input.Frame => JSON.parse(JSON.stringify(frame))

/** One match: the roster and the real frame of every member for each tick. */
function match(random: ReturnType<typeof generator>) {
  const held = { "0": 0, "1": 0, "2": 0 }
  let roster: readonly string[] = everyone
  return Array.from({ length: length + 1 }, (_, tick) => {
    if (random.next() < 0.08) roster = random.next() < 0.5 ? everyone : ["0", "1"]
    const frame = (player: typeof everyone[number]): Input.Frame => {
      if (random.next() < 0.25) held[player] = [0, 1, -1, 0.5][random.below(4)]!
      return {
        actions: { [Pad.push.id]: held[player] },
        groups: [],
        messages: random.next() < 0.15
          ? [{ to: "Patch", tag: "Spawn", body: { _tag: "Spawn", n: tick * 10 + Number(player) } }]
          : []
      }
    }
    return { roster, frames: { "0": frame("0"), "1": frame("1"), "2": frame("2") } }
  })
}

const play = (seed: number) => Effect.gen(function*() {
  const random = generator(seed)
  const truth = match(random)

  const clean = yield* open()
  const expected = [clean.checkpoint()]
  for (let tick = 1; tick <= length; tick++) {
    clean.line.enroll(tick, truth[tick]!.roster)
    for (const player of everyone) clean.line.submit(tick, player, received(truth[tick]!.frames[player]))
    clean.line.advance()
    yield* clean.confirm(tick)
    expected.push(clean.checkpoint())
  }

  const client = yield* open()
  const arrived = truth.map(() => new Set<string>())
  let ahead = 0
  for (let confirmed = 0; confirmed < length;) {
    if (ahead < length && ahead - confirmed < 8 && random.next() < 0.7) {
      ahead++
      client.line.submit(ahead, me, truth[ahead]!.frames[me])
      client.line.advance()
    }
    for (let packet = 0; packet < 3; packet++) {
      const tick = Math.min(length, confirmed + 1 + random.below(8))
      const player = everyone[random.below(3)]!
      arrived[tick]!.add(player)
      client.line.submit(tick, player, received(truth[tick]!.frames[player]))
      if (random.next() < 0.3) client.line.enroll(tick, truth[tick]!.roster)
    }
    while (confirmed < length && arrived[confirmed + 1]!.size === everyone.length && random.next() < 0.8) {
      confirmed++
      ahead = Math.max(ahead, confirmed)
      client.line.enroll(confirmed, truth[confirmed]!.roster)
      yield* client.confirm(confirmed)
      if (client.checkpoint() !== expected[confirmed]) return `state differs at tick ${confirmed}`
    }
  }
  if (client.progress().rollbacks === 0) return "never rolled back"
  return JSON.stringify(client.heard) === JSON.stringify(clean.heard) ? "same" : "events differ"
})

it.effect("confirms the same commits and events in any arrival order", () => Effect.gen(function*() {
  const wrong: string[] = []
  for (let seed = 1; seed <= 60; seed++) {
    const outcome = yield* play(seed)
    if (outcome !== "same") wrong.push(`seed ${seed}: ${outcome}`)
  }
  expect(wrong).toEqual([])
}), 60_000)
