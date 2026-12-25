/**
 * What `h.lerp` and `h.between` blend: the view's own model and the models it reads of a session, between what the last
 * tick showed and this one. A frame at the start of a tick has to show what the frame at the end of the tick before it
 * did, whatever the session did in between, or the picture jumps.
 */
import { Effect, Schema, type Scope } from "effect"
import { describe, expect, it } from "vitest"
import { Input, Message, Scene, Session } from "arcadekit"
import { Canvas } from "arcadekit/browser"
import { Quat, Scalar, Vec3 } from "arcadekit/math"
import { Story } from "arcadekit/testing"
import type { AnyPanel } from "../packages/arcadekit/src/internal/kernel/paint.js"
import { inRoom, pressing, type Room } from "./scene-room.ts"

const Pad = Input.actions("Street", { Go: Input.button(), Do: Input.button() })
const step = 10

/** Two walkers. A press starts the one of the seat that pressed, and the next press stops it. The page plays `mine`. */
const Duel = Scene.simulation({
  name: "Duel", input: { Go: Pad.Go },
  model: Schema.Struct({
    mine: Schema.Finite, theirs: Schema.Finite, going: Schema.Struct({ mine: Schema.Boolean, theirs: Schema.Boolean })
  }),
  shares: ({ model: { mine, theirs } }) => ({ mine, theirs })
})
const DuelLogic = Duel.logic({
  init: () => ({ mine: 0, theirs: 0, going: { mine: false, theirs: false } }),
  on: {
    Go: $ => $.evolve({
      going: ({ mine, theirs }) => $.player === "1" ? { mine, theirs: !theirs } : { mine: !mine, theirs }
    })
  },
  step: $ => $.evolve({
    mine: x => x + ($.model.going.mine ? step : 0), theirs: x => x + ($.model.going.theirs ? step : 0)
  })
})

/** Draw one node with a panel, `alpha` of the way from the last tick to this one. */
const paint = (story: Story.Local, scene: Scene.AnyContract, panel: unknown, alpha: number) =>
  Effect.map(story.view(scene as typeof Duel), snapshot =>
    void (panel as AnyPanel).paint(snapshot!, { alpha, dropped: 0, backlog: 0 }, [10, 10], { surface: snapshot! }))

const online = Session.online(DuelLogic, { room: "room", seats: 2 })

/** What `h.lerp` does, for `h.between`. */
const numbers = (previous: number, now: number, alpha: number) => previous + alpha * (now - previous)

/** A page around the room, whose renderer view keeps what each of its reads blended to in the last frame. */
const Page = Scene.local({ name: "Page" })
const pageOf = () => {
  const seen = {
    agreed: [] as (number | undefined)[], shown: [] as (number | undefined)[], between: [] as (number | undefined)[]
  }
  const view = Canvas.scene(Page.logic({ uses: [Scene.optional(Duel)], children: () => ({ duel: online }) })).make({
    size: [10, 10],
    view: h => {
      seen.agreed = [h.lerp(Duel, m => m.mine), h.lerp(Duel, m => m.theirs)]
      seen.shown = [h.predicted.lerp(Duel, m => m.mine), h.predicted.lerp(Duel, m => m.theirs)]
      seen.between = [h.predicted.between(Duel, m => m.theirs, numbers), h.between(Duel, m => m.theirs, numbers)]
      return h.children.duel(DuelPanel)
    }
  })
  return { view, seen }
}
const inside = { own: 0, agreed: undefined as number | undefined, between: [] as (number | undefined)[] }
const DuelPanel = Canvas.scene(DuelLogic).make({
  view: h => {
    inside.own = h.lerp(m => m.theirs)
    inside.agreed = h.confirmed.lerp(m => m.theirs)
    inside.between = [h.between(m => m.theirs, numbers), h.confirmed.between(m => m.theirs, numbers)]
    return null
  }
})

describe("a session of this machine", () => {
  it("is blended by the view of a local scene that reads it", () =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      let seen: (number | undefined)[] = []
      const view = Canvas.scene(Page.logic({
        uses: [Scene.optional(Duel)], children: () => ({ duel: Session.local(DuelLogic) })
      })).make({
        size: [10, 10],
        view: h => (seen = [h.lerp(Duel, m => m.mine), h.predicted.lerp(Duel, m => m.mine)], null)
      })
      const story = yield* Story.run(view, { actions: [Pad] })
      yield* story.hold(0, Pad.Go, true)
      yield* story.tick(3)
      yield* paint(story, Page, view, 0.25)
      expect(seen).toEqual([22.5, 22.5])
      yield* paint(story, Page, view, 1)
      expect(seen).toEqual([30, 30])
    }))))

  it("stands still while it skips a tick, and goes on from there", () =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const Pauser = Scene.local({ name: "Pauser", input: { Do: Pad.Do }, model: Schema.Struct({ frozen: Schema.Boolean }) })
      let x: number | undefined
      const view = Canvas.scene(Pauser.logic({
        uses: [Scene.optional(Duel)],
        init: () => ({ frozen: false }),
        children: ({ model: { frozen } }) => ({ duel: Session.local(DuelLogic, { frozen }) }),
        on: { Do: $ => $.evolve({ frozen: frozen => !frozen }) }
      })).make({ size: [10, 10], view: h => (x = h.lerp(Duel, m => m.mine), null) })
      const story = yield* Story.run(view, { actions: [Pad] })
      const drawn: (number | undefined)[] = []
      const frames = Effect.forEach([0, 0.5, 1], alpha =>
        Effect.map(paint(story, Pauser, view, alpha), () => void drawn.push(x)), { discard: true })
      yield* story.hold(0, Pad.Go, true)
      yield* story.tick(2)
      // The tick that hears the press still runs the duel, and the clock stops after it.
      yield* story.hold(0, Pad.Do, true)
      for (let i = 0; i < 3; i++) {
        yield* story.tick()
        yield* frames
      }
      yield* story.hold(0, Pad.Do, false)
      yield* story.tick()
      yield* story.hold(0, Pad.Do, true)
      yield* story.tick(2)
      yield* frames
      expect(drawn).toEqual([20, 25, 30, 30, 30, 30, 30, 30, 30, 30, 35, 40])
    }))))
})

describe("a value that is not one number", () => {
  /** A belt that turns while its rocks travel along it. One that falls off its end makes room for a new one. */
  const Rocks = Schema.Array(Schema.Struct({ id: Schema.Int, x: Schema.Finite }))
  const Belt = Scene.simulation({
    name: "Belt",
    model: Schema.Struct({ facing: Quat.schema, at: Vec3.schema, rocks: Rocks }),
    shares: ({ model: { rocks } }) => ({ rocks })
  })
  const turned = (degrees: number) => Quat.fromAxisAngle(Vec3.unitY, Scalar.radians(degrees))
  const BeltLogic = Belt.logic({
    init: () => ({ facing: turned(330), at: Vec3.zero, rocks: [{ id: 1, x: 60 }, { id: 2, x: 20 }] }),
    step: $ => $.evolve({
      facing: facing => Quat.multiply(turned(20), facing),
      at: at => Vec3.add(at, Vec3.make(0, 4, 8)),
      rocks: rocks => rocks.map(({ id, x }) => x < 80 ? { id, x: x + 20 } : { id: id + 2, x: 0 })
    })
  })

  it("is blended by the function the view gives, in every read that has a lerp", () =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const byId = (previous: typeof Rocks.Type, now: typeof Rocks.Type, alpha: number) =>
        now.map(({ id, x }) => ({ id, x: Scalar.lerp(previous.find(rock => rock.id === id)?.x ?? x, x, alpha) }))
      let facing = Quat.identity, at = Vec3.zero, rocks: unknown[] = [], absent: string | undefined
      const BeltPanel = Canvas.scene(BeltLogic).make({
        view: h => {
          facing = h.between(m => m.facing, Quat.slerp)
          at = h.between(m => m.at, Vec3.lerp)
          rocks.push(h.between(m => m.rocks, byId), h.confirmed.between(m => m.rocks, byId))
          return null
        }
      })
      const view = Canvas.scene(Page.logic({
        uses: [Scene.optional(Belt), Scene.optional(Duel)], children: () => ({ belt: Session.local(BeltLogic) })
      })).make({
        size: [10, 10],
        view: h => {
          rocks = [h.between(Belt, b => b.rocks, byId), h.predicted.between(Belt, b => b.rocks, byId)]
          absent = h.between(Duel, d => d.mine, () => "blended")
          return h.children.belt(BeltPanel)
        }
      })
      const story = yield* Story.run(view, { actions: [Pad] })
      yield* story.tick(2)
      yield* paint(story, Page, view, 0.25)
      // From 350 degrees to 10 the short way round, a quarter of it done.
      const ahead = (rotation: Quat.Quat) => Quat.rotate(rotation, Vec3.unitZ)
      expect(Vec3.distance(ahead(facing), ahead(turned(355)))).toBeCloseTo(0, 12)
      expect(at).toEqual(Vec3.make(0, 5, 10))
      // The second rock is on its way, and the one that has just come is where it is.
      const drawn = [{ id: 3, x: 0 }, { id: 2, x: 45 }]
      expect(rocks).toEqual([drawn, drawn, drawn, drawn])
      expect(absent).toBeUndefined()
    }))))
})

describe("a scene that showed null at the last tick", () => {
  it("hands that to the function that blends, while a number stands still", () =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      /** A ghost that is there in every other tick. */
      const Ghost = Scene.simulation({
        name: "Ghost", model: Schema.Struct({ at: Schema.Int }),
        shares: ({ model: { at } }) => at % 20 === 0 ? null : { at }
      })
      const GhostLogic = Ghost.logic({ init: () => ({ at: 0 }), step: $ => $.evolve({ at: x => x + step }) })
      let pair: unknown, number: number | undefined
      const view = Canvas.scene(Page.logic({
        uses: [Scene.optional(Ghost)], children: () => ({ ghost: Session.local(GhostLogic) })
      })).make({
        size: [10, 10],
        view: h => {
          pair = h.between(Ghost, ghost => ghost, (previous, now) => [previous, now])
          number = h.lerp(Ghost, ghost => ghost?.at ?? 0)
          return null
        }
      })
      const story = yield* Story.run(view, { actions: [Pad] })
      yield* story.tick(2)
      yield* paint(story, Page, view, 0.5)
      expect(pair).toEqual([{ at: 10 }, null])
      yield* story.tick()
      yield* paint(story, Page, view, 0.5)
      expect(pair).toEqual([null, { at: 30 }])
      expect(number).toBe(30)
    }))))
})

describe("a scene that was not there at the last tick", () => {
  /** A list that grows by one balloon for each press. A balloon shows its own size, and the lift its parent gives it. */
  const Balloon = Scene.simulation({
    name: "Balloon", key: Schema.String, props: Schema.Struct({ lift: Schema.Int }),
    model: Schema.Struct({ size: Schema.Int }), shares: ({ model, props }) => ({ size: model.size, lift: props.lift })
  })
  const BalloonLogic = Balloon.logic({ init: () => ({ size: 100 }), step: $ => $.evolve({ size: n => n + 10 }) })
  const Fair = Scene.simulation({
    name: "Fair", input: { Do: Pad.Do }, model: Schema.Struct({ made: Schema.Int, at: Schema.Int })
  })
  const FairLogic = Fair.logic({
    uses: [Balloon],
    init: () => ({ made: 0, at: 0 }),
    children: ({ model }) => ({
      balloons: Array.from({ length: model.made }, (_, i) =>
        Scene.child(BalloonLogic, { key: String(i), props: { lift: model.at } }))
    }),
    on: { Do: $ => $.evolve({ made: n => n + 1 }) },
    step: $ => $.evolve({ at: n => n + 1 })
  })

  it("is shown where it is, and a scene that does not exist nowhere", () =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      let seen: (number | undefined)[] = [], between: (number | undefined)[] = []
      const drawn = (...values: (number | undefined)[]) => expect([seen, between]).toEqual([values, values])
      const FairPanel = Canvas.scene(FairLogic).make({
        view: h => {
          seen = [h.lerp(Balloon, "0", m => m.size), h.lerp(Balloon, "0", m => m.lift), h.lerp(Balloon, "1", m => m.size)]
          between = [
            h.between(Balloon, "0", m => m.size, numbers), h.between(Balloon, "0", m => m.lift, numbers),
            h.between(Balloon, "1", m => m.size, numbers)
          ]
          return null
        }
      })
      const story = yield* Story.run(Canvas.scene(Page.logic({ children: () => ({ fair: Session.local(FairLogic) }) })).make({
        size: [10, 10], view: h => h.children.fair(FairPanel)
      }), { actions: [Pad] })
      yield* story.tick()
      yield* paint(story, Fair, FairPanel, 0.5)
      drawn(undefined, undefined, undefined)
      yield* story.hold(0, Pad.Do, true)
      yield* story.tick()
      yield* paint(story, Fair, FairPanel, 0.5)
      drawn(100, 2, undefined)
      // What a scene shares may come from its props, so those are the ones of the last tick as well.
      yield* story.tick()
      yield* paint(story, Fair, FairPanel, 0.5)
      drawn(105, 2.5, undefined)
    }))))

  it("does not go on from the match that was at its place before", () =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      class Toggle extends Message.make("Toggle") {}
      const Menu = Scene.local({ name: "Menu", accepts: [Toggle], model: Schema.Struct({ playing: Schema.Boolean }) })
      let seen: (number | undefined)[] = []
      const view = Canvas.scene(Menu.logic({
        uses: [Scene.optional(Duel)],
        init: () => ({ playing: true }),
        children: ({ model }) => ({ duel: model.playing && Session.local(DuelLogic) }),
        on: { Toggle: $ => $.evolve({ playing: playing => !playing }) }
      })).make({
        size: [10, 10],
        view: h => (seen = [h.lerp(Duel, m => m.mine), h.predicted.lerp(Duel, m => m.mine)], null)
      })
      const Panel = Canvas.scene(DuelLogic).make({ view: h => (seen.push(h.lerp(m => m.mine)), null) })
      const story = yield* Story.run(view, { actions: [Pad] })
      const toggle = Effect.gen(function*() {
        yield* story.send(Menu, new Toggle())
        yield* story.tick()
        yield* paint(story, Menu, view, 0.5)
      })
      yield* story.hold(0, Pad.Go, true)
      yield* story.tick(9)
      yield* story.hold(0, Pad.Go, false)
      yield* toggle
      expect(seen).toEqual([undefined, undefined])
      yield* toggle
      yield* paint(story, Duel, Panel, 0.5)
      expect(seen).toEqual([0, 0, 0])
    }))))
})

describe("a session that predicts", () => {
  /** What one frame shows of the two walkers, and of the rival what is confirmed and what the duel's own view draws. */
  interface Frame {
    readonly mine: number
    readonly theirs: number
    readonly agreed: number
    readonly own: number
    readonly ownAgreed: number
    readonly between: readonly (number | undefined)[]
  }

  /** Draw one tick from its first moment to its last. */
  const frames = (room: Room, { view, seen }: ReturnType<typeof pageOf>) =>
    Effect.forEach([0, 0.25, 0.5, 0.75, 1], alpha => Effect.gen(function*() {
      yield* paint(room.story, Page, view, alpha)
      return {
        mine: seen.shown[0]!, theirs: seen.shown[1]!, agreed: seen.agreed[1]!,
        own: inside.own, ownAgreed: inside.agreed!, between: [...inside.between, ...seen.between]
      } satisfies Frame
    }))

  /** Each frame at the start of a tick shows what the last one of the tick before it did. */
  const joined = (ticks: readonly (readonly Frame[])[]) => {
    for (const [i, tick] of ticks.entries()) if (i > 0) expect(tick[0]).toEqual(ticks[i - 1]!.at(-1))
  }

  const run = (
    test: (room: Room, page: ReturnType<typeof pageOf>) => Effect.Effect<void, unknown, Scope.Scope | Session.Transport>
  ) => {
    const page = pageOf()
    return inRoom(online, Story.run(page.view, { actions: [Pad] }), room => test(room, page))
  }

  it("glides once from a guess the room corrected to what is right", () => run((room, page) => Effect.gen(function*() {
    const { story, beat } = room
    const ticks: (readonly Frame[])[] = []
    // The rival walks for a while and then stops. The page goes on guessing that they walk.
    for (let i = 0; i < 40; i++) {
      yield* story.tick()
      ticks.push(yield* frames(room, page))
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
    // A view inside the session blends the same prediction, and the confirmed model beside it never goes back.
    for (const { theirs, agreed, own, ownAgreed, between } of ticks.flat()) {
      expect([own, ownAgreed]).toEqual([theirs, agreed])
      expect(between).toEqual([theirs, agreed, theirs, agreed])
    }
    const agreed = ticks.flat().map(frame => frame.agreed)
    expect(agreed).toEqual([...agreed].sort((a, b) => a - b))
    expect(agreed.at(-1)).toBe(end)
    // It is drawn between two ticks as well, and not only at each of them.
    expect(agreed.some(x => x % step !== 0)).toBe(true)
  })))

  it("stands still in a tick it skips for the room, and never steps back", () => run((room, page) => Effect.gen(function*() {
    const { story, beat } = room
    const ticks: (readonly Frame[])[] = [], at: number[] = []
    yield* story.hold(0, Pad.Go, true)
    // The room goes quiet for a while, so the page runs out of ticks it may predict.
    for (let i = 0; i < 30; i++) {
      yield* story.tick()
      at.push((yield* story.view(Duel))!.tick)
      ticks.push(yield* frames(room, page))
      if (i < 5 || i > 20) yield* beat()
    }
    const skipped = ticks.filter((_, i) => i > 0 && at[i] === at[i - 1])
    expect(skipped.length).toBeGreaterThan(3)
    for (const tick of skipped) expect(new Set(tick.map(frame => frame.mine)).size).toBe(1)
    joined(ticks)
    const mine = ticks.flat().map(frame => frame.mine)
    expect(mine).toEqual([...mine].sort((a, b) => a - b))
    expect(mine.at(-1)).toBeGreaterThan(mine[0]!)
  })))
})
