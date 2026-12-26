/** Tanks: a match of players who drive, aim and shoot, written as a tree of nodes. */
import { Effect, Option, Random, Schema } from "effect"
import { Input, Message, Node, Node2D, Player } from "arcadekit"
import { Body, Body2D, Shape } from "arcadekit/physics/2d"

export const Drive = Input.actions("Drive", {
  Steer: Input.axis([Input.keys("KeyA", "KeyD")], { steps: 100 }),
  Gas: Input.axis([Input.keys("KeyS", "KeyW")], { steps: 100 }),
  Fire: Input.button([Input.key("Space")])
})

export class Wrecked extends Message.make("Wrecked", { player: Schema.String }) {}

/** A small scene that tanks and crates share. */
export class Health extends Node.Service<Health>()("Health", {
  make: Effect.fnUntraced(function*({ max }: { readonly max: number }) {
    const points = yield* Node.state(max)
    const died = yield* Node.signal()
    const damage = Effect.fnUntraced(function*(amount: number) {
      const before = yield* points.get, after = Math.max(0, before - amount)
      yield* points.set(after)
      if (before > 0 && after === 0) yield* died.emit()
    })
    return { points: points.get, died, damage }
  })
}) {}

/** What the match offers to the nodes in it. How it is made is at the end of this file. */
export class Match extends Node.Contract<Match, {
  readonly shoot: (from: Node2D.Pose, by: Node.Ref) => Effect.Effect<void>
  readonly wrecks: Effect.Effect<number>
}>()("Match") {}

const round = Body.dynamic({ shape: Shape.circle(0.15), gravityScale: 0, ccd: true, density: 0.2 })

export class Shell extends Node.Service<Shell>()("Shell", {
  make: Effect.fnUntraced(function*({ from, by }: { readonly from: Node2D.Pose; readonly by: Node.Ref }) {
    const body = yield* Body2D.make(round, {
      ...from, vx: Math.cos(from.angle) * 30, vy: Math.sin(from.angle) * 30
    })
    yield* Node.connect(body.entered, Effect.fnUntraced(function*(other) {
      if (other.node === by.node) return
      const health = yield* Node.part(other, Health)
      if (Option.isSome(health)) yield* health.value.damage(1)
      yield* Node.free
    }))
    yield* Node.after("1.5 seconds", Node.free)
    return { pose: body.pose.get }
  })
}) {}

/** A turret is a scene of its own. It goes where its tank goes, and shoots into the match it is played in. */
export class Turret extends Node.Service<Turret>()("Turret", {
  make: Effect.fnUntraced(function*({ at, by }: { readonly at: Node2D.At; readonly by: Node.Ref }) {
    yield* Node2D.place(at)
    const loading = yield* Node.timer("250 millis")
    const fired = yield* Node.signal()
    const trigger = yield* Node.signal()
    yield* Node.connect(trigger, Effect.fnUntraced(function*() {
      if ((yield* loading.left) > 0) return
      yield* loading.start()
      const match = yield* Match
      yield* match.shoot(yield* Node2D.pose, by)
      yield* fired.emit()
    }))
    return { fire: trigger.emit(), fired, loading: loading.left }
  })
}) {}

const hull = Body.dynamic({
  shape: Shape.box(1.6, 1), gravityScale: 0, linearDamping: 2, angularDamping: 4, restitution: 0.2
})

export class Tank extends Node.Service<Tank>()("Tank", {
  make: Effect.fnUntraced(function*({ player, at }: { readonly player: Player.Id; readonly at: Node2D.Pose }) {
    const body = yield* Body2D.make(hull, at)
    const health = yield* Health.add("Health", { max: 3 })
    const turret = yield* Turret.add("Turret", { at: { x: 1.1, y: 0 }, by: yield* Node.self })
    yield* Node.connect(Node.pressed(Drive.Fire, player), () => turret.fire)
    yield* Node.connect(turret.fired, Effect.fnUntraced(function*() {
      const { angle } = yield* body.pose.get
      yield* body.push({ x: -Math.cos(angle) * 0.4, y: -Math.sin(angle) * 0.4 })
    }))
    yield* Node.connect(health.died, () => Effect.andThen(Node.announce(new Wrecked({ player })), Node.free))
    yield* Node.process(Effect.gen(function*() {
      const { Steer, Gas } = yield* Node.input(Drive, player)
      const { angle } = yield* body.pose.get
      yield* body.push({ x: Math.cos(angle) * Gas * 0.5, y: Math.sin(angle) * Gas * 0.5, angular: Steer * 0.06 })
    }))
    return { player, pose: body.pose.get, health: health.points, wrecked: health.died }
  })
}) {}

export const MatchScene = Node.implement(Match, {
  make: Effect.fnUntraced(function*({ crates }: { readonly crates: number }) {
    yield* Body2D.setup({ gravity: { x: 0, y: 0 } })
    const shells = yield* Node.group("Shells", Shell)
    const wrecks = yield* Node.state(0)
    const tanks = yield* Node.group("Tanks", Tank, ({ wrecked }) =>
      Node.connect(wrecked, () => wrecks.update(n => n + 1)))
    const boxes = yield* Node.group("Crates", Crate)
    for (let i = 0; i < crates; i++) yield* boxes.spawn({ x: i * 2 - crates, y: 6 })

    yield* Node.connect(Node.joined, Effect.fnUntraced(function*(player) {
      const { slot } = (yield* Player.all).find(({ id }) => id === player)!
      yield* tanks.spawn({ player, at: { x: slot * 10 - 5, y: 0, angle: slot * Math.PI } })
    }))
    yield* Node.connect(Node.left, player => tanks.free(tank => tank.player === player))
    // Something the match does by chance: it is the same chance on every machine.
    yield* Node.every("500 millis", Effect.gen(function*() {
      if ((yield* boxes.all).length < crates) yield* boxes.spawn({ x: yield* Random.nextBetween(-8, 8), y: 6 })
    }))
    return {
      wrecks: wrecks.get,
      shoot: (from, by) => Effect.asVoid(shells.spawn({ from, by })),
      tanks: tanks.all, shells: shells.all, crates: boxes.all
    }
  })
})

export class Crate extends Node.Service<Crate>()("Crate", {
  make: Effect.fnUntraced(function*(at: { readonly x: number; readonly y: number }) {
    yield* Body2D.make(Body.dynamic({ shape: Shape.box(1, 1), gravityScale: 0, linearDamping: 3 }), at)
    const health = yield* Health.add("Health", { max: 1 })
    yield* Node.connect(health.died, () => Node.free)
  })
}) {}

export const Tanks = Node.simulation(MatchScene, {
  input: [Drive], emits: [Wrecked],
  shows: {
    model: Schema.Struct({ wrecks: Schema.Int }),
    read: match => Effect.map(match.wrecks, wrecks => ({ wrecks }))
  }
})
