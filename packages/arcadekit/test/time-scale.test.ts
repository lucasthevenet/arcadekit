/** How fast time goes for a node and all below it. */
import { Effect } from "effect"
import { describe, expect, it } from "@effect/vitest"
import { Input, Mode, Node, Session } from "arcadekit"
import { Ability } from "arcadekit/abilities"
import { Behavior } from "arcadekit/ai"
import { Animation } from "arcadekit/animation"
import { Browser, Canvas } from "arcadekit/browser"
import { Component, Field, Phase, Prefab, Query, System, World } from "arcadekit/ecs"
import { Story } from "arcadekit/testing"
import { Timeline, Tween } from "arcadekit/timeline"
import { does, everywhere, quiet, through, ticks } from "./everywhere.ts"

const Pad = Input.actions("Pad", { A: Input.button(), B: Input.button(), C: Input.button() })

/** How long each thing in a {@link Unit} takes, in ticks of its own. */
const Due = { after: 7, timeline: 11, marker: 5, clip: 9, cooldown: 13, cast: 6, tween: 8, wait: 10 } as const
type Thing = keyof typeof Due

const Clips = Animation.sprites({
  sheet: Animation.sheet({ width: 8, height: 8, columns: 4, rows: 1 }), initial: "Swing",
  clips: { Swing: { frames: [0, 1, 2], ticks: 3, loop: false, markers: { Hit: Due.marker } } }
})
const Place = Component.struct("Place", { x: Field.f64() })
const Drift = System.define("Drift", { phase: Phase.motion, query: Query.make({ write: { at: Place } }) })
  .make(({ rows, dt }) => { rows.forEach(({ at }) => { at.x += 60 * dt }) })
const all = Query.make({ read: { at: Place } })
const Drop = Prefab.make("Drop", { at: Place })
const Sea = World.define({ components: [Place], systems: [Drift] })

/** Everything that takes time, started when the node joins. It notes the tick of the match at which each thing was due. */
class Unit extends Node.Service<Unit>()("Unit", {
  make: Effect.gen(function*() {
    const x = yield* Node.state(0), beats = yield* Node.state(0), runs = yield* Node.state(0)
    const at = yield* Node.state<Partial<Record<Thing, number>>>({})
    const note = (what: Thing) => Effect.flatMap(Node.tick, tick => at.update(all => ({ [what]: tick, ...all })))
    yield* Node.after(ticks(Due.after), note("after"))
    yield* Node.every(ticks(2), beats.update(n => n + 1))
    yield* Timeline.make({ autoplay: true, play: Timeline.sequence(Timeline.wait(ticks(Due.timeline)), Timeline.call(note("timeline"))) })
    const body = yield* Animation.add("Body", Clips)
    yield* Node.connect(body.markers.Hit, () => note("marker"))
    yield* Node.connect(body.ended, () => note("clip"))
    const spells = yield* Ability.make<{ Dash: void }>()("Spells", {}, () => ({
      Dash: { cooldown: ticks(Due.cooldown), cast: Timeline.sequence(Timeline.wait(ticks(Due.cast)), Timeline.call(note("cast"))) }
    }))
    const glide = yield* Tween.make(0), begun = yield* Node.state(false)
    yield* Node.connect(glide.arrived, () => note("tween"))
    yield* Behavior.make(Behavior.sequence(
      Behavior.wait("Wait", ticks(Due.wait)), Behavior.action("Note", Effect.as(note("wait"), "Running"))
    ))
    const sea = yield* World.add("Sea", Sea, world => void world.spawn(Drop, { at: { x: 0 } }))
    // Both start in the very first tick of the match, whatever the pace, so one tick of the others has gone by then.
    yield* Node.connect(Input.pressed(Pad.A), () => Effect.gen(function*() {
      if (yield* begun.get) return
      yield* begun.set(true)
      yield* Effect.ignore(spells.cast("Dash"))
      yield* glide.to(1, ticks(Due.tween))
    }))
    yield* Node.process(Effect.gen(function*() {
      yield* runs.update(n => n + 1)
      const dt = yield* Node.delta
      yield* x.update(x => x + 60 * dt)
      if ((yield* begun.get) && (yield* at.get).cooldown === undefined && !(yield* spells.refusal("Dash"))) yield* note("cooldown")
    }))
    return { at: at.get, x: x.get, beats: beats.get, runs: runs.get, sea: Effect.map(sea.view, view => view.rows(all)[0]!.at.x) }
  })
}) {}

/** A unit whose time goes as this list of percents says, tick by tick, and then as in the match. */
const scheduled = (percents: readonly number[]) => {
  class Lab extends Node.Service<Lab>()("Lab", {
    make: Effect.gen(function*() {
      const next = yield* Node.state(0)
      yield* Node.process(next.update(n => n + 1))
      return yield* Node.box("World", Node.timeScale(Effect.map(next.get, n => (percents[n] ?? 100) / 100)), Unit.add("Unit"))
    })
  }) {}
  return { Lab, Game: Node.simulation(Lab, { input: [Pad], players: 1 }) }
}

/** The tick of the match at which something is due, worked out with whole percents and nothing of the engine. */
function dueAt(percents: readonly number[], from: number, own: number) {
  let left = own * 100
  for (let tick = from + 1; ; tick++) {
    left -= percents[tick - 1] ?? 100
    if (left <= 0) return tick
  }
}

describe("a time scale", () => {
  /** Small and always the same. */
  const dice = (seed: number) => () => (seed = Math.imul(seed ^ seed >>> 15, seed | 1) + 0x6d2b79f5 | 0, (seed ^ seed >>> 14) >>> 0)
  it("is followed to the tick by everything that takes time, whatever it does", () => {
    for (let seed = 1; seed <= 60; seed++) {
      const roll = dice(seed)
      let now = 100
      const percents = Array.from({ length: 80 }, () => roll() % 4 === 0 ? now = [0, 0, 10, 25, 30, 33, 50, 70, 100, 170, 200, 300][roll() % 12]! : now)
      const { Lab, Game } = scheduled(percents), length = 200
      const seen = through(Game, Lab, [does(Pad.A), ...quiet(length - 1)], unit => Effect.all(unit))
      const end = seen.at(-1)!, since = (thing: Thing) => dueAt(percents, ["cooldown", "cast", "tween"].includes(thing) ? 1 : 0, Due[thing])
      const { wait, ...others } = end.at
      const expected = Object.fromEntries((Object.keys(others) as Thing[]).map(thing => [thing, since(thing)]))
      expect(Object.keys(others).length, `seed ${seed}`).toBe(7)
      expect(others, `seed ${seed}`).toEqual(expected)
      // A task counts the ticks it has run in, so what comes after a wait is asked in the next one that goes on.
      expect(wait, `seed ${seed}`).toBe(percents.findIndex((_, i) => i + 1 > since("wait") && percents[i]! > 0) + 1)
      seen.forEach(({ x, beats, runs, sea }, i) => {
        const gone = percents.slice(0, i + 1).reduce((sum, one) => sum + one, 0) + Math.max(0, i + 1 - percents.length) * 100
        expect(beats).toBe(Math.floor(gone / 200))
        expect(x).toBeCloseTo(gone / 100, 9)
        expect(sea).toBeCloseTo(gone / 100, 9)
        expect(runs).toBe(Array.from({ length: i + 1 }, (_, at) => percents[at] ?? 100).filter(Boolean).length)
      })
    }
  })

  it("comes out the same after a rollback, a checkpoint and a replay from any tick", () => {
    class Late extends Node.Service<Late>()("Late", {
      make: Effect.gen(function*() {
        const speed = yield* Node.unscaled(Tween.make(1)), units = yield* Node.group("Units", Unit)
        yield* Node.timeScale(speed.get)
        yield* Node.connect(Input.pressed(Pad.A), () => speed.to(0.13, ticks(6), "outCubic"))
        yield* Node.connect(Input.pressed(Pad.B), () => speed.to(2.7, ticks(5), "smooth"))
        yield* Node.connect(Input.pressed(Pad.C), () => units.spawn())
        yield* Node.after(ticks(2), units.spawn())
      })
    }) {}
    everywhere(Node.simulation(Late, { input: [Pad], players: 1 }), [
      ...quiet(3), does(Pad.A), ...quiet(5), does(Pad.C), ...quiet(8), does(Pad.B), ...quiet(4), does(Pad.C), ...quiet(12)
    ])
  })

  it("stops a fighter that hits, and it still hears its player", () => {
    class Fighter extends Node.Service<Fighter>()("Fighter", {
      make: Effect.gen(function*() {
        const stop = yield* Node.unscaled(Node.timer(ticks(4)))
        yield* Node.timeScale(Effect.map(stop.left, left => left > 0 ? 0 : 1))
        const x = yield* Node.state(0), jumps = yield* Node.state(0)
        yield* Node.process(x.update(x => x + 1))
        yield* Node.connect(Input.pressed(Pad.A), () => stop.start())
        yield* Node.connect(Input.pressed(Pad.B), () => jumps.update(n => n + 1))
        return { x: x.get, jumps: jumps.get }
      })
    }) {}
    const Game = Node.simulation(Fighter, { input: [Pad], players: 1 })
    const script = [...quiet(2), does(Pad.A), quiet(1)[0]!, does(Pad.B), ...quiet(5)]
    const seen = through(Game, Fighter, script, it => Effect.all(it))
    // The hit is in tick 3, which goes on to its end. Then four ticks stand still.
    expect(seen.map(({ x }) => x)).toEqual([1, 2, 3, 3, 3, 3, 3, 4, 5, 6])
    expect(seen.map(({ jumps }) => jumps)).toEqual([0, 0, 0, 0, 1, 1, 1, 1, 1, 1])
    everywhere(Game, script)
  })

  it("multiplies down the tree, and on one node", () => {
    class Leaf extends Node.Service<Leaf>()("Leaf", {
      // An Effect of `Node.delta` answers for the node that asks, so the leaf writes down its own.
      make: Effect.gen(function*() {
        const pace = yield* Node.state(0)
        yield* Node.process(Effect.flatMap(Node.delta, dt => pace.set(dt * 60)))
        return pace.get
      })
    }) {}
    class Middle extends Node.Service<Middle>()("Middle", {
      make: Effect.gen(function*() {
        const before = yield* Leaf.add("Before")
        yield* Node.timeScale(0.5)
        yield* Node.timeScale(0.2)
        const free = yield* Node.unscaled(Leaf.add("Free")), leaf = yield* Leaf.add("Leaf")
        return { before, free, leaf }
      })
    }) {}
    class Top extends Node.Service<Top>()("Top", {
      make: Effect.gen(function*() {
        yield* Node.timeScale(3)
        return { top: yield* Leaf.add("Leaf"), ...yield* Middle.add("Middle") }
      })
    }) {}
    const [seen] = through(Node.simulation(Top), Top, quiet(1), it => Effect.all(it))
    expect(Object.fromEntries(Object.entries(seen!).map(([name, pace]) => [name, +pace.toFixed(9)])))
      .toEqual({ top: 3, free: 3, before: 0.3, leaf: 0.3 })
  })

  it("is 0 while a condition of the node, or of one above it, does not hold", () => {
    class Leaf extends Node.Service<Leaf>()("Leaf", {
      make: Effect.gen(function*() {
        const b = yield* Node.state(false), runs = yield* Node.state(0)
        yield* Node.connect(Input.pressed(Pad.B), () => b.update(b => !b))
        yield* Node.active(b.get)
        yield* Node.timeScale(0.5)
        yield* Node.process(runs.update(n => n + 1))
        return { now: Effect.all([yield* Node.active(Effect.succeed(true)), runs.get]) }
      })
    }) {}
    class Branch extends Node.Service<Branch>()("Branch", {
      make: Effect.gen(function*() {
        const a = yield* Node.state(true)
        yield* Node.connect(Input.pressed(Pad.A), () => a.update(a => !a))
        yield* Node.active(a.get)
        return yield* Leaf.add("Leaf")
      })
    }) {}
    const Game = Node.simulation(Branch, { input: [Pad], players: 1 })
    const script = [...quiet(1), does(Pad.B), ...quiet(2), does(Pad.A), ...quiet(2), does(Pad.A), ...quiet(1)]
    expect(through(Game, Branch, script, root => root.now)).toEqual([[0, 0], [0, 0], [0.5, 1], [0.5, 2], [0.5, 3], [0, 3], [0, 3], [0, 3], [0.5, 4]])
    everywhere(Game, script)
  })

  it("counts from when its node joins, wherever in the node it was said", () => {
    class Late extends Node.Service<Late>()("Late", {
      make: Effect.fnUntraced(function*({ first }: { readonly first: boolean }) {
        const due = yield* Node.state(0), note = Effect.flatMap(Node.tick, tick => due.set(tick))
        if (first) yield* Node.timeScale(0.5)
        yield* Timeline.make({ autoplay: true, play: Timeline.sequence(Timeline.wait(ticks(3)), Timeline.call(note)) })
        if (!first) yield* Node.timeScale(0.5)
        return { due: due.get }
      })
    }) {}
    class Hall extends Node.Service<Hall>()("Hall", {
      make: Effect.gen(function*() {
        const late = yield* Node.group("Late", Late)
        yield* Node.after(ticks(5), Effect.andThen(late.spawn({ first: true }), late.spawn({ first: false })))
        return { due: Effect.flatMap(late.all, Effect.forEach(it => it.due)) }
      })
    }) {}
    expect(through(Node.simulation(Hall), Hall, quiet(12), it => it.due).at(-1)).toEqual([11, 11])
  })

  it("does everything that is due in a fast tick, in order, and stops where a call pauses", () => {
    class Film extends Node.Service<Film>()("Film", {
      make: Effect.gen(function*() {
        yield* Node.timeScale(5)
        const log = yield* Node.state<readonly string[]>([]), say = (what: string) => log.update(all => [...all, what])
        const film: Timeline.Timeline = yield* Timeline.make({
          autoplay: true, play: Timeline.sequence(
            Timeline.call(say("0")), Timeline.wait(ticks(1)), Timeline.call(say("1")),
            Timeline.during(ticks(1), t => say(`during ${t}`)), Timeline.call(Effect.suspend(() => film.pause)),
            Timeline.call(say("2")), Timeline.wait(ticks(1)), Timeline.call(say("3")),
            Timeline.wait(ticks(1)), Timeline.call(say("4")))
        })
        yield* Node.connect(film.finished, () => say("finished"))
        yield* Node.connect(Input.pressed(Pad.A), () => film.resume)
        const round = yield* Timeline.make({ autoplay: true, loop: true, play: Timeline.sequence(Timeline.call(rounds()), Timeline.wait(ticks(2))) })
        function rounds() { return Effect.suspend(() => turns.update(n => n + 1)) }
        const turns = yield* Node.state(0)
        return { log: log.get, at: Effect.map(film.at, at => Math.round(at * 60)), turns: turns.get, round: Effect.map(round.at, at => at * 60) }
      })
    }) {}
    const Game = Node.simulation(Film, { input: [Pad], players: 1 })
    const [first, , third] = through(Game, Film, [does(), does(Pad.A), does()], it => Effect.all(it))
    expect(first).toMatchObject({ log: ["0", "1", "during 1", "2"], at: 2, turns: 3 })
    expect(third).toMatchObject({ log: ["0", "1", "during 1", "2", "3", "4", "finished"], at: 4, turns: 8 })
    everywhere(Game, [does(), does(Pad.A), ...quiet(3)])
  })

  it("leaves a stopped branch as the same object in every commit", () => Effect.runPromise(Effect.gen(function*() {
    class Hall extends Node.Service<Hall>()("Hall", {
      make: Effect.gen(function*() {
        yield* Node.box("World", Node.timeScale(0), Unit.add("Unit"))
      })
    }) {}
    const session = yield* Session.run(Node.simulation(Hall, { input: [Pad], players: 1 }))
    const world = () => session.state.game.image.root.children[0]
    yield* session.tick()
    const before = world()
    yield* session.tick()
    expect(world()).toBe(before)
  }).pipe(Effect.scoped)))

  it("writes its clock when the pace changes, and not while time passes", () => Effect.runPromise(Effect.gen(function*() {
    class Hall extends Node.Service<Hall>()("Hall", {
      make: Effect.gen(function*() {
        const speed = yield* Node.state(0.3)
        yield* Node.connect(Input.pressed(Pad.A), () => speed.set(2))
        const pace = yield* Node.box("World", Node.timeScale(speed.get), Idle.add("Idle"))
        return { left: pace.left }
      })
    }) {}
    class Idle extends Node.Service<Idle>()("Idle", {
      make: Effect.gen(function*() {
        const cooldown = yield* Tween.make(0)
        yield* cooldown.to(100, ticks(100))
        return { left: cooldown.get }
      })
    }) {}
    const session = yield* Session.run(Node.simulation(Hall, { input: [Pad], players: 1 }))
    const world = () => session.state.game.image.root.children[0]
    yield* session.tick()
    const before = world()
    for (let i = 0; i < 30; i++) yield* session.tick()
    expect(world()).toBe(before)
  }).pipe(Effect.scoped)))

  it("says how fast time goes, with every scale above it", () => {
    class Inner extends Node.Service<Inner>()("Inner", {
      make: Effect.gen(function*() { return { pace: yield* Node.timeScale(0.5) } })
    }) {}
    class Outer extends Node.Service<Outer>()("Outer", {
      make: Effect.gen(function*() {
        const pace = yield* Node.timeScale(Effect.map(Node.tick, tick => tick < 3 ? 1 : 0.2)), inner = yield* Inner.add("Inner")
        return { pace, inner: inner.pace }
      })
    }) {}
    expect(through(Node.simulation(Outer), Outer, quiet(4), it => Effect.all(it)))
      .toEqual([1, 1, 0.2, 0.2].map(pace => ({ pace, inner: pace / 2 })))
  })

  it("gives what is unscaled the seconds of the time around it", () => {
    class Free extends Node.Service<Free>()("Free", {
      make: Effect.gen(function*() {
        const seen = yield* Node.state<readonly number[]>([])
        const note = Effect.flatMap(Node.delta, dt => seen.update(all => [...all, Math.round(dt * 60)]))
        yield* Node.timeScale(0)
        yield* Node.unscaled(Effect.andThen(Node.after(ticks(1), note), Node.process(note)))
        return seen.get
      })
    }) {}
    expect(through(Node.simulation(Free), Free, quiet(2), seen => seen)).toEqual([[1, 1], [1, 1, 1]])
  })

  it("tells what a timeline does the seconds of the time that it is in, whoever plays it", () => {
    class Film extends Node.Service<Film>()("Film", {
      make: Effect.gen(function*() {
        const lines = yield* Node.state<readonly string[]>([])
        const note = (what: string) =>
          Effect.flatMap(Node.delta, dt => lines.update(all => [...all, `${what} ${Math.round(dt * 60)}`]))
        const film = (name: string) => Timeline.make({
          play: Timeline.sequence(
            Timeline.call(note(`${name} starts`)), Timeline.during(ticks(1), () => note(`${name} goes on`)),
            Timeline.call(note(`${name} is there`)), Timeline.wait(ticks(9)), Timeline.call(note(`${name} is skipped`), { onSkip: true })
          )
        })
        yield* Node.timeScale(0)
        const own = yield* film("own"), free = yield* Node.unscaled(film("free"))
        const cast = yield* Node.unscaled(Ability.make<{ Dash: void }>()("Cast", {}, () => ({ Dash: { cast: Timeline.call(note("cast")) } })))
        yield* Node.connect(Input.pressed(Pad.A), () => Effect.andThen(free.play, Effect.ignore(cast.cast("Dash"))))
        yield* Node.connect(Input.pressed(Pad.B), () => free.skip)
        yield* Node.unscaled(Node.after(ticks(4), Effect.andThen(own.play, own.skip)))
        return lines.get
      })
    }) {}
    const game = Node.simulation(Film, { input: [Pad], players: 1 })
    const script = [does(Pad.A), does(), does(Pad.B), ...quiet(2)]
    everywhere(game, script)
    expect(through(game, Film, script, lines => lines).at(-1)).toEqual([
      "free starts 1", "cast 1", "free goes on 1", "free is there 1", "free is skipped 1", "own starts 0", "own is skipped 0"
    ])
  })

  it("belongs to a mode only while that is on", () => {
    class Guard extends Node.Service<Guard>()("Guard", {
      make: Effect.gen(function*() {
        const steps = yield* Node.state(0)
        const step = Node.process(Effect.flatMap(Node.delta, dt => steps.update(n => n + 60 * dt)))
        yield* Mode.make<{ Dazed: void; Well: void }>()("Mood", "Dazed", mood => ({
          Dazed: Effect.gen(function*() {
            yield* Node.timeScale(0.25)
            yield* step
            yield* Node.unscaled(Node.after(ticks(4), mood.go("Well")))
          }),
          Well: step
        }))
        return { steps: steps.get }
      })
    }) {}
    const Game = Node.simulation(Guard)
    expect(through(Game, Guard, quiet(7), it => it.steps).map(n => +n.toFixed(6))).toEqual([.25, .5, .75, .75, 1.75, 2.75, 3.75])
    everywhere(Game, quiet(7))
  })

  it("says what is wrong with a time scale", () => {
    const game = (make: Effect.Effect<void, never, any>) => Node.simulation(Node.implement(Node.Contract<{}, void>()("Bad"), { make }) as never)
    const run = (make: Effect.Effect<void, never, any>) => () => everywhere(game(make) as never, quiet(1))
    expect(run(Node.timeScale(-1))).toThrow(/Time cannot go at -1/)
    expect(run(Node.timeScale(Effect.succeed(NaN)))).toThrow(/Time cannot go at NaN/)
    expect(run(Effect.flatMap(Node.state(0), n => Node.timeScale(Effect.as(n.set(1), 1))))).toThrow(/Only the game's own handlers can change it/)
    expect(run(Node.box("World", Effect.void, Node.unscaled(Node.after("1 second", Effect.void))))).toThrow(/Say it around the box/)
  })

  it.effect("leaves the page alone, which can have one of its own", () => Effect.gen(function*() {
    class Arena extends Node.Service<Arena>()("Arena", {
      make: Effect.gen(function*() {
        const x = yield* Node.state(0)
        yield* Node.box("World", Node.timeScale(0), Unit.add("Unit"))
        yield* Node.process(x.update(n => n + 1))
        return { x: x.get }
      })
    }) {}
    class Sparks extends Node.Service<Sparks>()("Sparks", {
      make: Effect.gen(function*() {
        const beats = yield* Node.state(0)
        yield* Node.every(ticks(2), beats.update(n => n + 1))
        return { beats: beats.get }
      })
    }) {}
    class UnitView extends Node.Service<UnitView>()("UnitView", {
      make: Effect.fn(function*({ x }: Node.Observed<typeof Unit>) {
        const sparks = yield* Sparks.add("Sparks")
        return { x, beats: sparks.beats }
      })
    }) {}
    class Page extends Node.Service<Page>()("Page", {
      make: Effect.gen(function*() {
        const match = yield* Session.add("Match", Node.simulation(Arena, { input: [Pad], players: 1 }))
        yield* Node.follow(Unit, UnitView, { in: match })
        const slow = yield* Node.box("Slow", Node.timeScale(0.5), Sparks.add("Sparks"))
        return { slow: slow.beats, views: Effect.flatMap(Node.all(UnitView), Effect.forEach(view => Effect.all(view))) }
      })
    }) {}
    const keys = Input.layer(Input.bind(Pad, { A: [Input.key("KeyA")], B: [Input.key("KeyB")], C: [Input.key("KeyC")] }))
    const story = yield* Story.run(Browser.node(Page, h => h.div())).pipe(Effect.provide(keys))
    yield* story.tick(20)
    const { slow, views } = yield* story.read(page => Effect.all(page))
    expect(slow).toBe(5)
    expect(views).toEqual([{ x: 0, beats: expect.any(Number) }])
    expect(views[0]!.beats).toBeGreaterThanOrEqual(9)
  }).pipe(Effect.scoped))

  it.effect("lets a page go as fast as a node of its game", () => Effect.gen(function*() {
    class Arena extends Node.Service<Arena>()("Arena", {
      make: Effect.gen(function*() {
        return { pace: yield* Node.timeScale(Effect.map(Node.tick, tick => tick <= 10 ? 1 : tick <= 20 ? 0 : 0.5)) }
      })
    }) {}
    class Snow extends Node.Service<Snow>()("Snow", {
      make: Effect.gen(function*() {
        const fallen = yield* Node.state(0)
        yield* Node.process(Effect.flatMap(Node.delta, dt => fallen.update(n => n + dt * 60)))
        return fallen.get
      })
    }) {}
    class ArenaView extends Node.Service<ArenaView>()("ArenaView", {
      make: Effect.fn(function*({ pace }: Node.Observed<typeof Arena>) {
        const follows = yield* Node.box("Weather", Node.timeScale(pace), Snow.add("Snow")), free = yield* Snow.add("Sparks")
        return { follows, free }
      })
    }) {}
    class Page extends Node.Service<Page>()("Page", {
      make: Effect.gen(function*() {
        const match = yield* Session.add("Match", Node.simulation(Arena, { players: 1 }))
        yield* Node.follow(Arena, ArenaView, { in: match })
        return { views: Effect.flatMap(Node.all(ArenaView), Effect.forEach(view => Effect.all(view))) }
      })
    }) {}
    const story = yield* Story.run(Browser.node(Page, h => h.div()))
    const seen: number[][] = []
    for (let i = 0; i < 40; i++) {
      yield* story.tick(1)
      const [view] = yield* story.read(page => page.views)
      if (view) seen.push([view.follows, view.free])
    }
    const steps = seen.slice(1).map(([follows], i) => +(follows! - seen[i]![0]!).toFixed(6))
    // Full speed, ten ticks of nothing, and half speed, in this order and with nothing between.
    expect(steps.filter((step, i) => step !== steps[i - 1])).toEqual([1, 0, 0.5])
    expect(steps.filter(step => step === 0)).toHaveLength(10)
    expect(seen.at(-1)![1]! - seen[0]![1]!).toBeCloseTo(seen.length - 1, 6)
  }).pipe(Effect.scoped))

  it.effect("draws what stands still where it is, and what goes fast on its way", () => Effect.gen(function*() {
    const drawn: number[][] = []
    class Banner extends Node.Service<Banner>()("Banner", {
      make: Effect.gen(function*() {
        // Ticks 3 and 4 stand still, and 6 is a double one.
        yield* Node.timeScale(Effect.map(Node.tick, tick => tick === 3 || tick === 4 ? 0 : tick === 6 ? 2 : 1))
        const film = yield* Timeline.make({ from: { x: 0 }, autoplay: true, play: Timeline.to("x", 80, ticks(8)) })
        const fade = yield* Tween.make(0), body = yield* Animation.add("Body", Clips)
        yield* fade.to(80, ticks(8))
        const at = Node.between(Effect.map(body.pose, pose => pose[0]!.time * 600), (a, b, t) => a + (b - a) * t)
        yield* Canvas.paint(() => Effect.map(Effect.all([film.values.x, fade.get, at]), all => (drawn.push(all), null)))
      })
    }) {}
    class Page extends Node.Service<Page>()("Page", { make: Banner.add("Banner") }) {}
    const view = Browser.surface(Page, { size: [10, 10] }), story = yield* Story.run(view)
    const paint = () => {
      drawn.length = 0
      for (const alpha of [0, .5, 1]) story.paint(view, { alpha })
      return drawn.map(all => all.map(n => Math.round(n)))
    }
    const at = (...all: readonly number[]) => all.map(n => [n, n, n])
    for (const expected of [at(0, 5, 10), at(10, 15, 20), at(20, 20, 20), at(20, 20, 20), at(20, 25, 30), at(30, 40, 50)]) {
      yield* story.tick(1)
      expect(paint()).toEqual(expected)
    }
  }).pipe(Effect.scoped, Effect.provide(Canvas.layer)))
})
