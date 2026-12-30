/** Which node is nearest: the answer for the last tick, whoever moves first and whatever a machine ran in between. */
import { Context, Effect, Exit, Option, Random } from "effect"
import { describe, expect, it } from "@effect/vitest"
import { Input, Mode, Node, Node2D, Node3D, Player, Session } from "arcadekit"
import { Browser } from "arcadekit/browser"
import { Vec2 } from "arcadekit/math"
import { Body, Body2D, Shape } from "arcadekit/physics/2d"
import { Spatial2D, Spatial3D } from "arcadekit/spatial"
import { Story } from "arcadekit/testing"
import { Jolt2D } from "@arcadekit/jolt/2d"
import type { Game as AnyGame } from "../src/internal/kernel/game.js"
import { program } from "../src/internal/kernel/program.js"
import type { State } from "../src/internal/kernel/records.js"
import { does, everywhere, quiet, through, ticks } from "./everywhere.ts"

const Pad = Input.actions("Pad", { Go: Input.button(), End: Input.button() })
const open = (game: AnyGame<any>, services: Context.Context<never> = Context.empty()) => program(game, { services })
const read = <Root, A>(state: State, _root: { readonly Service: Root }, what: (root: Root) => Effect.Effect<A, never, Node.Current>) =>
  (state.game as unknown as Node.View<Root>).read(what)

/** What an answer says, as data. */
const told = Option.match({
  onNone: () => null,
  onSome: ({ part, pose, distance }: Spatial2D.Near<{ readonly name: string }>) => ({ name: part.name, x: pose.x, distance })
})

class Mark extends Node.Service<Mark>()("Mark", {
  make: Effect.fnUntraced(function*({ name, x, y = 0, radius = 0 }: {
    readonly name: string; readonly x: number; readonly y?: number; readonly radius?: number
  }) {
    const place = yield* Node2D.place({ x, y })
    yield* Spatial2D.member({ radius })
    return { name, step: place.update(now => ({ ...now, x: now.x + 1 })), self: yield* Node.self }
  })
}) {}
const nearest = Effect.map(Spatial2D.nearest(Mark), told)

describe("the nearest member", () => {
  it("is measured to its edge, and of two at one distance it is the one that joined first", () => {
    class Root extends Node.Service<Root>()("Root", {
      make: Effect.gen(function*() {
        yield* Mark.add("far", { name: "far", x: 50 })
        yield* Mark.add("wide", { name: "wide", x: 30, radius: 25 })
        yield* Mark.add("left", { name: "left", x: -5 })
        // A corner of its box is nearer than 5. Its edge is not.
        yield* Mark.add("round", { name: "round", x: 8, y: 8, radius: 6 })
        return { ask: (options?: { readonly within: number }) => Effect.map(Spatial2D.nearest(Mark, options), told) }
      })
    }) {}
    const state = open(Node.simulation(Root)).start([])
    expect(read(state, Root, root => root.ask())).toEqual({ name: "wide", x: 30, distance: 5 })
    expect(read(state, Root, root => root.ask({ within: 5 }))).toEqual({ name: "wide", x: 30, distance: 5 })
    expect(read(state, Root, root => root.ask({ within: 4.99 }))).toBeNull()
  })

  it("stands where it was after the last tick, whoever moves first", () => {
    class Eye extends Node.Service<Eye>()("Eye", {
      make: Effect.gen(function*() {
        const seen = yield* Node.state<unknown>(null)
        yield* Node.process(Effect.flatMap(nearest, seen.set))
        return { seen: seen.get }
      })
    }) {}
    class Walker extends Node.Service<Walker>()("Walker", {
      make: Effect.gen(function*() {
        // The mark stands still on somebody who walks.
        const place = yield* Node2D.place({ x: 10, y: 0 })
        yield* Mark.add("Mark", { name: "mark", x: 5 })
        yield* Node.process(place.update(now => ({ ...now, x: now.x + 1 })))
      })
    }) {}
    class First extends Node.Service<First>()("First", {
      make: Effect.gen(function*() { const { seen } = yield* Eye.add("Eye"); yield* Walker.add("Walker"); return { seen } })
    }) {}
    class Last extends Node.Service<Last>()("Last", {
      make: Effect.gen(function*() { yield* Walker.add("Walker"); const { seen } = yield* Eye.add("Eye"); return { seen } })
    }) {}
    const expected = [15, 16, 17].map(x => ({ name: "mark", x, distance: x }))
    expect(through(Node.simulation(First), First, quiet(3), root => root.seen)).toEqual(expected)
    expect(through(Node.simulation(Last), Last, quiet(3), root => root.seen)).toEqual(expected)
  })

  it("is found from the tick after it joined until it ends, and then the next one is", () => {
    class Root extends Node.Service<Root>()("Root", {
      make: Effect.gen(function*() {
        const marks = yield* Node.group("Marks", Mark), seen = yield* Node.state<string | null>(null)
        const ask = Effect.flatMap(nearest, found => seen.set(found?.name ?? null))
        yield* Mode.make<{ On: void }>()("Start", "On", () => ({ On: Mode.enter(marks.spawn({ name: "old", x: 10 })) }))
        yield* Node.connect(Player.anyone.pressed(Pad.Go), () => Effect.andThen(marks.spawn({ name: "new", x: 1 }), ask))
        yield* Node.connect(Player.anyone.pressed(Pad.End), () => Effect.gen(function*() {
          const found = (yield* nearest)?.name
          yield* marks.free(({ name }) => name === found)
          yield* ask
        }))
        return { seen: seen.get, ask: Effect.map(nearest, found => found?.name) }
      })
    }) {}
    const Game = Node.simulation(Root, { input: [Pad], players: 1 })
    const script = [does(Pad.Go), does(Pad.End), does(Pad.End), ...quiet(1)]
    expect(through(Game, Root, script, root => root.seen)).toEqual(["old", "old", null, null])
    expect(through(Game, Root, script, root => root.ask)).toEqual(["new", "old", undefined, undefined])
    everywhere(Game, script)
  })

  it("is still there in another history that did not end it", () => {
    class Root extends Node.Service<Root>()("Root", {
      make: Effect.gen(function*() {
        const marks = yield* Node.group("Marks", Mark), seen = yield* Node.state<string | null>(null)
        yield* marks.spawn({ name: "near", x: 1 })
        yield* marks.spawn({ name: "far", x: 10 })
        yield* Node.connect(Player.anyone.pressed(Pad.End), () => marks.free(({ name }) => name === "near"))
        yield* Node.process(Effect.flatMap(nearest, found => seen.set(found?.name ?? null)))
        return { seen: seen.get }
      })
    }) {}
    const game = open(Node.simulation(Root, { input: [Pad], players: 1 })), from = game.start(does().players)
    // Both go on from one commit, and the first one asks after the end.
    expect(read(game.tick(from, does(Pad.End)), Root, root => root.seen)).toBe("far")
    expect(read(game.tick(from, does()), Root, root => root.seen)).toBe("near")
  })

  it("is not the node that asks, nor what carries it", () => {
    class Tank extends Node.Service<Tank>()("Tank", {
      make: Effect.fnUntraced(function*({ x }: { readonly x: number }) {
        yield* Node2D.place({ x, y: 0 })
        yield* Spatial2D.member({ radius: 3 })
        const gun = yield* Gun.add("Gun")
        return { gun: gun.seen }
      })
    }) {}
    const others: Effect.Effect<number | undefined, never, Node.Current> =
      Effect.map(Spatial2D.nearest(Tank), found => Option.getOrUndefined(found)?.pose.x)
    class Gun extends Node.Service<Gun>()("Gun", {
      make: Effect.gen(function*() {
        yield* Node2D.place({ x: 2, y: 0 })
        const seen = yield* Node.state<number | null>(null)
        yield* Node.process(Effect.flatMap(others, x => seen.set(x ?? null)))
        return { seen: seen.get }
      })
    }) {}
    class Root extends Node.Service<Root>()("Root", {
      make: Effect.gen(function*() {
        const a = yield* Tank.add("A", { x: 0 }), b = yield* Tank.add("B", { x: 20 })
        yield* Tank.add("C", { x: 90 })
        return { guns: Effect.all([a.gun, b.gun]) }
      })
    }) {}
    expect(through(Node.simulation(Root), Root, quiet(1), root => root.guns)).toEqual([[20, 0]])
  })

  it("is one only while its mode is on", () => {
    class Ghost extends Node.Service<Ghost>()("Ghost", {
      make: Effect.gen(function*() {
        yield* Node2D.place({ x: 7, y: 0 })
        const look = yield* Mode.make<{ Seen: void; Hidden: void }>()("Look", "Hidden", look => ({
          Seen: Effect.andThen(Spatial2D.member(), Node.connect(Player.anyone.pressed(Pad.End), () => look.go("Hidden"))),
          Hidden: Node.connect(Player.anyone.pressed(Pad.Go), () => look.go("Seen"))
        }))
        return { look: look.now, self: yield* Node.self }
      })
    }) {}
    class Root extends Node.Service<Root>()("Root", {
      make: Effect.gen(function*() {
        const ghost = yield* Ghost.add("Ghost")
        return {
          seen: Effect.map(Spatial2D.nearest(Ghost), Option.match({
            onNone: () => false, onSome: ({ node, pose }) => node.node === ghost.self.node && pose.x === 7
          }))
        }
      })
    }) {}
    const Game = Node.simulation(Root, { input: [Pad], players: 1 }), script = [...quiet(1), does(Pad.Go), ...quiet(1), does(Pad.End), ...quiet(1)]
    expect(through(Game, Root, script, root => root.seen)).toEqual([false, true, true, false, false])
    everywhere(Game, script)
  })

  it.effect("can be a body, and stands where the solver put it", () => Effect.gen(function*() {
    const services = yield* Effect.context<never>()
    class Ball extends Node.Service<Ball>()("Ball", {
      make: Effect.gen(function*() {
        const body = yield* Body2D.make(Body.dynamic({ shape: Shape.circle(1) }), { x: 0, y: -10 })
        yield* Spatial2D.member({ radius: 1 })
        return { pose: body.pose.get }
      })
    }) {}
    class Root extends Node.Service<Root>()("Root", {
      make: Effect.gen(function*() {
        yield* Body2D.setup({ gravity: Vec2.make(0, -10) })
        const ball = yield* Ball.add("Ball")
        return { both: Effect.all([ball.pose, Effect.map(Spatial2D.nearest(Ball), found => Option.getOrThrow(found))]) }
      })
    }) {}
    const game = open(Node.simulation(Root), services)
    let state = game.start([])
    for (let i = 0; i < 5; i++) state = game.tick(state, { players: [], frames: {} })
    const [pose, found] = read(state, Root, root => root.both)
    expect(pose.y).toBeLessThan(-10)
    expect(found.pose).toEqual(pose)
    expect(found.distance).toBeCloseTo(-pose.y - 1, 9)
  }).pipe(Effect.provide(Jolt2D.layer)))

  it("is looked for in space as well", () => {
    class Star extends Node.Service<Star>()("Star", {
      make: Effect.fnUntraced(function*({ z, radius }: { readonly z: number; readonly radius: number }) {
        yield* Node3D.place({ x: 0, y: 0, z })
        yield* Spatial3D.member({ radius })
        return { z }
      })
    }) {}
    class Root extends Node.Service<Root>()("Root", {
      make: Effect.gen(function*() {
        yield* Star.add("Near", { z: -6, radius: 0 })
        yield* Star.add("Large", { z: 9, radius: 4 })
        return { ask: Effect.map(Spatial3D.nearest(Star, { within: 5 }), found => Option.map(found, ({ part, pose, distance }) => [part.z, pose.z, distance])) }
      })
    }) {}
    expect(read(open(Node.simulation(Root)).start([]), Root, root => root.ask)).toEqual(Option.some([9, 9, 5]))
  })
})

describe("a node that is active near somebody", () => {
  /** Two of them come from both sides, and the first one leaves again. */
  class Hero extends Node.Service<Hero>()("Hero", {
    make: Effect.fnUntraced(function*({ x, action }: { readonly x: number; readonly action: typeof Pad.Go | typeof Pad.End }) {
      const place = yield* Node2D.place({ x, y: 0 })
      yield* Spatial2D.member({ radius: 10 })
      yield* Node.connect(Player.anyone.pressed(action), () => place.update(now => ({ ...now, x: now.x - Math.sign(x) * 40 })))
    })
  }) {}
  class Slime extends Node.Service<Slime>()("Slime", {
    make: Effect.gen(function*() {
      const place = yield* Node2D.place({ x: 0, y: 0 }), beats = yield* Node.state(0), heard = yield* Node.state(0)
      const pace = yield* Node.active(Spatial2D.within(Hero, 100))
      yield* Node.process(Effect.flatMap(Node.delta, dt => place.update(now => ({ ...now, y: now.y + 60 * dt }))))
      yield* Node.every(ticks(2), beats.update(n => n + 1))
      yield* Node.connect(Player.anyone.pressed(Pad.End), () => heard.update(n => n + 1))
      return { now: Effect.all([pace, Effect.map(place.get, ({ y }) => Math.round(y)), beats.get, heard.get]) }
    })
  }) {}
  class Root extends Node.Service<Root>()("Root", {
    make: Effect.gen(function*() {
      yield* Hero.add("Left", { x: -145, action: Pad.Go })
      yield* Hero.add("Right", { x: 145, action: Pad.End })
      return yield* Slime.add("Slime")
    })
  }) {}
  const Game = Node.simulation(Root, { input: [Pad], players: 1 })
  // Left comes near and passes by, and then right does so.
  const go = does(Pad.Go), end = does(Pad.End)
  const script = [...quiet(2), go, ...quiet(3), go, go, go, go, go, go, ...quiet(3), end, ...quiet(3)]

  it("rests while nobody is, hears its player all the same, and goes on from where it stopped", () => {
    expect(through(Game, Root, script, root => root.now)).toEqual([
      [0, 0, 0, 0], [0, 0, 0, 0],
      // Its edge is 95 away after this tick, so the next one is the first that goes on.
      [0, 0, 0, 0], [1, 1, 0, 0], [1, 2, 1, 0], [1, 3, 1, 0],
      [1, 4, 2, 0], [1, 5, 2, 0], [1, 6, 3, 0], [1, 7, 3, 0], [1, 8, 4, 0], [1, 9, 4, 0],
      // It has gone past, to 125 away. Then the other one comes.
      [0, 9, 4, 0], [0, 9, 4, 0], [0, 9, 4, 0],
      [0, 9, 4, 1], [1, 10, 5, 1], [1, 11, 5, 1], [1, 12, 6, 1]
    ])
  })

  it("comes out the same after a rollback and from a checkpoint", () => everywhere(Game, script))

  it("gets one answer at the very edge, however many ask", () => {
    class Post extends Node.Service<Post>()("Post", {
      make: Effect.fnUntraced(function*({ x }: { readonly x: number }) {
        yield* Node2D.place({ x, y: 0 })
        yield* Spatial2D.member({ radius: 0.1 })
      })
    }) {}
    class Asker extends Node.Service<Asker>()("Asker", {
      make: Effect.gen(function*() {
        yield* Node2D.place({ x: -2.1, y: 0 })
        return { pace: yield* Node.active(Spatial2D.within(Post, 2.3)) }
      })
    }) {}
    class Edge extends Node.Service<Edge>()("Edge", {
      make: Effect.gen(function*() {
        yield* Post.add("Near", { x: 0.3 })
        yield* Post.add("Far", { x: 50 })
        const askers = yield* Effect.forEach(Array.from({ length: 150 }, (_, i) => `Asker ${i}`), name => Asker.add(name))
        return { paces: Effect.all(askers.map(({ pace }) => pace)) }
      })
    }) {}
    const Crowd = Node.simulation(Edge, { players: 1 })
    for (const paces of through(Crowd, Edge, quiet(3), root => root.paces)) expect(new Set(paces).size).toBe(1)
    everywhere(Crowd, quiet(4))
  })

  it("is one of a thousand, of which each finds its own answer", () => {
    class Post extends Node.Service<Post>()("Post", {
      make: Effect.fnUntraced(function*({ x, y }: { readonly x: number; readonly y: number }) {
        yield* Node3D.place({ x, y, z: 0 })
        yield* Spatial3D.member({ radius: 3 })
        const pace = yield* Node.active(near)
        return { now: Effect.map(pace, pace => ({ x, y, pace })) }
      })
    }) {}
    const near: Effect.Effect<boolean, never, Node.Current> = Spatial3D.within(Post, 12)
    class Fence extends Node.Service<Fence>()("Fence", {
      make: Effect.gen(function*() {
        const posts = yield* Node.group("Posts", Post)
        yield* Mode.make<{ On: void }>()("Start", "On", () => ({
          On: Mode.enter(Effect.forEach(Array.from({ length: 300 }), () => Effect.gen(function*() {
            yield* posts.spawn({ x: yield* Random.nextIntBetween(0, 400), y: yield* Random.nextIntBetween(0, 400) })
          }), { discard: true }))
        }))
        return { all: Effect.flatMap(posts.all, all => Effect.all(all.map(it => it.now))) }
      })
    }) {}
    const [, , all = []] = through(Node.simulation(Fence, { players: 1 }), Fence, quiet(3), root => root.all)
    const expected = all.map((it, i) => all.some((other, j) => i !== j && Vec2.distance(it, other) - 3 <= 12) ? 1 : 0)
    expect(all.map(it => it.pace)).toEqual(expected)
    expect(new Set(expected).size).toBe(2)
  })
})

describe("a crowd", () => {
  const Side = 40
  /** Moves by chance, after it wrote down what it saw and from where. Its places are whole, so that many are as near as others. */
  class Boid extends Node.Service<Boid>()("Boid", {
    make: Effect.fnUntraced(function*({ x, y, radius }: { readonly x: number; readonly y: number; readonly radius: number }) {
      const place = yield* Node2D.place({ x, y }), self = yield* Node.self
      const seen = yield* Node.state<{ readonly x: number; readonly y: number; readonly node: number; readonly distance: number } | null>(null)
      yield* Spatial2D.member({ radius })
      yield* Node.process(Effect.gen(function*() {
        const { x, y } = yield* place.get
        yield* seen.set({ x, y, ...yield* look })
        yield* place.set({ x: x + (yield* Random.nextIntBetween(-1, 1)), y: y + (yield* Random.nextIntBetween(-1, 1)), angle: 0 })
      }))
      return { now: Effect.map(Effect.all([place.get, seen.get]), ([{ x, y }, seen]) => ({ id: self.node, x, y, radius, seen })) }
    })
  }) {}
  const look: Effect.Effect<{ readonly node: number; readonly distance: number }, never, Node.Current> =
    Effect.map(Spatial2D.nearest(Boid, { within: 6 }), Option.match({
      onNone: () => ({ node: -1, distance: -1 }), onSome: ({ node: { node }, distance }) => ({ node, distance })
    }))
  class Flock extends Node.Service<Flock>()("Flock", {
    make: Effect.gen(function*() {
      const boids = yield* Node.group("Boids", Boid)
      const some = (count: number) => Effect.forEach(Array.from({ length: count }), () => Effect.gen(function*() {
        const whole = (to: number) => Random.nextIntBetween(0, to)
        yield* boids.spawn({ x: yield* whole(Side), y: yield* whole(Side), radius: yield* whole(3) })
      }), { discard: true })
      yield* Mode.make<{ On: void }>()("Start", "On", () => ({ On: Mode.enter(some(260)) }))
      yield* Node.connect(Player.anyone.pressed(Pad.Go), () => some(20))
      yield* Node.connect(Player.anyone.pressed(Pad.End), () => boids.free(({ x }) => x % 7 === 0))
      return { all: Effect.flatMap(boids.all, all => Effect.all(all.map(it => it.now))) }
    })
  }) {}
  const Game = Node.simulation(Flock, { input: [Pad], players: 1 })
  const script = [...quiet(2), does(Pad.Go), does(Pad.End), ...quiet(1), does(Pad.Go, Pad.End), ...quiet(1)]

  it("gets the same answers as from reading the last tick", () => {
    const ticks = through(Game, Flock, script, root => root.all)
    let found = 0
    for (const [i, now] of ticks.entries()) {
      const before = ticks[i - 1]
      if (!before) continue
      const left = new Set(now.map(it => it.id)), there = before.filter(it => left.has(it.id))
      for (const { id, seen } of now) {
        if (!seen) continue // It has its first turn in the next tick.
        const [best] = there.filter(it => it.id !== id)
          .map(it => ({ node: it.id, distance: Math.max(0, Vec2.distance(it, seen) - it.radius) }))
          .filter(it => it.distance <= 6).sort((a, b) => a.distance - b.distance || a.node - b.node)
        expect({ node: seen.node, distance: seen.distance }).toEqual(best ?? { node: -1, distance: -1 })
        if (best) found++
      }
    }
    expect(found).toBeGreaterThan(1000)
  })

  it("gets them after a rollback and from a checkpoint", () => everywhere(Game, script))
})

describe("what is refused", () => {
  const fails = (make: Effect.Effect<unknown, never, any>, ask = true) => Effect.gen(function*() {
    class Lost extends Node.Service<Lost>()("Lost", { make: Effect.asVoid(make) as Effect.Effect<void> }) {}
    class Root extends Node.Service<Root>()("Root", {
      make: Effect.andThen(Lost.add("Lost"), ask ? Node.process(Spatial2D.nearest(Lost)) : Effect.void)
    }) {}
    const exit = yield* Effect.exit(Effect.flatMap(Session.run(Node.simulation(Root)), session => session.tick()))
    return Exit.isFailure(exit) ? String(exit.cause) : "nothing failed"
  }).pipe(Effect.scoped)

  it.effect("a member without a place, or at no place", () => Effect.gen(function*() {
    expect(yield* fails(Spatial2D.member())).toMatch(/Root\/Lost is a member of Spatial2D without a place/)
    expect(yield* fails(Effect.andThen(Node3D.place({ x: 0, y: 0, z: 0 }), Spatial2D.member()))).toMatch(/without a place. Give it Node2D.place/)
    expect(yield* fails(Effect.andThen(Node2D.place({ x: NaN, y: 0 }), Spatial2D.member()))).toMatch(/Root\/Lost is at NaN, NaN, which is no place/)
  }))

  it.effect("a second membership, and a radius or a distance that is none", () => Effect.gen(function*() {
    expect(yield* fails(Effect.andThen(Spatial2D.member(), Spatial2D.member()))).toMatch(/a member of Spatial2D already/)
    expect(yield* fails(Spatial2D.member({ radius: -1 }))).toMatch(/nonnegative finite radius/)
    expect(yield* fails(Node.process(Spatial2D.nearest(Mark, { within: NaN })), false)).toMatch(/nonnegative distance/)
    expect(() => Spatial2D.within(Mark, -1)).toThrow(/nonnegative distance/)
  }))

  it.effect("a question in `make`, and one on a page", () => Effect.gen(function*() {
    expect(yield* fails(Spatial2D.nearest(Mark), false)).toMatch(/cannot look at the rest of the game/)
    expect(yield* fails(Spatial2D.within(Mark, 5), false)).toMatch(/cannot look at the rest of the game/)
    class Page extends Node.Service<Page>()("Page", { make: Spatial2D.member() }) {}
    const page = yield* Effect.exit(Effect.scoped(Story.run(Browser.node(Page, h => h.div()))))
    expect(Exit.isFailure(page) && String(page.cause)).toMatch(/Spatial2D.member is for a game/)
    class Far extends Node.Service<Far>()("Far", { make: Effect.asVoid(Node.active(Spatial2D.within(Mark, 5))) }) {}
    const far = yield* Effect.exit(Effect.scoped(Effect.flatMap(Story.run(Browser.node(Far, h => h.div())), story => story.tick())))
    expect(Exit.isFailure(far) && String(far.cause)).toMatch(/Spatial2D.within is for a game/)
  }))
})
