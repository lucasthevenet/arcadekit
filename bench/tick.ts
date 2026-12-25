/**
 * What a tick costs beside the game's own rules.
 *
 * A duel between two CPU fighters, in one scene whose model is about 4 kB as JSON. `tick` is one tick of a local
 * session, `rules` the same ticks as plain function calls, and `overhead` the difference: checking, freezing and
 * committing the model, and everything around that. `rollback` is one correction that runs 12 ticks again, which is
 * what a late frame of the other player costs. Both ways through the session must end on the model of the rules alone.
 *
 * Run with `node bench/tick.ts`.
 */
import assert from "node:assert/strict"
import { Effect, Schema } from "effect"
import { Input, Scene, Session } from "arcadekit"

const Wound = Schema.Struct({
  id: Schema.Int,
  zone: Schema.Literals(["legs", "body", "head"]),
  size: Schema.Literals([1, 2, 3]),
  at: Schema.Int,
  mended: Schema.Int
})

const Fighter = Schema.Struct({
  look: Schema.Literals([0, 1]),
  x: Schema.Finite,
  y: Schema.Finite,
  vx: Schema.Finite,
  vy: Schema.Finite,
  facing: Schema.Literals([1, -1]),
  action: Schema.Literals(["idle", "walk", "jab", "heavy", "hurt", "down"]),
  frame: Schema.Int,
  turn: Schema.Int,
  stun: Schema.Int,
  health: Schema.Int,
  fracture: Schema.Int,
  gold: Schema.Int,
  contact: Schema.Literals(["none", "hit", "blocked"]),
  combo: Schema.Int,
  comboDamage: Schema.Int,
  buffer: Schema.Struct({ bit: Schema.Int, ticks: Schema.Int, way: Schema.Int }),
  tap: Schema.Struct({ bit: Schema.Int, ticks: Schema.Int }),
  calm: Schema.Int,
  wounds: Schema.Array(Wound),
  wins: Schema.Int
})
type Fighter = typeof Fighter.Type

const Impact = Schema.Struct({
  id: Schema.Int,
  tick: Schema.Int,
  kind: Schema.Literals(["hit", "heavy", "break"]),
  x: Schema.Finite,
  y: Schema.Finite,
  toward: Schema.Literals([1, -1]),
  strength: Schema.Int,
  by: Schema.Literals([0, 1]),
  note: Schema.optionalKey(Schema.Literals(["counter", "punish"]))
})

const Mind = Schema.Struct({
  plan: Schema.Literals(["wait", "close", "back", "jab", "heavy"]),
  ticks: Schema.Int,
  hold: Schema.Int,
  seen: Schema.Int,
  route: Schema.NullOr(Schema.Literals(["jabs", "low", "launch"])),
  step: Schema.Int,
  turtle: Schema.Int
})
type Mind = typeof Mind.Type

const DuelState = Schema.Struct({
  tick: Schema.Int,
  round: Schema.Int,
  clock: Schema.Int,
  fighters: Schema.Tuple([Fighter, Fighter]),
  impacts: Schema.Array(Impact),
  serial: Schema.Int,
  minds: Schema.Tuple([Mind, Mind]),
  /** The random stream of the CPU players. It is in the model, so that the rules alone play the same duel. */
  luck: Schema.Int
})
type DuelState = typeof DuelState.Type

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

const Duel = Scene.simulation({
  name: "Duel",
  model: DuelState,
  input: Hands,
  invariants: {
    InArena: ({ model }) => model.fighters.every(f => Math.abs(f.x) <= arena),
    Health: ({ model }) => model.fighters.every(f => f.health >= 0 && f.health <= maxHealth)
  }
})
const DuelLogic = Duel.logic({
  init: begin,
  step: $ => $.set(advance($.model, [$.seats[0]?.input.Move ?? 0, $.seats[1]?.input.Move ?? 0]))
})

const ticks = 1500, depth = 12, warmup = 4, rounds = 11
const round = (n: number) => Math.round(n * 100) / 100
const open = () => Effect.runSync(Session.run(Session.local(DuelLogic, { seats: 2 })))
const modelOf = ({ nodes: [node] }: { readonly nodes: readonly { readonly model: unknown }[] }) => node!.model

/** Microseconds per run of `once`, by round. The first rounds warm up the code and fill the lists of the model. */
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
assert.deepEqual(modelOf(local.confirmed), state, "the session plays the duel of the rules alone")

/** The second player walks the other way on every tick and is heard `depth - 1` ticks late, so no guess of it holds. */
function corrected() {
  const { line } = open()
  const walking = (at: number): Input.Frame =>
    ({ actions: { [Hands.Move.id]: at % 2 ? 1 : -1 }, groups: [], messages: [] })
  let alone = begin()
  const samples: number[] = []
  const total = (warmup + rounds) * ticks / depth
  for (let at = 1; at < total + depth; at++) {
    line.enroll(at, ["0", "1"])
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
  assert.deepEqual(modelOf(line.confirmed), alone, "a corrected session plays the duel of the rules alone")
  return summary(samples.slice(warmup * ticks / depth))
}
const rollback = corrected()

console.log(JSON.stringify({
  modelBytes: JSON.stringify(state).length,
  ticks: rounds * ticks,
  rulesUs: rules,
  tickUs: tick,
  overheadUs: round(tick.median - rules.median),
  rollback: { depth, us: rollback, overheadUs: round(rollback.median - depth * rules.median) }
}, null, 2))
