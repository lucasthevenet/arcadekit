/**
 * What a page keeps of a prediction. Its own state is never rolled back, so it has to know that a value came from a tick
 * that may still turn out to be another one. Asked for what is confirmed, it says so, and does not pass the guess on.
 */
import { Cause, Effect, Exit, Layer, Option } from "effect"
import { describe, expect, it } from "vitest"
import { Input, Mode, Node, Node2D, Player, Seat, Session } from "arcadekit"
import { Browser } from "arcadekit/browser"
import { Component, Field, Phase, Prefab, Query, System, World } from "arcadekit/ecs"
import { Body, Body2D, Shape } from "arcadekit/physics/2d"
import { Rapier2D } from "@arcadekit/rapier/2d"
import { Timeline, Tween } from "arcadekit/timeline"
import { Story } from "arcadekit/testing"
import { inRoom, pressing } from "./page-room.ts"
import { many } from "./hosting.ts"

const Pad = Input.actions("Table", { Grab: Input.button() })
const PadKeys = Input.bind(Pad, { Grab: [Input.key("KeyE")] })

/** It belongs to the first member who grabs it, and moves to the side of that one. */
class Prize extends Node.Service<Prize>()("Prize", {
  make: Effect.gen(function*() {
    const owner = yield* Node.state<string | null>(null), taken = yield* Node.signal<string>()
    const place = yield* Node2D.place({ x: 0, y: 0 })
    yield* Node.connect(Player.anyone.pressed(Pad.Grab), Effect.fnUntraced(function*({ by }) {
      if ((yield* owner.get) !== null) return
      yield* owner.set(by)
      yield* place.set({ x: by === "0" ? -10 : 10, y: 0, angle: 0 })
      yield* taken.emit(by)
    }))
    return { owner: owner.get, taken, pose: place.get }
  })
}) {}
const table = many(Node.simulation(Prize, { input: [Pad] }), { room: "room", seats: 2 })
const open = Session.add("Table", table.game, { at: Session.room("room") })

type Seen = Node.Observed<typeof Prize>
type Match = Effect.Success<typeof open>
/** Something that a node of the page keeps about "the prize is mine", which the room never agrees to. */
type Keep = (prize: Seen, match: Match) => Effect.Effect<Effect.Effect<boolean, never, any>, never, any>

/**
 * What a node that follows the prize gets on every tick, when it asks for the confirmed value of what it keeps. With
 * `apart` it follows nothing, so it only knows what it asks the match.
 */
const answers = async (keep: Keep, apart = false) => {
  const all: Exit.Exit<boolean | undefined>[] = []
  let match!: Match
  const ask = (prize: Seen) => Effect.gen(function*() {
    const kept = yield* keep(prize, match)
    yield* Node.process(Effect.map(Effect.exit(Node.confirmed(kept)), answer => void all.push(answer)))
  }) as Effect.Effect<void, never, Node.Making>
  class PrizeView extends Node.Service<PrizeView>()("PrizeView", { make: ask }) {}
  class Apart extends Node.Service<Apart>()("Apart", { make: Effect.suspend(() => ask(undefined as never)) }) {}
  class Page extends Node.Service<Page>()("Page", {
    make: Effect.gen(function*() {
      match = yield* open
      yield* apart ? Apart.add("Apart") : Node.follow(Prize, PrizeView, { in: match })
    })
  }) {}
  // The solver lasts as long as the page does.
  const run = Effect.flatMap(Effect.orDie(Layer.build(Rapier2D.layer)), solver =>
    Story.run(Browser.node(Page, h => h.div())).pipe(Effect.provide(Input.layer(PadKeys)), Effect.provide(solver)))
  await inRoom(table, run, ({ story, beat, host }) =>
    Effect.gen(function*() {
      // Both grab it. The rival was first, and the page hears of that some ticks later.
      yield* story.hold(0, Pad.Grab, true)
      for (let i = 0; i < 20; i++) {
        yield* Effect.orDie(story.tick())
        yield* beat(1, i === 0 ? pressing(Pad.Grab) : Input.neutral)
      }
      expect(host.session.read(prize => prize.owner)).toBe("1")
    }))
  return {
    told: [...new Set(all.filter(Exit.isSuccess).map(({ value }) => value))],
    refused: [...new Set(all.filter(Exit.isFailure).map(({ cause }) => String(Cause.squash(cause))))]
  }
}

const isMine = (owner: string | null) => owner === "0"
/** Counts the ones it has. */
class Toast extends Node.Service<Toast>()("Toast", {
  make: ({ mine = false }: { readonly mine?: boolean }) => Effect.map(Node.state(mine), mine => ({ mine: mine.get }))
}) {}
class Row extends Node.Service<Row>()("Row", { make: (row: Node.Reading<string>) => Effect.succeed({ row }) }) {}

const Spark = Component.struct("Spark", { heat: Field.f32() }), Hot = Prefab.make("Hot", { spark: Spark })
const Sparks = World.define({ components: [Spark], systems: [] })

const hot = Query.make({ write: { spark: Spark } })
const Heat = System.define("Heat", { phase: Phase.motion, query: hot }).make(({ rows, dt }) => { rows.forEach(({ spark }) => { spark.heat += dt }) })
const Heated = World.define({ components: [Spark], systems: [Heat] })

/** A ball that moves by itself, and hears what it touches. */
class Ball extends Node.Service<Ball>()("Ball", {
  make: ({ x, vx, scale = Effect.succeed(1) }: { readonly x: number; readonly vx: number; readonly scale?: Effect.Effect<number> }) => Effect.gen(function*() {
    const body = yield* Body2D.make(Body.dynamic({ shape: Shape.circle(1), gravityScale: 0 }), { x, y: 0, vx }), touched = yield* Node.state(false)
    yield* Node.timeScale(scale)
    yield* Node.connect(body.entered, () => touched.set(true))
    return { ...body, touched: touched.get }
  })
}) {}
/** A ball that only goes on while a page thinks that it has the prize. */
const rolling = (owner: Effect.Effect<string | null>, x = 0) =>
  Ball.add("Mine", { x, vx: 6, scale: Effect.map(owner, owner => isMine(owner) ? 1 : 0) })

const guesses: Record<string, Keep> = {
  "a world of entities": ({ taken }) => Effect.gen(function*() {
    const sparks = yield* World.add("Sparks", Sparks)
    yield* Node.connect(taken, by => sparks.change(world => { if (isMine(by)) world.spawn(Hot, { spark: { heat: 1 } }) }))
    return Effect.map(sparks.view, sparks => sparks.size > 0)
  }),
  "a handler of its signal": ({ taken }) => Effect.gen(function*() {
    const mine = yield* Node.state(false)
    yield* Node.connect(taken, by => mine.set(isMine(by)))
    return mine.get
  }),
  "a process that reads it": ({ owner }) => Effect.gen(function*() {
    const mine = yield* Node.state(false)
    yield* Node.process(Effect.flatMap(owner, owner => mine.set(isMine(owner))))
    return mine.get
  }),
  "a process that asks the match": (_, match) => Effect.gen(function*() {
    const mine = yield* Node.state(false)
    yield* Node.process(Effect.flatMap(match.predicted(prize => prize.owner), owner => mine.set(isMine(Option.getOrNull(owner)))))
    return mine.get
  }),
  "where it is": () => Effect.gen(function*() {
    const mine = yield* Node.state(false)
    yield* Node.process(Effect.flatMap(Node2D.pose, ({ x }) => mine.set(x < 0)))
    return mine.get
  }),
  "something else that it keeps": ({ taken }) => Effect.gen(function*() {
    const first = yield* Node.state(false), second = yield* Node.state(false)
    yield* Node.connect(taken, by => first.set(isMine(by)))
    yield* Node.process(Effect.flatMap(first.get, second.set))
    return second.get
  }),
  "a signal of the page": ({ taken }) => Effect.gen(function*() {
    const mine = yield* Node.state(false), won = yield* Node.signal<boolean>()
    yield* Node.connect(won, mine.set)
    yield* Node.connect(taken, by => won.emit(isMine(by)))
    return mine.get
  }),
  "a timer": ({ taken }) => Effect.gen(function*() {
    const mine = yield* Node.state(false), soon = yield* Node.timer("20 millis", mine.set(true))
    yield* Node.connect(taken, by => isMine(by) ? soon.start() : Effect.void)
    return mine.get
  }),
  "a tween": ({ taken }) => Effect.gen(function*() {
    const shade = yield* Tween.make(0)
    yield* Node.connect(taken, by => shade.to(isMine(by) ? 1 : 0, "20 millis"))
    return Effect.map(shade.get, shade => shade > 0.5)
  }),
  "the end of a tween": ({ taken }) => Effect.gen(function*() {
    const mine = yield* Node.state(false), shade = yield* Tween.make(0)
    yield* Node.connect(taken, by => isMine(by) ? shade.to(1, "20 millis") : Effect.void)
    yield* Node.connect(shade.arrived, () => mine.set(true))
    return mine.get
  }),
  "a call of a timeline": ({ taken }) => Effect.gen(function*() {
    const mine = yield* Node.state(false)
    const show = yield* Timeline.make({ play: Timeline.sequence(Timeline.wait("20 millis"), Timeline.call(mine.set(true))), autoplay: false })
    yield* Node.connect(taken, by => isMine(by) ? show.play : Effect.void)
    return mine.get
  }),
  "a process that a time scale lets run": ({ owner }) => Effect.gen(function*() {
    const mine = yield* Node.state(false)
    yield* Node.timeScale(Effect.map(owner, owner => isMine(owner) ? 1 : 0))
    yield* Node.process(mine.set(true))
    return mine.get
  }),
  "a timer that a time scale lets run": ({ owner }) => Effect.gen(function*() {
    const mine = yield* Node.state(false)
    yield* Node.timeScale(Effect.map(owner, owner => isMine(owner) ? 1 : 0))
    yield* Node.after("20 millis", mine.set(true))
    return mine.get
  }),
  "what is left of a timer under a time scale": ({ owner }) => Effect.gen(function*() {
    yield* Node.timeScale(Effect.map(owner, owner => isMine(owner) ? 1 : 0))
    const timer = yield* Node.timer("1 minute")
    yield* Node.connect(Seat.anyone.pressed(Pad.Grab), () => timer.start())
    return Effect.map(timer.left, left => left > 0 && left < 60)
  }),
  "a tween under a time scale": ({ owner }) => Effect.gen(function*() {
    const shade = yield* Tween.make(0)
    yield* Node.timeScale(Effect.map(owner, owner => isMine(owner) ? 1 : 0))
    yield* Node.connect(Seat.anyone.pressed(Pad.Grab), () => shade.to(1, "20 millis"))
    return Effect.map(shade.get, shade => shade > 0.5)
  }),
  "a timeline under a time scale": ({ owner }) => Effect.gen(function*() {
    const show = yield* Timeline.make({ from: { x: 0 }, play: Timeline.to("x", 1, "20 millis"), autoplay: true })
    yield* Node.timeScale(Effect.map(owner, owner => isMine(owner) ? 1 : 0))
    return Effect.map(show.values.x, x => x > 0.5)
  }),
  "a world of entities under a time scale": ({ owner }) => Effect.gen(function*() {
    yield* Node.timeScale(Effect.map(owner, owner => isMine(owner) ? 1 : 0))
    const sparks = yield* World.add("Sparks", Heated, world => void world.spawn(Hot, { spark: { heat: 0 } }))
    return Effect.map(sparks.view, sparks => sparks.rows(hot).some(({ spark }) => spark.heat > 0))
  }),
  "where a body is under a time scale": ({ owner }) => Effect.map(rolling(owner), ({ pose }) => Effect.map(pose.get, ({ x }) => x > 0)),
  "how fast a body goes under a time scale": ({ owner }) => Effect.gen(function*() {
    const ball = yield* rolling(owner)
    yield* Node.connect(Seat.anyone.pressed(Pad.Grab), () => ball.push({ x: 1 }))
    return Effect.map(ball.velocity.get, ({ x }) => x > 6)
  }),
  "what a body touches under a time scale": ({ owner }) => Effect.gen(function*() {
    // It begins a hair away from the wall.
    yield* Ball.add("Wall", { x: 2.02, vx: 0 })
    return (yield* rolling(owner)).touched
  }),
  "a time scale below another one": ({ owner }) => Effect.gen(function*() {
    let mine: Effect.Effect<boolean> = Effect.succeed(false)
    class Inner extends Node.Service<Inner>()("Inner", {
      make: Effect.gen(function*() {
        const state = yield* Node.state(false)
        mine = state.get
        yield* Node.timeScale(Effect.succeed(0.5))
        yield* Node.process(state.set(true))
      })
    }) {}
    yield* Node.box("Slow", Node.timeScale(Effect.map(owner, owner => isMine(owner) ? 1 : 0)), Inner.add("Inner"))
    return mine
  }),
  "a mode": ({ taken }) => Effect.gen(function*() {
    const phase = yield* Mode.make<{ Lost: void; Won: void }>()("Phase", "Lost", () => ({ Lost: Effect.void, Won: Effect.void }))
    yield* Node.connect(taken, by => phase.go(isMine(by) ? "Won" : "Lost"))
    return Effect.map(phase.now, now => now === "Won")
  }),
  "what is in a mode": ({ taken }) => Effect.gen(function*() {
    let won: Effect.Effect<boolean> = Effect.succeed(false)
    const phase = yield* Mode.make<{ Lost: void; Won: void }>()("Phase", "Lost", () => ({
      Lost: Effect.void, Won: Effect.map(Node.state(true), state => { won = state.get })
    }))
    yield* Node.connect(taken, by => phase.go(isMine(by) ? "Won" : "Lost"))
    return Effect.suspend(() => won)
  }),
  "how many there are": ({ taken }) => Effect.gen(function*() {
    const toasts = yield* Node.group("Toasts", Toast)
    yield* Node.connect(taken, by => isMine(by) ? toasts.spawn({}) : Effect.void)
    return Effect.map(toasts.all, toasts => toasts.length > 0)
  }),
  "every one there is": ({ taken }) => Effect.gen(function*() {
    const toasts = yield* Node.group("Toasts", Toast)
    yield* Node.connect(taken, by => isMine(by) ? toasts.spawn({}) : Effect.void)
    return Effect.map(Node.all(Toast), toasts => toasts.length > 0)
  }),
  "what a node began with": ({ taken }) => Effect.gen(function*() {
    let toast: Effect.Effect<boolean> = Effect.succeed(false)
    const toasts = yield* Node.group("Toasts", Toast)
    yield* Node.connect(taken, by => Effect.map(toasts.spawn({ mine: isMine(by) }), ({ mine }) => { toast = mine }))
    return Effect.suspend(() => toast)
  }),
  "a row of a list": ({ owner }) => Effect.gen(function*() {
    yield* Node.each("Rows", Row, Effect.map(owner, owner => isMine(owner) ? [owner!] : []), row => row)
    return Effect.map(Node.all(Row), rows => rows.length > 0)
  }),
  "the prop of a row": ({ owner }) => Effect.gen(function*() {
    let row: Node.Reading<string> | undefined
    class Kept extends Node.Service<Kept>()("Kept", { make: (item: Node.Reading<string>) => Effect.sync(() => { row = item }) }) {}
    yield* Node.each("Rows", Kept, Effect.map(owner, owner => [owner ?? "nobody"]), () => "one")
    return Effect.suspend(() => row ? Effect.map(row, isMine) : Effect.succeed(false))
  })
}

/** The same for a node whose own place is all that says so. */
const apart: Record<string, Keep> = {
  "where a node is that is bound to it": (_, match) => Effect.gen(function*() {
    const mine = yield* Node.state(false)
    yield* Node2D.bind(Effect.map(match.predicted(prize => prize.pose), Option.getOrUndefined))
    yield* Node.process(Effect.flatMap(Node2D.pose, ({ x }) => mine.set(x < 0)))
    return mine.get
  }),
  "where a node is that was put there": (_, match) => Effect.gen(function*() {
    const mine = yield* Node.state(false), place = yield* Node2D.place({ x: 0, y: 0 })
    yield* Node.process(Effect.flatMap(match.predicted(prize => prize.pose), pose => Option.isSome(pose) ? place.set(pose.value) : Effect.void))
    yield* Node.process(Effect.flatMap(Node2D.pose, ({ x }) => mine.set(x < 0)))
    return mine.get
  })
}

describe("what a page keeps of a prediction", () => {
  it.each(Object.entries({ ...guesses, ...apart }))("does not pass for confirmed: %s", async (how, keep) => {
    const { told, refused } = await answers(keep, how in apart)
    expect(told).not.toContain(true)
    expect(refused).toEqual([expect.stringContaining("keeps something that was only predicted, so it cannot say what is confirmed")])
  })

  const facts: Record<string, Keep> = {
    "what is read of the game itself": ({ owner }) => Effect.succeed(Effect.map(owner, owner => owner === "1")),
    "a handler of a confirmed signal": ({ taken }) => Effect.gen(function*() {
      const lost = yield* Node.state(false)
      yield* Node.connect(taken.confirmed, by => lost.set(by === "1"))
      return lost.get
    }),
    "a process that asks for the confirmed value": ({ owner }) => Effect.gen(function*() {
      const lost = yield* Node.state(false)
      yield* Node.process(Effect.flatMap(Node.confirmed(owner), owner => lost.set(owner === "1")))
      return lost.get
    }),
    "a process that reads the match": (_, match) => Effect.gen(function*() {
      const lost = yield* Node.state(false)
      yield* Node.process(Effect.flatMap(match.read(prize => prize.owner), owner => lost.set(Option.getOrNull(owner) === "1")))
      return lost.get
    }),
    "beside a handler that hears a guess": ({ taken }) => Effect.gen(function*() {
      const lost = yield* Node.state(false), glow = yield* Node.state(false)
      yield* Node.connect(taken, () => glow.set(true))
      yield* Node.connect(taken.confirmed, by => lost.set(by === "1"))
      return lost.get
    }),
    "a node that reads the prediction while it is made": ({ owner, taken }) => Effect.gen(function*() {
      yield* owner
      const lost = yield* Node.state(false)
      yield* Node.connect(taken.confirmed, by => lost.set(by === "1"))
      return lost.get
    }),
    "a confirmed signal, in a node whose time follows a prediction": ({ owner, taken }) => Effect.gen(function*() {
      const lost = yield* Node.state(false)
      yield* Node.timeScale(Effect.map(owner, owner => isMine(owner) ? 1 : 0.5))
      yield* Node.connect(taken.confirmed, by => lost.set(by === "1"))
      return lost.get
    }),
    "what a body touches beside one whose time follows a prediction": ({ owner }) => Effect.gen(function*() {
      yield* rolling(owner, -50)
      yield* Ball.add("Wall", { x: 3, vx: 0 })
      return (yield* Ball.add("Other", { x: 0, vx: 6 })).touched
    }),
    "a guess that a fact replaced": ({ taken }) => Effect.gen(function*() {
      const lost = yield* Node.state(false), settled = yield* Node.state(false)
      yield* Node.connect(taken, () => lost.set(true))
      yield* Node.connect(taken.confirmed, by => Effect.andThen(lost.set(by === "1"), settled.set(true)))
      return Effect.flatMap(settled.get, settled => settled ? lost.get : Effect.succeed(false))
    }),
    "a member that a fact added": ({ taken }) => Effect.gen(function*() {
      const toasts = yield* Node.group("Toasts", Toast)
      yield* Node.connect(taken.confirmed, () => toasts.spawn({}))
      return Effect.map(toasts.all, toasts => toasts.length > 0)
    }),
    "a press at this machine": ({ taken }) => Effect.gen(function*() {
      const glow = yield* Node.state(false), pressed = yield* Node.state(false)
      yield* Node.connect(taken, () => glow.set(true))
      yield* Node.connect(Seat.anyone.pressed(Pad.Grab), () => pressed.set(true))
      return pressed.get
    })
  }
  it.each(Object.entries(facts))("is not taken for one: %s", async (_, keep) => {
    expect(await answers(keep)).toEqual({ told: [false, true], refused: [] })
  })

  it("says that a node is still there until every machine has its end", async () => {
    // The page predicts that the coin is taken, and the room says the same some ticks later.
    class Coin extends Node.Service<Coin>()("Coin", { make: Effect.succeed({}) }) {}
    class Floor extends Node.Service<Floor>()("Floor", {
      make: Effect.gen(function*() {
        const coins = yield* Node.group("Coins", Coin)
        yield* coins.spawn()
        yield* Node.connect(Player.anyone.pressed(Pad.Grab), () => coins.free())
        return { coins: Effect.map(coins.all, coins => coins.length) }
      })
    }) {}
    const floor = many(Node.simulation(Floor, { input: [Pad] }), { room: "room", seats: 2 }), seen: unknown[] = []
    class CoinView extends Node.Service<CoinView>()("CoinView", {
      make: (_: Node.Observed<typeof Coin>) => Effect.gen(function*() {
        yield* Node.ending(Effect.never)
        yield* Node.process(Effect.map(Effect.all([Node.leaving, Node.confirmed(Node.leaving)]), both => void seen.push(both.join("/"))))
      })
    }) {}
    class Page extends Node.Service<Page>()("Page", {
      make: Effect.gen(function*() {
        yield* Node.follow(Coin, CoinView, { in: yield* Session.add("Floor", floor.game, { at: Session.room("room") }) })
      })
    }) {}
    await inRoom(floor, Story.run(Browser.node(Page, h => h.div())).pipe(Effect.provide(Input.layer(PadKeys))), ({ story, play }) =>
      Effect.gen(function*() {
        yield* story.hold(0, Pad.Grab, true)
        yield* play(15)
      }))
    expect([...new Set(seen)]).toEqual(["false/false", "true/false", "true/"])
  })
})
