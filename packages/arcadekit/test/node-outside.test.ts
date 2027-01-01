/**
 * What the `make` of a node may read and change. It may run again after a load or a rollback, when the rest of the game has
 * moved on, so it reaches no more than what it makes itself.
 */
import { Context, Effect, Option } from "effect"
import { describe, expect, it } from "@effect/vitest"
import { Input, Node, Player, Session } from "arcadekit"
import { Timeline } from "arcadekit/timeline"
import { load, save } from "../src/internal/kernel/checkpoint.js"
import type { Game as AnyGame } from "../src/internal/kernel/game.js"
import { program } from "../src/internal/kernel/program.js"
import type { Input as Frames, State } from "../src/internal/kernel/records.js"
import { present } from "../src/internal/kernel/players.js"

const Tools = Input.actions("Tools", { Lower: Input.button() })
const players = present(["0"])
const quiet: Frames = { players, frames: {} }
const lower: Frames = { players, frames: { "0": Input.raise(Input.neutral, Tools.Lower) } }
const open = (game: AnyGame<any>) => program(game, { services: Context.empty() })

/** What a game ends with, as an author sees it. */
const failure = <E>(game: Effect.Effect<unknown, E>) => Effect.map(Effect.flip(Effect.sandbox(game)), cause => {
  const [reason] = cause.reasons
  return (reason?._tag === "Fail" ? reason.error : reason?._tag === "Die" ? reason.defect : undefined) as Session.TickFailed
})

/** Everything of a node that another one can reach. */
class Station extends Node.Service<Station>()("Station", {
  make: Effect.fnUntraced(function*() {
    const power = yield* Node.state(3), level = yield* Node.state(3), fuse = yield* Node.timer("1 second")
    const pace = yield* Node.timeScale(1)
    const film = yield* Timeline.make({ play: Timeline.wait("1 second") })
    const over = yield* Timeline.make({ play: Timeline.wait("1 second") })
    const drones = yield* Node.group("Drones", Drone)
    return { power, level: level.get, double: Effect.map(power.get, n => n * 2), fuse, pace, film, over, drones }
  })
}) {}
class Drone extends Node.Service<Drone>()("Drone", {
  make: () => Effect.gen(function*() { return { fuel: yield* Node.state(1) } })
}) {}

/** An Effect is refused where `yield*` stands, and also when it is a part of another one, which only runs it later. */
const ways: Record<string, <A, E, R>(run: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>> = {
  "": run => run, ", in another Effect": run => Effect.map(run, value => value)
}

/** A game in which a member does this while it is made, in the third tick. */
const doing = (run: (station: typeof Station.Service) => Effect.Effect<unknown, any, any>, authority?: "server") => {
  class Guest extends Node.Service<Guest>()("Guest", {
    make: () => Effect.gen(function*() { yield* run(yield* Station) as Effect.Effect<unknown> })
  }) {}
  return Node.simulation(Node.Service<{ readonly Match: true }>()("Match", {
    make: () => Effect.gen(function*() {
      const station = yield* Station.add("Station")
      const guests = yield* Node.group("Guests", Guest).pipe(Effect.provideService(Station, station))
      yield* Node.process(Effect.gen(function*() {
        const tick = yield* Node.tick
        if (tick === 1) yield* station.over.skip
        if (tick === 3) yield* guests.spawn()
      }))
    })
  }), authority ? { authority } : {})
}
const ends = (...[run, authority]: Parameters<typeof doing>) => Effect.scoped(Effect.gen(function*() {
  const live = yield* Session.run(doing(run, authority))
  yield* live.tick()
  yield* live.tick()
  return yield* failure(live.tick())
}))

describe("a `make` that reads another node", () => {
  it.effect("says who read what, and what to do instead", () => Effect.gen(function*() {
    const { cause } = yield* ends(station => station.power.get)
    expect(cause).toBeInstanceOf(Session.NodeStateError)
    expect((cause as Error).message).toBe(`Cannot read external state during make.

  Node:       Match/Guests/# (Guest)
  Reading:    power of Match/Station (Station)

  make may run again during loading, joining or rollback.
  Reading another node's state here can produce different
  results each time the node is instantiated.

  To remember the value at spawn:
    Pass it as a prop when Guests spawns it: spawn({ power }).

  To follow the current value:
    Read power inside a handler instead.
`)
  }))

  it.effect("says who receives a prop where players know different things", () => Effect.gen(function*() {
    const of = (authority?: "server") => Effect.map(ends(station => station.power.get, authority), ({ cause }) => (cause as Error).message)
    expect(yield* of("server")).toContain("spawn({ power }).\n    Everyone who may know the node receives its props.\n")
    expect(yield* of()).not.toContain("receives its props")
  }))

  it.effect("fails at its own line, in one line and then in full", () => Effect.gen(function*() {
    const failed = yield* ends(station => Effect.gen(function*() {
      yield* station.power.get
    }))
    expect(failed).toBeInstanceOf(Session.TickFailed)
    expect(failed.message).toBe("Tick 3 failed: Cannot read external state during make.")
    for (const { stack } of [failed, failed.cause as Error]) expect(stack!.split("\n    at ")[1]).toContain("node-outside.test.ts")
  }))

  const reads: Record<string, [(station: typeof Station.Service) => Effect.Effect<unknown, any, any>, string]> = {
    "a state": [it => it.power.get, "power of Match/Station (Station)"],
    "what gives a state": [it => it.level, "level of Match/Station (Station)"],
    "what follows from a state": [it => it.double, "power of Match/Station (Station)"],
    "a timer": [it => it.fuse.left, "Match/Station (Station)"],
    "how fast its time goes": [it => it.pace, "pace of Match/Station (Station)"],
    "a timeline": [it => it.film.playing, "Match/Station (Station)"],
    "the members of a group": [it => it.drones.all, "the members of Match/Station/Drones"],
    "one of them": [it => it.drones.find(() => true), "the members of Match/Station/Drones"]
  }
  for (const [what, [run, named]] of Object.entries(reads)) for (const [how, way] of Object.entries(ways)) {
    it.effect(`cannot read ${what}${how}`, () => Effect.gen(function*() {
      const { message } = (yield* ends(station => way(run(station)))).cause as Error
      expect(message).toMatch(/^Cannot read external state during make\./)
      expect(message).toContain(`Reading:    ${named}\n`)
    }))
  }

  const changes: Record<string, [(station: typeof Station.Service) => Effect.Effect<unknown, any, any>, string]> = {
    "a state": [it => it.power.set(4), "power of Match/Station (Station)"],
    "a state to what it is already": [it => it.power.set(3), "power of Match/Station (Station)"],
    "a state by what it was": [it => it.power.update(n => n + 1), "power of Match/Station (Station)"],
    "a timer": [it => it.fuse.start(), "Match/Station (Station)"],
    "a timer that stands still": [it => it.fuse.stop, "Match/Station (Station)"],
    "a timeline": [it => it.film.skip, "Match/Station (Station)"],
    "a timeline that is over": [it => it.over.skip, "Match/Station (Station)"],
    "a group that gets a member": [it => it.drones.spawn(), "the members of Match/Station/Drones"],
    "a group that loses its members": [it => it.drones.free(), "the members of Match/Station/Drones"]
  }
  for (const [what, [run, named]] of Object.entries(changes)) for (const [how, way] of Object.entries(ways)) {
    it.effect(`cannot change ${what}${how}`, () => Effect.gen(function*() {
      const { message } = (yield* ends(station => way(run(station)))).cause as Error
      expect(message).toMatch(/^Cannot change external state during make\./)
      expect(message).toContain(`Changing:   ${named}\n`)
      expect(message).toContain("in the handler that spawns Guest.")
    }))
  }

  it.effect("cannot read it through an Effect that it was given", () => Effect.scoped(Effect.gen(function*() {
    class Level extends Context.Service<Level, Effect.Effect<number>>()("Level") {}
    class Tree extends Node.Service<Tree>()("Tree", {
      make: () => Effect.gen(function*() { return { height: yield* yield* Level } })
    }) {}
    const Forest = Node.simulation(Node.Service<{ readonly Forest: true }>()("Forest", {
      make: () => Effect.gen(function*() {
        const level = yield* Node.state(10)
        const trees = yield* Node.group("Trees", Tree).pipe(Effect.provideService(Level, level.get))
        yield* Node.process(trees.spawn())
      })
    }))
    const { cause } = yield* failure((yield* Session.run(Forest)).tick())
    expect((cause as Error).message).toContain("Reading:    Forest (Forest)\n")
  })))

  it.effect("cannot read it in the branch of a player, or in what its own `make` adds", () => Effect.scoped(Effect.gen(function*() {
    class Engine extends Node.Service<Engine>()("Engine", {
      make: () => Effect.gen(function*() { yield* (yield* Station).power.get })
    }) {}
    class Car extends Node.Service<Car>()("Car", { make: () => Effect.asVoid(Engine.add("Engine")) }) {}
    const Race = Node.simulation(Node.Service<{ readonly Race: true }>()("Race", {
      make: () => Effect.gen(function*() {
        const station = yield* Station.add("Station")
        yield* Player.each("Cars", Car).pipe(Effect.provideService(Station, station))
      })
    }), { players: 2 })
    const { cause } = yield* failure(Effect.flatMap(Session.run(Race, { people: 2 }), live => live.tick()))
    expect((cause as Error).message).toContain("Node:       Race/Cars/# (Car)\n")
    expect((cause as Error).message).toContain("Pass it as a prop when Cars adds it.\n")
  })))
})

describe("a `make` reads what it makes itself", () => {
  /** Plays all of it, and at every tick also goes on from a save and back from the end. */
  const alike = (game: AnyGame<any>, ticks: number, press: number) => {
    const inputs = Array.from({ length: ticks }, (_, i) => i + 1 === press ? lower : quiet)
    const run = (at: ReturnType<typeof open>, from: State, left: readonly Frames[]) => left.reduce((state, input) => at.tick(state, input), from)
    const live = open(game), end = save(live, run(live, live.start(players), inputs))
    let state = live.start(players)
    inputs.forEach((input, i) => {
      const other = open(game)
      expect(save(other, run(other, load(other, save(live, state)), inputs.slice(i))), `loaded after tick ${i}`).toBe(end)
      expect(save(live, run(live, state, inputs.slice(i))), `back to tick ${i}`).toBe(end)
      state = live.tick(state, input)
    })
    return end
  }

  it("its own state, what it adds and the members that it spawns", () => {
    class Camp extends Node.Service<Camp>()("Camp", {
      make: () => Effect.gen(function*() {
        const own = yield* Node.state(2), station = yield* Station.add("Station")
        const drone = yield* station.drones.spawn()
        yield* drone.fuel.update(n => n + 4)
        const [first] = yield* station.drones.all, found = yield* station.drones.find(() => true)
        const sum = (yield* own.get) + (yield* station.double) + (yield* first!.fuel.get) + (Option.isSome(found) ? 100 : 0)
        const score = yield* Node.state(0)
        yield* Node.process(Effect.andThen(score.update(n => n + sum), drone.fuel.update(n => n + 1)))
        return { score: score.get }
      })
    }) {}
    const end = alike(Node.simulation(Node.Service<{ readonly Hills: true }>()("Hills", {
      make: () => Effect.gen(function*() {
        const camps = yield* Node.group("Camps", Camp)
        yield* Camp.add("Base")
        yield* Node.connect(Player.anyone.pressed(Tools.Lower), () => camps.spawn())
      })
    }), { input: [Tools] }), 8, 3)
    // 2 + 2 * 3 + 5 + 100 in each of eight ticks.
    expect(end).toContain(String(8 * 113))
  })

  it.effect("and not that of whoever spawns it, also while that is made", () => Effect.gen(function*() {
    class Leaf extends Node.Service<Leaf>()("Leaf", {
      make: () => Effect.gen(function*() { yield* (yield* Station).power.get })
    }) {}
    const Bush = Node.simulation(Node.Service<{ readonly Bush: true }>()("Bush", {
      make: () => Effect.gen(function*() {
        const station = yield* Station.add("Station")
        const leaves = yield* Node.group("Leaves", Leaf).pipe(Effect.provideService(Station, station))
        yield* leaves.spawn()
      })
    }))
    const failed = yield* failure(Effect.scoped(Session.run(Bush)))
    expect(failed).toBeInstanceOf(Session.NodeStateError)
  }))

  /**
   * #1093. Two histories plant a tree in tick 5 and have the same ground from tick 6 on, and only one lowers the ground
   * before it plants. What the tree keeps of that decides the score in tick 21.
   */
  const Forest = (() => {
    class Level extends Context.Service<Level, Effect.Effect<number>>()("Level") {}
    class Tree extends Node.Service<Tree>()("Tree", {
      make: ({ planted }: { readonly planted: number }) => Effect.gen(function*() {
        const level = yield* Level, score = yield* Node.state(0)
        yield* Node.process(Effect.gen(function*() {
          if ((yield* Node.tick) === 21) yield* score.set(planted * 100 + (yield* level))
        }))
        return { score: score.get }
      })
    }) {}
    return Node.simulation(Node.Service<{ readonly Forest: true }>()("Forest", {
      make: () => Effect.gen(function*() {
        const level = yield* Node.state(10)
        const trees = yield* Node.group("Trees", Tree).pipe(Effect.provideService(Level, level.get))
        yield* Node.connect(Player.anyone.pressed(Tools.Lower), () => level.set(6))
        yield* Node.process(Effect.gen(function*() {
          const tick = yield* Node.tick
          if (tick === 5) yield* trees.spawn({ planted: yield* level.get })
          if (tick === 6) yield* level.set(2)
        }))
      })
    }), { input: [Tools] })
  })()

  it("a prop is what it was at the spawn, and a handler reads what is now, after a load and a rollback too", () => {
    expect(alike(Forest, 24, 99)).toContain("1002")
    expect(alike(Forest, 24, 5)).toContain("602")
  })

  it("a prop of another history does not stay after a rollback", () => {
    const live = open(Forest), start = live.start(players)
    const play = (press: number) => {
      let state = start
      for (let tick = 1; tick <= 20; tick++) state = live.tick(state, tick === press ? lower : quiet)
      return state
    }
    const high = play(99), low = play(5), fresh = open(Forest)
    expect(save(live, low)).not.toBe(save(live, high))
    live.tick(low, quiet)
    expect(save(live, live.tick(high, quiet))).toBe(save(fresh, fresh.tick(load(fresh, save(live, high)), quiet)))
  })
})
