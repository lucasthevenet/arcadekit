/** A game whose players may not know all of it: its ids, its draws and its saves. */
import { Context, Effect, Logger, Random, Schema } from "effect"
import { describe, expect, it } from "@effect/vitest"
import { Input, Node, Node2D, Player, Session } from "arcadekit"
import { Component, Field, Phase, Prefab, Query, System, World } from "arcadekit/ecs"
import type { Vec2 } from "arcadekit/math"
import { Avoidance, Nav } from "arcadekit/navigation"
import { Body, Body2D, Shape } from "arcadekit/physics/2d"
import { Room } from "arcadekit/server"
import { Jolt2D } from "@arcadekit/jolt/2d"
import { Story } from "arcadekit/testing"
import { compiledOf, gameOf } from "../dist/internal/kernel/game.js"
import { load, save } from "../dist/internal/kernel/checkpoint.js"
import { program } from "../dist/internal/kernel/program.js"
import { does, everywhere, quiet } from "./everywhere.ts"

const Pad = Input.actions("Pad", { Go: Input.button(), End: Input.button() })

/** The same game with `authority: "server"`. */
const served = <G extends Parameters<typeof compiledOf>[0]>(game: G): G => {
  const { kind, groups, players, version } = compiledOf(game)
  return gameOf(kind, { input: groups, ...(players !== undefined && { players }), version, authority: "server" }) as unknown as G
}

/** It draws while it is made, and so do those that it adds then. */
class Spark extends Node.Service<Spark>()("Spark", {
  props: Schema.Struct({ i: Schema.Int }),
  make: Effect.fnUntraced(function*({ i }) {
    // No save holds the first one, so it has to be the same when the node is made again.
    const tint = yield* Random.next, hue = yield* Node.state(yield* Random.next)
    yield* Node.process(Effect.flatMap(Random.next, next => hue.update(now => (now + next + tint) / 3)))
    return { self: yield* Node.self, i, hue: hue.get }
  })
}) {}
class Shot extends Node.Service<Shot>()("Shot", {
  props: Schema.Struct({ by: Schema.String, life: Schema.Int }),
  make: Effect.fnUntraced(function*({ by, life }) {
    const sparks = yield* Node.group("Sparks", Spark), spin = yield* Node.state(yield* Random.next)
    for (let i = 0; i < 10; i++) yield* sparks.spawn({ i })
    const last = yield* Node.state(yield* Random.next)
    yield* Node.after(`${life / 60} seconds`, Node.free)
    return { self: yield* Node.self, by, all: Effect.all([spin.get, last.get, Effect.flatMap(sparks.all, all => Effect.forEach(all, it => Effect.all({ self: Effect.succeed(it.self), hue: it.hue })))]) }
  })
}) {}
class Actor extends Node.Service<Actor>()("Actor", {
  props: Schema.Struct({ name: Schema.String }),
  make: Effect.fnUntraced(function*({ name }) {
    const luck = yield* Node.state<readonly number[]>([]), arena = yield* Shots
    yield* Node.process(Effect.gen(function*() {
      yield* luck.set([yield* Random.next, yield* Random.next, yield* Random.next, yield* Random.next, yield* Random.next])
      yield* arena.fire(name)
      yield* arena.fire(name)
    }))
    return { self: yield* Node.self, luck: luck.get }
  })
}) {}
class Shots extends Context.Service<Shots, { readonly fire: (by: string) => Effect.Effect<void> }>()("Shots") {}

/** `ghosts` act before the hunter does, and a player may not know of them. */
const arena = (ghosts: number) => {
  class Arena extends Node.Service<Arena>()("Arena", {
    make: Effect.gen(function*() {
      const shots = yield* Node.group("Shots", Shot)
      const fire = (by: string) => Effect.asVoid(shots.spawn({ by, life: 3 }))
      const add = Effect.provideService(Shots, { fire })
      const hidden = yield* Node.group("Ghosts", Actor).pipe(add)
      for (let i = 0; i < ghosts; i++) yield* hidden.spawn({ name: `ghost ${i}` })
      const hunters = yield* Node.group("Hunters", Actor).pipe(add)
      const hunter = yield* hunters.spawn({ name: "hunter" })
      return {
        seen: Effect.gen(function*() {
          const own = (yield* shots.all).filter(it => it.by === "hunter")
          return { luck: yield* hunter.luck, self: hunter.self, shots: yield* Effect.forEach(own, it => Effect.all({ self: Effect.succeed(it.self), all: it.all })) }
        })
      }
    })
  }) {}
  return Node.simulation(Arena)
}
const watched = Effect.fnUntraced(function*(game: ReturnType<typeof arena>, seed?: number) {
  const story = yield* Story.simulate(game, { ...(seed !== undefined && { seed }) }), seen: unknown[] = []
  for (let tick = 0; tick < 12; tick++) {
    story.tick()
    seen.push(story.read(it => it.seen))
  }
  return seen
})

describe("a game with server authority", () => {
  it.effect("says nothing of a hidden node in the numbers and the luck of one that is seen", () => Effect.gen(function*() {
    const alone = yield* watched(served(arena(0)))
    expect(yield* watched(served(arena(1)))).toEqual(alone)
    expect(yield* watched(served(arena(5)))).toEqual(alone)
    // Every other game counts, so there the same player can tell.
    expect(yield* watched(arena(1))).not.toEqual(yield* watched(arena(0)))
  }))

  it.effect("never draws a number twice, and none that another match draws", () => Effect.gen(function*() {
    const numbers = (seen: unknown) => (JSON.stringify(seen).match(/0\.\d+/g) ?? []).map(Number)
    const one = yield* watched(served(arena(0)), 1), two = yield* watched(served(arena(0)), 2)
    // The two numbers of a shot stay for as long as the shot does, and every other one is new in each tick.
    const luck = [...one, ...two].flatMap(seen => numbers((seen as { luck: unknown }).luck))
    expect(luck).toHaveLength(120)
    expect(new Set(luck).size).toBe(120)
    expect(luck.every(n => n >= 0 && n < 1)).toBe(true)
    const all = numbers(one), other = new Set(numbers(two))
    expect(all.length).toBeGreaterThan(500)
    expect(all.filter(n => other.has(n))).toEqual([])
  }))

  it("goes on the same from every checkpoint and after every rollback", () => {
    everywhere(served(arena(2)), quiet(12))
  })

  it("keeps the numbers of what a player starts in another order after a rollback", () => {
    // What each press adds is of the node that hears it, whoever pressed before.
    class Gun extends Node.Service<Gun>()("Gun", {
      props: Schema.Struct({ i: Schema.Int }),
      make: Effect.fnUntraced(function*({ i }) {
        const arena = yield* Shots
        yield* Node.connect(Player.anyone.pressed(i === 0 ? Pad.Go : Pad.End), () => arena.fire(`gun ${i}`))
      })
    }) {}
    class Range extends Node.Service<Range>()("Range", {
      make: Effect.gen(function*() {
        const shots = yield* Node.group("Shots", Shot)
        const guns = yield* Node.group("Guns", Gun).pipe(Effect.provideService(Shots, { fire: by => Effect.asVoid(shots.spawn({ by, life: 9 })) }))
        for (const i of [0, 1]) yield* guns.spawn({ i })
        return { ids: Effect.map(shots.all, all => all.map(it => [it.by, it.self.node] as const)) }
      })
    }) {}
    const on = program(served(Node.simulation(Range, { input: [Pad], players: 1 })), { services: Context.empty() })
    const ids = (state: ReturnType<typeof on.start>) => new Map(state.game.read(it => (it as { ids: Effect.Effect<(readonly [string, number])[]> }).ids))
    const start = on.tick(on.start([], 1), does())
    const only = on.tick(start, does(Pad.End)), both = on.tick(start, does(Pad.Go, Pad.End))
    expect(ids(only).get("gun 1")).toBe(ids(both).get("gun 1"))
    expect(ids(both).get("gun 0")).not.toBe(ids(both).get("gun 1"))
    // The shot that both histories have joined later in one of them, and a checkpoint of each is that of its own history.
    const again = on.tick(start, does(Pad.End))
    expect(save(on, again)).toBe(save(on, only))
    expect(save(on, load(on, save(on, both)))).toBe(save(on, both))
  })

  it.effect("keeps the order in which its nodes joined", () => Effect.gen(function*() {
    class Ear extends Node.Service<Ear>()("Ear", {
      props: Schema.Struct({ i: Schema.Int }),
      make: Effect.fnUntraced(function*({ i }) {
        const { fire } = yield* Shots
        yield* Node.connect(Player.anyone.pressed(Pad.Go), () => fire(String(i)))
        // The one that joined last holds this back from all others.
        yield* Player.anyone.capture([Pad.End])
        yield* Node.connect(Player.anyone.pressed(Pad.End), () => fire(`end ${i}`))
      })
    }) {}
    class Hall extends Node.Service<Hall>()("Hall", {
      make: Effect.gen(function*() {
        const log = yield* Node.state<readonly string[]>([])
        const ears = yield* Node.group("Ears", Ear).pipe(Effect.provideService(Shots, { fire: by => log.update(all => [...all, by]) }))
        yield* Node.process(Effect.flatMap(Node.tick, tick => tick <= 12 ? ears.spawn({ i: tick }) : Effect.void))
        return { log: log.get }
      })
    }) {}
    const story = yield* Story.simulate(served(Node.simulation(Hall, { input: [Pad], players: 1 })))
    story.tick(14)
    story.restore(story.checkpoint())
    story.press(Player.Id.make("0"), Pad.Go)
    story.tick()
    expect(story.read(hall => hall.log)).toEqual(Array.from({ length: 12 }, (_, i) => String(i + 1)))
    story.press(Player.Id.make("0"), Pad.End)
    story.tick()
    expect(story.read(hall => hall.log).slice(12)).toEqual(["end 12"])
  }))

  it.effect("gives way to one unit in each match, and draws which one", () => Effect.gen(function*() {
    const passage = Nav.grid(["...###...", "...###...", ".........", "...###...", "...###..."].map(row => [...row].map(cell => cell === "#" ? 0 : 1)))
    class Walker extends Node.Service<Walker>()("Walker", {
      props: Schema.Struct({ from: Schema.Number, to: Schema.Number }),
      make: Effect.fnUntraced(function*({ from, to }) {
        const place = yield* Node2D.place({ x: from, y: 2 }), unit = yield* Avoidance.unit({ radius: 0.4 }), done = yield* Node.state(0)
        const path = yield* Node.state<readonly Vec2.Vec2[]>([{ x: to, y: 2 }])
        yield* Node.process(Effect.gen(function*() {
          const { velocity, arrived, lost } = yield* unit.follow(yield* path.get, { speed: 2, map: passage }), delta = yield* Node.delta
          if (lost) {
            const found = Nav.findPath(passage, yield* place.get, { x: to, y: 2 }, { radius: 0.4 })
            if (found._tag === "Found") yield* path.set(found.path)
          }
          yield* place.update(now => ({ ...now, x: now.x + velocity.x * delta, y: now.y + velocity.y * delta }))
          const tick = yield* Node.tick
          if (arrived) yield* done.update(at => at || tick)
        }))
        return { done: done.get }
      })
    }) {}
    class Pass extends Node.Service<Pass>()("Pass", {
      make: Effect.gen(function*() {
        const walkers = yield* Node.group("Walkers", Walker)
        yield* Node.process(Effect.flatMap(Node.tick, tick =>
          tick === 1 ? walkers.spawn({ from: 1, to: 7 }) : tick === 2 ? walkers.spawn({ from: 7, to: 1 }) : Effect.void))
        return { done: Effect.flatMap(walkers.all, all => Effect.forEach(all, it => it.done)) }
      })
    }) {}
    // It is not the one that joined first, because the page of a player would learn who that is.
    const firsts = new Set<boolean>()
    for (const seed of [1, 2, 3, 4, 5, 6]) {
      const story = yield* Story.simulate(served(Node.simulation(Pass)), { seed })
      story.tick(700)
      const [first, second] = story.read(it => it.done)
      expect(Math.min(first!, second!)).toBeGreaterThan(0)
      expect(Math.abs(first! - second!)).toBeGreaterThan(30)
      firsts.add(first! < second!)
    }
    expect(firsts.size).toBe(2)
  }))

  it.effect("says nothing of a hidden node in what the systems of a world draw", () => Effect.gen(function*() {
    const Point = Component.struct("Point", { x: Field.f64(), y: Field.f64() })
    const Scatter = System.define("Scatter", { phase: Phase.motion, query: Query.make({ write: { p: Point } }) })
      .make(({ rows, random }) => { rows.forEach(({ p }) => { p.x = random(); p.y = random.for("wind")() }) })
    const plan = World.define({ components: [Point], systems: [Scatter] }), All = Query.make({ read: { p: Point } })
    const fields = (ghosts: number) => {
      class Meadow extends Node.Service<Meadow>()("Meadow", {
        make: Effect.gen(function*() {
          const hidden = yield* Node.group("Ghosts", Actor).pipe(Effect.provideService(Shots, { fire: () => Effect.void }))
          for (let i = 0; i < ghosts; i++) yield* hidden.spawn({ name: `ghost ${i}` })
          const seeds = Prefab.make("Seed", { p: Point })
          const { view } = yield* World.add("Field", plan, world => {
            for (let i = 0; i < 3; i++) world.spawn(seeds, { p: { x: 0, y: 0 } })
          })
          return { at: Effect.map(view, now => now.rows(All).map(({ p }) => ({ x: p.x, y: p.y }))) }
        })
      }) {}
      return Node.simulation(Meadow)
    }
    const run = Effect.fnUntraced(function*(game: ReturnType<typeof fields>) {
      const story = yield* Story.simulate(game, { seed: 3 })
      const seen = [0, 1, 2, 3].map(() => (story.tick(), story.read(it => it.at)))
      const copy = yield* Story.simulate(game)
      copy.restore(story.checkpoint())
      story.tick()
      copy.tick()
      expect(copy.checkpoint()).toBe(story.checkpoint())
      return seen
    })
    const alone = yield* run(served(fields(0))), numbers = alone.flat().flatMap(({ x, y }) => [x, y])
    expect(new Set(numbers).size).toBe(4 * 3 * 2)
    expect(yield* run(served(fields(3)))).toEqual(alone)
    expect(yield* run(fields(3))).not.toEqual(yield* run(fields(0)))
  }))

  it.effect("has bodies, whose nodes it finds by their numbers", () => Effect.gen(function*() {
    class Ball extends Node.Service<Ball>()("Ball", {
      props: Schema.Struct({ x: Schema.Number }),
      make: Effect.fnUntraced(function*({ x }) {
        const body = yield* Body2D.make(Body.dynamic({ shape: Shape.circle(0.5) }), { x, y: 3 }), hits = yield* Node.state<readonly number[]>([])
        yield* Node.connect(body.entered, ({ node }) => hits.update(all => [...all, node]))
        return { hits: hits.get, y: Effect.map(body.pose.get, ({ y }) => y) }
      })
    }) {}
    class Floor extends Node.Service<Floor>()("Floor", {
      make: Effect.gen(function*() {
        yield* Body2D.make(Body.fixed({ shape: Shape.box(20, 1) }), { x: 0, y: 0 })
        return yield* Node.self
      })
    }) {}
    class Yard extends Node.Service<Yard>()("Yard", {
      make: Effect.gen(function*() {
        yield* Body2D.setup({ gravity: { x: 0, y: -10 } })
        const floor = yield* Floor.add("Floor"), balls = yield* Node.group("Balls", Ball)
        yield* Node.process(Effect.flatMap(Node.tick, tick => tick < 4 ? balls.spawn({ x: tick * 2 }) : Effect.void))
        return { floor, balls: Effect.flatMap(balls.all, all => Effect.forEach(all, it => Effect.all({ hits: it.hits, y: it.y }))) }
      })
    }) {}
    const game = served(Node.simulation(Yard)), story = yield* Story.simulate(game), copy = yield* Story.simulate(game)
    story.tick(20)
    copy.restore(story.checkpoint())
    story.tick(80)
    copy.tick(80)
    expect(copy.checkpoint()).toBe(story.checkpoint())
    const { floor, balls } = story.read(it => Effect.map(it.balls, balls => ({ floor: it.floor, balls })))
    expect(balls).toHaveLength(3)
    for (const ball of balls) expect(ball).toEqual({ hits: [floor.node], y: expect.closeTo(1, 1) })
  }).pipe(Effect.provide(Jolt2D.layer)))

  it.effect("refuses a save in which a node does not say when it joined", () => Effect.gen(function*() {
    const story = yield* Story.simulate(served(arena(1)))
    story.tick(3)
    const before = story.checkpoint(), saved = JSON.parse(before)
    // The root is the first of all, so its two numbers are the same one.
    expect(saved.tree.root).not.toHaveProperty("seq")
    const [ghosts] = saved.tree.root.children.filter((it: { name: string }) => it.name === "Ghosts")
    expect(ghosts.children[0].seq).toBeLessThan(ghosts.children[0].id)
    for (const seq of [undefined, 1, saved.tree.next]) {
      const other = JSON.parse(before)
      other.tree.root.children.find((it: { name: string }) => it.name === "Ghosts").children[0].seq = seq
      expect(() => story.restore(JSON.stringify(other))).toThrow(expect.objectContaining({ _tag: "InvalidCheckpoint" }))
    }
    expect(story.checkpoint()).toBe(before)
  }))

  it("gives a node another number when somebody has the first one", () => {
    class Coin extends Node.Service<Coin>()("Coin", { make: Effect.gen(function*() { return yield* Node.self }) }) {}
    class Purse extends Node.Service<Purse>()("Purse", {
      make: Effect.gen(function*() {
        const coins = yield* Node.group("Coins", Coin)
        yield* Node.connect(Player.anyone.pressed(Pad.Go), () => coins.spawn())
        return { coins: coins.all }
      })
    }) {}
    const on = program(served(Node.simulation(Purse, { input: [Pad], players: 1 })), { services: Context.empty() })
    const coins = (state: ReturnType<typeof on.start>): number[] =>
      JSON.parse(save(on, state)).tree.root.children[0].children.map((it: { id: number }) => it.id)
    const first = on.tick(on.start([], 1), does(Pad.Go)), [taken] = coins(on.tick(first, does(Pad.Go))).slice(1)
    // The coin that is there already has the number that the next one would get.
    const text = save(on, first).replaceAll(String(coins(first)[0]), String(taken))
    const after = on.tick(load(on, text), does(Pad.Go))
    expect(coins(after)[0]).toBe(taken)
    expect(new Set(coins(after)).size).toBe(2)
    expect(save(on, load(on, save(on, after)))).toBe(save(on, after))
  })

  it.effect("begins with a new secret each time, and saves it", () => Effect.gen(function*() {
    const game = served(arena(0)), seeds = new Set<unknown>()
    for (let i = 0; i < 3; i++) {
      const saved = yield* Effect.scoped(Effect.flatMap(Session.run(game), run => Effect.as(run.tick(), run.checkpoint())))
      const { seed } = JSON.parse(saved)
      expect(seed).toMatch(/^[0-9a-f]{64}$/)
      seeds.add(seed)
      const on = program(game, { services: Context.empty() })
      expect(save(on, load(on, saved))).toBe(saved)
      // The secret of one game is no seed of another one.
      const open = program(arena(0), { services: Context.empty() })
      expect(() => load(open, saved)).toThrow("Arena is a game without `authority: \"server\"`, so its seed is a number")
    }
    expect(seeds.size).toBe(3)
  }))

  it.effect("says so when a room begins with a number that players can guess", () => Effect.gen(function*() {
    const said: unknown[] = [], heard = Logger.make(({ message }) => { said.push(...[message].flat()) })
    const open = (game: Parameters<typeof Room.open>[0], seed?: number) =>
      Effect.scoped(Room.open(game as ReturnType<typeof arena>, { name: "arena", ...(seed !== undefined && { seed }) })).pipe(Effect.provide(Logger.layer([heard])))
    yield* open(served(arena(0)))
    yield* open(arena(0), 7)
    expect(said).toEqual([])
    yield* open(served(arena(0)), 7)
    expect(said).toEqual([expect.stringContaining("The room arena begins with a seed, and players can guess a number")])
  }))

  it.effect("begins a match in a room with a secret of its own", () => Effect.gen(function*() {
    const game = served(arena(0))
    const room = yield* Room.open(game, { name: "arena" })
    yield* room.advance
    expect(JSON.parse(JSON.parse(yield* room.save).checkpoint).seed).toMatch(/^[0-9a-f]{64}$/)
  }))
})
