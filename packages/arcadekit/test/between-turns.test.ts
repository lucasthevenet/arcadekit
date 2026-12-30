/** What starts, is asked and is seen between two turns of a node that has one in each Nth tick only. */
import { Effect } from "effect"
import { describe, expect, it } from "vitest"
import { Input, Node, Node2D, Player } from "arcadekit"
import { Ability } from "arcadekit/abilities"
import { Animation } from "arcadekit/animation"
import { Spatial2D } from "arcadekit/spatial"
import { Timeline, Tween } from "arcadekit/timeline"
import { does, everywhere, quiet, through, ticks } from "./everywhere.ts"

const { call, sequence, to, wait } = Timeline
const Pad = Input.actions("Pad", { Hit: Input.button(), Hold: Input.button(), Slow: Input.button() })
const hit = Player.anyone.pressed(Pad.Hit)

class Hero extends Node.Service<Hero>()("Hero", { make: Effect.andThen(Node2D.place({ x: 0, y: 0 }), Spatial2D.member()) }) {}

describe("what starts between two turns", () => {
  const every = 4, count = 8
  class Foe extends Node.Service<Foe>()("Foe", {
    make: Effect.fnUntraced(function*({ far }: { readonly far: boolean }) {
      yield* Node2D.place({ x: 100, y: 0 })
      if (far) yield* Spatial2D.awakeNear(Hero, [{ within: 200, every }])
      const now = yield* Node.state(0), stunned = yield* Node.state(-1), arrived = yield* Node.state(-1), called = yield* Node.state<readonly number[]>([])
      yield* Node.process(Effect.flatMap(Node.tick, now.set))
      const stun = yield* Node.timer(ticks(9), Effect.flatMap(Node.tick, stunned.set))
      const flash = yield* Tween.make(0)
      yield* Node.connect(flash.arrived, () => Effect.flatMap(Node.tick, arrived.set))
      const say = Effect.flatMap(Node.tick, tick => called.update(all => [...all, tick]))
      const film = yield* Timeline.make({ from: { x: 0 }, play: sequence(to("x", 6, ticks(6)), call(say), wait(ticks(5)), call(say)) })
      const kit = yield* Ability.make<{ Bite: void }>()("Kit", {}, () => ({ Bite: { cooldown: ticks(10), cast: call(Effect.void) } }))
      const bites = yield* Node.state(0)
      yield* Node.connect(hit, () => Effect.all([
        stun.start(), flash.to(10, ticks(10)), film.play, Effect.andThen(kit.cast("Bite"), bites.update(n => n + 1)).pipe(Effect.ignore)
      ], { discard: true }))
      return {
        now: now.get, stunned: stunned.get, arrived: arrived.get, called: called.get, bites: bites.get,
        seen: Effect.all({ left: Effect.map(stun.left, s => Math.round(s * 60)), flash: flash.get, x: film.values.x, wait: Effect.map(kit.refusal("Bite"), no => no?._tag === "Cooldown" ? Math.round(no.left * 60) : no?._tag ?? null) })
      }
    })
  }) {}
  class Field extends Node.Service<Field>()("Field", {
    make: Effect.gen(function*() {
      yield* Hero.add("Hero")
      const foes = yield* Node.group("Foes", Foe)
      yield* foes.spawn({ far: false })
      for (let n = 0; n < count; n++) yield* foes.spawn({ far: true })
      return { all: Effect.flatMap(foes.all, all => Effect.all(all.map(it => Effect.all(it)))) }
    })
  }) {}
  const Game = Node.simulation(Field, { input: [Pad], players: 1 })

  it("counts from that moment: never early, and late by less than a turn", () => {
    let between = 0
    // It is hit at another place in a turn each time, and once more while all of it still runs.
    for (let at = 20; at < 20 + every; at++) {
      const script = [...quiet(at - 1), does(Pad.Hit), ...quiet(6), does(Pad.Hit), ...quiet(5), does(Pad.Hit), ...quiet(30)]
      const seen = through(Game, Field, script, root => root.all), [near, ...far] = seen.at(-1)!
      expect(near!.stunned).toBe(at + 13 + 9)
      for (const [i, foe] of far.entries()) {
        for (const [what, due] of [[foe.stunned, near!.stunned], [foe.arrived, near!.arrived], ...near!.called.slice(-2).map((due, i) => [foe.called.at(-2 + i)!, due])]) {
          expect(what! - due!).toBeGreaterThanOrEqual(0)
          expect(what! - due!).toBeLessThan(every)
        }
        expect(foe.bites).toBe(near!.bites)
        // Whoever asks between two turns gets what a node in each tick has. Only what runs waits for the turn.
        for (const [tick, all] of seen.entries()) {
          if (all[i + 1]!.now !== tick + 1) between++
          expect(all[i + 1]!.seen, `hit at ${at}, tick ${tick + 1}`).toEqual(all[0]!.seen)
        }
      }
      everywhere(Game, script)
    }
    expect(between).toBeGreaterThan(500)
  })

  it("has been there for no more of its first turn than it was", () => {
    class Bolt extends Node.Service<Bolt>()("Bolt", {
      make: Effect.gen(function*() {
        const age = yield* Node.state(0), rang = yield* Node.state(-1), born = yield* Node.tick
        yield* Node.process(Effect.flatMap(Node.delta, dt => age.update(n => n + Math.round(dt * 60))))
        yield* Node.after(ticks(5), Effect.flatMap(Node.tick, tick => rang.set(tick - born)))
        return { born, age: age.get, rang: rang.get }
      })
    }) {}
    class Tower extends Node.Service<Tower>()("Tower", {
      make: Effect.gen(function*() {
        yield* Node2D.place({ x: 100, y: 0 })
        yield* Spatial2D.awakeNear(Hero, [{ within: 200, every }])
        const turn = yield* Node.state(0), bolts = yield* Node.group("Bolts", Bolt)
        yield* Node.process(Effect.flatMap(Node.tick, turn.set))
        yield* Node.connect(hit, () => bolts.spawn({}))
        return { all: Effect.all({ turn: turn.get, bolts: Effect.flatMap(bolts.all, all => Effect.all(all.map(it => Effect.all({ born: Effect.succeed(it.born), age: it.age, rang: it.rang })))) }) }
      })
    }) {}
    class Hill extends Node.Service<Hill>()("Hill", { make: Effect.andThen(Hero.add("Hero"), Tower.add("Tower")) }) {}
    const Hills = Node.simulation(Hill, { input: [Pad], players: 1 })
    const script = [...quiet(12), does(Pad.Hit), does(Pad.Hit), does(Pad.Hit), does(Pad.Hit), ...quiet(12)]
    let compared = 0
    for (const { turn, bolts } of through(Hills, Hill, script, root => root.all)) for (const { born, age, rang } of bolts) {
      if (turn > born) compared++
      expect(age).toBe(Math.max(0, turn - born))
      if (rang >= 0) expect(rang >= 5 && rang < 5 + every).toBe(true)
    }
    expect(compared).toBeGreaterThan(30)
    everywhere(Hills, script)
  })

  it("has been there for no more than that when time stood still since it joined", () => {
    const eight = 8
    class Bolt extends Node.Service<Bolt>()("Bolt", {
      make: Effect.gen(function*() {
        const age = yield* Node.state(0)
        yield* Node.process(Effect.flatMap(Node.delta, dt => age.update(n => n + Math.round(dt * 60))))
        return { age: age.get }
      })
    }) {}
    class Tower extends Node.Service<Tower>()("Tower", {
      make: Effect.gen(function*() {
        yield* Node2D.place({ x: 100, y: 0 })
        yield* Spatial2D.awakeNear(Hero, [{ within: 200, every: eight }])
        const bolts = yield* Node.group("Bolts", Bolt)
        yield* Node.connect(hit, () => bolts.spawn({}))
        return { ages: Effect.flatMap(bolts.all, all => Effect.all(all.map(it => it.age))) }
      })
    }) {}
    class Hill extends Node.Service<Hill>()("Hill", {
      make: Effect.gen(function*() {
        const pace = yield* Node.state(1), life = yield* Node.state(0)
        yield* Node.timeScale(pace.get)
        yield* Node.process(life.update(n => n + 1))
        yield* Node.connect(Player.anyone.pressed(Pad.Slow), () => pace.update(n => 1 - n))
        yield* Hero.add("Hero")
        const tower = yield* Tower.add("Tower")
        return { all: Effect.all({ life: life.get, ages: tower.ages }) }
      })
    }) {}
    const Hills = Node.simulation(Hill, { input: [Pad], players: 1 })
    for (let phase = 0; phase < eight; phase++) {
      const script = [...quiet(12 + phase), does(Pad.Hit), does(Pad.Slow), ...quiet(5), does(Pad.Slow), ...quiet(20)]
      const seen = through(Hills, Hill, script, root => root.all), joined = seen[12 + phase]!.life
      for (const { life, ages } of seen) if (ages.length > 0) expect(ages[0]).toBeLessThanOrEqual(life - joined)
      expect(seen.at(-1)!.life - joined - seen.at(-1)!.ages[0]!).toBeLessThan(eight)
      everywhere(Hills, script)
    }
  })

  it("plays clips that follow each other as fast, and says what happens in them in order", () => {
    const Moves = Animation.sprites({
      sheet: Animation.sheet({ width: 16, height: 16, columns: 4, rows: 1 }), initial: "Swing",
      clips: { Swing: { frames: [0, 1], ticks: 5, markers: { Hit: [3, 6] }, next: "Rest" }, Rest: { frames: [2], ticks: 4, next: "Swing" }, Jump: { frames: [3], ticks: 3, next: "Rest" } }
    })
    class Foe extends Node.Service<Foe>()("Foe", {
      make: Effect.fnUntraced(function*({ every }: { readonly every: number }) {
        yield* Node2D.place({ x: 100, y: 0 })
        if (every > 1) yield* Spatial2D.awakeNear(Hero, [{ within: 200, every }])
        const said = yield* Node.state<readonly string[]>([]), body = yield* Animation.add("Body", Moves), hits = yield* Node.state(0)
        const say = (what: string) => said.update(all => [...all, what])
        yield* Node.connect(body.ended, clip => say(clip))
        // A clip that a marker begins has the rest of the turn too.
        yield* Node.connect(body.markers.Hit, () => Effect.gen(function*() {
          yield* say("Hit")
          yield* hits.update(n => n + 1)
          if ((yield* hits.get) % 3 === 0) yield* body.play("Jump")
        }))
        return { said: said.get }
      })
    }) {}
    class Field extends Node.Service<Field>()("Field", {
      make: Effect.gen(function*() {
        yield* Hero.add("Hero")
        const foes = yield* Node.group("Foes", Foe)
        for (const every of [1, 2, 4, 8, 12]) yield* foes.spawn({ every })
        return { all: Effect.flatMap(foes.all, all => Effect.all(all.map(it => it.said))) }
      })
    }) {}
    const Fields = Node.simulation(Field, { players: 1 })
    const [each, ...some] = through(Fields, Field, quiet(480), root => root.all).at(-1)!
    expect(each!.length).toBeGreaterThan(100)
    for (const said of some) {
      expect(said).toEqual(each!.slice(0, said.length))
      expect(each!.length - said.length).toBeLessThanOrEqual(4)
    }
    everywhere(Fields, quiet(40))
  })

  it("loses no turn to a time that stands still", () => {
    class Foe extends Node.Service<Foe>()("Foe", {
      make: Effect.gen(function*() {
        yield* Node2D.place({ x: 100, y: 0 })
        yield* Spatial2D.awakeNear(Hero, [{ within: 200, every }])
        const age = yield* Node.state(0), most = yield* Node.state(0)
        yield* Node.process(Effect.flatMap(Node.delta, dt => Effect.andThen(age.update(n => n + Math.round(dt * 60)), most.update(n => Math.max(n, Math.round(dt * 60))))))
        return { age: age.get, most: most.get }
      })
    }) {}
    for (const goes of [(tick: number) => tick % 2 === 0, (tick: number) => tick % 2 === 1, (tick: number) => tick % 4 !== 0, (tick: number) => tick % 7 > 4]) {
      class Field extends Node.Service<Field>()("Field", {
        make: Effect.gen(function*() {
          const life = yield* Node.state(0)
          yield* Node.timeScale(Effect.map(Node.tick, tick => goes(tick) ? 1 : 0))
          yield* Node.process(life.update(n => n + 1))
          yield* Hero.add("Hero")
          const foes = yield* Node.group("Foes", Foe)
          for (let n = 0; n < count; n++) yield* foes.spawn({})
          return { all: Effect.all({ life: life.get, foes: Effect.flatMap(foes.all, all => Effect.all(all.map(it => Effect.all(it)))) }) }
        })
      }) {}
      const Fields = Node.simulation(Field, { players: 1 })
      for (const { life, foes } of through(Fields, Field, quiet(100), root => root.all)) for (const { age, most } of foes) {
        expect(life - age).toBeGreaterThanOrEqual(0)
        expect(life - age).toBeLessThan(every)
        expect(most).toBeLessThanOrEqual(every)
      }
      everywhere(Fields, quiet(30))
    }
  })

  it("loses no time of a node that has just joined when its time slows down", () => {
    const eight = 8
    class Bolt extends Node.Service<Bolt>()("Bolt", {
      make: Effect.gen(function*() {
        const age = yield* Node.state(0)
        yield* Node.process(Effect.flatMap(Node.delta, dt => age.update(n => n + dt * 60)))
        return { age: Effect.map(age.get, n => Math.round(n * 1e6) / 1e6) }
      })
    }) {}
    class Tower extends Node.Service<Tower>()("Tower", {
      make: Effect.fnUntraced(function*({ far }: { readonly far: boolean }) {
        yield* Node2D.place({ x: 100, y: 0 })
        if (far) yield* Spatial2D.awakeNear(Hero, [{ within: 200, every: eight }])
        const bolts = yield* Node.group("Bolts", Bolt)
        yield* Node.connect(hit, () => bolts.spawn({}))
        return { all: Effect.flatMap(bolts.all, all => Effect.all(all.map(it => it.age))) }
      })
    }) {}
    class Hill extends Node.Service<Hill>()("Hill", {
      make: Effect.gen(function*() {
        const pace = yield* Node.state(1)
        yield* Node.timeScale(pace.get)
        yield* Node.connect(Player.anyone.pressed(Pad.Slow), () => pace.set(0.05))
        yield* Hero.add("Hero")
        const near = yield* Tower.add("Near", { far: false }), far = yield* Tower.add("Far", { far: true })
        return { both: Effect.all([near.all, far.all]) }
      })
    }) {}
    const Hills = Node.simulation(Hill, { input: [Pad], players: 1 })
    // It joins in one phase of a turn or another, and has its first turn before time slows down.
    const script = [...quiet(12), ...Array.from({ length: eight }, () => does(Pad.Hit)), ...quiet(12), does(Pad.Slow), ...quiet(20)]
    const last = script.length - 1, seen = through(Hills, Hill, script, root => root.both)
    const turned = Array.from({ length: eight }, (_, back) => seen[last - back]!).find((now, back) => now[1][0] !== seen[last - back - 1]![1][0])!
    expect(turned[1].length).toBe(eight)
    expect(turned[1]).toEqual(turned[0])
    everywhere(Hills, script)
  })

  it("keeps a pause, a new pace and a start in the middle of a turn apart", () => {
    class Slow extends Node.Service<Slow>()("Slow", {
      make: Effect.gen(function*() {
        const pace = yield* Node.state(1)
        yield* Node.timeScale(pace.get)
        yield* Node.connect(Player.anyone.pressed(Pad.Hold), () => pace.update(n => n === 0 ? 1 : 0))
        yield* Node.connect(Player.anyone.pressed(Pad.Slow), () => pace.update(n => n === 1 ? 0.3 : 1))
        return yield* Field.add("Field")
      })
    }) {}
    const Slows = Node.simulation(Slow, { input: [Pad], players: 1 })
    for (let at = 0; at < every; at++) {
      const script = [
        ...quiet(20 + at), does(Pad.Hold), ...quiet(2), does(Pad.Hit), ...quiet(3), does(Pad.Hold), ...quiet(3), does(Pad.Slow), does(Pad.Hit),
        ...quiet(5), does(Pad.Hold), ...quiet(2), does(Pad.Hold), does(Pad.Slow), ...quiet(20)
      ]
      const seen = through(Slows, Slow, script, root => root.all)
      const round = (all: (typeof seen)[number][number]["seen"]) => Object.fromEntries(Object.entries(all).map(([key, value]) => [key, typeof value === "number" ? +value.toFixed(6) : value]))
      for (const [tick, [near, ...far]] of seen.entries()) for (const foe of far) expect(round(foe.seen), `tick ${tick + 1}`).toEqual(round(near!.seen))
      const [near, ...far] = seen.at(-1)!
      for (const { stunned } of far) expect(stunned - near!.stunned >= 0 && stunned - near!.stunned < every).toBe(true)
      everywhere(Slows, script)
    }
  })
})
