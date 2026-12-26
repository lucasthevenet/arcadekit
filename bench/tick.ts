/**
 * What a tick costs beside the game's own rules.
 *
 * A duel between two CPU fighters, in one node whose state is about 4 kB as JSON. `tick` is one tick of a local
 * session, `rules` the same ticks as plain function calls, and `overhead` the difference: freezing and committing the
 * state, and everything around that. `rollback` is one correction that runs 12 ticks again, which is
 * what a late frame of the other player costs. Both ways through the session must end on the state of the rules alone.
 *
 * Run with `node bench/tick.ts`.
 */
import assert from "node:assert/strict"
import { Effect } from "effect"
import { Input, Node, Player, Session } from "arcadekit"
import { present } from "../packages/arcadekit/dist/internal/kernel/players.js"

interface Wound {
  readonly id: number
  readonly zone: "legs" | "body" | "head"
  readonly size: 1 | 2 | 3
  readonly at: number
  readonly mended: number
}

interface Fighter {
  readonly look: 0 | 1
  readonly x: number
  readonly y: number
  readonly vx: number
  readonly vy: number
  readonly facing: 1 | -1
  readonly action: "idle" | "walk" | "jab" | "heavy" | "hurt" | "down"
  readonly frame: number
  readonly turn: number
  readonly stun: number
  readonly health: number
  readonly fracture: number
  readonly gold: number
  readonly contact: "none" | "hit" | "blocked"
  readonly combo: number
  readonly comboDamage: number
  readonly buffer: { readonly bit: number; readonly ticks: number; readonly way: number }
  readonly tap: { readonly bit: number; readonly ticks: number }
  readonly calm: number
  readonly wounds: readonly Wound[]
  readonly wins: number
}

interface Impact {
  readonly id: number
  readonly tick: number
  readonly kind: "hit" | "heavy" | "break"
  readonly x: number
  readonly y: number
  readonly toward: 1 | -1
  readonly strength: number
  readonly by: 0 | 1
  readonly note?: "counter" | "punish"
}

interface Mind {
  readonly plan: "wait" | "close" | "back" | "jab" | "heavy"
  readonly ticks: number
  readonly hold: number
  readonly seen: number
  readonly route: "jabs" | "low" | "launch" | null
  readonly step: number
  readonly turtle: number
}

interface DuelState {
  readonly tick: number
  readonly round: number
  readonly clock: number
  readonly fighters: readonly [Fighter, Fighter]
  readonly impacts: readonly Impact[]
  readonly serial: number
  readonly minds: readonly [Mind, Mind]
  /** The random stream of the CPU players. It is in the state, so that the rules alone play the same duel. */
  readonly luck: number
}

const maxHealth = 1000, maxWounds = 16, maxImpacts = 12, arena = 4.6
const seats = [0, 1] as const

const fresh = (look: 0 | 1): Fighter => ({
  look, x: look ? 1.3 : -1.3, y: 0, vx: 0, vy: 0, facing: look ? -1 : 1, action: "idle", frame: 0, turn: 0, stun: 0,
  health: maxHealth, fracture: 0, gold: 100, contact: "none", combo: 0, comboDamage: 0,
  buffer: { bit: 0, ticks: 0, way: 0 }, tap: { bit: 0, ticks: 0 }, calm: 0, wounds: [], wins: 0
})
const blank: Mind = { plan: "wait", ticks: 0, hold: 0, seen: 0, route: null, step: 0, turtle: 0 }
const begin = (): DuelState => ({
  tick: 0, round: 1, clock: 5400, fighters: [fresh(0), fresh(1)], impacts: [], serial: 1, minds: [blank, blank], luck: 7
})

/** One tick of the duel. Fighters are copied, and lists nothing happened to stay the same object. */
function advance(state: DuelState, moves: readonly [number, number]): DuelState {
  let { luck, serial, impacts, round, clock } = state
  const tick = state.tick + 1
  const roll = (sides: number) => (luck = Math.imul(luck, 48271) & 0x7fff_ffff) % sides
  type Body = { -readonly [K in keyof Fighter]: Fighter[K] }
  const f: [Body, Body] = [{ ...state.fighters[0] }, { ...state.fighters[1] }]
  const minds: [Mind, Mind] = [state.minds[0], state.minds[1]]
  const gap = Math.abs(f[0].x - f[1].x)
  for (const seat of seats) {
    const me = f[seat], mind = minds[seat]
    me.frame++
    me.calm++
    if (me.stun > 0 && --me.stun === 0) Object.assign(me, { action: "idle", frame: 0, turn: me.turn + 1, combo: 0 })
    if (mind.ticks > 0) minds[seat] = { ...mind, ticks: mind.ticks - 1 }
    else {
      const plan = gap > 0.8 ? "close" as const : (["jab", "heavy", "back", "jab"] as const)[roll(4)]!
      minds[seat] = { ...mind, plan, ticks: 8 + roll(8), seen: f[1 - seat]!.turn, step: mind.step + 1 }
      if (me.stun === 0 && (plan === "jab" || plan === "heavy")) {
        Object.assign(me, { action: plan, frame: 0, turn: me.turn + 1, contact: "none" })
      }
    }
    const { plan } = minds[seat]
    me.facing = f[1 - seat]!.x >= me.x ? 1 : -1
    const walk = moves[seat] || (me.stun > 0 ? 0 : plan === "close" ? me.facing : plan === "back" ? -me.facing : 0)
    me.vx = me.vx * 0.8 + walk * 0.006 + 0
    me.x = Math.max(-arena, Math.min(arena, me.x + me.vx)) + 0
  }
  for (const seat of seats) {
    const me = f[seat], other = f[seat ? 0 : 1]
    if (me.action !== "jab" && me.action !== "heavy" || me.frame !== 4 || Math.abs(me.x - other.x) > 0.9) continue
    const strong = me.action === "heavy", damage = strong ? 60 : 25
    me.contact = "hit"
    Object.assign(other, {
      action: "hurt", frame: 0, turn: other.turn + 1, stun: strong ? 14 : 7, vx: me.facing * 0.03, calm: 0,
      health: Math.max(0, other.health - damage), combo: other.combo + 1, comboDamage: other.comboDamage + damage
    })
    const zone = (["legs", "body", "head"] as const)[roll(3)]!
    const wound = { id: serial++, zone, size: strong ? 2 as const : 1 as const, at: tick, mended: -1 }
    other.wounds = [...other.wounds.slice(1 - maxWounds), wound]
    impacts = [...impacts.slice(1 - maxImpacts), {
      id: serial++, tick, kind: strong ? "heavy" : "hit", x: other.x, y: 0.4 + roll(100) / 100, toward: me.facing,
      strength: strong ? 3 : 1, by: seat, ...(other.calm < 20 && { note: "counter" as const })
    }]
    if (other.health > 0) continue
    me.wins++
    round++
    clock = 5400
    me.health = other.health = maxHealth
  }
  clock = Math.max(0, clock - 1)
  return { tick, round, clock, fighters: f, impacts, serial, minds, luck }
}

const Hands = Input.actions("Duel", { Move: Input.axis([Input.keys("ArrowLeft", "ArrowRight")]) })

const [left, right] = [Player.Id.make("0"), Player.Id.make("1")]

class Duel extends Node.Service<Duel>()("Duel", {
  make: Effect.fnUntraced(function*() {
    const duel = yield* Node.state(begin())
    yield* Node.process(Effect.gen(function*() {
      const mine = yield* Player.of(left).read(Hands), theirs = yield* Player.of(right).read(Hands)
      yield* duel.update(now => advance(now, [mine.Move, theirs.Move]))
    }))
    return { now: duel.get }
  })
}) {}
const DuelGame = Node.simulation(Duel, { input: [Hands] })

const sound = ({ fighters }: DuelState) =>
  assert.ok(fighters.every(f => Math.abs(f.x) <= arena && f.health >= 0 && f.health <= maxHealth))

const ticks = 1500, depth = 12, warmup = 4, rounds = 11
const round = (n: number) => Math.round(n * 100) / 100
const open = () => Effect.runSync(Session.run(Session.local(DuelGame, { seats: 2 })))

/** Microseconds per run of `once`, by round. The first rounds warm up the code and fill the lists of the state. */
function measure(once: () => void) {
  const all = Array.from({ length: warmup + rounds }, () => {
    const start = performance.now()
    for (let i = 0; i < ticks; i++) once()
    return (performance.now() - start) * 1000 / ticks
  })
  return summary(all.slice(warmup))
}

function summary(samples: readonly number[]) {
  const sorted = samples.toSorted((a, b) => a - b)
  return { median: round(sorted[sorted.length >> 1]!), min: round(sorted[0]!), max: round(sorted.at(-1)!) }
}

let state = begin()
const rules = measure(() => { state = advance(state, [0, 0]) })

const local = open()
const tick = measure(() => void Effect.runSync(local.tick()))
sound(state)
assert.deepEqual(local.confirmed.game.read(duel => duel.now), state, "the session plays the duel of the rules alone")

/** The second player walks the other way on every tick and is heard `depth - 1` ticks late, so no guess of it holds. */
function corrected() {
  const session = open(), { line } = session
  const walking = (at: number): Input.Frame =>
    ({ actions: { [Hands.Move.id]: at % 2 ? 1 : -1 }, groups: [] })
  let alone = begin()
  const samples: number[] = []
  const total = (warmup + rounds) * ticks / depth
  for (let at = 1; at < total + depth; at++) {
    line.enroll(at, present(["0", "1"]))
    line.submit(at, "0", Input.neutral)
    line.advance()
    const late = at - depth + 1
    if (late < 1) continue
    line.submit(late, "1", walking(late))
    const start = performance.now()
    line.settle(late)
    samples.push((performance.now() - start) * 1000)
    assert.deepEqual(line.progress().corrected, { tick: late, depth })
    alone = advance(alone, [0, late % 2 ? 1 : -1])
  }
  sound(alone)
  assert.deepEqual(session.confirmed.game.read(duel => duel.now), alone, "a corrected session plays the duel of the rules alone")
  return summary(samples.slice(warmup * ticks / depth))
}
const rollback = corrected()

console.log(JSON.stringify({
  stateBytes: JSON.stringify(state).length,
  ticks: rounds * ticks,
  rulesUs: rules,
  tickUs: tick,
  overheadUs: round(tick.median - rules.median),
  rollback: { depth, us: rollback, overheadUs: round(rollback.median - depth * rules.median) }
}, null, 2))
