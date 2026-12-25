---
title: "Build bigger games with nodes"
topics: [core, physics/2d, browser]
---

A large game is easier to write when each thing in it owns its behavior. A car steers itself, its turret aims itself, and the match only knows that there are cars. Nodes let you write a game that way.

A **node** is an Effect service that is part of a tree. It has state of its own, children, and things it does on each tick. A **scene** is a node that adds other nodes. There is nothing more to it, so a turret is a scene you can put on a car, on a wall, or in a test by itself.

## Write a node

`make` is an Effect that runs once, when the node joins the tree. It declares state, adds children and connects handlers. What it returns is what other nodes can use.

```ts
import { Effect } from "effect"
import { Node } from "arcadekit"

class Health extends Node.Service<Health>()("Health", {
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
```

`Node.state` holds a value. It is saved, rolled back and replayed, and you write no code for that. Do not keep anything in a plain variable: a rollback cannot put it back.

`Node.signal` is how a node says that something happened. `Health` does not know who listens.

## Add children

A car is a body with health and a turret. Children have names, and they go where their parent goes.

```ts
import { Node2D, Input, Message, type Player } from "arcadekit"
import { Body, Body2D, Shape } from "arcadekit/physics/2d"
import { Schema } from "effect"

const Drive = Input.actions("Drive", {
  Steer: Input.axis([Input.keys("KeyA", "KeyD")]),
  Gas: Input.axis([Input.keys("KeyS", "KeyW")]),
  Fire: Input.button([Input.key("Space")])
})
class Wrecked extends Message.make("Wrecked", { player: Schema.String }) {}

class Turret extends Node.Service<Turret>()("Turret", {
  make: Effect.fnUntraced(function*({ at }: { readonly at: Node2D.At }) {
    yield* Node2D.place(at)
    const loading = yield* Node.timer("250 millis")
    const fire = Effect.gen(function*() {
      if ((yield* loading.left) > 0) return
      yield* loading.start()
      const match = yield* Match
      yield* match.shoot(yield* Node2D.pose)
    })
    const trigger = yield* Node.signal()
    yield* Node.connect(trigger, () => fire)
    return { fire: trigger.emit() }
  })
}) {}

const hull = Body.dynamic({ shape: Shape.box(1.6, 1), gravityScale: 0, linearDamping: 2, angularDamping: 4 })

class Car extends Node.Service<Car>()("Car", {
  make: Effect.fnUntraced(function*({ player, x }: { readonly player: Player.Id; readonly x: number }) {
    const body = yield* Body2D.make(hull, { x, y: 0 })
    const health = yield* Health.add("Health", { max: 3 })
    const turret = yield* Turret.add("Turret", { at: { x: 1.1, y: 0 } })

    yield* Node.connect(Node.pressed(Drive.Fire, player), () => turret.fire)
    yield* Node.connect(health.died, () => Effect.andThen(Node.announce(new Wrecked({ player })), Node.free))
    yield* Node.process(Effect.gen(function*() {
      const { Steer, Gas } = yield* Node.input(Drive, player)
      const { angle } = yield* body.pose.get
      yield* body.push({ x: Math.cos(angle) * Gas * 0.5, y: Math.sin(angle) * Gas * 0.5, angular: Steer * 0.06 })
    }))
    return { player, health: health.points, me: yield* Node.self }
  })
}) {}
```

`Node.process` runs on every tick. A node runs before its children, and children run in the order they were added.

`Node.free` ends a node and everything below it. A body, an area and any `Node2D.place` give a node a position. `Node2D.pose` is where the node is in the game, with everything that carries it.

## Ask for a node above

The turret does `yield* Match`. In a handler that finds the match the turret is in, however deep it sits. This is what services do in Effect, and here the tree provides them.

The match adds cars and cars ask for the match, so one of them has to come first. `Node.Contract` says what a node offers, and `Node.implement` says how it is made.

```ts
class Match extends Node.Contract<Match, {
  readonly shoot: (from: Node2D.Pose) => Effect.Effect<void>
}>()("Match") {}

const round = Body.dynamic({ shape: Shape.circle(0.15), gravityScale: 0, ccd: true })

class Shell extends Node.Service<Shell>()("Shell", {
  make: Effect.fnUntraced(function*({ from }: { readonly from: Node2D.Pose }) {
    const body = yield* Body2D.make(round, {
      ...from, vx: Math.cos(from.angle) * 30, vy: Math.sin(from.angle) * 30
    })
    yield* Node.connect(body.entered, Effect.fnUntraced(function*(other) {
      const health = yield* Node.part(other, Health)
      if (health._tag === "Some") yield* health.value.damage(1)
      yield* Node.free
    }))
    yield* Node.after("2 seconds", Node.free)
  })
}) {}

const MatchScene = Node.implement(Match, {
  make: Effect.fnUntraced(function*() {
    yield* Body2D.setup({ gravity: { x: 0, y: 0 } })
    const cars = yield* Node.group("Cars", Car)
    const shells = yield* Node.group("Shells", Shell)
    yield* Node.connect(Node.joined, Effect.fnUntraced(function*(player) {
      const slot = (yield* Node.players).indexOf(player)
      yield* cars.spawn({ player, x: slot * 10 })
    }))
    yield* Node.connect(Node.left, player => cars.free(car => car.player === player))
    return { shoot: from => Effect.asVoid(shells.spawn({ from })), cars: cars.all }
  })
})
```

`Node.group` is a child that holds nodes which come and go. `Node.joined` and `Node.left` say who plays.

`Node.part` finds out what was hit. The shell does not care whether it hit a car or a crate, only whether that has a `Health`.

A game that lacks something does not compile. Put a `Turret` in a tree without a `Match` and the error says that `Match` is not in scope.

## Run it

`Node.simulation` turns the root into something a session runs. List the input its nodes read and the messages they announce.

```ts
import { Session } from "arcadekit"
import { Rapier2D } from "@arcadekit/rapier/2d"

const Game = Node.simulation(MatchScene, { input: [Drive], emits: [Wrecked] })

const run = Effect.gen(function*() {
  const session = yield* Session.run(Session.local(Game))
  yield* session.tick()
}).pipe(Effect.provide(Rapier2D.layer))
```

The same `Game` works with `Session.online`, a replay, a save and a server. A menu or an HTML score cannot reach into the tree. Give `Node.simulation` a `shows` with a schema and an Effect that reads it from the root, and other scenes see that as the model.

## Draw it

Say how each class of nodes looks, and give those views to `h.nodes`. The rules never import a renderer, so a server does not load one.

```ts
import { Browser, Canvas } from "arcadekit/browser"

const CarView = Canvas.node(Car, Effect.fnUntraced(function*(h, car) {
  const health = yield* car.health
  return [
    h.rect("hull", { x: -0.8, y: -0.5, width: 1.6, height: 1, fill: "#2b6cb0" }),
    h.rect("health", { x: -0.8, y: -0.8, width: 1.6 * health / 3, height: 0.15, fill: "#38a169" })
  ]
}))
const TurretView = Canvas.node(Turret, h => h.rect("barrel", { x: 0, y: -0.1, width: 0.6, height: 0.2, fill: "#1a365d" }))
const ShellView = Canvas.node(Shell, h => h.circle("shell", { x: 0, y: 0, radius: 0.15, fill: "#d69e2e" }))

const GameView = Canvas.scene(Game).make({
  size: [640, 360],
  view: h => h.group("world", { transform: [20, 0, 0, 0, 20, 0, 320, 180, 1] }, ...h.nodes(ShellView, CarView, TurretView))
})

export const play = (element: Element) => Effect.runFork(Effect.scoped(
  Browser.run(Browser.game(GameView), element, { actions: [Drive] })
).pipe(Effect.provide(Rapier2D.layer)))
```

A view draws around its own origin. The renderer puts it where the node is and moves it smoothly between ticks. Views draw in tree order. Call `h.nodes` twice for two layers. `h.poseOf(ref)` says where another node is, for a camera that follows a car. The three.js view uses `Node3D` poses. WebGPU has no groups, so there a view draws at `h.pose`.

## Know the rules

- **A node cannot wait.** A tick has to end, and a rollback cannot save something that waits. `Effect.sleep` and promises fail with an error that names the node. Use `Node.after`, `Node.every` or `Node.timer`.
- **Chance and time are those of the match.** `Random` and `Clock` from Effect give the same values on every machine. `Math.random` and `Date.now` do not.
- **`make` cannot look around.** After a rollback a node may be made again, and by then the rest of the game has moved on. Pass what it needs as props, or ask in a handler.
- **State is plain data.** To remember a target, store its `Node.self`, not the node. Give `Node.state` a `schema` for a value JSON does not hold, such as an `Option`.
- **A node costs more than a row of numbers.** About 1,000 nodes that each do something take one or two milliseconds per tick. Use an [ECS world](/guides/ecs/) or [particles](/guides/particles/) for thousands of equal things.

## Test one scene by itself

A scene runs without the game around it. Wrap it in a root that provides what it asks for.

```ts
import { Story } from "arcadekit/testing"

const Range = Node.implement(Match, {
  make: Effect.fnUntraced(function*() {
    const shots = yield* Node.state(0)
    const turret = yield* Turret.add("Turret", { at: { x: 0, y: 0 } })
    yield* Node.process(turret.fire)
    return { shoot: () => shots.update(n => n + 1), shots: shots.get }
  })
})

const RangeGame = Node.simulation(Range)
const firing = Effect.gen(function*() {
  const story = yield* Story.simulate(RangeGame)
  story.tick(60)
  return story.world(RangeGame.contract)?.read(range => range.shots)
})
console.log(Effect.runSync(firing)) // 4
```

`Scene.simulation` and `Scene.local` still work, and menus, sound and loading are local scenes for now. Use nodes for the game itself.
