/**
 * The same inputs from the same commit give the same bytes, whatever else a machine ran in between: another prediction,
 * a checkpoint that was loaded, or a view that looked at an older tick.
 */
import { Clock, Context, Effect, Random } from "effect"
import { describe, expect, it } from "@effect/vitest"
import { Input, Known, Mode, Node, Player } from "arcadekit"
import { Body, Body2D, Shape } from "arcadekit/physics/2d"
import { Jolt2D } from "@arcadekit/jolt/2d"
import { load, save } from "../src/internal/kernel/checkpoint.js"
import type { Game as AnyGame } from "../src/internal/kernel/game.js"
import { program } from "../src/internal/kernel/program.js"
import type { Input as Frames, State } from "../src/internal/kernel/records.js"
import { present } from "../src/internal/kernel/players.js"

const Pad = Input.actions("Pad", {
  Add: Input.button(),
  End: Input.button(),
  Look: Input.button()
})
type Press = keyof typeof Pad
const open = (game: AnyGame<any>, services: Context.Context<never> = Context.empty()) => program(game, { services })
const quiet: Frames = { players: present(["0"]), frames: {} }
const press = (...names: Press[]): Frames => ({
  players: present(["0"]), frames: { "0": names.reduce((frame, name) => Input.raise(frame, Pad[name]), Input.neutral) }
})

type Game = ReturnType<typeof open>
const run = (game: Game, from: State, ...inputs: readonly Frames[]) => inputs.reduce((state, input) => game.tick(state, input), from)

/** Play the inputs, and at every tick also go on from a checkpoint in a program of its own. All have to end the same. */
function everywhere(make: () => Game, inputs: readonly Frames[]) {
  const game = make(), end = save(game, run(game, game.start(present(["0"]), 1), ...inputs))
  let state = game.start(present(["0"]), 1)
  inputs.forEach((input, i) => {
    const other = make(), text = save(game, state)
    expect(save(other, run(other, load(other, text), ...inputs.slice(i)))).toBe(end)
    // And back in the program that has been at the end.
    const at = game.tick(state, input)
    run(game, at, ...inputs.slice(i + 1))
    state = at
  })
  expect(save(game, state)).toBe(end)
  return JSON.parse(end)
}

/** A thing that remembers nothing else than how often it processed. */
class Counter extends Node.Service<Counter>()("Counter", {
  make: Effect.fnUntraced(function*() {
    const count = yield* Node.state(0)
    yield* Node.process(count.update(n => n + 1))
    return { count: count.get, add: count.update(n => n + 100) }
  })
}) {}

describe("a rollback", () => {
  it("makes a member again when another history made it at another tick", () => {
    // Every member gets the very same props, so nothing but the time of its birth tells the two apart.
    const props = { size: 1 }
    class Rock extends Node.Service<Rock>()("Rock", {
      make: Effect.fnUntraced(function*(_: { readonly size: number }) {
        // Neither is a state, and need not be, because `make` gives the same answer whenever it runs.
        const born = yield* Clock.currentTimeMillis, luck = yield* Random.next
        const sum = yield* Node.state(0)
        yield* Node.process(sum.update(n => n + born + luck))
      })
    }) {}
    class Field extends Node.Service<Field>()("Field", {
      make: Effect.fnUntraced(function*() {
        const rocks = yield* Node.group("Rocks", Rock)
        yield* Node.connect(Player.anyone.pressed(Pad.Add), () => rocks.spawn(props))
      })
    }) {}
    const make = () => open(Node.simulation(Field, { input: [Pad] }))
    const clean = make(), expected = save(clean, run(clean, clean.start(present(["0"]), 1), quiet, quiet, press("Add"), quiet, quiet))
    const game = make(), start = game.start(present(["0"]), 1)
    const there = run(game, start, quiet, quiet, press("Add"))
    // Another history, in which it joins two ticks earlier and gets the same number.
    run(game, start, press("Add"), quiet, quiet, quiet)
    expect(save(game, run(game, there, quiet, quiet))).toBe(expected)
  })

  it("does not answer for a member that ended with what it was at the end", () => {
    class Field extends Node.Service<Field>()("Field", {
      make: Effect.fnUntraced(function*() {
        let kept: typeof Counter.Service | undefined
        const all = yield* Node.group("All", Counter), seen = yield* Node.state(-1)
        yield* Node.connect(Player.anyone.pressed(Pad.Add), () => Effect.map(all.spawn(), it => { kept = it }))
        yield* Node.connect(Player.anyone.pressed(Pad.End), () => all.free())
        yield* Node.connect(Player.anyone.pressed(Pad.Look), () => Effect.flatMap(kept!.count, seen.set))
        return { seen: seen.get }
      })
    }) {}
    const game = open(Node.simulation(Field, { input: [Pad] }))
    const there = run(game, game.start(present(["0"]), 1), press("Add"), quiet)
    // Another prediction ends the member and plays on. Then the match goes back to where it is still there.
    run(game, there, quiet, quiet, press("End"), quiet)
    expect(() => run(game, there, press("Look"))).toThrow("is gone")
  })
})

describe("a member that `make` spawns", () => {
  /** Keeps what `spawn` returned, which is sound: `make` runs again whenever the member does. */
  class Crew extends Node.Service<Crew>()("Crew", {
    make: Effect.fnUntraced(function*(_: { readonly ship: number }) {
      const sailors = yield* Node.group("Sailors", Sailor), first = yield* sailors.spawn({ rank: 1 })
      const seen = yield* Node.state(0)
      yield* Node.process(Effect.flatMap(first.count, seen.set))
      return { first, all: sailors.all, seen: seen.get }
    })
  }) {}
  class Sailor extends Node.Service<Sailor>()("Sailor", {
    make: Effect.fnUntraced(function*({ rank }: { readonly rank: number }) {
      const count = yield* Node.state(0)
      yield* Node.process(count.update(n => n + rank))
      return { count: count.get }
    })
  }) {}
  class Fleet extends Node.Service<Fleet>()("Fleet", {
    make: Effect.fnUntraced(function*() {
      const crews = yield* Node.group("Crews", Crew), flag = yield* crews.spawn({ ship: 0 })
      yield* Node.connect(Player.anyone.pressed(Pad.Add), () => crews.spawn({ ship: 1 }))
      yield* Node.connect(Player.anyone.pressed(Pad.End), () => crews.free(({ ship }) => ship === 1))
      return { flag, crews: crews.all }
    })
  }) {}
  const make = () => open(Node.simulation(Fleet, { input: [Pad] }))
  const look = (state: State) => (state.game as unknown as Node.View<typeof Fleet.Service>).read(fleet =>
    Effect.flatMap(fleet.crews, crews => Effect.forEach([fleet.flag, ...crews], crew => Effect.gen(function*() {
      return [yield* crew.first.count, yield* (yield* crew.all)[0]!.count, yield* crew.seen]
    }))))

  it("is the one its parent kept, after a load and after a rollback", () => {
    everywhere(make, [quiet, press("Add"), quiet, quiet, press("End"), quiet, press("Add"), quiet])
  })
  it("answers in a view of an older tick, and in a game that was loaded", () => {
    const game = make(), there = run(game, game.start(present(["0"]), 1), press("Add"), quiet, quiet)
    const now = look(there)
    expect(now).toEqual([[3, 3, 2], [3, 3, 2], [2, 2, 1]])
    const other = make()
    expect(look(load(other, save(game, there)))).toEqual(now)
    run(game, there, press("End"), quiet)
    expect(look(there)).toEqual(now)
  })
})

describe("what `make` returned", () => {
  it("does not go into a state, because no commit can hold it", () => {
    class Field extends Node.Service<Field>()("Field", {
      make: Effect.fnUntraced(function*() {
        const all = yield* Node.group("All", Counter), kept = yield* Node.state<readonly typeof Counter.Service[]>([])
        yield* Node.connect(Player.anyone.pressed(Pad.Add), () => Effect.flatMap(all.spawn(), it => kept.set([it])))
      })
    }) {}
    const game = open(Node.simulation(Field, { input: [Pad] }))
    expect(() => run(game, game.start(present(["0"]), 1), press("Add"))).toThrow("Node.self")
  })
})

describe("what a group does for each member", () => {
  it("connects once, however often the member is made", () => {
    class Field extends Node.Service<Field>()("Field", {
      make: Effect.fnUntraced(function*() {
        const heard = yield* Node.state(0)
        const all = yield* Node.group("All", Bell, bell => Node.connect(bell.rung, () => heard.update(n => n + 1)))
        yield* Node.connect(Player.anyone.pressed(Pad.Add), () => all.spawn())
        return { heard: heard.get }
      })
    }) {}
    class Bell extends Node.Service<Bell>()("Bell", {
      make: Effect.fnUntraced(function*() {
        const rung = yield* Node.signal()
        yield* Node.every("40 millis", rung.emit())
        return { rung }
      })
    }) {}
    const end = everywhere(() => open(Node.simulation(Field, { input: [Pad] })), [press("Add"), ...Array(6).fill(quiet), press("Add"), ...Array(6).fill(quiet)])
    expect(end.tree.root.cells[0]).toBeGreaterThan(4)
  })

  const refused = (each: (outer: Node.State<number>, spawn: Effect.Effect<unknown>) => Effect.Effect<unknown>) => {
    class Field extends Node.Service<Field>()("Field", {
      make: Effect.fnUntraced(function*() {
        const count = yield* Node.state(0), others = yield* Node.group("Others", Counter)
        const all = yield* Node.group("All", Counter, () => Effect.asVoid(each(count, others.spawn())))
        yield* Node.connect(Player.anyone.pressed(Pad.Add), () => all.spawn())
      })
    }) {}
    return () => {
      const game = open(Node.simulation(Field, { input: [Pad] }))
      return run(game, game.start(present(["0"]), 1), press("Add"))
    }
  }
  it("cannot change what is outside of it, which would happen again in a rollback", () => {
    expect(refused(count => count.update(n => n + 1))).toThrow("only connect")
    expect(refused((_, spawn) => spawn)).toThrow("only connect")
  })
  it("leaves counting to whoever spawns, and a load counts nothing again", () => {
    class Field extends Node.Service<Field>()("Field", {
      make: Effect.fnUntraced(function*() {
        const count = yield* Node.state(0), all = yield* Node.group("All", Counter)
        yield* Node.connect(Player.anyone.pressed(Pad.Add), () => Effect.andThen(all.spawn(), count.update(n => n + 1)))
      })
    }) {}
    const end = everywhere(() => open(Node.simulation(Field, { input: [Pad] })), [press("Add"), quiet, press("Add"), quiet])
    expect(end.tree.root.cells[0]).toBe(2)
  })
  it("cannot read what is outside of it, which would have another answer in a rollback", () => {
    expect(refused(count => count.get)).toThrow("only connect")
  })
})

describe("a service that a node provides", () => {
  class Ground extends Context.Service<Ground, { readonly grip: number }>()("Ground") {}
  class Wheel extends Node.Service<Wheel>()("Wheel", {
    make: Effect.fnUntraced(function*() {
      const { grip } = yield* Ground, turns = yield* Node.state(0)
      yield* Node.process(turns.update(n => n + grip))
      return { turns: turns.get }
    })
  }) {}
  class Kart extends Node.Service<Kart>()("Kart", {
    make: Effect.fnUntraced(function*() {
      const honked = yield* Node.signal<number>(), wheel = yield* Wheel.add("Wheel")
      // A handler finds it too.
      yield* Node.after("2 millis", Effect.flatMap(Ground, ({ grip }) => honked.emit(grip)))
      return { honked, turns: wheel.turns }
    })
  }) {}
  class Track extends Node.Service<Track>()("Track", {
    make: Effect.fnUntraced(function*() {
      const karts = yield* Node.group("Karts", Kart, kart => Effect.gen(function*() {
        const { grip } = yield* Ground
        yield* Node.connect(kart.honked, by => heard.update(n => n + 100 * by + grip))
      }))
      const heard = yield* Node.state(0)
      yield* Node.connect(Player.anyone.pressed(Pad.Add), () => karts.spawn())
      yield* Node.connect(Player.anyone.pressed(Pad.End), () => karts.free())
      return { heard: heard.get, turns: Effect.flatMap(karts.all, all => Effect.forEach(all, kart => kart.turns)) }
    })
  }) {}
  class Park extends Node.Service<Park>()("Park", {
    make: Effect.fnUntraced(function*() {
      const ice = yield* Effect.provideService(Track.add("Ice"), Ground, { grip: 1 })
      return { ice, road: yield* Track.add("Road") }
    })
  }) {}
  const game = Node.simulation(Park, { input: [Pad] })
  const make = () => open(game, Context.make(Ground, { grip: 10 }))

  it("is that of the nodes below, also of those that join later, and of no other node", () => {
    const program = make(), state = run(program, program.start(present(["0"]), 1), press("Add"), quiet, press("Add"), quiet, quiet)
    const read = <A>(what: (park: Effect.Success<ReturnType<typeof Park.make>>) => Effect.Effect<A>) => state.game.read(what as never) as A
    expect(read(park => park.ice.turns)).toEqual([4, 2])
    expect(read(park => park.road.turns)).toEqual([40, 20])
    expect(read(park => park.ice.heard)).toBe(202)
    expect(read(park => park.road.heard)).toBe(2020)
  })

  it("is there again when a rollback or a checkpoint makes the nodes again", () => {
    everywhere(make, [press("Add"), quiet, press("Add"), quiet, press("End"), press("Add"), quiet, quiet])
  })
})

describe("a child that ended", () => {
  it("still offers what it was, and the same after a checkpoint", () => {
    class Inner extends Node.Service<Inner>()("Inner", {
      make: Effect.fnUntraced(function*() {
        const part = yield* Counter.add("Part"), all = yield* Node.group("All", Counter)
        yield* all.spawn()
        return { free: yield* Effect.map(Node.self, () => Node.free), count: part.count, add: part.add, all: all.all }
      })
    }) {}
    class Field extends Node.Service<Field>()("Field", {
      make: Effect.fnUntraced(function*() {
        const turret = yield* Turret.add("Turret"), log = yield* Node.state<readonly (readonly number[])[]>([])
        yield* Node.connect(Player.anyone.pressed(Pad.End), () => turret.end)
        yield* Node.connect(Player.anyone.pressed(Pad.Add), () => turret.inner.add)
        yield* Node.process(Effect.gen(function*() {
          const now = [yield* turret.inner.count, (yield* turret.inner.all).length]
          yield* log.update(all => [...all, now])
        }))
      })
    }) {}
    class Turret extends Node.Service<Turret>()("Turret", {
      make: Effect.fnUntraced(function*() {
        const inner = yield* Inner.add("Inner"), over = yield* Node.signal()
        yield* Node.connect(over, () => Node.free)
        return { inner, end: over.emit() }
      })
    }) {}
    const inputs = [quiet, quiet, press("End"), quiet, press("Add"), quiet, quiet]
    const end = everywhere(() => open(Node.simulation(Field, { input: [Pad] })), inputs)
    expect(end.tree.root.cells[0]).toEqual([[0, 1], [1, 1], [2, 0], [2, 0], [102, 0], [102, 0], [102, 0]])
  })
})

describe("a member that does not get through its `make`", () => {
  const game = (Member: any) => {
    class Field extends Node.Service<Field>()("Field", {
      make: Effect.fnUntraced(function*() {
        const all = yield* Node.group("All", Member as typeof Counter), log = yield* Node.state<readonly number[]>([])
        yield* Node.connect(Player.anyone.pressed(Pad.Add), () => Effect.gen(function*() {
          const spawned = yield* Effect.exit(all.spawn())
          yield* log.update(had => [...had, Number(spawned._tag === "Success")])
        }))
        yield* Node.process(Effect.flatMap(all.all, all => log.update(had => [...had, 10 + all.length])))
      })
    }) {}
    return () => open(Node.simulation(Field, { input: [Pad] }))
  }
  const inputs = [quiet, press("Add"), quiet, press("Add"), quiet]
  it("can end itself there, and is gone when the tick is over", () => {
    class Brief extends Node.Service<Brief>()("Brief", {
      make: Effect.gen(function*() {
        yield* Node.state(1)
        yield* Node.free
      })
    }) {}
    const { tree: { root } } = everywhere(game(Brief), inputs)
    expect(root.cells[0]).toEqual([10, 1, 10, 10, 1, 10, 10])
    expect(root.children[0].children).toEqual([])
  })
  it("leaves nothing behind when whoever spawns it catches why it failed", () => {
    let waited = 0
    class Broken extends Node.Service<Broken>()("Broken", {
      make: Effect.gen(function*() {
        const all = yield* Node.group("Inner", Counter)
        yield* all.spawn()
        yield* Known.reveal(Effect.sync(() => ++waited))
        return yield* Effect.die(new Error("It is broken"))
      })
    }) {}
    const { tree: { root } } = everywhere(game(Broken), inputs)
    expect(root.cells[0]).toEqual([10, 0, 10, 10, 0, 10, 10])
    expect(root.children[0].children).toEqual([])
    expect(waited).toBe(0)
  })
  it("says nothing of a mode that nobody could enter, when the next node is there", () => {
    class Field extends Node.Service<Field>()("Field", {
      make: Effect.fnUntraced(function*() {
        const all = yield* Node.group("All", Counter), heard = yield* Node.state<readonly string[]>([])
        const mode = yield* Mode.make<{ Shut: void; Broken: void }>()("Door", "Shut", () => ({ Shut: Effect.void, Broken: Effect.die(new Error("It is broken")) }))
        yield* Node.connect(mode.changed, ({ to }) => heard.update(had => [...had, to]))
        yield* Node.connect(Player.anyone.pressed(Pad.Add), () => Effect.gen(function*() {
          yield* Effect.exit(mode.go("Broken"))
          yield* all.spawn()
        }))
      })
    }) {}
    const { tree: { root } } = everywhere(() => open(Node.simulation(Field, { input: [Pad] })), [quiet, press("Add"), quiet])
    expect(root.children[0].children).toHaveLength(1)
    expect(root.cells[0]).toEqual([])
  })
})

describe("a node that joins during a tick", () => {
  const born = (spawn: (all: Node.Group<{}, typeof Counter.Service>) => Effect.Effect<void, never, any>) => {
    class Field extends Node.Service<Field>()("Field", {
      make: Effect.fnUntraced(function*() {
        const all = yield* Node.group("All", Counter)
        yield* spawn(all) as Effect.Effect<void>
        return { count: Effect.flatMap(all.all, ([it]) => it?.count ?? Effect.succeed(-1)) }
      })
    }) {}
    const game = open(Node.simulation(Field, { input: [Pad] }))
    let state = game.start(present(["0"]), 1)
    return [press("Add"), quiet, quiet].map(input => {
      state = game.tick(state, input)
      return (state.game as unknown as Node.View<typeof Field.Service>).read(field => field.count)
    })
  }
  it("processes from the next tick on, whoever adds it", () => {
    const once = (all: Node.Group<{}, unknown>) => Effect.flatMap(Node.tick, tick => tick === 1 ? all.spawn() : Effect.void)
    expect({
      joined: born(all => Node.connect(Player.joined, () => all.spawn())),
      press: born(all => Node.connect(Player.anyone.pressed(Pad.Add), () => all.spawn())),
      timer: born(all => Effect.asVoid(Node.after("1 millis", all.spawn()))),
      process: born(all => Node.process(once(all)))
    }).toEqual({ joined: [0, 1, 2], press: [0, 1, 2], timer: [0, 1, 2], process: [0, 1, 2] })
  })
  it("has a timer wait as long, whoever starts it", () => {
    const fired = (start: (go: Effect.Effect<void>) => Effect.Effect<void, never, any>) => {
      class Field extends Node.Service<Field>()("Field", {
        make: Effect.fnUntraced(function*() {
          const at = yield* Node.state(0)
          const timer = yield* Node.timer("50 millis", Effect.flatMap(Node.tick, at.set))
          yield* start(timer.start()) as Effect.Effect<void>
        })
      }) {}
      const game = open(Node.simulation(Field, { input: [Pad] }))
      return JSON.parse(save(game, run(game, game.start(present(["0"]), 1), press("Add"), quiet, quiet, quiet, quiet))).tree.root.cells[0]
    }
    expect({
      press: fired(go => Node.connect(Player.anyone.pressed(Pad.Add), () => go)),
      // A timer that comes before the other one in the walk.
      process: fired(go => Node.process(Effect.flatMap(Node.tick, tick => tick === 1 ? go : Effect.void)))
    }).toEqual({ press: 4, process: 4 })
  })
})

describe("physics", () => {
  it.effect("goes on from a checkpoint after the last body left", () => Effect.gen(function*() {
    const services = yield* Effect.context<never>()
    class Ball extends Node.Service<Ball>()("Ball", {
      make: () => Effect.asVoid(Body2D.make(Body.dynamic({ shape: Shape.circle(0.5) }), { x: 0, y: 0 }))
    }) {}
    class Field extends Node.Service<Field>()("Field", {
      make: Effect.fnUntraced(function*() {
        const balls = yield* Node.group("Balls", Ball)
        yield* Node.connect(Player.anyone.pressed(Pad.Add), () => balls.spawn())
        yield* Node.connect(Player.anyone.pressed(Pad.End), () => balls.free())
      })
    }) {}
    everywhere(() => open(Node.simulation(Field, { input: [Pad] }), services),
      [press("Add"), press("Add"), quiet, press("End"), quiet, quiet, press("Add"), quiet, quiet])
  }).pipe(Effect.provide(Jolt2D.layer)))
})
