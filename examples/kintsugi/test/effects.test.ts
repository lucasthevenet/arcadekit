import { expect, it } from "@effect/vitest"
import type { DuelState, Impact } from "../src/fight/model.ts"
import { begin } from "../src/fight/rules.ts"
import type { Shot } from "../src/render/shot.ts"
import { createFilm } from "../src/view/film.ts"

const start = { ...begin({ looks: [0, 1], cpu: [null, null], training: false, quick: true }), phase: "fight" as const }
const at = [{ x: -0.6, y: 0 }, { x: 0.6, y: 0 }] as const
const blow = (id: number, tick: number, kind: Impact["kind"] = "heavy", strength = 3): Impact => ({
  id, tick, kind, x: 0.4, y: 1.2, toward: 1, strength, by: 0
})
const moment = (duel: DuelState) => ({ duel, alpha: 0, at, step: 1 / 60, seconds: duel.tick / 60 })
/** Show some ticks one after another, with the blows that the state has on each of them. */
function play(ticks: number, impactsOn: (tick: number) => readonly Impact[], comfort = {}) {
  const film = createFilm()
  return Array.from({ length: ticks }, (_, tick) =>
    film.shoot(moment({ ...start, tick, phaseTick: tick, impacts: [...impactsOn(tick)] }), comfort)
  )
}
const shards = ({ sparks }: Shot) => sparks!.bursts.filter(burst => burst.kind === "shard").length
const flashing = ({ finish }: Shot) => Boolean(finish.print) || (finish.flash?.[0] ?? 0) > 0.05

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
  const shots = play(300, tick => blows.filter(one => one.tick < tick && one.tick > tick - 90))
  const starts = shots.flatMap((shot, i) => (flashing(shot) && !(i > 0 && flashing(shots[i - 1]!)) ? [i] : []))
  expect(starts.length).toBeGreaterThan(3)
  for (const from of starts) expect(starts.filter(i => i >= from && i < from + 60).length).toBeLessThanOrEqual(3)
})

it("prints the last blow of a round although a heavy one lands on the same tick", () => {
  const shots = play(12, tick => (tick > 5 ? [blow(1, 5), blow(2, 5, "break", 4)] : []))
  const printed = shots.filter(({ finish }) => finish.print)
  // The print of the break is longer than that of the heavy blow.
  const heavy = play(12, tick => (tick > 5 ? [blow(1, 5)] : [])).filter(({ finish }) => finish.print)
  expect(printed.length).toBeGreaterThan(heavy.length)
})

it("leaves out shake and flashes for players who asked for that", () => {
  const blows = (tick: number) => (tick > 5 ? [blow(1, 5)] : [])
  const still = play(30, blows, { shake: 0, flashes: 0 })
  expect(still.some(flashing)).toBe(false)
  expect(still[8]!.camera).toEqual({ ...play(30, blows, { shake: 0 })[8]!.camera })
  expect(still[8]!.camera).not.toEqual(play(30, blows)[8]!.camera)
})

it("does not hold a flash on the screen while the game is paused", () => {
  const film = createFilm()
  const struck = { ...start, tick: 8, phaseTick: 8, impacts: [blow(1, 7)] }
  expect(flashing(film.shoot(moment(struck)))).toBe(true)
  const paused = Array.from({ length: 30 }, (_, i) => film.shoot({ ...moment(struck), seconds: 8 / 60 + (i + 1) / 60 }))
  expect(flashing(paused.at(-1)!)).toBe(false)
  expect(paused.at(-1)!.finish.shocks!.every(shock => shock.push < 0.02)).toBe(true)
})
