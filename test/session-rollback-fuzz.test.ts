/**
 * Random arrival orders against a clean run.
 *
 * A client keeps a prediction that ran with the frames its tick is confirmed with, instead of running the tick again.
 * That is only sound if every other case is marked stale. So each seed plays one match twice: once with every frame
 * in order, and once with late, repeated and out of order frames, players who come, go and lose their link, and messages of
 * the players and of the authority. Each confirmed checkpoint, world and nodes of the members included, and each confirmed message must be the same.
 */
import { Clock, Effect, Random, Schema } from "effect"
import { expect, it } from "@effect/vitest"
import { Input, Message, Node, Player } from "arcadekit"
import { Component, Field, Phase, Prefab, Query, System, World } from "arcadekit/ecs"
import type { Member } from "../packages/arcadekit/src/internal/kernel/players.js"
import { many, shared } from "./hosting.ts"

const Position = Component.struct("Position", { x: Field.f32() })
const Mover = Prefab.make("Mover", { position: Position })
const movers = Query.make({ write: { position: Position } })
const Pad = Input.actions("RollbackFuzz", {
  Push: Input.axis([Input.keys("KeyA", "KeyD")], { steps: 4 })
})
class Spawn extends Message.player("RollbackFuzz.Spawn", { n: Schema.Int }) {}

class Spawned extends Message.make("Spawned", { n: Schema.Int }) {}
class Ruled extends Message.authority("Ruled", { n: Schema.Int }) {}

const Drift = System.define("Drift", { phase: Phase.motion, query: movers, actions: { Push: Pad.Push } })
  .make(({ rows, seats }) => {
    const total = seats.reduce((sum, seat) => sum + seat.input.Push, 0)
    rows.forEach(row => { row.position.x += total })
  })

const Ground = World.define({ components: [Position], systems: [Drift] })

/** One for each member. What it holds has to go back with the roster. */
class Digger extends Node.Service<Digger>()("Digger", {
  make: Effect.fnUntraced(function*({ player }: { readonly player: Player.Id }) {
    const dug = yield* Node.state(0)
    yield* Node.connect(Player.of(player).told(Spawn), ({ n }) => dug.update(all => all + n))
  })
}) {}

/** Burns for a while and ends, but the charge above it still reads what it was. */
class Fuse extends Node.Service<Fuse>()("Fuse", {
  make: Effect.fnUntraced(function*() {
    const burnt = yield* Node.state(0)
    yield* Node.process(burnt.update(n => n + 1))
    yield* Node.after("50 millis", Node.free)
    return { burnt: burnt.get }
  })
}) {}

/** Spawned in the `make` of a charge, which keeps what it offers. */
class Spark extends Node.Service<Spark>()("Spark", {
  make: Effect.fnUntraced(function*({ heat }: { readonly heat: number }) {
    const glow = yield* Node.state(0)
    yield* Node.process(glow.update(n => n + heat))
    return { glow: glow.get }
  })
}) {}

/** What `make` finds out about its birth is no state, so a charge of another history must not be taken for this one. */
class Charge extends Node.Service<Charge>()("Charge", {
  make: Effect.fnUntraced(function*(_: { readonly size: number }) {
    const born = yield* Clock.currentTimeMillis, luck = yield* Random.next
    const sparks = yield* Node.group("Sparks", Spark), spark = yield* sparks.spawn({ heat: 2 })
    const fuse = yield* Fuse.add("Fuse"), sum = yield* Node.state(0), blown = yield* Node.signal()
    yield* Node.process(Effect.flatMap(Effect.all([fuse.burnt, spark.glow]), ([burnt, glow]) =>
      sum.update(n => n + burnt + glow + born + luck)))
    yield* Node.after("90 millis", Effect.andThen(blown.emit(), Node.free))
    return { sum: sum.get, blown }
  })
}) {}
/** The very same props for all of them. */
const small = { size: 1 }

class Patch extends Node.Service<Patch>()("Patch", {
  make: Effect.fnUntraced(function*() {
    const field = yield* World.add("Field", Ground, world => void world.spawn(Mover, { position: { x: 0 } }))
    const diggers = yield* Node.group("Diggers", Digger)
    const damage = yield* Node.state(0)
    const charges = yield* Node.group("Charges", Charge, ({ blown, sum }) =>
      Node.connect(blown, () => Effect.flatMap(sum, sum => damage.update(all => all + sum))))
    const spawned = yield* Node.state(0), roll = yield* Node.state(0)
    yield* Node.connect(Player.joined, ({ id: player }) => diggers.spawn({ player }))
    yield* Node.connect(Player.left, ({ id: player }) => diggers.free(digger => digger.player === player))
    yield* Node.connect(Player.anyone.told(Spawn), Effect.fnUntraced(function*({ data: { n } }) {
      yield* field.change(world => void world.spawn(Mover, { position: { x: n } }))
      yield* spawned.update(count => count + 1)
      yield* charges.spawn(small)
      yield* Node.announce(new Spawned({ n }))
    }))
    yield* Node.process(Effect.flatMap(Random.next, roll.set))
    const rulings = yield* Node.state<readonly number[]>([]), people = yield* Node.state("")
    yield* Node.connect(Node.told(Ruled), ({ n }) => rulings.update(all => [...all, n]))
    yield* Node.process(Effect.flatMap(Player.all, all =>
      people.update(log => `${log.slice(-60)}|${all.map(({ id, slot, here }) => `${id}${slot}${here ? "+" : "-"}`)}`)))
  })
}) {}
const Patches = Node.simulation(Patch, { input: [Pad], accepts: [Spawn, Ruled], emits: [Spawned] })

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
  shared(many(Patches, { room: "patch", seats: 3 }))

/** What one member's frame looks like once it has crossed a network. */
const received = (frame: Input.Frame): Input.Frame => JSON.parse(JSON.stringify(frame))

/** One match: for each tick who is in it, the real frame of every member, and what the authority says. */
function match(random: ReturnType<typeof generator>) {
  const held = { "0": 0, "1": 0, "2": 0 }
  let players: readonly Member[] = everyone.map(id => ({ id, here: true }))
  return Array.from({ length: length + 1 }, (_, tick) => {
    if (random.next() < 0.08) {
      const others = random.next() < 0.5 ? ["0", "2"] : ["0"]
      players = (random.next() < 0.5 ? [...others, me] : [me, ...others]).map(id => ({ id, here: true }))
    }
    if (random.next() < 0.1) players = players.map(({ id, here }) => ({ id, here: random.next() < 0.5 ? !here : here }))
    const told = random.next() < 0.1 ? [{ tag: "Ruled", body: { _tag: "Ruled", n: tick } }] : []
    const frame = (player: typeof everyone[number]): Input.Frame => {
      if (random.next() < 0.25) held[player] = [0, 1, -1, 0.5][random.below(4)]!
      const pushing = { ...Input.neutral, actions: { [Pad.Push.id]: held[player] } }
      return random.next() < 0.15 ? Input.raise(pushing, new Spawn({ n: tick * 10 + Number(player) })) : pushing
    }
    return { players, told, frames: { "0": frame("0"), "1": frame("1"), "2": frame("2") } }
  })
}

const play = (seed: number) => Effect.gen(function*() {
  const random = generator(seed)
  const truth = match(random)

  const clean = yield* open()
  const expected = [clean.checkpoint()]
  for (let tick = 1; tick <= length; tick++) {
    clean.line.enroll(tick, truth[tick]!.players)
    clean.line.tell(tick, truth[tick]!.told)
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
      if (random.next() < 0.3) client.line.enroll(tick, truth[tick]!.players)
      if (random.next() < 0.3) client.line.tell(tick, truth[tick]!.told)
    }
    while (confirmed < length && arrived[confirmed + 1]!.size === everyone.length && random.next() < 0.8) {
      confirmed++
      ahead = Math.max(ahead, confirmed)
      client.line.enroll(confirmed, truth[confirmed]!.players)
      client.line.tell(confirmed, truth[confirmed]!.told)
      yield* client.confirm(confirmed)
      if (client.checkpoint() !== expected[confirmed]) return `state differs at tick ${confirmed}`
    }
  }
  if (client.progress().rollbacks === 0) return "never rolled back"
  return JSON.stringify(client.heard) === JSON.stringify(clean.heard) ? "same" : "messages differ"
})

it.effect("confirms the same commits and messages in any arrival order", () => Effect.gen(function*() {
  const wrong: string[] = []
  for (let seed = 1; seed <= 60; seed++) {
    const outcome = yield* play(seed)
    if (outcome !== "same") wrong.push(`seed ${seed}: ${outcome}`)
  }
  expect(wrong).toEqual([])
}), 60_000)
