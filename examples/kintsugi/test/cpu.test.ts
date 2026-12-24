import { describe, expect, it } from "@effect/vitest"
import { Effect } from "effect"
import { Bit, type Pad } from "../src/fight/controls.ts"
import { think } from "../src/fight/cpu.ts"
import { skills } from "../src/fight/cpu/skill.ts"
import { Duel } from "../src/fight/duel.ts"
import { phaseTicks, type Action, type DuelState, type Fighter, type Level, type Look } from "../src/fight/model.ts"
import { advance, begin } from "../src/fight/rules.ts"
import { dice, enter } from "./dojo.ts"

interface Result {
  readonly winner: -1 | 0 | 1
  /** Seconds each round lasted, hitstop included, and whether the clock ended it. */
  readonly rounds: readonly { readonly seconds: number; readonly timeUp: boolean }[]
}
type Pair<A> = readonly [A, A]
/** A pair of hands that a test plays with. */
type Hands = (state: DuelState, seat: Look) => Pad
type Side = Level | Hands
function match(looks: Pair<Look>, sides: Pair<Side>, seed: number, watch?: (state: DuelState) => void): Result {
  const cpu = (side: Side) => typeof side === "function" ? null : side
  const held = (seat: Look) => {
    const side = sides[seat]
    return typeof side === "function" ? side(state, seat) : 0
  }
  const props = { looks, cpu: [cpu(sides[0]), cpu(sides[1])] as const, training: false, quick: true }
  const roll = dice(seed)
  const rounds: { seconds: number; timeUp: boolean }[] = []
  let state = begin(props)
  let began: number = phaseTicks.ready
  for (let tick = 0; tick < 60 * 400; tick++) {
    const { next, events } = advance(state, props, [held(0), held(1)], roll)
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
function series(looks: Pair<Look>, sides: (match: number) => Pair<Side>, count: number) {
  let won = 0
  const rounds: Result["rounds"][number][] = []
  for (let i = 0; i < count; i++) {
    const swap = i % 2 === 1
    const [one, two] = sides(i)
    const result = swap
      ? match([looks[1], looks[0]], [two, one], i * 7919 + 13)
      : match(looks, [one, two], i * 7919 + 13)
    if (result.winner === (swap ? 1 : 0)) won++
    rounds.push(...result.rounds)
  }
  return {
    won: won / count,
    seconds: rounds.reduce((sum, round) => sum + round.seconds, 0) / rounds.length,
    timeUp: rounds.filter(round => round.timeUp).length / rounds.length
  }
}

/** Somebody who has found one button and taps it, some ticks apart and never quite evenly. */
function tapping(button: number, [quick, slow]: Pair<number>, seed: number): Hands {
  const roll = dice(seed)
  let wait = 0
  return () => {
    if (wait <= 0) wait = Math.round(quick + roll() * (slow - quick))
    return --wait < 3 ? button : 0
  }
}

describe("the CPU", () => {
  for (const level of [0, 1, 2] as const) {
    it(`fights even matches of a good length on level ${level}`, { timeout: 60_000 }, () => {
      const { won, seconds, timeUp } = series([0, 1], () => [level, level], 40)
      expect(won).toBeGreaterThan(0.3)
      expect(won).toBeLessThan(0.7)
      expect(seconds).toBeGreaterThan(22)
      expect(seconds).toBeLessThan(48)
      expect(timeUp).toBeLessThan(0.05)
    })
  }

  for (const look of [0, 1] as const) {
    it(`gets better with every level as ${look ? "Tetsu" : "Sagi"}`, { timeout: 60_000 }, () => {
      expect(series([look, look], () => [1, 0], 16).won).toBeGreaterThan(0.8)
      expect(series([look, look], () => [2, 1], 36).won).toBeGreaterThan(0.6)
    })
  }

  // Ticks between two taps: as fast as a thumb goes, brisk and leisurely.
  const speeds = [[4, 6], [7, 11], [11, 17]] as const
  for (const look of [0, 1] as const) {
    for (const button of ["Light", "Heavy"] as const) {
      it(`is not beaten by a ${look ? "Tetsu" : "Sagi"} who only taps ${button}`, { timeout: 60_000 }, () => {
        for (const level of [1, 2] as const) {
          for (const rival of [0, 1] as const) {
            const hands = (i: number) => tapping(Bit[button], speeds[i % 3]!, i * 977 + 5)
            expect(series([look, rival], i => [hands(i), level], 12).won, `level ${level}, look ${rival}`)
              .toBeLessThan(0.4)
          }
        }
      })
    }
  }

  it("does not fall for somebody who only throws projectiles", { timeout: 60_000 }, () => {
    const thrower: Hands = ({ fighters, held }, seat) => {
      const [me, foe] = seat === 0 ? fighters : [fighters[1], fighters[0]]
      if (Math.abs(foe.x - me.x) < 1.4) return foe.x > me.x ? Bit.Left : Bit.Right
      return held[seat] === 0 ? Bit.Special : 0
    }
    for (const looks of [[0, 0], [0, 1], [1, 0], [1, 1]] as const) {
      expect(series(looks, () => [thrower, 2], 6).won, `looks ${looks}`).toBeLessThan(0.35)
    }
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
    const everything = Object.values(Bit).reduce((all, bit) => all | bit, 0)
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
          ...foe, action, buffer: { bit: Bit.Heavy, ticks: 6, way: Bit.Down }, tap: { bit: Bit.Left, ticks: 9 },
          contact: "none", hits: 0
        }
        const other: DuelState = {
          ...state, held: [state.held[0], everything], fighters: [state.fighters[0], disguise]
        }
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
