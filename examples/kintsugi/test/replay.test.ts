import { describe, expect, it } from "@effect/vitest"
import type { DuelState } from "../src/fight/model.ts"
import type { Body } from "../src/render/shot.ts"
import { casts } from "../src/rig/casts.ts"
import { dot, sub, type V3 } from "../src/rig/math.ts"
import { partIndex, parts } from "../src/rig/parts.ts"
import { createPuppet } from "../src/rig/puppet.ts"
import { createTape } from "../src/view/replay.ts"
import { bout } from "./bout.ts"

/** The replay of a match whose ticks went on tape, or only those that `kept` lets through. */
function replayOf(match: readonly DuelState[], kept: (tick: number) => boolean = () => true) {
  const tape = createTape()
  for (const duel of match) if (kept(duel.tick)) tape.record(duel)
  return tape.replay()!
}
/** Metres from a point to the box around the nearest piece of a fighter. */
const clearance = (from: V3, { look, frames }: Body) => Math.min(...parts.map(({ kind }, i) => {
  const { at, x, y, z } = frames[i]!
  const { centre, half } = casts[look].boxes[kind]
  const way = sub(from, at)
  return Math.hypot(...[x, y, z].map((axis, k) => Math.max(0, Math.abs(dot(way, axis) - centre[k]!) - half[k]!)))
}))

describe("the replay of the last blow", () => {
  it("runs at the same speed when ticks are missing from the tape", () => {
    const match = bout()
    /** The frame of the last blow, and the one that begins again. */
    const beats = (play: ReturnType<typeof replayOf>) => {
      const shots = Array.from({ length: 700 }, () => play(1 / 60, 16 / 9))
      return [shots.findLastIndex(({ finish }, i) => i < 500 && finish.print), shots.findIndex(({ cut }, i) => i > 0 && cut)]
    }
    const [blow, again] = beats(replayOf(match))
    const [sooner, later] = beats(replayOf(match, tick => tick % 3 !== 0))
    expect(again! / 60).toBeGreaterThan(9)
    expect(Math.abs(blow! - sooner!)).toBeLessThan(10)
    expect(Math.abs(again! - later!)).toBeLessThan(10)
  })

  it("only shows the round that has just ended", () => {
    const match = bout()
    const last = match.findLast(duel => duel.phase === "fight")!.round
    const tape = createTape()
    for (const duel of match) {
      tape.record(duel)
      if (duel.phase === "whole" || duel.phase === "enter") expect(tape.replay()).toBeUndefined()
    }
    const play = tape.replay()!
    // Round one is fought at dusk, round two at night and the third in the storm.
    for (let i = 0; i < 60; i++) expect(play(1 / 10, 16 / 9).mood.stage).toBe(Math.min(last, 3) - 1)
  })

  it("keeps the lens in front of the fighters and out of them, however long the result stays", { timeout: 60_000 }, () => {
    for (const [looks, seed] of [[[0, 1], 7], [[1, 0], 2], [[1, 1], 3], [[0, 0], 4]] as const) {
      const play = replayOf(bout(looks, seed))
      const starts: V3[] = []
      while (starts.length < 10) {
        const { camera, bodies, cut } = play(1 / 10, 16 / 9)
        if (cut) starts.push(camera.eye)
        for (const body of bodies) expect(clearance(camera.eye, body)).toBeGreaterThan(0.3)
        expect(camera.eye[2]).toBeGreaterThan(1)
      }
      // There are four sides, and every repeat from one of them begins in the same place.
      for (let i = 4; i < 10; i++) expect(Math.hypot(...sub(starts[i]!, starts[i - 4]!))).toBeLessThan(0.15)
    }
  })
})

describe("a fighter who has been rebuilt", () => {
  it.each([[0, 1, 7], [0, 0, 4]] as const)("%d against %d keeps the skirt where it came to rest", (a, b, seed) => {
    const match = bout([a, b], seed)
    const puppets = [createPuppet(0), createPuppet(1)] as const
    let before: readonly Body[] = []
    let widest = 0
    let seen = 0
    for (const duel of match.slice(0, match.findIndex(({ round, phase }) => round === 2 && phase === "fight") + 1)) {
      const at = [duel.fighters[0], duel.fighters[1]] as const
      const bodies = puppets.map(puppet => puppet.update({ duel, alpha: 1, at, step: 1 / 60, seconds: duel.tick / 60 }))
      duel.fighters.forEach(({ action, frame }, seat) => {
        if (action !== "whole" || frame < 150) return
        seen++
        for (const name of ["skirtF", "skirtB", "skirtSideL", "skirtSideR"]) {
          const [now, then] = [bodies, before].map(all => all[seat]!.frames[partIndex[name]!]!)
          widest = Math.max(widest, Math.acos(Math.min(1, dot(now!.y, then!.y))))
        }
      })
      before = bodies
    }
    expect(seen).toBeGreaterThan(20)
    // One frame of a flying plate. A plate that snapped into place turned by a radian and more.
    expect(widest).toBeLessThan(0.35)
  })
})
