/** What a page can tell its player about the network: how far it predicts, and how often it was wrong. */
import { Effect, Layer, Option } from "effect"
import { expect, it } from "@effect/vitest"
import { Input, Node, Player, Session } from "arcadekit"
import { Browser } from "arcadekit/browser"
import { Room } from "arcadekit/server"
import { Story, TestNetwork } from "arcadekit/testing"

const Pad = Input.actions("Race", { Dash: Input.button() })
const PadKeys = Input.bind(Pad, { Dash: [Input.key("Space")] })

class Car extends Node.Service<Car>()("Car", {
  make: Effect.gen(function*() {
    const x = yield* Node.state(0)
    yield* Node.connect(Input.pressed(Pad.Dash), () => x.update(x => x + 6))
    return { x: x.get }
  })
}) {}
class Track extends Node.Service<Track>()("Track", {
  make: Effect.gen(function*() {
    const cars = yield* Player.each("Cars", Car)
    return { cars: Effect.flatMap(cars.all, Effect.forEach(({ x }) => x)) }
  })
}) {}
const TrackGame = Node.simulation(Track, { input: [Pad] })

class Race extends Node.Service<Race>()("Race", {
  make: Effect.fn(function*({ at }: { readonly at: Session.Place }) {
    return { match: yield* Session.add("Match", TrackGame, { at }) }
  })
}) {}
const view = Browser.node(Race, h => h.main())

it.effect("a page in a room knows how far it predicts and how deep the last correction went", () => Effect.gen(function*() {
  const room = yield* Room.open(TrackGame, { name: "practice" })
  const links: TestNetwork.Link[] = []
  const connect = () => Effect.gen(function*() {
    const link = yield* TestNetwork.pair({ latency: 3 })
    links.push(link)
    yield* Effect.forkScoped(Effect.flatMap(Room.greet(link.server), caller => room.admit(caller)))
    return link.client
  })
  const open = Story.run(view, { props: { at: Session.room("practice") } }).pipe(
    Effect.provide(Input.layer(PadKeys)), Effect.provideService(Session.Transport, { connect })
  )
  const coral = yield* open
  expect(yield* coral.read(race => race.match.progress)).toEqual(Option.none())
  const mint = yield* open
  const run = Effect.fnUntraced(function*(ticks: number) {
    for (let i = 0; i < ticks; i++) {
      yield* coral.tick()
      yield* mint.tick()
      for (const link of links) link.advance()
      yield* Effect.yieldNow
      yield* room.advance
      yield* Effect.yieldNow
    }
  })
  const progress = Effect.map(coral.read(race => race.match.progress), Option.getOrThrow)

  yield* run(60)
  const before = yield* progress
  expect(before.predicted - before.confirmed).toBeGreaterThanOrEqual(6)
  yield* mint.press(0, Pad.Dash)
  yield* run(20)
  const after = yield* progress
  expect(after.rollbacks).toBeGreaterThan(before.rollbacks)
  expect(after.corrected!.tick).toBeGreaterThan(before.confirmed)
  expect(after.corrected!.depth).toBeGreaterThan(1)
  expect(yield* coral.read(race => race.match.read(track => track.cars))).toEqual(Option.some([0, 6]))
}))

it.effect("a match at home predicts nothing", () => Effect.gen(function*() {
  const story = yield* Story.run(view, { props: { at: Session.here() } }).pipe(Effect.provide(Input.layer(PadKeys)))
  yield* story.tick(5)
  expect(yield* story.read(race => race.match.progress)).toMatchObject(
    Option.some({ confirmed: 5, predicted: 5, rollbacks: 0, corrected: undefined })
  )
}).pipe(Effect.provide(Layer.succeed(Session.Transport)({ connect: () => Effect.die("no room was asked for") }))))
