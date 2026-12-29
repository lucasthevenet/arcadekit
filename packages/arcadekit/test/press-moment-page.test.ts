/** When a press was, on a page: what is there without a device, what steers it, and the judging of a rhythm game. */
import { Effect, Schema } from "effect"
import { describe, expect, it } from "@effect/vitest"
import { Input, Node, Player, Seat, Session, Tick } from "arcadekit"
import { Browser } from "arcadekit/browser"
import { Story, TestDevices } from "arcadekit/testing"

const Frets = Input.actions("Notes", { Green: Input.button(), Bend: Input.axis() })
const FretKeys = Input.bind(Frets, { Green: [Input.key("KeyF")], Bend: [] })

class Ear extends Node.Service<Ear>()("Ear", {
  make: Effect.gen(function*() {
    const agos = yield* Node.state<readonly number[]>([])
    yield* Node.connect(Player.anyone.pressed(Frets.Green), ({ ago }) => agos.update(all => [...all, ago]))
    return { agos: agos.get }
  })
}) {}
/** It works on what another control of the group says, and so on the frame that the press is in. */
class Bender extends Node.Service<Bender>()("Bender", {
  make: Input.map(Frets, ({ Bend }) => Effect.succeed({ Bend: Bend / 2 + 0.25 }))
}) {}
/** Somebody that the game plays itself. */
class Robot extends Node.Service<Robot>()("Robot", {
  make: Effect.gen(function*() {
    const push = yield* Node.state(false), agos = yield* Node.state<readonly number[]>([])
    yield* Input.drive(Frets, Effect.map(push.get, Green => ({ Green })))
    yield* Node.connect(Input.pressed(Frets.Green), ({ ago }) => agos.update(all => [...all, ago]))
    yield* Node.process(Effect.flatMap(Node.tick, tick => push.set(tick % 4 === 0)))
    return { agos: agos.get }
  })
}) {}
class Desk extends Node.Service<Desk>()("Desk", {
  make: Effect.gen(function*() {
    const agos = yield* Node.state<readonly number[]>([])
    yield* Node.connect(Seat.anyone.pressed(Frets.Green), ({ ago }) => agos.update(all => [...all, ago]))
    const game = yield* Session.add("Game", Node.simulation(Ear, { input: [Frets] }))
    yield* Seat.each("Benders", Bender, { in: game })
    return { agos: agos.get, game }
  })
}) {}
const EarView = Browser.node(Ear, h => h.p.children("ear"))
const View = Browser.node(Desk, (h, { game }) => h.div(h.button.attrs(h.hold(Frets.Green)).children("play"), h.session(game, EarView)))

it.effect("the page and its match hear the same moment, and what no device pressed says 0", () => Effect.gen(function*() {
  const story = yield* Story.run(View).pipe(Effect.provide(Input.layer(FretKeys)))
  yield* story.tick(2)
  yield* story.press(0, Frets.Green, 0.375 / 60)
  yield* story.press(0, Frets.Green)
  yield* story.click(Desk, () => Input.press(Frets.Green))
  yield* story.tick(2)
  expect(yield* story.look(Desk, desk => desk.agos)).toEqual([0.375 / 60, 0, 0])
  expect(yield* story.look(Ear, ear => ear.agos)).toEqual([0.375 / 60, 0, 0])
}))

it.effect("a bot presses at the end of a tick", () => Effect.gen(function*() {
  const match = yield* Session.run(Node.simulation(Robot, { input: [Frets], players: 1 }))
  for (let tick = 0; tick < 12; tick++) yield* match.tick()
  const agos = match.read(robot => robot.agos)
  expect(agos.length).toBeGreaterThan(1)
  expect(agos.every(ago => ago === 0)).toBe(true)
}))

it("the devices of a test count in ticks", () => {
  const seats = TestDevices.seats([{ controls: [FretKeys] }])
  expect(seats.sample()[0]!.actions).toEqual({})
  seats.tap("KeyF", 1.75)
  expect(seats.sample()[0]!.actions).toEqual({ [Frets.Green.id]: { held: false, pressed: true, ago: 0.25 } })
  seats.tap("KeyF")
  expect(seats.sample()[0]!.actions).toEqual({ [Frets.Green.id]: { held: false, pressed: true } })
})

// The judging of Feral Frets, with nothing from the page.

const grades = [["perfect", 0.045], ["good", 0.09], ["sloppy", 0.13]] as const
const Grade = Schema.Literals(["perfect", "good", "sloppy", "missed"])
/** 127 beats a minute, which no display keeps step with. */
const beat = 60 / 127, start = -2
class Gig extends Node.Service<Gig>()("Gig", {
  make: Effect.fnUntraced(function*({ offset, asks }: { readonly offset: number; readonly asks: boolean }) {
    const now = Effect.gen(function*() { return start + (yield* Node.tick) * (yield* Node.delta) })
    const hits = yield* Node.state<readonly (typeof Grade.Type)[]>([])
    yield* Node.connect(Input.pressed(Frets.Green), Effect.fnUntraced(function*({ ago }) {
      // The picture and the music are one tick behind what is simulated.
      const time = (yield* now) - (yield* Node.delta) - (asks ? ago : 0) - offset
      const error = time - Math.round(time / beat) * beat, size = Math.abs(error)
      const grade = grades.find(([, most]) => size <= most)?.[0] ?? "missed"
      yield* hits.update(all => [...all, grade])
    }))
    return { hits: hits.get }
  })
}) {}
describe("a rhythm game", () => {
  it.effect("judges by what its player heard", () => Effect.gen(function*() {
    const dt = 1000 / 60
    for (const hz of [30, 60, 144]) {
      for (const asks of [false, true]) {
        const match = yield* Session.run(Node.simulation(Gig, { input: [Frets], players: 1, rate: 60 }), { props: { offset: 0, asks } })
        const clock = Tick.driver(Tick.fixed(60)), sampler = Input.sampler({ controls: [FretKeys] })
        const origin = 77.7
        let time = origin, note = 1, seed = 7
        clock.advance(time)
        // The picture shows the match one tick behind its clock, so second `s` of the song is seen at this time. The player
        // is up to 44 ms off, which is perfect.
        const seen = (s: number) => origin + (s - start) * 1000 + dt
        const plays = () => seen(note * beat) + ((seed = seed * 16807 % 2147483647) / 2147483647 - 0.5) * 88
        let next = plays()
        while (note < 400) {
          time += 1000 / hz
          while (next <= time && note < 400) {
            sampler.key("KeyF", true, next)
            sampler.key("KeyF", false)
            note++
            next = plays()
          }
          const { due, steps } = clock.advance(time)
          for (let step = 0; step < steps; step++) yield* match.tick({ "0": sampler.sample([], at => (due + step * dt - at) / dt) })
        }
        const hits = match.read(gig => gig.hits)
        const perfect = hits.filter(grade => grade === "perfect").length
        if (asks) expect(perfect).toBe(hits.length)
        else expect(perfect).toBeLessThan(hits.length)
      }
    }
  }))
})
