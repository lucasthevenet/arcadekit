import { describe, expect, it } from "vitest"
import {
  mark, phaseTicks, stances, type Action, type DuelProps, type DuelState, type Fighter
} from "../src/fight/model.ts"
import { isMove, moveIds, moves, moveTicks, throwing } from "../src/fight/moves.ts"
import { advance, begin } from "../src/fight/rules.ts"
import type { Body } from "../src/render/shot.ts"
import { dot, length, place, sub, type Frame, type V3 } from "../src/rig/math.ts"
import { partIndex, parts } from "../src/rig/parts.ts"
import { createPuppet, type Puppet } from "../src/rig/puppet.ts"
import { sagiBoxes, sagiBuild } from "../src/rig/sagi.ts"
import { bed } from "../src/rig/skeleton.ts"
import { striking } from "../src/rig/strikes.ts"
import { tetsuBoxes, tetsuBuild } from "../src/rig/tetsu.ts"
import { windAt } from "../src/rig/wind.ts"

const looks = [0, 1] as const
const builds = [sagiBuild, tetsuBuild] as const
const boxes = [sagiBoxes, tetsuBoxes] as const
const names = ["Sagi", "Tetsu"] as const
const props = (look: 0 | 1): DuelProps =>
  ({ looks: [look, look === 0 ? 1 : 0], cpu: [null, null], training: false, quick: true })

interface Scene {
  readonly look: 0 | 1
  readonly action: Action
  readonly frame: number
  readonly alpha?: number
  readonly x?: number
  readonly y?: number
  readonly facing?: 1 | -1
  readonly tick?: number
  readonly fighter?: Partial<Fighter>
}
/** One moment of a fighter in seat 0, with the opponent far away. */
function scene({ look, action, frame, alpha = 1, x = 0, y = 0, facing = 1, tick, fighter }: Scene) {
  const base = begin(props(look))
  const phase = action === "broken" || action === "whole" ? action : action === "enter" ? "enter" : "fight"
  const me: Fighter = { ...base.fighters[0], action, frame, turn: 5, x, y, facing, ...fighter }
  const duel: DuelState = {
    ...base, tick: tick ?? 1000 + frame, phase, phaseTick: frame,
    fighters: [me, { ...base.fighters[1], x: x + 30 * facing }]
  }
  const at = [{ x, y }, { x: x + 30 * facing, y: 0 }] as const
  return { duel, alpha, at, step: 1 / 60, seconds: (tick ?? frame) / 60 }
}
function play(puppet: Puppet, look: 0 | 1, action: Action, frames: number, rest: Partial<Scene> = {}) {
  const bodies: Body[] = []
  for (let frame = 0; frame <= frames; frame++) bodies.push(puppet.update(scene({ look, action, frame, ...rest })))
  return bodies
}
const lasts = (look: 0 | 1, action: Action) => {
  if (action === "broken" || action === "whole" || action === "enter") return phaseTicks[action]
  const move = moves[look][action as keyof (typeof moves)[0]]
  return move ? moveTicks(move) : 70
}

/** The first reason why a frame is not a rigid placement, or an empty string. */
function flaw(frame: Frame | undefined): string {
  if (!frame) return "missing"
  const { x, y, z, at } = frame
  if (![...x, ...y, ...z, ...at].every(Number.isFinite)) return "not finite"
  for (const axis of [x, y, z]) if (Math.abs(length(axis) - 1) > 1e-3) return "stretched"
  if (Math.max(Math.abs(dot(x, y)), Math.abs(dot(y, z)), Math.abs(dot(z, x))) > 2e-3) return "skewed"
  return ""
}
const flaws = ({ frames }: Body) => parts.map(({ name }, i) => [name, flaw(frames[i])]).filter(([, why]) => why)
const joint = (body: Body, name: string) => body.frames[partIndex[name]!]!.at
const apart = (body: Body, a: string, b: string) => length(sub(joint(body, a), joint(body, b)))
function bones(look: 0 | 1, body: Body): number {
  const { thigh, shin, upperArm, forearm } = builds[look]
  return Math.max(...["L", "R"].flatMap(s => [
    Math.abs(apart(body, "thigh" + s, "shin" + s) - thigh), Math.abs(apart(body, "shin" + s, "foot" + s) - shin),
    Math.abs(apart(body, "upperArm" + s, "forearm" + s) - upperArm),
    Math.abs(apart(body, "forearm" + s, "fist" + s) - forearm)
  ]))
}
/** The lowest point of both soles. */
function soles(look: 0 | 1, body: Body): number {
  const down = -builds[look].ankle
  return Math.min(...["footL", "footR"].flatMap(name =>
    [-0.05, 0.1].map(z => place(body.frames[partIndex[name]!]!, [0, down, z])[1])))
}
/** How far the furthest piece has gone between two frames. */
const farthest = (a: Body, b: Body) => Math.max(...a.frames.map((frame, i) => length(sub(frame.at, b.frames[i]!.at))))
const cordsFinite = (body: Body) => body.cords.every(({ a, b, radius }) => [...a, ...b, radius].every(Number.isFinite))

const actions: Action[] = [...stances, ...moveIds]
const loose = new Set<Action>(["broken", "whole"])

describe.each(looks)("the rig of fighter %i", look => {
  it.each(actions)(`${names[look]} moves as rigid pieces through %s`, action => {
    for (const facing of [1, -1] as const) {
      for (const body of play(createPuppet(0), look, action, lasts(look, action), { facing })) {
        expect(flaws(body)).toEqual([])
        expect(cordsFinite(body)).toBe(true)
        expect(body.cords.length).toBeLessThanOrEqual(90)
        if (loose.has(action)) continue
        expect(bones(look, body)).toBeLessThan(0.002)
        expect(soles(look, body)).toBeGreaterThan(bed - 0.01)
      }
    }
  })

  it("gets up from the ground, and rises to attack from its feet", () => {
    const lying = play(createPuppet(0), look, "wake", 0)[0]!
    const attacking = play(createPuppet(0), look, "rise", 0)[0]!
    expect(joint(lying, "head")[1]).toBeLessThan(0.5)
    expect(joint(attacking, "head")[1]).toBeGreaterThan(1)
  })

  it.each(moveIds.filter(id => !moves[look][id].shot))("%s strikes where its hit box is", id => {
    const { startup, box } = moves[look][id]
    const y = id.startsWith("air") || id === "dive" ? 0.8 : 0
    const puppet = createPuppet(0)
    play(puppet, look, id, startup, { y })
    const [x, high] = puppet.limb(striking({ ...begin(props(look)).fighters[0], action: id }, startup)!)
    const beyond = (at: number, centre: number, size: number) => Math.max(0, Math.abs(at - centre) - size / 2)
    expect(Math.hypot(beyond(x, box.x, box.w), beyond(high - y, box.y, box.h))).toBeLessThan(0.25)
  })

  it("mirrors a fighter who looks the other way", () => {
    const right = play(createPuppet(0), look, "kick", 9)[9]!
    const left = play(createPuppet(0), look, "kick", 9, { facing: -1 })[9]!
    for (const name of ["head", "footR", "fistL"]) {
      const [a, b] = [joint(right, name), joint(left, name)]
      expect(a[0]).toBeCloseTo(-b[0], 5)
      expect(a[1]).toBeCloseTo(b[1], 5)
      expect(a[2]).toBeCloseTo(b[2], 5)
    }
  })

  it("keeps the feet where they stand while nothing happens", () => {
    const bodies = play(createPuppet(0), look, "idle", 200)
    for (const name of ["footL", "footR"]) {
      expect(length(sub(joint(bodies[0]!, name), joint(bodies[200]!, name)))).toBeLessThan(0.003)
    }
  })

  it("stands still during hitstop, apart from a shiver", () => {
    const puppet = createPuppet(0)
    play(puppet, look, "hurtHigh", 4)
    const still = (tick: number) => {
      const moment = scene({ look, action: "hurtHigh", frame: 4, tick, fighter: { stun: 12 } })
      return puppet.update({ ...moment, duel: { ...moment.duel, freeze: 9 } })
    }
    for (let i = 0; i < 20; i++) still(1005 + i)
    expect(farthest(still(1025), still(1026))).toBeLessThan(0.05)
    expect(farthest(still(1027), still(1029))).toBeLessThan(0.002)
  })

  it("keeps skirt and cords sane after a cut and after a long frame", () => {
    const puppet = createPuppet(0)
    play(puppet, look, "kick", 6)
    const late = [
      puppet.update(scene({ look, action: "launched", frame: 12, tick: 1012, y: 1.2 })),
      puppet.update(scene({ look, action: "idle", frame: 3, tick: 1100, x: -4 })),
      puppet.update(scene({ look, action: "idle", frame: 9, tick: 1106, x: 4 }))
    ]
    for (const body of late) {
      expect(flaws(body)).toEqual([])
      expect(cordsFinite(body)).toBe(true)
      const root = joint(body, "chest")
      for (const { a, b } of body.cords) {
        expect(length(sub(b, a))).toBeLessThan(0.12)
        expect(length(sub(a, root))).toBeLessThan(2.2)
      }
    }
  })

  it("breaks the same way at every frame rate", () => {
    const [smooth, rough] = [createPuppet(0), createPuppet(0)]
    let [a, b]: (Body | undefined)[] = []
    for (let frame = 0; frame <= 90; frame++) {
      for (const alpha of [0.25, 0.5, 0.75, 1]) a = smooth.update(scene({ look, action: "broken", frame, alpha }))
      if (frame % 5 === 0) b = rough.update(scene({ look, action: "broken", frame }))
    }
    expect(farthest(a!, b!)).toBeLessThan(1e-4)
  })

  it("falls into the water and stays there", () => {
    const body = play(createPuppet(0), look, "broken", 228).at(-1)!
    for (const [i, { name, kind }] of parts.entries()) {
      const [x, y] = place(body.frames[i]!, boxes[look][kind].centre)
      expect(y, name).toBeGreaterThan(bed)
      expect(y, name).toBeLessThan(0.5)
      expect(Math.abs(x), name).toBeLessThan(3.6)
    }
  })

  it("comes back together without a jump", () => {
    const puppet = createPuppet(0)
    let last = play(puppet, look, "broken", 228).at(-1)!
    for (let frame = 0; frame < phaseTicks.whole; frame++) {
      const x = -mark * Math.min(1, frame / 120)
      const fighter = { turn: 6, vx: frame < 120 ? -mark / 120 : 0 }
      const body = puppet.update(scene({ look, action: "whole", frame, x, tick: 1229 + frame, fighter }))
      expect(farthest(body, last)).toBeLessThan(0.16)
      last = body
    }
    const standing = play(createPuppet(0), look, "whole", 199, { x: -mark }).at(-1)!
    expect(farthest(standing, last)).toBeLessThan(0.02)
  })

  it("puts each wound on a piece, cools it and fills it with gold", () => {
    const wounds = Array.from({ length: 16 }, (_, i) => ({
      id: i * 3 + 1, zone: (["legs", "body", "head"] as const)[i % 3]!, size: ([1, 2, 3] as const)[i % 3]!,
      at: 900, mended: i === 0 ? 910 : -1
    }))
    const puppet = createPuppet(0)
    const at = (tick: number) =>
      puppet.update(scene({ look, action: "idle", frame: 10, tick, fighter: { wounds, seams: 3 } })).wounds
    const [fresh, later] = [at(902), at(1060)]
    expect(fresh).toHaveLength(16)
    expect(fresh[1]!.heat).toBeGreaterThan(0.9)
    expect(later[1]!.heat).toBe(0)
    expect(later[0]!.gold).toBe(1)
    expect(later[1]!.gold).toBe(0)
    expect(fresh.map(w => [w.part, w.at, w.hole])).toEqual(later.map(w => [w.part, w.at, w.hole]))
    for (const [i, { hole }] of fresh.entries()) {
      if (wounds[i]!.size < 3) expect(hole).toBe(0)
      else expect(hole).toBeGreaterThanOrEqual(0.03)
      expect(hole).toBeLessThanOrEqual(0.06)
    }
  })
})

const chains = parts.map(({ name }) => name).filter(name => !name.startsWith("skirt"))
/** Turning around makes the left side the right one. */
const otherSide = (name: string) => name.replace(/[LR]$/, side => side === "L" ? "R" : "L")
/** How far the fastest limb went in one tick, seen from the fighter. */
const whip = (a: Body, b: Body, moved: V3, turned: boolean) =>
  Math.max(...chains.map(name => length(sub(sub(joint(b, name), joint(a, turned ? otherSide(name) : name)), moved))))
/** The ticks in which a blow may be a blur: the last of the wind-up, and each hit of an Art. */
function strikes({ look, action, frame }: Fighter): boolean {
  if (!isMove(action)) return false
  const { startup, active, repeat } = moves[look][action]
  const since = frame - startup
  if (action === "grab") return since >= active + throwing.hold - 1 && since <= active + throwing.hold + 2
  return since >= -1 && since <= 1 || repeat !== undefined && since > 0 && since < active && since % repeat.every <= 1
}

it("has a wind for every round, and the last one stays", () => {
  for (const round of [0, 1, 2, 3, 4]) expect(windAt(round, 2, 0.5).every(Number.isFinite), `round ${round}`).toBe(true)
  expect(windAt(4, 2, 0.5)).toEqual(windAt(3, 2, 0.5))
})

describe("a whole match", () => {
  it("never tears, jumps or sinks a body", { timeout: 60_000 }, () => {
    const setup: DuelProps = { looks: [0, 1], cpu: [2, 2], training: false, quick: false }
    let state = begin(setup)
    let seed = 7
    const roll = () => (seed = (seed * 16807) % 2147483647) / 2147483647
    const puppets = [createPuppet(0), createPuppet(1)] as const
    let before: { bodies: readonly [Body, Body]; state: DuelState } | undefined
    const jumps: string[] = []
    for (let i = 0; i < 60 * 150 && state.phase !== "over"; i++) {
      state = advance(state, setup, [0, 0], roll).next
      const { fighters } = state
      const at = [{ x: fighters[0].x, y: fighters[0].y }, { x: fighters[1].x, y: fighters[1].y }] as const
      const moment = { duel: state, alpha: 1, at, step: 1 / 60, seconds: i / 60 }
      const bodies = [puppets[0].update(moment), puppets[1].update(moment)] as const
      for (const seat of looks) {
        const body = bodies[seat]
        const now = fighters[seat]
        expect(flaws(body)).toEqual([])
        if (!before) continue
        const then = before.state.fighters[seat]
        const far = whip(before.bodies[seat], body, [now.x - then.x, now.y - then.y, 0], now.facing !== then.facing)
        const sudden = strikes(now) || now.action === "broken" || now.frame === 0 && (now.stun > 0 || now.action === "launched")
        const change = `${names[seat]} from ${then.action}:${then.frame} to ${now.action}:${now.frame}`
        if (far > (sudden ? 1.35 : 0.8)) jumps.push(`${state.tick} ${change} ${far.toFixed(2)}`)
      }
      before = { bodies, state }
    }
    expect(state.round).toBeGreaterThan(1)
    expect(jumps).toEqual([])
  })
})
