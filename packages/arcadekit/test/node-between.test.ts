/**
 * What `Node.between` blends: a value of a node of the game, what a session says, and the state of the page, between what it was at the last tick
 * and what it is at this one. A frame at the start of a tick has to show what the frame at the end of the tick before it did, whatever the
 * session did in between, or the picture jumps.
 */
import { Effect, Option, Schema, type Scope } from "effect"
import { describe, expect, it } from "vitest"
import { Input, Node, Node2D, Player, Seat, Session } from "arcadekit"
import { Animation } from "arcadekit/animation"
import { Browser, Canvas } from "arcadekit/browser"
import { Component, Field, Prefab, World } from "arcadekit/ecs"
import { Quat, Scalar, Vec3 } from "arcadekit/math"
import { Story } from "arcadekit/testing"
import { inRoom, pressing, type Room } from "./page-room.ts"
import { many } from "./hosting.ts"

const Pad = Input.actions("Street", { Go: Input.button(), Do: Input.button() })
const PadKeys = Input.bind(Pad, { Go: [], Do: [] })
const step = 10
const size = [10, 10] as const

/** Walks on while it goes. A press of its player starts it, and the next press stops it. */
class Walker extends Node.Service<Walker>()("Walker", {
  make: Effect.fnUntraced(function*({ player }: { readonly player: Player.Id }) {
    const x = yield* Node.state(0), going = yield* Node.state(false)
    yield* Node.connect(Player.of(player).pressed(Pad.Go), () => going.update(going => !going))
    yield* Node.process(Effect.gen(function*() {
      if (yield* going.get) yield* x.update(x => x + step)
    }))
    return { x: x.get }
  })
}) {}
/** Two walkers, and how often they had their turn. The page plays `mine`. */
class Duel extends Node.Service<Duel>()("Duel", {
  make: Effect.fnUntraced(function*() {
    const mine = yield* Walker.add("Mine", { player: Player.Id.make("0") })
    const theirs = yield* Walker.add("Theirs", { player: Player.Id.make("1") })
    const tick = yield* Node.state(0)
    yield* Node.process(tick.update(n => n + 1))
    return { mine: mine.x, theirs: theirs.x, tick: tick.get }
  })
}) {}
const DuelGame = Node.simulation(Duel, {
  input: [Pad],
  shows: { model: Schema.Struct({ mine: Schema.Finite, theirs: Schema.Finite }), read: ({ mine, theirs }) => Effect.all({ mine, theirs }) }
})
const online = many(DuelGame, { room: "room", seats: 2 })

const open = <A>(test: Effect.Effect<A, unknown, Scope.Scope>) => Effect.runPromise(Effect.scoped(test))
/** What `ask` gives when the surface is drawn, from inside of that drawing. */
const asked = <A, R>(ask: Effect.Effect<A, never, R>, into: (value: A) => void) =>
  Canvas.paint(() => Effect.map(ask, value => (into(value), null)))
const none = Option.getOrElse(() => -1)

describe("a session of this machine", () => {
  it("is blended for a node of the page that holds it, and for one that follows it", () => open(Effect.gen(function*() {
    let seen: number[] = []
    class DuelView extends Node.Service<DuelView>()("DuelView", {
      make: (duel: Node.Observed<typeof Duel>) => asked(Node.between(duel.mine), x => seen.push(x))
    }) {}
    class Page extends Node.Service<Page>()("Page", {
      make: Effect.fnUntraced(function*() {
        const match = yield* Session.add("Duel", DuelGame)
        const shown = Node.between(Effect.map(match.model, model => Option.isSome(model) ? model.value.mine : -1))
        const predicted = Node.between(Effect.map(match.predicted(duel => duel.mine), none), Scalar.lerp)
        yield* asked(Effect.all([shown, predicted]), values => { seen = values })
        yield* Node.follow(Duel, DuelView, { in: match })
      })
    }) {}
    const view = Browser.surface(Page, { size })
    const story = yield* Story.run(view).pipe(Effect.provide(Input.layer(PadKeys)))
    yield* story.hold(0, Pad.Go, true)
    yield* story.tick(3)
    story.paint(view, { alpha: 0.25 })
    expect(seen).toEqual([22.5, 22.5, 22.5])
    story.paint(view, { alpha: 1 })
    expect(seen).toEqual([30, 30, 30])
  }).pipe(Effect.provide(Canvas.layer))))

  it("stands still while it skips a tick, and goes on from there", () => open(Effect.gen(function*() {
    class Pauser extends Node.Service<Pauser>()("Pauser", {
      make: Effect.fnUntraced(function*() {
        const frozen = yield* Node.state(false)
        yield* Node.connect(Seat.anyone.pressed(Pad.Do), () => frozen.update(frozen => !frozen))
        const match = yield* Session.add("Duel", DuelGame, { frozen: frozen.get })
        yield* asked(Node.between(Effect.map(match.predicted(duel => duel.mine), none)), at => { x = at })
      })
    }) {}
    let x: number | undefined
    const view = Browser.surface(Pauser, { size })
    const story = yield* Story.run(view).pipe(Effect.provide(Input.layer(PadKeys)))
    const drawn: (number | undefined)[] = []
    const frames = () => [0, 0.5, 1].forEach(alpha => {
      story.paint(view, { alpha })
      drawn.push(x)
    })
    yield* story.hold(0, Pad.Go, true)
    yield* story.tick(2)
    // The tick that hears the press still runs the duel, and the clock stops after it.
    yield* story.hold(0, Pad.Do, true)
    for (let i = 0; i < 3; i++) {
      yield* story.tick()
      frames()
    }
    yield* story.hold(0, Pad.Do, false)
    yield* story.tick()
    yield* story.hold(0, Pad.Do, true)
    yield* story.tick(2)
    frames()
    expect(drawn).toEqual([20, 25, 30, 30, 30, 30, 30, 30, 30, 30, 35, 40])
  }).pipe(Effect.provide(Canvas.layer))))
})

describe("a value that is not one number", () => {
  const Rocks = Schema.Array(Schema.Struct({ id: Schema.Int, x: Schema.Finite }))
  const turned = (degrees: number) => Quat.fromAxisAngle(Vec3.unitY, Scalar.radians(degrees))
  /** A belt that turns while its rocks travel along it. One that falls off its end makes room for a new one. */
  class Belt extends Node.Service<Belt>()("Belt", {
    make: Effect.fnUntraced(function*() {
      const facing = yield* Node.state(turned(330)), at = yield* Node.state(Vec3.zero)
      const rocks = yield* Node.state<typeof Rocks.Type>([{ id: 1, x: 60 }, { id: 2, x: 20 }])
      yield* Node.process(Effect.all([
        facing.update(facing => Quat.multiply(turned(20), facing)),
        at.update(at => Vec3.add(at, Vec3.make(0, 4, 8))),
        rocks.update(rocks => rocks.map(({ id, x }) => x < 80 ? { id, x: x + 20 } : { id: id + 2, x: 0 }))
      ]))
      return { facing: facing.get, at: at.get, rocks: rocks.get }
    })
  }) {}
  const BeltGame = Node.simulation(Belt, {
    shows: { model: Schema.Struct({ rocks: Rocks }), read: belt => Effect.map(belt.rocks, rocks => ({ rocks })) }
  })

  it("is blended by the function it is given, in a node of the game and in what the game shows", () => open(Effect.gen(function*() {
    const byId = (previous: typeof Rocks.Type, now: typeof Rocks.Type, alpha: number) =>
      now.map(({ id, x }) => ({ id, x: Scalar.lerp(previous.find(rock => rock.id === id)?.x ?? x, x, alpha) }))
    let facing = Quat.identity, at = Vec3.zero
    const rocks: unknown[] = []
    class BeltView extends Node.Service<BeltView>()("BeltView", {
      make: Effect.fnUntraced(function*(belt: Node.Observed<typeof Belt>) {
        yield* asked(Node.between(belt.facing, Quat.slerp), value => { facing = value })
        yield* asked(Node.between(belt.at, Vec3.lerp), value => { at = value })
        yield* asked(Node.between(belt.rocks, byId), value => rocks.push(value))
      })
    }) {}
    class Page extends Node.Service<Page>()("Page", {
      make: Effect.fnUntraced(function*() {
        const belt = yield* Session.add("Belt", BeltGame)
        const shown = Effect.map(belt.model, model => Option.isSome(model) ? model.value.rocks : [])
        yield* asked(Node.between(shown, byId), value => rocks.push(value))
        yield* Node.follow(Belt, BeltView, { in: belt })
      })
    }) {}
    const view = Browser.surface(Page, { size })
    const story = yield* Story.run(view)
    yield* story.tick(2)
    story.paint(view, { alpha: 0.25 })
    // From 350 degrees to 10 the short way round, a quarter of it done.
    const ahead = (rotation: Quat.Quat) => Quat.rotate(rotation, Vec3.unitZ)
    expect(Vec3.distance(ahead(facing), ahead(turned(355)))).toBeCloseTo(0, 12)
    expect(at).toEqual(Vec3.make(0, 5, 10))
    // The second rock is on its way, and the one that has just come is where it is.
    const drawn = [{ id: 3, x: 0 }, { id: 2, x: 45 }]
    expect(rocks).toEqual([drawn, drawn])
  }).pipe(Effect.provide(Canvas.layer))))
})

describe("a node that showed null at the last tick", () => {
  it("hands that to the function that blends, and so does what its game shows", () => open(Effect.gen(function*() {
    /** A ghost that is there in every other tick. */
    class Ghost extends Node.Service<Ghost>()("Ghost", {
      make: Effect.fnUntraced(function*() {
        const at = yield* Node.state(0)
        yield* Node.process(at.update(x => x + step))
        return { seen: Effect.map(at.get, at => at % 20 === 0 ? null : { at }) }
      })
    }) {}
    const GhostGame = Node.simulation(Ghost, {
      shows: { model: Schema.NullOr(Schema.Struct({ at: Schema.Int })), read: ghost => ghost.seen }
    })
    let pairs: unknown[] = []
    const pair = (from: unknown, to: unknown) => [from, to]
    class GhostView extends Node.Service<GhostView>()("GhostView", {
      make: (ghost: Node.Observed<typeof Ghost>) => asked(Node.between<unknown, never>(ghost.seen, pair), both => pairs.push(both))
    }) {}
    class Page extends Node.Service<Page>()("Page", {
      make: Effect.fnUntraced(function*() {
        const match = yield* Session.add("Ghost", GhostGame)
        yield* asked(Node.between<unknown, never>(Effect.map(match.model, Option.getOrThrow), pair), both => { pairs = [both] })
        yield* Node.follow(Ghost, GhostView, { in: match })
      })
    }) {}
    const view = Browser.surface(Page, { size })
    const story = yield* Story.run(view)
    yield* story.tick(2)
    story.paint(view, { alpha: 0.5 })
    expect(pairs).toEqual([[{ at: 10 }, null], [{ at: 10 }, null]])
    yield* story.tick()
    story.paint(view, { alpha: 0.5 })
    expect(pairs).toEqual([[null, { at: 30 }], [null, { at: 30 }]])
  }).pipe(Effect.provide(Canvas.layer))))
})

describe("a node that was not there at the last tick", () => {
  it("has the value it has, and is asked for nothing while it does not exist", () => open(Effect.gen(function*() {
    class Balloon extends Node.Service<Balloon>()("Balloon", {
      make: Effect.fnUntraced(function*() {
        const width = yield* Node.state(100)
        yield* Node.process(width.update(n => n + 10))
        return { size: width.get }
      })
    }) {}
    /** A list that grows by one balloon for each press. */
    class Fair extends Node.Service<Fair>()("Fair", {
      make: Effect.fnUntraced(function*() {
        const at = yield* Node.state(0), balloons = yield* Node.group("Balloons", Balloon)
        yield* Node.connect(Player.anyone.pressed(Pad.Do), () => balloons.spawn())
        yield* Node.process(at.update(n => n + 1))
        return { at: at.get }
      })
    }) {}
    let seen: number[][] = [], lift: Effect.Effect<number> = Effect.succeed(0)
    /** A balloon has its own size, and as much lift as the fair above it gives. */
    class BalloonView extends Node.Service<BalloonView>()("BalloonView", {
      make: (balloon: Node.Observed<typeof Balloon>) =>
        asked(Effect.all([Node.between(balloon.size), Node.between(lift)]), values => seen.push(values))
    }) {}
    class FairView extends Node.Service<FairView>()("FairView", {
      make: Effect.fnUntraced(function*(fair: Node.Observed<typeof Fair>) {
        lift = fair.at
        yield* Node.follow(Balloon, BalloonView)
      })
    }) {}
    const view = Browser.game(Node.simulation(Fair, { input: [Pad] }), FairView, { size })
    const story = yield* Story.run(view).pipe(Effect.provide(Input.layer(PadKeys)))
    const drawn = () => {
      seen = []
      story.paint(view, { alpha: 0.5 })
      return seen
    }
    yield* story.tick()
    expect(drawn()).toEqual([])
    yield* story.hold(0, Pad.Do, true)
    yield* story.tick()
    // There is no tick before the one that made it to blend with. The fair was there, so what it gives is on its way.
    expect(drawn()).toEqual([[100, 1.5]])
    yield* story.tick()
    expect(drawn()).toEqual([[105, 2.5]])
  }).pipe(Effect.provide(Canvas.layer))))

  it("does not go on from the match that was at its place before", () => open(Effect.gen(function*() {
    let seen: number[] = []
    class DuelView extends Node.Service<DuelView>()("DuelView", {
      make: (duel: Node.Observed<typeof Duel>) => asked(Node.between(duel.mine), x => seen.push(x))
    }) {}
    class Table extends Node.Service<Table>()("Table", {
      make: Effect.fnUntraced(function*() {
        const match = yield* Session.add("Duel", DuelGame)
        yield* asked(Node.between(Effect.map(match.predicted(duel => duel.mine), none)), x => seen.push(x))
        yield* Node.follow(Duel, DuelView, { in: match })
      })
    }) {}
    class Menu extends Node.Service<Menu>()("Menu", {
      make: Effect.fnUntraced(function*() {
        const tables = yield* Node.group("Table", Table)
        yield* tables.spawn()
        return { leave: tables.free(), play: Effect.asVoid(tables.spawn()) }
      })
    }) {}
    const view = Browser.surface(Menu, { size })
    const story = yield* Story.run(view).pipe(Effect.provide(Input.layer(PadKeys)))
    const drawn = () => {
      seen = []
      story.paint(view, { alpha: 0.5 })
      return seen
    }
    yield* story.tick()
    yield* story.hold(0, Pad.Go, true)
    yield* story.tick(9)
    yield* story.hold(0, Pad.Go, false)
    expect(drawn()).toEqual([85, 85])
    yield* story.click(Menu, menu => menu.leave)
    yield* story.tick()
    expect(drawn()).toEqual([])
    yield* story.click(Menu, menu => menu.play)
    yield* story.tick()
    expect(drawn()).toEqual([0, 0])
    yield* story.hold(0, Pad.Go, true)
    yield* story.tick(3)
    expect(drawn()).toEqual([25, 25])
    // It closes and opens in one go, so no tick stands between the two matches.
    yield* story.click(Menu, menu => Effect.andThen(menu.leave, menu.play))
    yield* story.tick()
    expect(drawn()).toEqual([0, 0])
  }).pipe(Effect.provide(Canvas.layer))))
})

describe("the state of a page", () => {
  /** What each frame of a tick draws, from its first moment on. */
  const frames = (story: Story.Local, view: Parameters<Story.Local["paint"]>[0], seen: unknown[], ...alphas: readonly number[]) => {
    seen.length = 0
    for (const alpha of alphas) story.paint(view, { alpha })
    return [...seen]
  }

  it("is on its way between two ticks, with what is worked out from it, and stands still when nothing changed it", () => open(Effect.gen(function*() {
    const seen: unknown[] = []
    class Clock extends Node.Service<Clock>()("Clock", {
      make: Effect.fnUntraced(function*() {
        const hand = yield* Node.state(0), place = yield* Node2D.place({ x: 0, y: 0 })
        yield* Node.connect(Seat.anyone.pressed(Pad.Go), () => hand.update(n => n + 100))
        yield* Node.process(Effect.gen(function*() {
          if ((yield* Node.tick) > 2) return
          yield* hand.update(n => n + step)
          yield* place.update(at => ({ ...at, x: at.x + step }))
        }))
        yield* asked(Effect.all([
          Node.between(hand.get), Node.between(Effect.map(hand.get, n => n * 2)),
          Effect.map(Node.between(Node2D.pose, Node2D.lerp), ({ x }) => x)
        ]), all => seen.push(all))
      })
    }) {}
    const view = Browser.surface(Clock, { size }), story = yield* Story.run(view).pipe(Effect.provide(Input.layer(PadKeys)))
    const drawn = () => frames(story, view, seen, 0, 0.5, 1)
    yield* story.tick()
    expect(drawn()).toEqual([[0, 0, 0], [5, 10, 5], [10, 20, 10]])
    yield* story.tick()
    expect(drawn()).toEqual([[10, 20, 10], [15, 30, 15], [20, 40, 20]])
    yield* story.tick()
    expect(drawn()).toEqual([[20, 40, 20], [20, 40, 20], [20, 40, 20]])
    // A press is heard in a tick, so what it does is on its way too.
    yield* story.hold(0, Pad.Go, true)
    yield* story.tick()
    expect(drawn()).toEqual([[20, 40, 20], [70, 140, 20], [120, 240, 20]])
  }).pipe(Effect.provide(Canvas.layer))))

  it("starts from the last tick when something changes twice in one, and when the display missed a tick", () => open(Effect.gen(function*() {
    const seen: unknown[] = []
    class Twice extends Node.Service<Twice>()("Twice", {
      make: Effect.fnUntraced(function*() {
        const x = yield* Node.state(0)
        yield* Node.process(Effect.andThen(x.update(x => x + step), x.update(x => x + step)))
        yield* asked(Node.between(x.get), x => seen.push(x))
      })
    }) {}
    const view = Browser.surface(Twice, { size }), story = yield* Story.run(view)
    yield* story.tick(3)
    expect(frames(story, view, seen, 0, 0.5, 1)).toEqual([40, 50, 60])
  }).pipe(Effect.provide(Canvas.layer))))

  it("counts down a timer on its way, also in the tick in which it is due", () => open(Effect.gen(function*() {
    const seen: unknown[] = []
    class Bomb extends Node.Service<Bomb>()("Bomb", {
      make: Effect.fnUntraced(function*() {
        const fuse = yield* Node.after("50 millis", Effect.void)
        yield* asked(Node.between(fuse.left), left => seen.push(Math.round(left * 600) / 10))
      })
    }) {}
    const view = Browser.surface(Bomb, { size }), story = yield* Story.run(view)
    for (const expected of [[3, 2.5, 2], [2, 1.5, 1], [1, 0.5, 0], [0, 0, 0]]) {
      yield* story.tick()
      expect(frames(story, view, seen, 0, 0.5, 1)).toEqual(expected)
    }
  }).pipe(Effect.provide(Canvas.layer))))

  it("is there at once when it is set between two ticks, and goes on from there", () => open(Effect.gen(function*() {
    const seen: unknown[] = []
    class Slider extends Node.Service<Slider>()("Slider", {
      make: Effect.fnUntraced(function*() {
        const x = yield* Node.state(0), shown = yield* Node.state(0)
        yield* Node.process(x.update(x => x + step))
        yield* Node.frame(seconds => shown.update(n => n + seconds))
        yield* asked(Effect.all([Node.between(x.get), Node.between(shown.get)]), all => seen.push(all))
        return { jump: x.set(500) }
      })
    }) {}
    const view = Browser.surface(Slider, { size }), story = yield* Story.run(view)
    yield* story.tick(2)
    expect(frames(story, view, seen, 0.5)).toEqual([[15, 0]])
    // What moves with the display has the value of this frame, and not a part of the way to it.
    yield* story.display(4)
    expect(frames(story, view, seen, 0.5)).toEqual([[15, 4]])
    yield* story.click(Slider, slider => slider.jump)
    expect(frames(story, view, seen, 0.5)).toEqual([[500, 4]])
    yield* story.tick()
    expect(frames(story, view, seen, 0, 0.5, 1)).toEqual([[500, 4], [505, 4], [510, 4]])
  }).pipe(Effect.provide(Canvas.layer))))

  it("does not come from what a new node began with", () => open(Effect.gen(function*() {
    const seen: unknown[] = []
    class Spark extends Node.Service<Spark>()("Spark", {
      make: Effect.fnUntraced(function*() {
        const x = yield* Node.state(0)
        yield* Node.process(x.update(x => x + step))
        yield* asked(Node.between(x.get), x => seen.push(x))
        return { put: x.set }
      })
    }) {}
    class Sky extends Node.Service<Sky>()("Sky", {
      make: Effect.fnUntraced(function*() {
        const sparks = yield* Node.group("Sparks", Spark)
        yield* Node.connect(Seat.anyone.pressed(Pad.Do), () => Effect.flatMap(sparks.spawn(), spark => spark.put(200)))
      })
    }) {}
    const view = Browser.surface(Sky, { size }), story = yield* Story.run(view).pipe(Effect.provide(Input.layer(PadKeys)))
    yield* story.tick()
    yield* story.hold(0, Pad.Do, true)
    yield* story.tick()
    expect(frames(story, view, seen, 0, 0.5, 1)).toEqual([200, 200, 200])
    yield* story.tick()
    expect(frames(story, view, seen, 0, 0.5, 1)).toEqual([200, 205, 210])
  }).pipe(Effect.provide(Canvas.layer))))

  it("still finds the node that a state pointed to at the last tick", () => open(Effect.gen(function*() {
    const seen: unknown[] = []
    class Buoy extends Node.Service<Buoy>()("Buoy", {
      make: Effect.fnUntraced(function*({ at }: { readonly at: number }) {
        const x = yield* Node.state(at)
        yield* Node2D.place({ x: at, y: 0 })
        return { x: x.get, self: yield* Node.self }
      })
    }) {}
    class Bay extends Node.Service<Bay>()("Bay", {
      make: Effect.fnUntraced(function*() {
        const buoys = yield* Node.group("Buoys", Buoy), target = yield* Node.state<Node.Ref | null>(null)
        const aim = (at: number) => Effect.andThen(buoys.free(), Effect.flatMap(buoys.spawn({ at }), buoy => target.set(buoy.self)))
        yield* Node.connect(Seat.anyone.pressed(Pad.Go), () => aim(100))
        yield* Node.connect(Seat.anyone.pressed(Pad.Do), () => aim(120))
        const x = Effect.flatMap(target.get, ref => ref === null ? Effect.succeed(0)
          : Effect.flatMap(Node.part(ref, Buoy), Option.match({ onNone: () => Effect.succeed(0), onSome: buoy => buoy.x })))
        const pose = Effect.flatMap(target.get, ref => ref === null ? Effect.succeed(0) : Effect.map(Node2D.poseOf(ref), at => at?.x ?? 0))
        yield* asked(Effect.all([Node.between(x), Node.between(pose)]), all => seen.push(all))
        return { clear: buoys.free() }
      })
    }) {}
    const view = Browser.surface(Bay, { size }), story = yield* Story.run(view).pipe(Effect.provide(Input.layer(PadKeys)))
    yield* story.hold(0, Pad.Go, true)
    yield* story.tick(2)
    yield* story.hold(0, Pad.Do, true)
    yield* story.tick()
    expect(frames(story, view, seen, 0, 0.5, 1)).toEqual([[100, 100], [110, 110], [120, 120]])
    yield* story.tick()
    expect(frames(story, view, seen, 0, 0.5, 1)).toEqual([[120, 120], [120, 120], [120, 120]])
    // One that a click ends is gone at once.
    yield* story.click(Bay, bay => bay.clear)
    expect(frames(story, view, seen, 0, 0.5, 1)).toEqual([[0, 0], [0, 0], [0, 0]])
  }).pipe(Effect.provide(Canvas.layer))))

  it("does not start from a guess when it is asked for what is confirmed", () => open(Effect.gen(function*() {
    const seen: unknown[] = []
    class Page extends Node.Service<Page>()("Page", {
      make: Effect.fnUntraced(function*() {
        const match = yield* Session.add("Duel", DuelGame), kept = yield* Node.state(0)
        yield* Node.process(Effect.flatMap(Node.tick, tick => tick === 2
          ? Effect.flatMap(match.predicted(duel => duel.tick), at => kept.set(100 + none(at))) : Effect.void))
        yield* Node.process(Effect.flatMap(Node.tick, tick => tick > 2 ? kept.set(tick * 100) : Effect.void))
        const sure = Effect.map(Node.confirmed(kept.get), kept => kept ?? -1)
        yield* asked(Effect.all([Node.between(kept.get), Node.between(sure)]), all => seen.push(all))
      })
    }) {}
    const view = Browser.surface(Page, { size }), story = yield* Story.run(view).pipe(Effect.provide(Input.layer(PadKeys)))
    yield* story.tick(3)
    expect(frames(story, view, seen, 0, 0.5, 1)).toEqual([[102, 300], [201, 300], [300, 300]])
    yield* story.tick()
    expect(frames(story, view, seen, 0, 0.5, 1)).toEqual([[300, 300], [350, 350], [400, 400]])
  }).pipe(Effect.provide(Canvas.layer))))

  it("blends a world of entities that the page holds", () => open(Effect.gen(function*() {
    const seen: unknown[] = []
    const Ember = Component.struct("Ember", { heat: Field.f32() }), Hot = Prefab.make("Hot", { ember: Ember })
    const Embers = World.define({ components: [Ember], systems: [] })
    class Fire extends Node.Service<Fire>()("Fire", {
      make: Effect.fnUntraced(function*() {
        const embers = yield* World.add("Embers", Embers)
        yield* Node.process(embers.change(world => { world.spawn(Hot, { ember: { heat: 1 } }) }))
        yield* asked(Node.between(Effect.map(embers.view, embers => embers.size)), n => seen.push(n))
      })
    }) {}
    const view = Browser.surface(Fire, { size }), story = yield* Story.run(view)
    yield* story.tick(3)
    expect(frames(story, view, seen, 0, 0.5, 1)).toEqual([2, 2.5, 3])
  }).pipe(Effect.provide(Canvas.layer))))

  it("fades to the clip that a tick plays from what the last tick showed", () => open(Effect.gen(function*() {
    const seen: unknown[] = []
    const Clips = Animation.model({ initial: "Walk", clips: { Walk: { ticks: 60 }, Run: { ticks: 30 } } })
    class Actor extends Node.Service<Actor>()("Actor", {
      make: Effect.fnUntraced(function*() {
        const body = yield* Animation.add("Body", Clips)
        yield* Node.connect(Seat.anyone.pressed(Pad.Do), () => body.play("Run"))
        yield* asked(Node.between<Animation.Pose, never>(body.pose, (from, to) => [from[0]!, to[0]!]), pose => seen.push(pose.map(({ name }) => name)))
      })
    }) {}
    const view = Browser.surface(Actor, { size }), story = yield* Story.run(view).pipe(Effect.provide(Input.layer(PadKeys)))
    yield* story.tick(2)
    yield* story.hold(0, Pad.Do, true)
    yield* story.tick()
    expect(frames(story, view, seen, 0.5)).toEqual([["Walk", "Run"]])
  }).pipe(Effect.provide(Canvas.layer))))
})

describe("a session that predicts", () => {
  /** What one frame shows of the two walkers, and what a node that follows the duel draws of the rival. */
  interface Frame {
    /** The tick of the duel that is drawn. */
    readonly tick: number
    readonly mine: number
    readonly theirs: number
    readonly own: number
    /** What is confirmed of the rival, as it is and not between two ticks. */
    readonly agreed: readonly (number | undefined)[]
  }

  /** A page around the room, which keeps what each of its reads blended to in the last frame. */
  const pageOf = () => {
    let frame: Frame = { tick: 0, mine: 0, theirs: 0, own: 0, agreed: [] }
    class DuelView extends Node.Service<DuelView>()("DuelView", {
      make: (duel: Node.Observed<typeof Duel>) => asked(
        Effect.all({ tick: duel.tick, own: Node.between(duel.theirs), sure: Node.confirmed(duel.theirs) }),
        ({ tick, own, sure }) => { frame = { ...frame, tick, own, agreed: [sure, ...frame.agreed] } }
      )
    }) {}
    class Page extends Node.Service<Page>()("Page", {
      make: Effect.fnUntraced(function*() {
        const match = yield* Session.add("Duel", online.game, { at: Session.room("room") })
        const at = (side: "mine" | "theirs") => Node.between(Effect.map(match.predicted(duel => duel[side]), none))
        yield* asked(
          Effect.all({ mine: at("mine"), theirs: at("theirs"), model: match.model }),
          ({ mine, theirs, model }) => { frame = { tick: 0, mine, theirs, own: 0, agreed: [Option.getOrUndefined(model)?.theirs] } }
        )
        yield* Node.follow(Duel, DuelView, { in: match })
      })
    }) {}
    const view = Browser.surface(Page, { size })
    /** Draw one tick from its first moment to its last. */
    const frames = (story: Story.Local) => [0, 0.25, 0.5, 0.75, 1].map(alpha => {
      story.paint(view, { alpha })
      return frame
    })
    return { view, frames }
  }

  /** Each frame at the start of a tick shows what the last one of the tick before it did. */
  const joined = (ticks: readonly (readonly Frame[])[]) => {
    const drawn = ({ mine, theirs, own }: Frame) => ({ mine, theirs, own })
    for (const [i, tick] of ticks.entries()) if (i > 0) expect(drawn(tick[0]!)).toEqual(drawn(ticks[i - 1]!.at(-1)!))
  }

  const run = (
    test: (room: Room, frames: ReturnType<typeof pageOf>["frames"]) => Effect.Effect<void, unknown, Scope.Scope | Session.Transport>
  ) => {
    const { view, frames } = pageOf()
    return inRoom(online, Story.run(view).pipe(Effect.provide([Canvas.layer, Input.layer(PadKeys)])), room => test(room as Room, frames))
  }

  it("glides once from a guess the room corrected to what is right", () => run(({ story, beat }, frames) => Effect.gen(function*() {
    const ticks: (readonly Frame[])[] = []
    // The rival walks for a while and then stops. The page goes on guessing that they walk.
    for (let i = 0; i < 40; i++) {
      yield* story.tick()
      ticks.push(frames(story))
      yield* beat(1, i === 0 || i === 20 ? pressing(Pad.Go) : Input.neutral)
    }
    joined(ticks)
    const theirs = ticks.flat().map(frame => frame.theirs)
    const end = theirs.at(-1)!, peak = theirs.indexOf(Math.max(...theirs))
    // The guess really went too far, and what was drawn turned back once and not again.
    expect(end).toBe(20 * step)
    expect(theirs[peak]).toBeGreaterThan(end)
    const rising = theirs.slice(0, peak + 1), falling = theirs.slice(peak)
    expect(rising).toEqual([...rising].sort((a, b) => a - b))
    expect(falling).toEqual([...falling].sort((a, b) => b - a))
    // What follows a node of the session blends the same prediction, and what is confirmed beside it never goes back.
    for (const { theirs, own, agreed } of ticks.flat()) {
      expect(own).toBe(theirs)
      expect(agreed[0]).toBe(agreed[1])
    }
    const agreed = ticks.flat().map(frame => frame.agreed[0]!)
    expect(agreed).toEqual([...agreed].sort((a, b) => a - b))
    expect(agreed.at(-1)).toBe(end)
  })))

  it("stands still in a tick it skips for the room, and never steps back", () => run(({ story, beat }, frames) =>
    Effect.gen(function*() {
      const ticks: (readonly Frame[])[] = []
      yield* story.hold(0, Pad.Go, true)
      // The room goes quiet for a while, so the page runs out of ticks it may predict.
      for (let i = 0; i < 30; i++) {
        yield* story.tick()
        ticks.push(frames(story))
        if (i < 5 || i > 20) yield* beat()
      }
      const skipped = ticks.filter((tick, i) => i > 0 && tick[0]!.tick === ticks[i - 1]![0]!.tick)
      expect(skipped.length).toBeGreaterThan(3)
      for (const tick of skipped) expect(new Set(tick.map(frame => frame.mine)).size).toBe(1)
      joined(ticks)
      const mine = ticks.flat().map(frame => frame.mine)
      expect(mine).toEqual([...mine].sort((a, b) => a - b))
      expect(mine.at(-1)).toBeGreaterThan(mine[0]!)
    })))
})
