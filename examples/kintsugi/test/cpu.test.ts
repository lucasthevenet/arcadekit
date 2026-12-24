import { describe, expect, it } from "@effect/vitest"
import { Effect } from "effect"
import { Bit } from "../src/fight/controls.ts"
import { think } from "../src/fight/cpu.ts"
import { skills } from "../src/fight/cpu/skill.ts"
import { Duel } from "../src/fight/duel.ts"
import {
  phaseTicks, type Action, type DuelProps, type DuelState, type Fighter, type Level, type Look
} from "../src/fight/model.ts"
import { advance, begin } from "../src/fight/rules.ts"
import { enter } from "./dojo.ts"

/** A small generator, so that a match can be repeated without a session around it. */
const dice = (seed: number) => () => {
  seed = seed + 0x6d2b79f5 | 0
  let t = Math.imul(seed ^ seed >>> 15, 1 | seed)
  t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t
  return ((t ^ t >>> 14) >>> 0) / 4294967296
}

interface Result {
  readonly winner: -1 | 0 | 1
  /** Seconds each round lasted, hitstop included, and whether the clock ended it. */
  readonly rounds: readonly { readonly seconds: number; readonly timeUp: boolean }[]
}
type Pair<A> = readonly [A, A]
function match(looks: Pair<Look>, cpu: Pair<Level>, seed: number, watch?: (state: DuelState) => void): Result {
  const props = { looks, cpu, training: false, quick: true }
  const roll = dice(seed)
  const rounds: { seconds: number; timeUp: boolean }[] = []
  let state = begin(props)
  let began: number = phaseTicks.ready
  for (let tick = 0; tick < 60 * 400; tick++) {
    const { next, events } = advance(state, props, [0, 0], roll)
    if (state.phase !== "fight" && next.phase === "fight") began = next.tick
    state = next
    watch?.(state)
    for (const event of events) {
      if (event._tag === "MatchWon") return { winner: event.winner, rounds }
      rounds.push({ seconds: (state.tick - began) / 60, timeUp: state.clock <= 0 })
    }
  }
  throw new Error("The match never ended")
}

/** Play many matches and swap sides halfway, so that neither seat matters. */
function series(looks: Pair<Look>, cpu: Pair<Level>, count: number) {
  let won = 0
  const rounds: Result["rounds"][number][] = []
  for (let i = 0; i < count; i++) {
    const swap = i % 2 === 1
    const result = swap
      ? match([looks[1], looks[0]], [cpu[1], cpu[0]], i * 7919 + 13)
      : match(looks, cpu, i * 7919 + 13)
    if (result.winner === (swap ? 1 : 0)) won++
    rounds.push(...result.rounds)
  }
  return {
    won: won / count,
    seconds: rounds.reduce((sum, round) => sum + round.seconds, 0) / rounds.length,
    timeUp: rounds.filter(round => round.timeUp).length / rounds.length
  }
}

describe("the CPU", () => {
  for (const level of [0, 1, 2] as const) {
    it(`fights even matches of a good length on level ${level}`, { timeout: 60_000 }, () => {
      const { won, seconds, timeUp } = series([0, 1], [level, level], 70)
      expect(won).toBeGreaterThan(0.3)
      expect(won).toBeLessThan(0.7)
      expect(seconds).toBeGreaterThan(22)
      expect(seconds).toBeLessThan(48)
      expect(timeUp).toBeLessThan(0.05)
    })
  }

  for (const look of [0, 1] as const) {
    it(`gets better with every level as ${look ? "Tetsu" : "Sagi"}`, { timeout: 60_000 }, () => {
      expect(series([look, look], [1, 0], 24).won).toBeGreaterThan(0.8)
      expect(series([look, look], [2, 1], 40).won).toBeGreaterThan(0.6)
    })
  }

  it("does not fall for somebody who only throws projectiles", { timeout: 60_000 }, () => {
    let lost = 0
    for (let seed = 0; seed < 24; seed++) {
      const looks: Pair<Look> = [seed % 2 ? 1 : 0, seed % 4 > 1 ? 1 : 0]
      const props: DuelProps = { looks, cpu: [null, 2], training: false, quick: true }
      const roll = dice(seed * 131 + 7)
      let state = begin(props)
      for (let done = false; !done;) {
        const [me, foe] = state.fighters
        const near = Math.abs(foe.x - me.x) < 1.4
        const back = foe.x > me.x ? Bit.Left : Bit.Right
        const { next, events } = advance(state, props, [near ? back : state.held[0] === 0 ? Bit.Special : 0, 0], roll)
        const won = events.find(event => event._tag === "MatchWon")
        if (won?.winner === 0) lost++
        done = won !== undefined
        state = next
      }
    }
    expect(lost).toBeLessThan(8)
  })

  it("shows everything it can do in a few matches", { timeout: 60_000 }, () => {
    const seen = new Set<Action>()
    for (let seed = 1; seed <= 12; seed++) {
      match([0, 1], [2, 2], seed, state => state.fighters.forEach(f => seen.add(f.action)))
    }
    const all: readonly Action[] = [
      "jab", "low", "overhead", "launcher", "airHeavy", "wave", "rush", "grab", "art", "mend", "parry", "backdash"
    ]
    for (const action of all) expect(seen, action).toContain(action)
  })

  it("cannot tell what the opponent has only just begun, nor what its hands hold", { timeout: 60_000 }, () => {
    const begun: readonly Action[] = ["jab", "low", "palm", "overhead", "grab", "rush", "mend", "idle"]
    let asked = 0
    const ask = (state: DuelState) => {
      const foe = state.fighters[1]
      if (state.phase !== "fight" || foe.action === "wake" || foe.y > 0 || foe.frame >= skills[2].delay) return
      if (!begun.includes(foe.action)) return
      asked++
      const seed = state.tick
      const truth = think(state, 0, 2, dice(seed))
      for (const action of begun) {
        const disguise: Fighter = {
          ...foe, action, buffer: { bit: 32, ticks: 6, way: 8 }, tap: { bit: 1, ticks: 9 }, contact: "none", hits: 0
        }
        const other: DuelState = { ...state, held: [state.held[0], 0x7ff], fighters: [state.fighters[0], disguise] }
        expect(think(other, 0, 2, dice(seed))).toEqual(truth)
      }
    }
    for (const seed of [1, 2, 3, 4]) match([0, 1], [2, 2], seed, ask)
    expect(asked).toBeGreaterThan(1000)
  })

  it.effect("plays a whole match inside the scene", () => Effect.gen(function*() {
    const story = yield* enter({ looks: [0, 1], cpu: [2, 2] }, 11)
    for (let i = 0; i < 400 && story.model(Duel)!.phase !== "over"; i++) story.tick(60)
    expect(story.emitted.filter(message => message.tag === "MatchWon")).toHaveLength(1)
    expect(Math.max(...story.model(Duel)!.fighters.map(f => f.wins))).toBe(2)
  }), 60_000)
})
