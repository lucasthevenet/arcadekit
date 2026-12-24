import { expect, it } from "@effect/vitest"
import { freezes, type DuelState, type Impact } from "../src/fight/model.ts"
import { begin } from "../src/fight/rules.ts"
import { strike, strikes } from "../src/game/storm.ts"
import type { Shot } from "../src/render/shot.ts"
import { createFilm } from "../src/view/film.ts"

const start = { ...begin({ looks: [0, 1], cpu: [null, null], training: false, quick: true }), phase: "fight" as const }
const at = [{ x: -0.6, y: 0 }, { x: 0.6, y: 0 }] as const
const blow = (id: number, tick: number, kind: Impact["kind"] = "heavy", strength = 3): Impact => ({
  id, tick, kind, x: 0.4, y: 1.2, toward: 1, strength, by: 0
})
const moment = (duel: DuelState) => ({ duel, alpha: 0, at, step: 1 / 60, seconds: duel.tick / 60 })
/** Show some ticks one after another, with the blows that the state has on each of them. */
function play(ticks: number, impactsOn: (tick: number) => readonly Impact[], comfort = {}, more: Partial<DuelState> = {}) {
  const film = createFilm()
  return Array.from({ length: ticks }, (_, tick) =>
    film.shoot(moment({ ...start, ...more, tick, phaseTick: tick, impacts: [...impactsOn(tick)] }), comfort)
  )
}
/** The blows of this list that a state still holds on a tick. */
const lately = (blows: readonly Impact[]) => (tick: number) => blows.filter(one => one.tick < tick && one.tick > tick - 90)
const shards = ({ sparks }: Shot) => sparks!.bursts.filter(burst => burst.kind === "shard").length
const flashing = ({ finish }: Shot) => Boolean(finish.print) || (finish.flash?.[0] ?? 0) > 0.05
/** The frames on which a flash begins. */
const flashes = (shots: readonly Shot[]) =>
  shots.flatMap((shot, i) => (flashing(shot) && !(i > 0 && flashing(shots[i - 1]!)) ? [i] : []))

it("throws the pieces of a blow into the air once, however long the blow stays in the state", () => {
  const shots = play(40, tick => (tick > 5 ? [blow(1, 5)] : []))
  const first = shards(shots[6]!)
  expect(first).toBeGreaterThan(0)
  expect(shards(shots[39]!)).toBe(first)
})

it("shows a blow that a rollback put in the place of another one", () => {
  const film = createFilm()
  const show = (tick: number, impacts: Impact[]) => film.shoot(moment({ ...start, tick, phaseTick: tick, impacts }))
  show(9, [])
  const guessed = shards(show(10, [blow(1, 9, "block", 1)]))
  expect(guessed).toBe(0)
  expect(shards(show(11, [blow(1, 8)]))).toBeGreaterThan(0)
})

it("never flashes the whole picture more than three times in a second", () => {
  // A blow every tenth tick, which is six a second.
  const blows = Array.from({ length: 30 }, (_, i) => blow(i + 1, i * 10))
  const starts = flashes(play(300, lately(blows)))
  expect(starts.length).toBeGreaterThan(3)
  for (const from of starts) expect(starts.filter(i => i >= from && i < from + 60).length).toBeLessThanOrEqual(3)
})

it("counts the lightning of the storm among the flashes", () => {
  const ticks = strike * 60 * 4
  const blows = Array.from({ length: ticks / 10 }, (_, i) => blow(i + 1, i * 10))
  const shots = play(ticks, lately(blows), {}, { round: 3 })
  const bolts = shots.flatMap((_, tick) => strikes((tick - 1) / 60 + 1e-6, tick / 60) ? [tick] : [])
  expect(bolts).toHaveLength(4)
  const all = [...flashes(shots), ...bolts].sort((a, b) => a - b)
  expect(all.length).toBeGreaterThan(20)
  for (let i = 1; i < all.length; i++) expect(all[i]! - all[i - 1]!).toBeGreaterThanOrEqual(0.4 * 60 - 1)
})

it("prints the last blow of a round although a heavy one lands on the same tick", () => {
  const shots = play(50, tick => (tick > 30 ? [blow(1, 30), blow(2, 30, "break", 4)] : []))
  const printed = shots.filter(({ finish }) => finish.print)
  // The print of the break is longer than that of the heavy blow.
  const heavy = play(50, tick => (tick > 30 ? [blow(1, 30)] : [])).filter(({ finish }) => finish.print)
  expect(printed.length).toBeGreaterThan(heavy.length)
})

it("shows the last blow of a round before the body falls, even right after another flash", () => {
  const shots = play(90, lately([blow(1, 30), blow(2, 42, "break", 4)]))
  const [first, second] = flashes(shots)
  expect(first).toBe(31)
  expect(second! - first!).toBeGreaterThanOrEqual(24)
  expect(second! - 42).toBeLessThan(freezes.broken)
  // The light of the whole stage flares up with the flash, and not before it.
  const light = shots.map(({ mood }) => mood.sunColor[1])
  expect(light[second!]!).toBeGreaterThan(light[second! - 1]! * 1.3)
})

it("leaves out shake and flashes for players who asked for that", () => {
  const blows = lately([blow(1, 30), blow(2, 30, "break", 4)])
  const none = { shake: 0, flashes: 0 }
  const still = play(60, blows, none, { round: 3 })
  const quiet = play(60, () => [], none, { round: 3 })
  expect(still.some(flashing)).toBe(false)
  still.forEach(({ mood, lights, sparks }, tick) => {
    // The blows change neither the light of the stage nor that of the fighters.
    expect(mood).toEqual(quiet[tick]!.mood)
    expect(lights).toEqual(quiet[tick]!.lights)
    expect(mood.lightning).toBe(0)
    expect(sparks!.bursts.some(({ kind }) => kind === "flare")).toBe(false)
  })
  expect(still[33]!.camera).toEqual(play(60, blows, { shake: 0 }, { round: 3 })[33]!.camera)
  expect(still[33]!.camera).not.toEqual(play(60, blows, {}, { round: 3 })[33]!.camera)
})

it("does not hold a flash on the screen while the game is paused", () => {
  const film = createFilm()
  film.shoot(moment({ ...start, tick: 1, phaseTick: 1 }))
  const struck = { ...start, tick: 31, phaseTick: 31, impacts: [blow(1, 30)] }
  expect(flashing(film.shoot(moment(struck)))).toBe(true)
  const paused = Array.from({ length: 30 }, (_, i) =>
    film.shoot({ ...moment(struck), step: 0, seconds: 31 / 60 + (i + 1) / 60 }))
  expect(flashing(paused.at(-1)!)).toBe(false)
  expect(paused.at(-1)!.finish.shocks!.every(shock => shock.push < 0.02)).toBe(true)
})
