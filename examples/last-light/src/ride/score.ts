import { Node } from "arcadekit"
import { Effect } from "effect"
import { clamp, smooth } from "../road/road.ts"
import { Cleared, Finished, Overtook, Passed, Ride, type Moved, type Tally } from "./contract.ts"
import { planOf } from "./plans.ts"
import { carBody, riderBody } from "./traffic.ts"

/** Ticks in which the next close pass or cleared event counts more. */
const link = 330
/** A pass with less room than this between the bodies is a close one, in metres. */
const close = 1.35
export const bonus = { overtaking: 300, winning: 500, rocks: 250, works: 200 }

type Run = Tally["run"]

/** Sliding pays by the metre: nothing at a crawl or on a straight, and most in a tight bend taken fast. */
function slidden(run: Run, slide: number, held: boolean, metres: number, v: number, need: number) {
  if (slide <= 0.5) return { run: { ...run, since: run.since + 1 }, earned: 0 }
  const earned = 14 * metres * smooth(12, 27, v) * smooth(2.5, 8, Math.abs(need))
  // A slide that only faded from the last one is still the same slide.
  const fresh = run.since > 0 && held
  const [from, points] = fresh ? [0, 0] : [run.metres, run.points]
  return { run: { metres: from + metres, points: points + earned, since: 0 }, earned }
}

/** The closer and the faster, the more. */
const passed = (room: number, v: number) =>
  Math.round((clamp(close - room, 0, close) * 380 * clamp(v / 25, 0.3, 1.25)) / 10) * 10

/** One more in the row, up to three times the points. */
const chained = ({ chain, linked }: Pick<Tally, "chain" | "linked">) =>
  linked > 0 ? Math.min(3, chain + 1) : 1

export function early(par: number, time: number) {
  const saved = Math.max(0, par - time)
  return Math.round((12 * saved * saved + 40 * saved) / 10) * 10
}

/** Counts what the player does, once both riders have moved. */
export class Score extends Node.Service<Score>()("Score", {
  make: Effect.fnUntraced(function* ({ topSpeed }: { readonly topSpeed: number }) {
    const tally = yield* Node.state<Tally>({
      time: 0, slides: 0, points: 0, chain: 1, linked: 0, run: { metres: 0, points: 0, since: 0 }, topSpeed,
      closest: null, overtook: false
    })
    yield* Node.connect(
      Effect.map(Ride, ride => ride.moved),
      Effect.fnUntraced(function* ({ was, scraped }: Moved) {
        const { course, ...ride } = yield* Ride
        const [player, rival] = [yield* ride.player, yield* ride.rival]
        const { from, dt } = yield* ride.moment
        // A car that he has touched is no near miss any more, and the row of them ends.
        yield* tally.update(before => ({
          ...before,
          linked: scraped ? 0 : Math.max(0, before.linked - 1),
          chain: before.linked > 1 && !scraped ? before.chain : 1
        }))
        if (player.fallen || was.player.finished !== null) return

        const before = yield* tally.get
        let { points, chain, linked, closest, overtook } = before
        const topSpeed = Math.max(before.topSpeed, player.v)
        const earn = (worth: number) => {
          chain = chained({ chain, linked })
          linked = link
          points += worth * chain
          return worth * chain
        }

        const cars = (yield* ride.cars).map(({ car }) => car)
        const gone = new Set<number>()
        for (const car of cars) {
          // Its whole length has to be behind him: until then he can still touch it.
          if (car.passed || player.s - car.s < carBody.long + riderBody.long) continue
          gone.add(car.id)
          if (car.cruise === 0) continue
          const side = car.u - player.u
          const room = Math.max(0, Math.abs(side) - carBody.wide - riderBody.wide)
          closest = Math.min(closest ?? room, room)
          const worth = passed(room, player.v)
          const between = cars.some(c => c.passed && Math.abs(c.s - player.s) < 14 && (c.u - player.u) * side < 0)
          if (worth > 0) yield* Node.announce(new Passed({ points: earn(worth), side: Math.sign(side), between }))
        }
        yield* ride.mark("passed", gone)

        const event = yield* ride.event
        if (event && event.stage !== "cleared" && player.s > event.end + 2) {
          // Works count as cleared only while every cone still stands.
          const clean = event.kind === "rocks" || (yield* ride.props).every(p => p.spin === 0)
          if (clean) yield* Node.announce(new Cleared({ points: earn(bonus[event.kind]), what: event.kind }))
          yield* ride.clear
        }
        if (!overtook && !rival.fallen && was.player.s <= was.rival.s && player.s > rival.s) {
          overtook = true
          points += bonus.overtaking
          yield* Node.announce(new Overtook({ points: bonus.overtaking }))
        }

        const need = player.v * player.v * course.road.curvature(player.s)
        const { run, earned } = slidden(before.run, player.slide, player.held > 0, player.s - was.player.s, player.v, need)
        const slides = before.slides + earned
        if (player.finished !== null) {
          const won = rival.finished === null || rival.finished > player.finished
          points += early(planOf(course).par, player.finished) + (won ? bonus.winning : 0)
          const margin = rival.finished === null
            ? (course.finish - rival.s) / Math.max(8, rival.v)
            : Math.abs(player.finished - rival.finished)
          yield* Node.announce(new Finished({
            time: player.finished, points: points + Math.round(slides), won, margin, topSpeed, closest
          }))
        }
        yield* tally.set({
          time: player.finished ?? from + dt, slides, points, chain, linked, run, topSpeed, closest, overtook
        })
      })
    )
    return { tally: tally.get }
  })
}) {}
