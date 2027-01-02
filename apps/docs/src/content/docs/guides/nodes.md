---
title: "Build bigger games with nodes"
topics: [core, physics/2d, browser]
---

A large game is easier to write when each thing in it owns its behavior. A car steers itself, its turret aims itself, and the match only knows that there are cars. Nodes let you write a game that way.

A **node** is an Effect service that is part of a tree. It has state of its own, children, and things it does on each tick. A **scene** is a node that adds other nodes. There is nothing more to it, so a turret is a scene you can put on a car, on a wall, or in a test by itself.

This guide builds a match between cars that shoot at each other. Read [A first node](/guides/first-node/) before it if `yield*` and `Node.process` are new to you.

## Write a node

`make` is an Effect that runs when the node joins the tree. It declares state, adds children and connects handlers. What it returns is what other nodes can use. Write it as `Effect.gen(function*() { ... })`, or as `Effect.fn(function*(props) { ... })` when the node has props.

```ts
import { Effect } from "effect"
import { Node } from "arcadekit"

class Health extends Node.Service<Health>()("Health", {
  make: Effect.fn(function*({ max }: { readonly max: number }) {
    const points = yield* Node.state(max)
    const died = yield* Node.signal()
    const damage = Effect.fn("Health.damage")(function*(amount: number) {
      const before = yield* points.get, after = Math.max(0, before - amount)
      yield* points.set(after)
      if (before > 0 && after === 0) yield* died.emit()
    })
    return { points: points.get, died, damage }
  })
}) {}
```

`Node.state` holds a value. It is saved, rolled back and replayed, and you write no code for that. Do not keep anything in a plain variable: a rollback cannot put it back. The [inspector](/guides/inspector/) shows a state under the name that `make` returns it as, so this one is `points`.

`Node.signal` is how a node says that something happened. `Health` does not know who listens. `damage` is a method, which the owner of the health calls. `Effect.fn` gives it a name for traces. Recording a call takes about two microseconds, so use `Effect.fnUntraced` for a function that runs hundreds of times per tick.

## Add children

A car is a body with health and a turret. `Turret.add("Turret", props)` makes one as a child of this node, and gives you what its `make` returned. The children of one node need different names. An error names a node by its path, such as `Match/Red/Turret`.

```ts
import { Node2D, Input, Message, Player } from "arcadekit"
import { Body, Body2D, Shape } from "arcadekit/physics/2d"
import { Schema } from "effect"

const Drive = Input.actions("Drive", {
  Steer: Input.axis(),
  Gas: Input.axis(),
  Fire: Input.button()
})
class Wrecked extends Message.make("Wrecked", { player: Schema.String }) {}

class Turret extends Node.Service<Turret>()("Turret", {
  make: Effect.fn(function*({ at }: { readonly at: Node2D.At }) {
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
  make: Effect.gen(function*() {
    const { id: player, slot } = yield* Player.Me
    const body = yield* Body2D.make(hull, { x: slot * 10, y: 0 })
    const health = yield* Health.add("Health", { max: 3 })
    const turret = yield* Turret.add("Turret", { at: { x: 1.1, y: 0 } })

    yield* Node.connect(Input.pressed(Drive.Fire), () => turret.fire)
    yield* Node.connect(health.died, () => Effect.andThen(Node.announce(new Wrecked({ player })), Node.free))
    yield* Node.process(Effect.gen(function*() {
      const { Steer, Gas } = yield* Input.read(Drive), dt = yield* Node.delta
      const { angle } = yield* body.pose.get, thrust = 30 * Gas * dt
      yield* body.push({ x: Math.cos(angle) * thrust, y: Math.sin(angle) * thrust, angular: 3.6 * Steer * dt })
    }))
    return { player, health: health.points, me: yield* Node.self }
  })
}) {}
```

`Node.connect` does something each time a signal is emitted. A press of a button is a signal too. `Player.Me` is the player this car belongs to, and `Input` gives their controls. [Give each player a branch](#give-each-player-a-branch) shows how the car got its player. `Node.free` ends a node and everything below it, and the connections of a node end with it.

`Node2D.place`, a body and an area give a node a position. The position of a node is relative to the node above it, so the turret goes where the car goes. `Node2D.pose` is where the node is in the game, and `Node2D.toLocal(point)` is where a point of the game is from there. A body is the exception: the physics moves it, whatever node it is under. [2D physics](/guides/physics2d/) has more about bodies.

## Ask for a node above

The turret does `yield* Match`. In a handler that finds the match the turret is in, however deep it sits. This is what services do in Effect, and here the tree provides them.

The match adds cars, and what is in a car asks for the match, so one of them has to come first. `Node.Contract` says what a node offers, and `Node.implement` says how it is made. In a project, put the contract in a file of its own. The turret imports that file, and the file that makes the match imports the turret.

```ts
class Match extends Node.Contract<Match, {
  readonly shoot: (from: Node2D.Pose) => Effect.Effect<void>
}>()("Match") {}

const round = Body.dynamic({ shape: Shape.circle(0.15), gravityScale: 0, ccd: true })

class Shell extends Node.Service<Shell>()("Shell", {
  make: Effect.fn(function*({ from }: { readonly from: Node2D.Pose }) {
    const body = yield* Body2D.make(round, {
      ...from, vx: Math.cos(from.angle) * 30, vy: Math.sin(from.angle) * 30
    })
    yield* Node.connect(body.entered, Effect.fn(function*(other) {
      const health = yield* Node.part(other, Health)
      if (health._tag === "Some") yield* health.value.damage(1)
      yield* Node.free
    }))
    yield* Node.after("2 seconds", Node.free)
  })
}) {}

const MatchScene = Node.implement(Match, {
  make: Effect.gen(function*() {
    yield* Body2D.setup({ gravity: { x: 0, y: 0 } })
    const cars = yield* Player.each("Cars", Car)
    const shells = yield* Node.group("Shells", Shell)
    return { shoot: from => Effect.asVoid(shells.spawn({ from })), cars: cars.all }
  })
})
```

The contract is what the nodes below see. `cars` is not in it, so only the page and the tests of the match can use that.

A contract can also list plain data, with a schema for each field, as in `Node.Contract<Hand>()("Hand", { count: Schema.Int })`. It offers an Effect for each of them. That is a contract which a room can send, so a server can [show each player something else](/guides/replication/) of the same node.

A game that lacks something does not compile. Put a `Turret` in a tree without a `Match` and the error says that `Match` is not in scope.

A node can also provide a service that is not a node. `Effect.provideService(Car.add("Car", props), Surface, ice)` gives it to that car and everything below it. Around `Node.group` it is there for every member, also for one that joins later.

## Put a part of a node into a box

Some of what a node adds belongs together, such as a turret that turns with its barrel and its glow. It needs no class of its own. `Node.box` takes what the box is, and then what goes into it.

```ts
import { Draw2D } from "arcadekit/browser"

class TankView extends Node.Service<TankView>()("TankView", {
  make: Effect.gen(function*() {
    const heat = yield* Node.state(1)
    yield* Draw2D.Rect.add("Hull", { x: -12, y: -8, width: 24, height: 16, fill: "olive" })
    yield* Node.box("Turret", Node2D.place({ x: 4, y: 0, angle: 0.3 }), Effect.gen(function*() {
      yield* Draw2D.Rect.add("Barrel", { x: 0, y: -2, width: 18, height: 4, fill: "gray" })
      yield* Draw2D.Circle.add("Glow", { x: 18, y: 0, radius: 3, fill: "red", opacity: heat.get })
      // A twentieth of the heat is left after a second.
      yield* Node.process(Effect.flatMap(Node.delta, dt => heat.update(value => value * 0.05 ** dt)))
    }))
  })
}) {}
```

A box only holds. The `Node.process` above is one of `TankView`, and so is all else that is declared in there: state, handlers, timers, what is captured, and `Node.free`, which ends the whole tank. `Node.box` gives you what the second Effect returns.

## Add and remove nodes while the game runs

`Node.group` is a child that holds nodes which come and go, such as the shells above.

| Write | What it does |
| --- | --- |
| `shells.spawn({ from })` | Adds a member with these props and gives you what it offers |
| `shells.all` | Every member, in the order they joined |
| `shells.find(shell => shell.from.y > 0)` | The first member whose props pass, as an `Option` |
| `shells.free(shell => shell.from.y > 0)` | Ends every member whose props pass |
| `shells.free()` | Ends every member |
| `Node.group("Shells", Shell, (shell, props) => ...)` | Runs for each member that joins, to [connect to its signals](/guides/messages/#listen-to-a-signal). What else a member has, such as its state or an `Audio.cue`, belongs in the `make` of its class |

A member that is spawned during a tick is there at once, and hears presses and signals from then on. Its own `Node.process` and its timers run from the next tick on, whatever it was that spawned it: a press, a timer or another `Node.process`.

What `spawn` gives you is good for as long as the member lives. Use it on the spot, and do not keep it in a state, or in a variable that a handler sets. A `make` that spawns a member may keep it, because `make` runs again whenever the member does. After the tick in which the member ended, reading its state fails. [Keep its `Node.self`](#find-another-node) to come back to it later.

The function you give to `Node.group` runs again when an online match goes back to an earlier tick or a save is loaded. So it can only connect to signals. It fails when it reads or changes the rest of the game. Do that in the handler, or after `spawn`.

### Know what `make` may read

`make` runs again for a node that is there already when a save is loaded, when a player joins and when a match goes back to an earlier tick. Its state then gets back what was saved, but the rest of the game has moved on. So `make` cannot read the state of a node that it did not make itself. It fails at that line, and the error names both nodes:

```
NodeStateError: Cannot read external state during make.

  Node:       Match/Shells/# (Shell)
  Reading:    power of Match/Gun (Gun)
```

What to do instead depends on which value you want:

```ts
class Gun extends Node.Service<Gun>()("Gun", {
  make: Effect.gen(function*() {
    const power = yield* Node.state(3)
    return { power: power.get }
  })
}) {}

class Shell extends Node.Service<Shell>()("Shell", {
  make: Effect.fn(function*({ power }: { readonly power: number }) {
    const worth = yield* Node.state(0)
    yield* Node.process(Effect.gen(function*() {
      // `power` is what it was at the shot, and `gun.power` what it is now.
      const gun = yield* Gun
      yield* worth.set(power + (yield* gun.power))
    }))
    return { worth: worth.get }
  })
}) {}

class Match extends Node.Service<Match>()("Match", {
  make: Effect.gen(function*() {
    const gun = yield* Gun.add("Gun")
    const shells = yield* Node.group("Shells", Shell).pipe(Effect.provideService(Gun, gun))
    const fire = Effect.gen(function*() {
      yield* shells.spawn({ power: yield* gun.power })
    })
    return { fire }
  })
}) {}
```

- **The value at the spawn is a prop.** The handler that spawns reads it, as `fire` does. Props are saved with the node, so they never change.
- **The value of now is read in a handler**, such as `Node.process`.

`make` may read its own state, its children, and the members that it spawns itself. It can change no more than that either. Change another node in the handler that spawns, or in a handler of the new node.

## Give each player a branch

`Player.each("Cars", Car)` keeps one car for each player. It adds one when a player joins and ends it when they leave. The car, and every node below it, is the **branch** of that player.

A node in a branch does not have to be told whose it is.

| Write | What it gives |
| --- | --- |
| `yield* Player.Me` | The `id` and the [`slot`](/guides/multiplayer/#know-who-is-in-the-match) of the player. They never change, so `make` can ask |
| `yield* Player.here` | Whether somebody is at the controls right now, in a handler |
| `yield* Input.read(Drive)` | What the player holds in this tick |
| `Input.pressed(Drive.Fire)` | The signal of a press |
| `Node.told(Play)` | The signal of [a message](/guides/input/#send-what-carries-data) from the player |
| `Input.capture([Drive])` | Holds the controls of this player [back](/guides/input/#decide-who-receives-input) from the rest of the game |
| `Input.drive(Drive, think)` | Works the controls of this player, as [a bot](/guides/input/#let-a-bot-play) does |

Use one of these in a node that is in no branch and the game does not compile. With `players: 1` in `Node.simulation` the whole game is one branch, so `Input` works everywhere in it.

What `Player.each` returns reaches the branches from outside:

- `cars.all` lists them by slot, and `cars.of(player)` finds the one of a player, as an `Option`.
- `cars.renew(player)` ends the branch of a player and makes a new one, such as a car for the next round. A branch that ends by itself, as this car does with `Node.free`, stays away until then.
- `props` in the third argument gives a branch its props, as in `{ props: ({ slot }) => ({ colour: colours[slot] }) }`. It may look at the rest of the game.
- `wire` connects to the signals of each branch, as the third argument of `Node.group` does.

`Player.group("Menus", Menu)` opens branches when you say so. `menus.spawn(player)` makes one for that player, such as the menu of whoever pressed Escape. A player can have several of them, and they end when the player leaves.

## Find another node

| To reach | Write |
| --- | --- |
| A node you added | What `add` or `spawn` returned |
| A node above | `yield* Match` in a handler |
| What a body touched | `Node.part(other, Health)`, which is the `Health` of that node or of a child of it, also of one in a box, as an `Option` |
| Every node of a class | `yield* Node.all(Car)`, in tree order |
| The nearest node of a class | `yield* Spatial2D.nearest(Car)`, for [nodes that are members](/guides/math/#find-the-nearest-node) |
| A node you want to remember | Keep its `Node.self` in a state, and ask `Node.part` for it later. It gives `Option.none()` once the node is gone |

The shell uses `Node.part` to find out what it hit. It does not care whether that is a car or a crate, only whether it has a `Health`.

## Run it

`Node.simulation` turns the root into something a session runs. List the input its nodes read and the messages they announce.

```ts
import { Session } from "arcadekit"
import { Jolt2D } from "@arcadekit/jolt/2d"

const Game = Node.simulation(MatchScene, { input: [Drive], emits: [Wrecked] })

const run = Effect.gen(function*() {
  const session = yield* Session.run(Game)
  yield* session.tick()
}).pipe(Effect.provide(Jolt2D.layer))
```

The same `Game` works in a room, in a replay, a save and a server. `Jolt2D.layer` is the physics solver. A game with a body does not compile without one.

A root with props takes them next to the other options, as in `Session.run(Game, { props: { laps: 3 } })`.

### Say what the page may show

Some of the program is not in the game, such as a score in HTML or a tool that looks at a match. Give `shows` a schema, and an Effect that reads it from the root.

```ts
const Shown = Schema.Struct({ cars: Schema.Int })

const Watched = Node.simulation(MatchScene, {
  input: [Drive], emits: [Wrecked],
  shows: { model: Shown, read: match => Effect.map(match.cars, cars => ({ cars: cars.length })) }
})
```

It is read after each tick. A page finds it as [the `model` of the match](/guides/page/#read-the-match).

### What happens in one tick

1. [Bots](/guides/input/#let-a-bot-play) say what they do with their controls.
2. `Player.left` tells who left. Then their branches end, new players get theirs, and `Player.joined` tells who came.
3. Nodes hear what the [authority of the match](/guides/messages/#ask-a-service) told them.
4. Buttons that were pressed and messages that were sent reach the nodes that listen, player by player.
5. Timers that are due run.
6. `Node.process` runs. A node runs before its children, and children run in the order they were added. Nodes that joined in this tick wait for the next one.
7. The physics moves the bodies, and nodes hear what touched.

A signal is heard at once, inside the call that emits it. A node that was freed hears nothing more and leaves the tree at the end of the tick.

A child that you added in `make` can end as well, such as the turret of a wreck. Its parent can still read what it offers. The states stay as they were, also in a save.

## Draw it

A node of the page draws a node of the game by following it. The rules never import a renderer, so a server does not load one.

```ts
import { Browser, Canvas, Draw2D } from "arcadekit/browser"

class ShellView extends Node.Service<ShellView>()("ShellView", {
  make: (_: Node.Observed<typeof Shell>) =>
    Draw2D.Circle.add("Shell", { x: 0, y: 0, radius: 0.15, fill: "#d69e2e" })
}) {}
class TurretView extends Node.Service<TurretView>()("TurretView", {
  make: (_: Node.Observed<typeof Turret>) =>
    Draw2D.Rect.add("Barrel", { x: 0, y: -0.1, width: 0.6, height: 0.2, fill: "#1a365d" })
}) {}
class CarView extends Node.Service<CarView>()("CarView", {
  make: Effect.fn(function*({ health }: Node.Observed<typeof Car>) {
    const width = Effect.map(health, points => 1.6 * points / 3)
    yield* Draw2D.Rect.add("Hull", { x: -0.8, y: -0.5, width: 1.6, height: 1, fill: "#2b6cb0" })
    yield* Draw2D.Rect.add("Health", { x: -0.8, y: -0.8, width, height: 0.15, fill: "#38a169" })
    yield* Node.follow(Turret, TurretView)
  })
}) {}
class MatchView extends Node.Service<MatchView>()("MatchView", {
  make: Effect.fn(function*(_: Node.Observed<typeof MatchScene>) {
    yield* Draw2D.Camera.add("Camera", { zoom: 20 })
    yield* Node.follow(Shell, ShellView)
    yield* Node.follow(Car, CarView)
  })
}) {}

const DriveKeys = Input.bind(Drive, {
  Steer: [Input.keys("KeyA", "KeyD")], Gas: [Input.keys("KeyS", "KeyW")], Fire: [Input.key("Space")]
})

export const play = (element: Element) => Effect.runFork(
  Browser.run(Browser.game(Game, MatchView, { size: [640, 360] }), element).pipe(
    Effect.provide([Jolt2D.layer, Canvas.layer, Input.layer(DriveKeys)]), Effect.scoped
  )
)
```

`Node.follow` makes a `CarView` for each car below the match, however deep it sits, and ends it with the car. `Node.Observed` is what the car offers, without what could change the game.

A follower draws around its own origin. It is where its game node is, and moves smoothly between ticks. What is added or followed later is in front. The camera looks at the origin of the match here. In `CarView` it goes with the car. `Node2D.poseOf(ref)` says where another node is, and `Node2D.toLocal` where that is from here, for a line to a target.

PixiJS and WebGPU draw the same shapes with another layer. In three.js, shapes of `Draw3D` follow `Node3D` poses. [Renderers](/guides/renderers/) compares them.

## Know the rules

- **A node cannot wait.** A tick has to end, and a rollback cannot save something that waits. `Effect.sleep` and promises fail with an error that names the node. Use `Node.after`, `Node.every` or `Node.timer`.
- **Chance and time are those of the match.** `Random` and `Clock` from Effect give the same values on every machine. `Math.random` and `Date.now` do not.
- **`make` cannot look around.** After a rollback a node may be made again, and by then the rest of the game has moved on. Pass what it needs as props, or ask in a handler. [Know what `make` may read](#know-what-make-may-read) shows both.
- **`make` declares, handlers act.** State, signals, timers and children are declared in `make` and nowhere else. A node that comes later goes into a `Node.group`.
- **State is plain data.** To remember a target, store its `Node.self`, not the node. Give `Node.state` a `schema` for a value JSON does not hold, such as an `Option`. The props of a node in a group are saved too, and `Node.Service` takes a schema for them as `props`.
- **The root stays.** `Node.free` ends every node but the root of the game. End the match by announcing it, and let the page close it.
- **A node costs more than a row of numbers.** About 1,000 nodes that each do something take one or two milliseconds per tick. Use an [ECS world](/guides/ecs/) or [particles](/guides/particles/) for thousands of equal things.

## Test one node by itself

A node runs without the game around it. Wrap it in a root that provides what it asks for.

```ts
import { Story } from "arcadekit/testing"

const Range = Node.implement(Match, {
  make: Effect.gen(function*() {
    const shots = yield* Node.state(0)
    const turret = yield* Turret.add("Turret", { at: { x: 0, y: 0 } })
    yield* Node.process(turret.fire)
    return { shoot: () => shots.update(n => n + 1), shots: shots.get }
  })
})

const firing = Effect.gen(function*() {
  const story = yield* Story.simulate(Node.simulation(Range))
  story.tick(60)
  return story.read(range => range.shots)
})
console.log(Effect.runSync(firing)) // 4
```

The turret asks to fire on every tick and loads for 250 milliseconds, so it shoots four times in a second. The test needs no car and no physics.

Go on with [Signals and messages](/guides/messages/) to decide how nodes talk to each other, or with [Build the page around a game](/guides/page/) for menus and a pause.
