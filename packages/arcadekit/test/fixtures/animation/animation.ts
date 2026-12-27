import { Effect, Option } from "effect"
import { Input, Message, Node, Seat, Session, Tick } from "arcadekit"
import { Animation } from "arcadekit/animation"

export const sheet = Animation.sheet({ width: 160, height: 240, columns: 4, rows: 2 })
export const Pip = Animation.sprites({
  sheet, initial: "Wait",
  clips: {
    Wait: { frames: [0, 1, 0, { frame: 2, ticks: 3 }], ticks: 12, blend: 2 },
    Leap: { frames: [3, 4, 5, 6, 5, 4, 7], ticks: 3, blend: 2, next: "Wait", markers: { Catch: 10 } }
  }
})
class Jumped extends Message.make("Jumped") {}
class Delivered extends Message.make("Delivered") {}
class Busy extends Message.make("Busy") {}
class Landed extends Message.make("Landed") {}
/** One control for the whole page: it starts a run, flaps during it and starts the next one after it. */
export const Wings = Input.actions("Wings", { Flap: Input.button() })
export const WingsKeys = Input.bind(Wings, { Flap: [Input.key("Space")] })
export const flight = 72
export const deliveries = 5
export const end = flight * deliveries
export const inReach = (tick: number) => Math.abs(tick % flight - 36) <= 7
/** The rate the host ticks the ledge at. */
export const clock = Tick.fixed(30)
export class Post extends Node.Service<Post>()("PuffinPost", {
  make: Effect.fnUntraced(function*() {
    const tick = yield* Node.state(0)
    const score = yield* Node.state(0)
    const last = yield* Node.state(-1)
    // The post counts the tick before the bird moves in it, because a node processes before its children.
    yield* Node.process(Effect.gen(function*() {
      yield* tick.update(n => n + 1)
      if ((yield* tick.get) === end) yield* Node.announce(new Landed())
    }))
    const puffin = yield* Animation.add("Puffin", Pip)
    yield* Node.connect(puffin.markers.Catch, Effect.fnUntraced(function*() {
      const now = yield* tick.get
      if (now > end || !inReach(now)) return
      yield* score.update(n => n + 1)
      yield* last.set(now)
      yield* Node.announce(new Delivered())
    }))
    yield* Node.connect(Input.pressed(Wings.Flap), Effect.fnUntraced(function*() {
      if ((yield* puffin.clip) === "Leap" || (yield* tick.get) >= end) return yield* Node.announce(new Busy())
      yield* puffin.play("Leap")
      yield* Node.announce(new Jumped())
    }))
    return { score: score.get, last: last.get, pose: puffin.pose }
  })
}) {}
export const PostGame = Node.simulation(Post, { input: [Wings], players: 1, emits: [Jumped, Busy, Delivered, Landed] })

/** One bag of letters, as a session of its own. Playing again opens a new one. */
export class Run extends Node.Service<Run>()("Run", {
  make: Effect.fnUntraced(function*({ flying }: { readonly flying: Effect.Effect<boolean> }) {
    return { match: yield* Session.add("Post", PostGame, { frozen: Effect.map(flying, on => !on) }) }
  })
}) {}

export class Ledge extends Node.Service<Ledge>()("Ledge", {
  make: Effect.fnUntraced(function*() {
    const flying = yield* Node.state(false)
    const flown = yield* Node.state(false)
    const runs = yield* Node.group("Runs", Run, ({ match }) => Node.connect(match.heard(Landed), () => flying.set(false)))
    const open = Effect.andThen(runs.free(), runs.spawn({ flying: flying.get }))
    yield* open
    // During a run the post hears the flap itself. Between runs its session is frozen, and a flap starts the next one.
    yield* Node.connect(Seat.anyone.pressed(Wings.Flap), Effect.fnUntraced(function*() {
      if (yield* flying.get) return
      yield* open
      yield* flying.set(true)
      yield* flown.set(true)
    }))
    return {
      flying: flying.get, flown: flown.get,
      score: Effect.flatMap(runs.all, ([run]) => Effect.map(run!.match.predicted(post => post.score), Option.getOrElse(() => 0)))
    }
  })
}) {}
