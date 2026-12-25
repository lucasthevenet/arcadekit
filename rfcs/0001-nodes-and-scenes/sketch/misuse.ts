/**
 * Mistakes a game author would plausibly make. Every one is refused by the types, so this file compiles only while
 * each `@ts-expect-error` still has an error under it.
 */
import * as Effect from "effect/Effect"
import * as Schema from "effect/Schema"
import { Message, Player } from "arcadekit"
import { Audio } from "arcadekit/audio"
import { Body, Shape } from "arcadekit/physics/2d"
import { Area2D, Canvas, Node, Node2D, Page, Replica, RigidBody2D, Session, Sound, Story, World2D } from "./api.ts"
import {
  AppPage, Arena, ArenaScene, Car, CarLook, CarScene, Destroyed, Driver, Drive, HumanDriver, Launch, Over, Shell, ShellScene,
  Turn, Turret, TurretScene, WallScene, Wheel, WheelScene
} from "./game.ts"

class Honk extends Message.make("Honk") {}
const Probe = Node.simulation({ name: "Probe" })
const state = { count: Schema.Int, at: Schema.Struct({ x: Schema.Finite }) }
const init = () => ({ count: 0, at: { x: 0 } })

// 1. Telling a node what it does not accept.
Probe.scene({
  parts: { turret: Node.part(TurretScene) },
  // @ts-expect-error A turret accepts Aim, not Turn.
  step: self => self.parts.turret.send(new Turn({ steer: 0, speed: 0 }))
})

// 2. A part that does not exist.
Probe.scene({
  parts: { turret: Node.part(TurretScene) },
  // @ts-expect-error There is no part named `turet`.
  step: self => self.parts.turet
})

// 3. Spawning with wrong props, or without the place a body needs.
Probe.scene({
  slots: { cars: CarScene },
  // @ts-expect-error A car needs a place.
  ready: self => self.slots.cars.spawn({ props: { name: "Ana" } })
})

// 4. Reaching a node above without saying that it is needed.
Probe.scene({
  // @ts-expect-error Arena is not in `needs`.
  step: self => self.above(Arena)
})

// 5. Reading state its owner keeps to itself, or writing what another node shares.
Probe.scene({
  step(self) {
    // @ts-expect-error A car's state is its own. Others read what it shares.
    for (const car of self.all(Car)) car.state
    // @ts-expect-error What another node shares is read-only.
    for (const car of self.all(Car)) car.shared.health = 0
  }
})

// 6. State without a first value, with a field missing, or with a value its schema does not have.
// @ts-expect-error A scene that keeps state says how it starts.
Probe.scene({ state })
// @ts-expect-error `at` is missing.
Probe.scene({ state, init: () => ({ count: 0 }) })
// @ts-expect-error A mode is "idle" or "busy".
Probe.scene({ state: { mode: Schema.Literals(["idle", "busy"]) }, init: () => ({ mode: "gone" }) })
Probe.scene({ state: { mode: Schema.Literals(["idle", "busy"]) }, init: () => ({ mode: "idle" }) })

// 7. Editing a nested value instead of replacing it.
Probe.scene({
  state,
  init,
  step(self) {
    self.state.at = { x: self.state.at.x + 1 }
    // @ts-expect-error Commits share nested values.
    self.state.at.x += 1
  }
})

// 8. A kind that promised to share something, and a scene that does not say how.
// @ts-expect-error A wheel shares its spin.
Wheel.scene({ on: { Turn: () => {} } })
// @ts-expect-error The spin is a number.
Wheel.scene({ on: { Turn: () => {} }, share: () => ({ spin: "fast" }) })

// 9. A reference to one kind used for another.
Probe.scene({
  step(self) {
    // @ts-expect-error `by` names the driver who fired, not a car.
    for (const shell of self.all(Shell)) self.get(Car, shell.props.by)
  }
})

// 10. Hearing what a child does not announce, or a grandchild.
Probe.scene({
  parts: { turret: Node.part(TurretScene) },
  // @ts-expect-error A turret emits Fired.
  hears: { Turret: { Exploded: () => {} } }
})
Probe.scene({
  slots: { cars: CarScene },
  // @ts-expect-error The turret is a part of the car, and only the car hears it.
  hears: { Turret: { Fired: () => {} } }
})

// 11. Leaving out a message the kind promised to accept.
// @ts-expect-error A wheel handles Turn.
Wheel.scene({ share: () => ({ spin: 0 }) })

// 12. Announcing what the kind does not list.
Probe.scene({
  // @ts-expect-error Probe emits nothing.
  step: self => self.emit(new Honk())
})

// 13. A body without a shape or a world, and a node that frees itself where it cannot.
const Loose = Node.simulation({ name: "Loose", base: RigidBody2D })
// @ts-expect-error A rigid body has a shape.
Loose.scene({})
const LooseScene = Loose.scene({ body: () => Body.dynamic({ shape: Shape.circle(1) }) })
// @ts-expect-error No World2D above.
Story.simulate(LooseScene, { at: { x: 0, y: 0 } })
// @ts-expect-error No World2D above.
Session.slot(LooseScene, { modes: ["local"] })
const Lodger = Node.simulation({ name: "Lodger" })
const LodgerScene = Lodger.scene({ needs: [Arena] })
// @ts-expect-error A scene that needs an arena above it cannot be the root of a session.
Session.slot(LodgerScene, { modes: ["local"] })
// @ts-expect-error A mortal node cannot be a fixed part.
Node.part(ShellScene, { at: { x: 0, y: 0 } })
// @ts-expect-error A mortal node cannot follow its parent's state either: it would come straight back.
Node.each(ShellScene)
const Spark = Node.simulation({ name: "Spark", mortal: true })
const SparkScene = Spark.scene({})
// @ts-expect-error The root of a session cannot free itself.
Session.slot(SparkScene, { modes: ["local"] })
Probe.scene({
  // @ts-expect-error Only a kind declared `mortal` can free itself.
  step: self => self.free()
})
const Zone = Node.simulation({ name: "Zone", base: Area2D })
// @ts-expect-error A region is a shape. It has no mass or velocity to define.
Zone.scene({ body: () => Body.fixed({ shape: Shape.circle(1) }) })

// 14. A part that is given no props, or the wrong ones.
// @ts-expect-error A wheel says whether it steers.
Node.part(WheelScene, { at: { x: 0, y: 0 } })
// @ts-expect-error `steer` is not a prop of a wheel.
Node.part(WheelScene, { props: { steer: true } })

// 15. A slot filled the wrong way.
Probe.scene({
  slots: { walls: Node.each(WallScene), shells: ShellScene },
  select: () => ({ walls: [] }),
  // @ts-expect-error Walls follow the state. No handler spawns one.
  step: self => self.slots.walls.spawn({ props: { width: 1, height: 1 }, at: { x: 0, y: 0 } })
})
// @ts-expect-error A slot that follows the state needs `select`.
Probe.scene({ slots: { walls: Node.each(WallScene) } })
Probe.scene({
  slots: { walls: Node.each(WallScene), shells: ShellScene },
  // @ts-expect-error Shells are spawned by handlers, so `select` cannot name them.
  select: () => ({ walls: [], shells: [] })
})
Probe.scene({
  slots: { walls: Node.each(WallScene) },
  // @ts-expect-error A wall has a width, a height and a place.
  select: () => ({ walls: [{ props: { width: 1 } }] })
})

// 16. A timer nobody defined.
Probe.scene({
  timers: { ping: () => {} },
  // @ts-expect-error There is no timer named `pong`.
  step: self => self.timers.pong.start(1)
})

// 17. Crossing the border between a simulation and this machine.
Probe.scene({
  // @ts-expect-error A simulation cannot start Effects.
  step: self => self.run(Effect.void)
})
const Desk = Node.local({ name: "Desk" })
const DeskScene = Desk.scene({})
Probe.scene({
  // @ts-expect-error A simulation cannot hold local nodes.
  slots: { desks: DeskScene }
})
// @ts-expect-error A simulation runs in a session.
Desk.scene({ slots: { arena: ArenaScene } })
const local = Session.slot(ArenaScene, { modes: ["local"] })
const open = () => ({ arena: { props: { bots: 0, drones: 0 }, session: Session.local() } })
Desk.scene({
  slots: { arena: local },
  select: open,
  step(self) {
    const session = self.slots.arena.session
    if (!session) return
    const shot = new Launch({ x: 0, y: 0, angle: 0, vx: 0, vy: 0, firer: Schema.decodeSync(Node.ref("Car"))("x"), by: Schema.decodeSync(Node.ref("Driver"))("y") })
    // @ts-expect-error Only input reaches a simulation from outside.
    session.root.send(shot)
    // @ts-expect-error The nodes of a session are read through the session.
    self.all(Car)
    session.confirmed.all(Car)
  }
})
Desk.scene({
  slots: { arena: local },
  // @ts-expect-error This slot never goes online, so the program does not provide a transport.
  select: () => ({ arena: { props: { bots: 0, drones: 0 }, session: Session.online({ room: "x" }) } })
})

// 18. An Effect whose service is not declared.
Desk.scene({
  // @ts-expect-error Audio.Mixer is not in `services`.
  ready: self => self.run(Effect.asVoid(Audio.unlock).pipe(Effect.ignore))
})
Desk.scene({ services: [Audio.Mixer], ready: self => self.run(Effect.asVoid(Audio.unlock).pipe(Effect.ignore)) })

// 19. A stage that cannot draw everything below it, and a cue for something that never happens there.
// @ts-expect-error Wheels, turrets, shells and five more kinds have no look.
Canvas.stage(ArenaScene, { size: "fill", looks: [CarLook] })
const Dot = Node.simulation({ name: "Dot", base: Node2D })
const DotScene = Dot.scene({})
Canvas.stage(DotScene, { size: "fill", looks: [Canvas.unseen(Dot)] })
// @ts-expect-error A car does not emit Over.
Sound.cue(Car, Over, () => [])
const bang = Sound.cue(Car, Destroyed, () => [])
// @ts-expect-error There is no car below a dot.
Sound.stage(DotScene, { looks: [], cues: [bang] })

// 20. Running the page without its services.
// @ts-expect-error The solver, the mixer, the assets and the transport are missing.
Effect.runFork(Effect.scoped(Page.run(AppPage, document.body, { input: [] })))

// 21. A press the kind has no control for.
Driver.scene({
  share: () => ({ kills: 0 }),
  on: { Scored: () => {} },
  // @ts-expect-error The pad has no Jump.
  press: { Jump: () => {} }
})

// 22. A test that spawns where the root would not, or hands a node a stranger's message.
export const story = Effect.gen(function*() {
  const run = yield* Story.simulate(ArenaScene, { props: { bots: 0, drones: 0 }, roster: [Player.Id.make("ana")] })
  // @ts-expect-error Arena has no slot named `boats`.
  run.spawn("boats", { at: { x: 0, y: 0 } })
  // @ts-expect-error Walls follow the arena's props, so a test cannot spawn one either.
  run.spawn("walls", { props: { width: 1, height: 1 }, at: { x: 0, y: 0 } })
  run.spawn("wrecks", { props: { name: "Ana" }, at: { x: 0, y: 0 } })
  // @ts-expect-error The arena emits Over and nothing else.
  run.emitted(Honk)
  run.emitted(Over)
  // @ts-expect-error A turret has no state named `health`.
  run.state(TurretScene, run.all(Turret)[0]?.ref)?.health
  run.state(CarScene, run.all(Car)[0]?.ref)?.health
  for (const turret of run.all(Turret)) {
    // @ts-expect-error A turret does not take what a car takes.
    run.tell(Turret, turret.ref, new Drive({ throttle: 0, steer: 0, aim: 0, fire: false, boost: false }))
  }
})

// 23. A scene tried alone without a stub for what it needs.
Story.alone(HumanDriver, { props: { name: "Ana", start: 0 }, stubs: [Story.stub(Arena, { width: 10, height: 10 })] })
// @ts-expect-error A driver needs an Arena above it, and there is no stub for one.
Story.alone(HumanDriver, { props: { name: "Ana", start: 0 } })
// @ts-expect-error A stub shares what the kind shares.
Story.stub(Arena, { width: 10 })

// 24. A replica sends what nodes share. Their state never leaves the simulation.
Replica.define(ArenaScene, { version: 1, nodes: [Replica.show(Car), Replica.show(Wheel)] })
// @ts-expect-error A viewer cannot be shown, or hidden from, something by a node's private state.
Replica.show(Car, { visible: car => car.state.health > 0 })

// 25. A world that does not say how its physics runs.
const Field = Node.simulation({ name: "Field", base: World2D })
// @ts-expect-error A world says how its physics runs.
Field.scene({})
Field.scene({ physics: {} })
