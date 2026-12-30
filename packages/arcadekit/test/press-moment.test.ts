/**
 * A press says when it was. The true moment of a press here comes from the test's own clock, and never from
 * what the driver says of a tick.
 */
import { Effect, Schema, type Scope } from "effect"
import { describe, expect, it } from "@effect/vitest"
import { Input, Node, Node2D, Player, Session, Tick } from "arcadekit"
import { Replay } from "arcadekit/replay"
import { Spatial2D } from "arcadekit/spatial"
import { Transport } from "arcadekit/transport"
import { agoOf, beside } from "../dist/internal/input.js"
import { raiseAt } from "../dist/internal/page/acted.js"
import { joinHost, many, openHost } from "./hosting.ts"

const Frets = Input.actions("Frets", { Green: Input.button(), Strum: Input.button() })
const FretKeys = Input.bind(Frets, {
  Green: [Input.key("KeyF"), Input.pointerDown(), Input.pad("South")], Strum: [Input.key("Space")]
})
const dt = 1000 / 60, green = Frets.Green.id
const Hit = Schema.Struct({ by: Schema.String, tick: Schema.Number, ago: Schema.Number, at: Schema.Number })

/** It writes down who pressed, in which tick, and the second of the match that it was. */
class Jury extends Node.Service<Jury>()("MomentJury", {
  make: Effect.fnUntraced(function*() {
    const hits = yield* Node.state<readonly (typeof Hit.Type)[]>([]), ticks = yield* Node.state(0), strums = yield* Node.state(0)
    yield* Node.connect(Player.anyone.pressed(Frets.Green), Effect.fnUntraced(function*({ by, ago }) {
      const tick = yield* Node.tick, at = tick * (yield* Node.delta) - ago
      yield* hits.update(all => [...all, { by, tick, ago, at }])
    }))
    yield* Node.connect(Player.anyone.pressed(Frets.Strum), () => strums.update(n => n + 1))
    yield* Node.process(ticks.update(n => n + 1))
    return { hits: hits.get, ticks: ticks.get, strums: strums.get }
  })
}) {}
const Game = Node.simulation(Jury, { input: [Frets], players: 2, version: 1 })

/** The same numbers on every run. */
function dice(seed: number) {
  let a = seed
  return () => {
    a = (a + 0x6D2B79F5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
const spread = (all: readonly number[]) => ({ low: Math.min(...all), high: Math.max(...all) })

/** Play a minute on a display, and compare what the game reads with when the key really went down. */
const minute = (hz: number, { late = 0, lag = 0 } = {}) => Effect.gen(function*() {
  const random = dice(hz * 100 + late * 7 + lag), origin = 1234.567
  const match = yield* Session.run(Game), clock = Tick.driver(Tick.fixed(60)), sampler = Input.sampler({ controls: [FretKeys] })
  const presses: number[] = []
  for (let t = origin + 100; t < origin + 60_000; t += 90 + random() * 120) presses.push(t)
  let next = 0, time = origin, dropped = 0
  clock.advance(time)
  const truth: number[] = []
  while (time < origin + 60_100) {
    time += 1000 / hz + (random() < late ? 50 : 0)
    // The callback of a frame can run after the time it is for, and hears what happened until then.
    const heard = time + random() * lag
    while (next < presses.length && presses[next]! <= heard) {
      sampler.key("KeyF", true, presses[next]!)
      sampler.key("KeyF", false)
      truth.push((presses[next]! - origin) / 1000)
      next++
    }
    const { due, steps, dropped: lost } = clock.advance(time)
    dropped += lost
    for (let step = 0; step < steps; step++) {
      yield* match.tick({ "0": sampler.sample([], at => (due + step * dt - at) / dt) })
    }
  }
  expect(dropped).toBe(0)
  const hits = match.read(jury => jury.hits)
  expect(hits.length).toBe(truth.length)
  const read = spread(hits.map(({ at }, i) => (at - truth[i]!) * 1000))
  const before = spread(hits.map(({ tick }, i) => tick * dt - truth[i]! * 1000))
  return { read, before }
})

describe("the moment of a press", () => {
  it.effect("is right to a tenth of a millisecond on every display", () => Effect.gen(function*() {
    for (const hz of [30, 59.94, 60, 75, 90, 120, 144]) {
      const { read, before } = yield* minute(hz)
      expect(Math.max(-read.low, read.high)).toBeLessThan(0.066)
      expect(before.high - before.low).toBeGreaterThan(15)
    }
  }))
  it.effect("and with late frames and late callbacks", () => Effect.gen(function*() {
    // Some frames are 50 ms late, or callbacks up to 8 ms.
    for (const [hz, bad] of [[60, { late: 0.02 }], [60, { lag: 8 }], [144, { late: 0.02, lag: 6 }]] as const) {
      const { read } = yield* minute(hz, bad)
      expect(Math.max(-read.low, read.high)).toBeLessThan(0.066)
    }
  }))

  it("stays within eight ticks when a page drops ticks", () => {
    const clock = Tick.driver(Tick.fixed(60)), sampler = Input.sampler({ controls: [FretKeys] })
    const heard = (press: number) => {
      clock.reset()
      clock.advance(1000)
      sampler.key("KeyF", true, press)
      sampler.key("KeyF", false)
      const { due, steps, dropped } = clock.advance(1200.001)
      expect([steps, dropped]).toEqual([5, 7])
      return (sampler.sample([], at => (due - at) / dt).actions[green] as Input.Press).ago
    }
    // The first tick was due at 1016.7, by the clock that the player saw.
    expect(heard(1000 + dt / 2)).toBe(0.5)
    expect(heard(1000 + 3 * dt)).toBe(-2)
    expect(heard(1190)).toBe(-8)
  })
})

it("a press that a browser tells of only after a long frame keeps its moment", () => {
  const clock = Tick.driver(Tick.fixed(60)), sampler = Input.sampler({ controls: [FretKeys] })
  clock.advance(1000)
  // It went down 2 ms into a gap of five ticks, and the frame that ended the gap ran before anyone heard of it.
  expect(clock.advance(1000 + 5.5 * dt)).toMatchObject({ steps: 5, dropped: 0 })
  sampler.key("KeyF", true, 1002)
  const { due, steps } = clock.advance(1000 + 6.5 * dt)
  expect(steps).toBe(1)
  expect((sampler.sample([], at => (due - at) / dt).actions[green] as Input.Press).ago).toBe(agoOf(6 - 2 / dt))
})

describe("a frame", () => {
  const sampled = (what: (sampler: Input.Sampler) => void, pads?: Parameters<Input.Sampler["sample"]>[0]) => {
    const sampler = Input.sampler({ controls: [FretKeys] })
    what(sampler)
    return sampler.sample(pads, at => (100 - at) / 10).actions
  }
  it("says when a key, a pointer, a pad and a tool pressed", () => {
    expect(sampled(s => s.key("KeyF", true, 95))).toEqual({ [green]: { held: true, pressed: true, ago: 0.5 } })
    expect(sampled(s => s.pointer({ id: 1, type: "down", device: "touch", buttons: 1, x: 0, y: 0, dx: 0, dy: 0, time: 105 })))
      .toMatchObject({ [green]: { held: true, pressed: true, ago: -0.5 } })
    const buttons = Array.from({ length: 17 }, (_, i) => ({ pressed: i === 0, value: Number(i === 0) }))
    expect(sampled(() => {}, [{ buttons, axes: [], timestamp: 97.5 }])).toEqual({ [green]: { held: true, pressed: true, ago: 0.25 } })
    expect(sampled(() => {}, [{ buttons, axes: [] }])).toEqual({ [green]: { held: true, pressed: true } })
    expect(sampled(s => void s.hold(Frets.Green, 1, 95))).toEqual({ [green]: { held: true, pressed: true, ago: 0.5 } })
    expect(sampled(s => void s.hold(Frets.Green))).toEqual({ [green]: { held: true, pressed: true } })
  })
  it("says it once, of the first of several taps, for each button", () => {
    const sampler = Input.sampler({ controls: [FretKeys] })
    for (const at of [93, 98]) {
      for (const code of ["KeyF", "Space"]) {
        sampler.key(code, true, at)
        sampler.key(code, false, at + 1)
      }
    }
    expect(sampler.sample([], at => (100 - at) / 10).actions).toEqual({
      [green]: { held: false, pressed: true, ago: agoOf(0.7) }, [Frets.Strum.id]: { held: false, pressed: true, ago: agoOf(0.7) }
    })
    expect(sampler.sample([], at => (110 - at) / 10).actions).toEqual({})
    // A host without a clock has nothing to say, and neither has a number that is none.
    sampler.key("KeyF", true, 95)
    expect(sampler.sample().actions).toEqual({ [green]: { held: true, pressed: true } })
  })
  it("takes the first of a click and a key in one tick, whichever that is", () => {
    const key: Input.Frame = { actions: { [green]: { held: true, pressed: true, ago: 0.5 } }, groups: [] }
    expect(raiseAt(key, Frets.Green, 0.25).actions[green]).toEqual({ held: true, pressed: true, ago: 0.5 })
    expect(raiseAt(key, Frets.Green, 0.75).actions[green]).toEqual({ held: true, pressed: true, ago: 0.75 })
    expect(raiseAt(Input.neutral, Frets.Green, -0.25).actions[green]).toEqual({ held: false, pressed: true, ago: -0.25 })
    expect(raiseAt(Input.neutral, Frets.Strum, 0).actions[Frets.Strum.id]).toEqual({ held: false, pressed: true })
  })
  it("keeps the first press when two frames meet", () => {
    const at = (ago: number, held = true): Input.Frame => ({ actions: { [green]: { held, pressed: true, ago } }, groups: [] })
    const holds: Input.Frame = { actions: { [green]: { held: true, pressed: false } }, groups: [] }
    expect(Input.merge(at(1), at(0.5)).actions[green]).toEqual({ held: true, pressed: true, ago: 1 })
    expect(Input.merge(holds, at(0.5)).actions[green]).toEqual({ held: true, pressed: true, ago: 0.5 })
    expect(Input.merge(at(1), Input.neutral).actions[green]).toEqual({ held: false, pressed: true, ago: 1 })
    expect(Input.raise(at(1), Frets.Green).actions[green]).toEqual({ held: true, pressed: true, ago: 1 })
    expect(Input.raise(Input.neutral, Frets.Green, Frets.Strum).actions).toEqual({
      [green]: { held: false, pressed: true }, [Frets.Strum.id]: { held: false, pressed: true }
    })
    expect(Input.predict(at(1)).actions[green]).toEqual({ held: true, pressed: false })
    expect(beside(holds, at(1)).actions[green]).toEqual({ held: true, pressed: false })
    expect(beside(Input.neutral, at(1)).actions[green]).toEqual({ held: true, pressed: true, ago: 1 })
  })
})

const pressing = (ago?: number): Input.Frame => ({
  actions: { [green]: { held: false, pressed: true, ...(ago !== undefined && { ago }) } }, groups: []
})

describe("a recording", () => {
  it.effect("plays the same moments again, byte for byte", () => Effect.gen(function*() {
    const random = dice(5), match = yield* Session.run(Game, { record: true, checkpointInterval: 20 })
    for (let tick = 0; tick < 600; tick++) yield* match.tick({ "0": random() < 0.2 ? pressing(agoOf(random() * 7 - 3.5)) : Input.neutral })
    const text = Replay.encode(match.recording()!)
    const end = yield* Replay.run(Game, yield* Replay.decode(text))
    expect(end.diverged).toEqual([])
    expect(end.checkpoint).toBe(match.checkpoint())
    expect(end.read(jury => jury.hits).length).toBeGreaterThan(80)
  }))
  it.effect("from before plays with every press at the end of its tick", () => Effect.gen(function*() {
    const match = yield* Session.run(Game, { record: true })
    yield* match.tick({ "0": pressing() })
    const text = Replay.encode(match.recording()!)
    expect(text).not.toContain("ago")
    const end = yield* Replay.run(Game, yield* Replay.decode(text))
    expect(end.read(jury => jury.hits)).toMatchObject([{ tick: 1, ago: 0 }])
  }))
})

/** A host, and a machine whose packets wait until the test delivers them. */
const room = Effect.gen(function*() {
  const host = yield* openHost(many(Game, { room: "duel", seats: 1 }), { checkpointInterval: 10, maxPrediction: 12 })
  const [here, there] = yield* Transport.pair({ capacity: 4096 })
  const sent: string[] = []
  yield* host.serve("0", there)
  const client = yield* joinHost(Game, { ...here, send: packet => Effect.sync(() => void sent.push(packet)) }, { match: "duel" })
  const settle = Effect.repeat(Effect.yieldNow, { times: 30 })
  const deliver = Effect.gen(function*() {
    for (const packet of sent.splice(0)) yield* here.send(packet)
    yield* settle
  })
  const beat = Effect.andThen(host.advance(), settle)
  return {
    host, client, here, settle, deliver, beat,
    own: () => client.session.confirmed.game.read(jury => jury.hits), theirs: () => host.session.confirmed.game.read(jury => jury.hits)
  }
})
const live = (what: Effect.Effect<void, unknown, Scope.Scope>) => () => Effect.runPromise(Effect.scoped(what) as Effect.Effect<void>)

describe("a room", () => {
  it("predicts a press and confirms it with the same bytes", live(Effect.gen(function*() {
    const { client, deliver, beat, own, theirs } = yield* room, random = dice(11)
    let count = 0
    for (let tick = 0; tick < 200; tick++) {
      const press = random() < 0.2
      if (press) count++
      yield* client.advance(press ? pressing(agoOf(random() * 4 - 2)) : Input.neutral)
      yield* deliver
      yield* beat
    }
    for (let tick = 0; tick < 12; tick++) {
      yield* client.advance()
      yield* deliver
      yield* beat
    }
    yield* client.settle
    expect(theirs().length).toBe(count)
    expect(own()).toEqual(theirs())
  })))

  it("keeps the moment of a press that arrives late, on both machines", live(Effect.gen(function*() {
    const { client, deliver, beat, own, theirs, host } = yield* room
    const play = (times: number) => Effect.repeat(client.advance().pipe(Effect.andThen(deliver), Effect.andThen(beat)), { times: times - 1 })
    yield* play(20)
    yield* client.advance(pressing(0.3125))
    const [guess] = client.session.state.game.read(jury => jury.hits)
    // The host confirms without the packet, for as long as the link holds it back.
    for (let i = 0; i < 40; i++) yield* beat
    expect(theirs()).toEqual([])
    yield* deliver
    yield* play(30)
    yield* client.settle
    const [heard] = theirs()
    expect(theirs().length).toBe(1)
    expect(heard!.tick).toBeGreaterThan(guess!.tick)
    expect(heard!.at).toBeCloseTo(guess!.at, 12)
    expect(own()).toEqual(theirs())
    expect(client.session.progress().rollbacks).toBeGreaterThan(0)
    expect(host.session.confirmed.tick).toBeGreaterThan(60)
  })))

  it("makes a late press older that said nothing of when it was, such as one of a tool", live(Effect.gen(function*() {
    const { beat, here, host, settle, theirs } = yield* room
    for (let i = 0; i < 60; i++) yield* beat
    yield* here.send(host.wire.input("duel", 30, { "0": pressing() }))
    yield* settle
    for (let i = 0; i < 30; i++) yield* beat
    const [heard] = theirs()
    expect(heard!.tick).toBeGreaterThan(60)
    expect(heard!.tick - heard!.ago * 60).toBeCloseTo(30, 9)
  })))

  it("says what the player saw, also when the match skips a tick or runs two", live(Effect.gen(function*() {
    const { client, deliver, beat, theirs } = yield* room, random = dice(3)
    const predicted = () => client.session.progress().predicted
    const saw: number[] = [], ran = [0, 0, 0]
    let before = predicted(), now = before, next: { readonly press: number; readonly saw: number } | undefined
    for (let page = 1; page < 1500; page++) {
      // It is pressed somewhere in the tick of the page before this one is due, and the picture is between two ticks.
      const alpha = Math.round(random() * 128) / 128
      if (page > 40 && page < 1450 && random() < 0.3) next = { press: 1 - alpha, saw: before + (now - before) * alpha }
      yield* client.advance(next ? pressing(next.press) : Input.neutral)
      before = now
      now = predicted()
      ran[now - before]!++
      if (next) saw.push(next.saw)
      next = undefined
      yield* deliver
      // The room is unsteady, so the lead of the machine changes all the time.
      const beats = random() < 0.1 ? 0 : random() < 0.1 ? 2 : 1
      for (let i = 0; i < beats; i++) yield* beat
    }
    for (let i = 0; i < 40; i++) yield* beat
    const told = theirs()
    // Two presses around a skipped tick are one, so look the moments up instead of counting them.
    const missing = told.filter(({ at }) => !saw.some(tick => Math.abs(at * 60 - 1 - tick) < 1e-6))
    expect(ran[0]).toBeGreaterThan(5)
    expect(ran[2]).toBeGreaterThan(5)
    expect(missing).toEqual([])
  })))

  it("takes no more from a machine that lies than a page could say", live(Effect.gen(function*() {
    const { beat, here, host, settle, theirs, client } = yield* room
    const lies: Input.Frame = { actions: {
      [green]: { held: false, pressed: true, ago: 4000.123456 }, [Frets.Strum.id]: { held: false, pressed: true, ago: -90 }
    }, groups: [] }
    for (let i = 0; i < 3; i++) yield* beat
    const tick = host.session.confirmed.tick + 2
    yield* here.send(host.wire.input("duel", tick, { "0": lies }))
    yield* here.send(host.wire.input("duel", tick + 1, { "0": { actions: { [green]: { held: true, pressed: false, ago: 5 } }, groups: [] } }))
    yield* settle
    for (let i = 0; i < 30; i++) yield* beat
    expect(theirs().map(({ ago }) => ago * 60)).toEqual([8])
    expect(host.session.confirmed.game.read(jury => jury.strums)).toBe(1)
    yield* client.settle
    expect(client.session.confirmed.game.read(jury => jury.hits)).toEqual(theirs())
  })))
})

/** A clock that its node slows down, and what it was when somebody pressed. */
class Slow extends Node.Service<Slow>()("MomentSlow", {
  make: Effect.gen(function*() {
    const clock = yield* Node.state(0), rate = yield* Node.state(1), hits = yield* Node.state<readonly number[]>([])
    yield* Node.timeScale(rate.get)
    yield* Node.process(Effect.gen(function*() {
      const dt = yield* Node.delta
      yield* clock.update(now => now + dt)
      const tick = yield* Node.tick
      if (tick === 10) yield* rate.set(0.5)
      if (tick === 20) yield* rate.set(0)
    }))
    yield* Node.connect(Player.anyone.pressed(Frets.Green), Effect.fnUntraced(function*({ ago }) {
      // The clock has not run in this tick yet.
      const delta = yield* Node.delta, now = (yield* clock.get) + delta - ago
      yield* hits.update(all => [...all, now])
    }))
    return { hits: hits.get }
  })
}) {}

it.effect("a slowed branch hears a press at its own time, and a stopped one at the time it stopped", () => Effect.gen(function*() {
  const match = yield* Session.run(Node.simulation(Slow, { input: [Frets] }))
  for (let tick = 1; tick <= 30; tick++) yield* match.tick({ "0": [5, 15, 25].includes(tick) ? pressing(0.5) : Input.neutral })
  const [full, half, stopped] = match.read(slow => slow.hits)
  expect(full! * 60).toBeCloseTo(4.5)
  expect(half! * 60).toBeCloseTo(10 + 4.5 / 2)
  expect(stopped! * 60).toBeCloseTo(15)
}))

it.effect("a node with a turn in each fourth tick hears how long ago a press was in every tick", () => Effect.gen(function*() {
  class Post extends Node.Service<Post>()("MomentPost", { make: Effect.andThen(Node2D.place({ x: 0, y: 0 }), Spatial2D.member()) }) {}
  class Far extends Node.Service<Far>()("MomentFar", {
    make: Effect.gen(function*() {
      const agos = yield* Node.state<readonly number[]>([])
      yield* Node2D.place({ x: 100, y: 0 })
      yield* Spatial2D.awakeNear(Post, [{ within: 1000, every: 4 }])
      yield* Node.connect(Player.anyone.pressed(Frets.Green), ({ ago }) => agos.update(all => [...all, ago]))
      return agos.get
    })
  }) {}
  class Hill extends Node.Service<Hill>()("MomentHill", { make: Effect.andThen(Post.add("Post"), Far.add("Far")) }) {}
  const match = yield* Session.run(Node.simulation(Hill, { input: [Frets] }))
  for (let tick = 0; tick < 8; tick++) {
    yield* match.tick({ "0": pressing(0.5) })
    yield* match.tick({ "0": Input.neutral })
  }
  expect(match.read(agos => agos)).toEqual(Array.from({ length: 8 }, () => 0.5 / 60))
}))
