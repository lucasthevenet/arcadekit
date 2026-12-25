/**
 * What `h.lerp` and `h.between` blend: a node of the view, and what a session shows, between what the last tick showed and
 * this one. A frame at the start of a tick has to show what the frame at the end of the tick before it did, whatever the
 * session did in between, or the picture jumps.
 */
import { Effect, Layer, Option, Schema, type Scope } from "effect"
import { describe, expect, it } from "vitest"
import { Input, Node, Player, Session } from "arcadekit"
import { Canvas } from "arcadekit/browser"
import { Quat, Scalar, Vec3 } from "arcadekit/math"
import { Story } from "arcadekit/testing"
import { inRoom, pressing, type Room } from "./page-room.ts"

const Pad = Input.actions("Street", { Go: Input.button(), Do: Input.button() })
const step = 10
const size = [10, 10] as const

/** Walks on while it goes. A press of its player starts it, and the next press stops it. */
class Walker extends Node.Service<Walker>()("Walker", {
  make: Effect.fnUntraced(function*({ player }: { readonly player: Player.Id }) {
    const x = yield* Node.state(0), going = yield* Node.state(false)
    yield* Node.connect(Node.pressed(Pad.Go, player), () => going.update(going => !going))
    yield* Node.process(Effect.gen(function*() {
      if (yield* going.get) yield* x.update(x => x + step)
    }))
    return { x: x.get }
  })
}) {}
/** Two walkers. The page plays `mine`. */
class Duel extends Node.Service<Duel>()("Duel", {
  make: Effect.fnUntraced(function*() {
    const mine = yield* Walker.add("Mine", { player: Player.Id.make("0") })
    const theirs = yield* Walker.add("Theirs", { player: Player.Id.make("1") })
    return { mine: mine.x, theirs: theirs.x }
  })
}) {}
const DuelGame = Node.simulation(Duel, {
  input: [Pad],
  shows: { model: Schema.Struct({ mine: Schema.Finite, theirs: Schema.Finite }), read: ({ mine, theirs }) => Effect.all({ mine, theirs }) }
})
const online = Session.online(DuelGame, { room: "room", seats: 2 })

/** What `h.lerp` does, for `h.between`. */
const numbers = (previous: number, now: number, alpha: number) => previous + alpha * (now - previous)
const open = <A>(test: Effect.Effect<A, unknown, Scope.Scope>) => Effect.runPromise(Effect.scoped(test))

describe("a session of this machine", () => {
  it("is blended by the view of a node of the page that holds it", () => open(Effect.gen(function*() {
    let seen: (number | undefined)[] = []
    class Page extends Node.Service<Page>()("Page", {
      make: () => Effect.map(Session.add("Duel", Session.local(DuelGame)), match => ({ match }))
    }) {}
    const inside = Canvas.node(Duel, h => (seen.push(h.lerp(duel => duel.mine)), null))
    const view = Canvas.node(Page, { size }, (h, { match }) => {
      seen = [h.lerp(match, m => m.mine), h.between(match, m => m.mine, numbers)]
      return h.session(match, inside)
    })
    const story = yield* Story.run(view, { actions: [Pad] })
    yield* story.hold(0, Pad.Go, true)
    yield* story.tick(3)
    story.paint(view, { alpha: 0.25 })
    expect(seen).toEqual([22.5, 22.5, 22.5])
    story.paint(view, { alpha: 1 })
    expect(seen).toEqual([30, 30, 30])
  })))

  it("stands still while it skips a tick, and goes on from there", () => open(Effect.gen(function*() {
    class Pauser extends Node.Service<Pauser>()("Pauser", {
      make: Effect.fnUntraced(function*() {
        const frozen = yield* Node.state(false)
        yield* Node.connect(Node.pressed(Pad.Do), () => frozen.update(frozen => !frozen))
        return { match: yield* Session.add("Duel", Session.local(DuelGame), { frozen: frozen.get }) }
      })
    }) {}
    let x: number | undefined
    const view = Canvas.node(Pauser, { size }, (h, { match }) => (x = h.lerp(match, m => m.mine), null))
    const story = yield* Story.run(view, { actions: [Pad] })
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
  })))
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

  it("is blended by the function the view gives, in every read that has a lerp", () => open(Effect.gen(function*() {
    const byId = (previous: typeof Rocks.Type, now: typeof Rocks.Type, alpha: number) =>
      now.map(({ id, x }) => ({ id, x: Scalar.lerp(previous.find(rock => rock.id === id)?.x ?? x, x, alpha) }))
    let facing = Quat.identity, at = Vec3.zero, rocks: unknown[] = [], absent: string[] = []
    class Page extends Node.Service<Page>()("Page", {
      make: () => Effect.all({ belt: Session.add("Belt", Session.local(BeltGame)), duel: Session.add("Duel", online) })
    }) {}
    const BeltPanel = Canvas.node(Belt, h => {
      facing = h.between(belt => belt.facing, Quat.slerp)
      at = h.between(belt => belt.at, Vec3.lerp)
      rocks.push(h.between(belt => belt.rocks, byId))
      return null
    })
    const view = Canvas.node(Page, { size }, (h, { belt, duel }) => {
      rocks = [h.between(belt, b => b.rocks, byId)]
      // There is no duel to blend, because its room never answers.
      absent = [String(h.between(duel, d => d.mine, () => Number.NaN)), String(h.lerp(duel, d => d.mine))]
      return h.session(belt, BeltPanel)
    })
    const silent = Layer.succeed(Session.Transport)(Session.Transport.of({ join: () => Effect.never }))
    const story = yield* Effect.provide(Story.run(view, { actions: [Pad] }), silent)
    yield* story.tick(2)
    story.paint(view, { alpha: 0.25 })
    // From 350 degrees to 10 the short way round, a quarter of it done.
    const ahead = (rotation: Quat.Quat) => Quat.rotate(rotation, Vec3.unitZ)
    expect(Vec3.distance(ahead(facing), ahead(turned(355)))).toBeCloseTo(0, 12)
    expect(at).toEqual(Vec3.make(0, 5, 10))
    // The second rock is on its way, and the one that has just come is where it is.
    const drawn = [{ id: 3, x: 0 }, { id: 2, x: 45 }]
    expect(rocks).toEqual([drawn, drawn])
    expect(absent).toEqual(["undefined", "undefined"])
  })))
})

describe("a node that showed null at the last tick", () => {
  it("hands that to the function that blends, while what its session shows stands still", () => open(Effect.gen(function*() {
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
    class Page extends Node.Service<Page>()("Page", {
      make: () => Effect.map(Session.add("Ghost", Session.local(GhostGame)), match => ({ match }))
    }) {}
    let pair: unknown, number: number | undefined, shown: unknown
    const GhostPanel = Canvas.node(Ghost, h => {
      pair = h.between<unknown>(ghost => ghost.seen, (previous, now) => [previous, now])
      return null
    })
    const view = Canvas.node(Page, { size }, (h, { match }) => {
      shown = h.between(match, ghost => ghost, (previous, now) => ({ at: numbers(previous!.at, now!.at, 0.5) }))
      number = h.lerp(match, ghost => ghost?.at)
      return h.session(match, GhostPanel)
    })
    const story = yield* Story.run(view, { actions: [Pad] })
    yield* story.tick(2)
    story.paint(view, { alpha: 0.5 })
    expect(pair).toEqual([{ at: 10 }, null])
    expect([shown, number]).toEqual([undefined, undefined])
    yield* story.tick()
    story.paint(view, { alpha: 0.5 })
    expect(pair).toEqual([null, { at: 30 }])
    expect([shown, number]).toEqual([{ at: 30 }, 30])
  })))
})

describe("a node that was not there at the last tick", () => {
  it("is shown where it is, and a node that does not exist nowhere", () => open(Effect.gen(function*() {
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
        yield* Node.connect(Node.pressed(Pad.Do), () => balloons.spawn())
        yield* Node.process(at.update(n => n + 1))
        return { at: at.get }
      })
    }) {}
    class Page extends Node.Service<Page>()("Page", {
      make: () => Effect.map(Session.add("Fair", Session.local(Node.simulation(Fair, { input: [Pad] }))), match => ({ match }))
    }) {}
    let seen: number[][] = []
    /** A balloon has its own size, and as much lift as the fair above it gives. */
    const lift = Effect.flatMap(Fair, fair => fair.at)
    const BalloonPanel = Canvas.node(Balloon, h => {
      seen.push([
        h.lerp(balloon => balloon.size), h.lerp(() => lift),
        h.between(balloon => balloon.size, numbers), h.between(() => lift, numbers)
      ])
      return null
    })
    const FairPanel = Canvas.node(Fair, { size }, h => h.nodes(BalloonPanel))
    const view = Canvas.node(Page, { size }, () => null)
    const story = yield* Story.run(view, { actions: [Pad] })
    const drawn = () => {
      seen = []
      story.paint(FairPanel, { alpha: 0.5 })
      return seen
    }
    yield* story.tick()
    expect(drawn()).toEqual([])
    yield* story.hold(0, Pad.Do, true)
    yield* story.tick()
    // It runs in the tick that made it, and there is no tick before that to blend with.
    expect(drawn()).toEqual([[110, 2, 110, 2]])
    // What a node shows may come from the node above it, so that is as it was at the last tick as well.
    yield* story.tick()
    expect(drawn()).toEqual([[115, 2.5, 115, 2.5]])
  })))

  it("does not go on from the match that was at its place before", () => open(Effect.gen(function*() {
    class Table extends Node.Service<Table>()("Table", {
      make: () => Effect.map(Session.add("Duel", Session.local(DuelGame)), match => ({ match }))
    }) {}
    class Menu extends Node.Service<Menu>()("Menu", {
      make: Effect.fnUntraced(function*() {
        const tables = yield* Node.group("Table", Table)
        yield* Node.connect(Node.joined, () => tables.spawn())
        return {
          table: Effect.map(tables.all, all => Option.fromUndefinedOr(all[0])),
          leave: tables.free(), play: Effect.asVoid(tables.spawn())
        }
      })
    }) {}
    let seen: (number | undefined)[] = []
    const Panel = Canvas.node(Duel, h => (seen.push(h.lerp(duel => duel.mine)), null))
    const view = Canvas.node(Menu, { size }, (h, menu) => Effect.map(menu.table, Option.match({
      onNone: () => null,
      onSome: ({ match }) => {
        seen.push(h.lerp(match, m => m.mine))
        return h.session(match, Panel)
      }
    })))
    const story = yield* Story.run(view, { actions: [Pad] })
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
  })))
})

describe("a session that predicts", () => {
  /** What one frame shows of the two walkers, and what the duel's own view draws of the rival. */
  interface Frame {
    /** The tick of the duel that is drawn. */
    readonly tick: number
    readonly mine: number
    readonly theirs: number
    readonly own: number
    readonly between: readonly (number | undefined)[]
    /** What is confirmed of the rival, which is read as it is and not between two ticks. */
    readonly agreed: readonly (number | undefined)[]
  }

  class Page extends Node.Service<Page>()("Page", {
    make: () => Effect.map(Session.add("Duel", online), match => ({ match }))
  }) {}
  /** A page around the room, whose view keeps what each of its reads blended to in the last frame. */
  const pageOf = () => {
    let frame: Frame = { tick: 0, mine: 0, theirs: 0, own: 0, between: [], agreed: [] }
    const DuelPanel = Canvas.node(Duel, h => {
      frame = {
        ...frame, tick: h.tick, own: h.lerp(duel => duel.theirs), between: [h.between(duel => duel.theirs, numbers), ...frame.between],
        agreed: [h.confirmed(duel => duel.theirs), ...frame.agreed]
      }
      return null
    })
    const view = Canvas.node(Page, { size }, Effect.fnUntraced(function*(h, { match }) {
      frame = {
        tick: 0, mine: h.lerp(match, m => m.mine)!, theirs: h.lerp(match, m => m.theirs)!, own: 0,
        between: [h.between(match, m => m.theirs, numbers)], agreed: [Option.getOrUndefined(yield* match.model)?.theirs]
      }
      return h.session(match, DuelPanel)
    }))
    /** Draw one tick from its first moment to its last. */
    const frames = (story: Story.Local) => [0, 0.25, 0.5, 0.75, 1].map(alpha => {
      story.paint(view, { alpha })
      return frame
    })
    return { view, frames }
  }

  /** Each frame at the start of a tick shows what the last one of the tick before it did. */
  const joined = (ticks: readonly (readonly Frame[])[]) => {
    const drawn = ({ mine, theirs, own, between }: Frame) => ({ mine, theirs, own, between })
    for (const [i, tick] of ticks.entries()) if (i > 0) expect(drawn(tick[0]!)).toEqual(drawn(ticks[i - 1]!.at(-1)!))
  }

  const run = (
    test: (room: Room, frames: ReturnType<typeof pageOf>["frames"]) => Effect.Effect<void, unknown, Scope.Scope | Session.Transport>
  ) => {
    const { view, frames } = pageOf()
    return inRoom(online, Story.run(view, { actions: [Pad] }), room => test(room as Room, frames))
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
    // A view inside the session blends the same prediction, and what is confirmed beside it never goes back.
    for (const { theirs, own, between, agreed } of ticks.flat()) {
      expect([own, ...between]).toEqual([theirs, theirs, theirs])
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
