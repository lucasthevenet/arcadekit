/**
 * Rally Bay: a court with a paddle on each side and a ball between them, which every machine in the room runs.
 *
 * The first member of the match plays coral and the second one blue. A side the room has given nobody is played by the
 * court itself. This one file serves the authority behind a WebSocket and the client in the page.
 */
import { Effect, Random, Schema } from "effect"
import { Input, Message, Node, Node2D, Player } from "arcadekit"

/**
 * The room both ends name. A session takes the match id from the room its page asked for, so the page and the
 * server have to agree on it: the signature tells two builds apart, not the name.
 */
export const room = "bay"

/** The playfield inside the surface, in fractions of it, so a finger dragged over the court aims a paddle. */
const field = { x: 60 / 920, y: 45 / 490, width: 800 / 920, height: 400 / 490 }

export const Pad = Input.actions("Rally", {
  Aim: Input.axis([
    Input.pointer("y", { zone: field }),
    Input.keys("ArrowUp", "ArrowDown"),
    Input.keys("KeyW", "KeyS"),
    Input.padAxis("LeftY")
  ], { steps: 127 }),
  /** A control is in hand. While none is, the paddle stays where it was sent. */
  Hold: Input.button([
    Input.press({ zone: field }), Input.key("ArrowUp"), Input.key("ArrowDown"),
    Input.key("KeyW"), Input.key("KeyS")
  ]),
  /** One step of the page's own arrow buttons. */
  Nudge: Input.choice({ by: Schema.Int }),
  Serve: Input.button([Input.key("Space"), Input.pad("South")])
})

export class Served extends Message.make("Served", { by: Player.Id }) {}

export type Side = "coral" | "blue"
const middle = { x: 400, y: 200 }
/** How far from the middle of the court a paddle reaches. */
const reach = 152
const clamp = (n: number, limit: number) => Math.max(-limit, Math.min(n, limit))
const reached = (y: number) => middle.y + clamp(y - middle.y, reach)

/** What the ball and the paddles ask of the court they are on. */
export class Court extends Node.Contract<Court, {
  readonly ball: Effect.Effect<Node2D.Pose>
  /** How high the paddle of a side stands. */
  readonly paddle: (side: Side) => Effect.Effect<number>
}>()("RallyBay") {}

/** One side of the court. The member in its slot drives it. While there is none it drifts after the ball, and slower. */
export class Paddle extends Node.Service<Paddle>()("Paddle", {
  make: Effect.fnUntraced(function*({ side, slot }: { readonly side: Side; readonly slot: number }) {
    const place = yield* Node2D.place({ x: side === "coral" ? 38 : 762, y: middle.y })
    /** Where it is going. */
    const goal = yield* Node.state(middle.y)
    const player = Effect.map(Player.all, all => all.find(it => it.slot === slot)?.id)

    yield* Node.connect(Player.anyone.pressed(Pad.Nudge), Effect.fnUntraced(function*({ data, by }) {
      if (by === (yield* player)) yield* goal.update(y => reached(y + data.by))
    }))
    yield* Node.process(Effect.gen(function*() {
      const own = yield* player
      if (own === undefined) yield* goal.set(reached((yield* (yield* Court).ball).y))
      else {
        const { Aim, Hold } = yield* Player.of(own).read(Pad)
        if (Hold) yield* goal.set(middle.y + Aim * reach)
      }
      const to = yield* goal.get, step = (own === undefined ? 210 : 600) * (yield* Node.delta)
      yield* place.update(at => ({ ...at, y: at.y + clamp(to - at.y, step) }))
    }))
    return { side, player, goal: goal.get, y: Effect.map(place.get, at => at.y) }
  })
}) {}

export class Ball extends Node.Service<Ball>()("Ball", {
  make: Effect.fnUntraced(function*() {
    const place = yield* Node2D.place(middle)
    const velocity = yield* Node.state({ x: 0, y: 0 })
    /** Hits since the serve. */
    const rally = yield* Node.state(0)
    /** It went past the paddle of this side. */
    const passed = yield* Node.signal<Side>()

    const rest = Effect.all([place.set({ ...middle, angle: 0 }), velocity.set({ x: 0, y: 0 }), rally.set(0)], { discard: true })
    const serve = Effect.fnUntraced(function*(to: Side) {
      const y = yield* Random.nextBetween(90, 270)
      yield* velocity.set({ x: to === "coral" ? -360 : 360, y: (yield* Random.nextBoolean) ? y : -y })
    })

    yield* Node.process(Effect.gen(function*() {
      let { x: vx, y: vy } = yield* velocity.get
      if (vx === 0) return
      const dt = yield* Node.delta, from = yield* place.get, side = vx < 0 ? "coral" : "blue"
      let x = from.x + vx * dt, y = from.y + vy * dt
      if (y < 10 || y > 390) {
        y = y < 10 ? 20 - y : 780 - y
        vy = -vy
      }
      const line = side === "coral" ? 58 : 742
      const crossed = side === "coral" ? from.x > line && x <= line : from.x < line && x >= line
      const offset = y - (yield* (yield* Court).paddle(side))
      if (crossed && Math.abs(offset) <= 55) {
        x = line
        vx = (side === "coral" ? 1 : -1) * Math.min(660, Math.abs(vx) + 30)
        vy = clamp(offset * 7.5 + Math.sign(vy) * 60, 420)
        yield* rally.update(n => n + 1)
      }
      yield* place.set({ ...from, x, y })
      yield* velocity.set({ x: vx, y: vy })
      if (x < 0 || x > 800) yield* passed.emit(side)
    }))
    return { at: place.get, velocity: velocity.get, rally: rally.get, passed, rest, serve }
  })
}) {}

export const RallyBay = Node.implement(Court, {
  make: Effect.fnUntraced(function*() {
    const score = yield* Node.state({ coral: 0, blue: 0 })
    const playing = yield* Node.state(false)
    const coral = yield* Paddle.add("Coral", { side: "coral", slot: 0 })
    const blue = yield* Paddle.add("Blue", { side: "blue", slot: 1 })
    const ball = yield* Ball.add("Ball")
    /** The sides take turns at the serve. */
    const serving = yield* Node.timer("1 second", Effect.flatMap(score.get, now =>
      ball.serve((now.coral + now.blue) % 2 ? "coral" : "blue")))

    yield* Node.connect(Player.anyone.pressed(Pad.Serve), Effect.fnUntraced(function*({ by }) {
      if (yield* playing.get) return
      yield* playing.set(true)
      yield* score.set({ coral: 0, blue: 0 })
      yield* serving.start("333 millis")
      yield* Node.announce(new Served({ by }))
    }))
    yield* Node.connect(ball.passed, Effect.fnUntraced(function*(side) {
      yield* ball.rest
      yield* score.update(now => side === "coral" ? { ...now, blue: now.blue + 1 } : { ...now, coral: now.coral + 1 })
      const now = yield* score.get
      if (Math.max(now.coral, now.blue) < 5) yield* serving.start()
      else yield* playing.set(false)
    }))
    // Nobody is left, so the rally stops and the court waits for the next serve.
    yield* Node.connect(Player.left, Effect.fnUntraced(function*() {
      if ((yield* Player.all).length > 0) return
      yield* Effect.all([playing.set(false), serving.stop, ball.rest], { discard: true })
    }))
    return {
      ball: ball.at, paddle: side => (side === "coral" ? coral : blue).y,
      velocity: ball.velocity, rally: ball.rally, serving: serving.left,
      score: score.get, playing: playing.get, paddles: { coral, blue },
      /** The side that has won, until the next serve. */
      won: Effect.map(score.get, ({ coral, blue }): Side | undefined => coral === 5 ? "coral" : blue === 5 ? "blue" : undefined)
    }
  })
})

export const CourtGame = Node.simulation(RallyBay, { input: [Pad], emits: [Served] })
