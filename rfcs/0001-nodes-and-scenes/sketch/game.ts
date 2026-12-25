/**
 * Scrapyard: cars, turrets, shells, pickups, wrecks and a horde, with a title, a pause, a HUD and results around it.
 *
 * The file has five parts: messages and kinds (what modules know of each other), scenes (children and behavior), the
 * application around the session, looks and pages, and the tests. A real game would give each entity its own file.
 */
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import * as Schema from "effect/Schema"
import { expect, it } from "vitest"
import { Input, Message, Player } from "arcadekit"
import { Asset } from "arcadekit/assets"
import { WebAudio } from "arcadekit/browser"
import { Camera2D, Viewport } from "arcadekit/camera"
import { Scalar } from "arcadekit/math"
import { Body, Shape } from "arcadekit/physics/2d"
import {
  Area2D, Canvas, Node, Node2D, Page, Rapier2D, RigidBody2D, Session, type Slot, Sound, StaticBody2D, Story, Swarm2D,
  World2D
} from "./api.ts"

const Hz = 60

// ---------------------------------------------------------------------------------------------------------------------
// Controls
// ---------------------------------------------------------------------------------------------------------------------

const Pad = Input.actions("Pad", {
  Throttle: Input.axis([Input.keys("KeyS", "KeyW"), Input.padAxis("LeftY", { deadZone: 0.15 })]),
  Steer: Input.axis([Input.keys("KeyA", "KeyD"), Input.padAxis("LeftX", { deadZone: 0.15 })]),
  AimX: Input.axis([Input.pointer("x"), Input.padAxis("RightX")]),
  AimY: Input.axis([Input.pointer("y"), Input.padAxis("RightY")]),
  Fire: Input.button([Input.press(), Input.key("Space")]),
  Boost: Input.button([Input.key("ShiftLeft")])
})
const Menu = Input.actions("Menu", { Pause: Input.button([Input.key("Escape")]) })

// ---------------------------------------------------------------------------------------------------------------------
// Messages and kinds. A kind lists what it accepts (calls down), what it emits (signals up) and what it shares.
// This section is all one module has to import to work with another.
// ---------------------------------------------------------------------------------------------------------------------

const CarRef = Node.ref("Car")
const DriverRef = Node.ref("Driver")
const Perk = Schema.Literals(["repair", "boost"])
const BoostState = Schema.Literals(["ready", "burning", "cooling"])
const Standing = Schema.Struct({ name: Schema.String, kills: Schema.Int })

export class Turn extends Message.make("Turn", { steer: Schema.Finite, speed: Schema.Finite }) {}
export const Wheel = Node.simulation({
  name: "Wheel", base: Node2D, props: { steers: Schema.Boolean }, shares: { spin: Schema.Finite }, accepts: [Turn]
})

export class Aim extends Message.make("Aim", { angle: Schema.Finite, trigger: Schema.Boolean }) {}
export class Fired extends Message.make("Fired", { x: Schema.Finite, y: Schema.Finite, angle: Schema.Finite }) {}
export const Turret = Node.simulation({ name: "Turret", base: Node2D, accepts: [Aim], emits: [Fired] })

export const Sensor = Node.simulation({
  name: "Sensor", base: Area2D, props: { radius: Schema.Finite }, shares: { near: Schema.Array(CarRef) }
})

export class Drive extends Message.make("Drive", {
  throttle: Schema.Finite, steer: Schema.Finite, aim: Schema.Finite, fire: Schema.Boolean, boost: Schema.Boolean
}) {}
/** `by` is the driver to credit, or nobody when a drone did it. */
export class Hit extends Message.make("Hit", { damage: Schema.Finite, by: Schema.NullOr(DriverRef) }) {}
class Collected extends Message.make("Collected", { perk: Perk }) {}
export class Destroyed extends Message.make("Destroyed", { by: Schema.NullOr(DriverRef) }) {}
export const Car = Node.simulation({
  name: "Car",
  base: RigidBody2D,
  mortal: true,
  props: { name: Schema.String },
  shares: { health: Schema.Finite, boost: BoostState, near: Schema.Array(CarRef) },
  accepts: [Drive, Hit, Collected],
  emits: [Destroyed]
})

export const Shell = Node.simulation({
  name: "Shell", base: RigidBody2D, mortal: true, props: { firer: CarRef, by: DriverRef }
})
export const Pickup = Node.simulation({
  name: "Pickup", base: Area2D, props: { perk: Perk }, shares: { taken: Schema.Boolean }
})
export const Wreck = Node.simulation({ name: "Wreck", base: StaticBody2D, props: { name: Schema.String } })
export const Wall = Node.simulation({
  name: "Wall", base: StaticBody2D, props: { width: Schema.Finite, height: Schema.Finite }
})
export const Horde = Node.simulation({ name: "Horde", base: Swarm2D(), props: { count: Schema.Int } })

class Scored extends Message.make("Scored") {}
class Lost extends Message.make("Lost", {
  by: Schema.NullOr(DriverRef), x: Schema.Finite, y: Schema.Finite, angle: Schema.Finite
}) {}
export class Won extends Message.make("Won") {}
/** Outlives its cars: it holds the kills, owns the car of the moment and decides what that car does. */
export const Driver = Node.simulation({
  name: "Driver",
  props: { name: Schema.String, start: Schema.Int },
  shares: { kills: Schema.Int },
  accepts: [Scored],
  emits: [Lost, Won],
  input: Pad
})

export class Launch extends Message.make("Launch", {
  x: Schema.Finite, y: Schema.Finite, angle: Schema.Finite, vx: Schema.Finite, vy: Schema.Finite,
  firer: CarRef, by: DriverRef
}) {}
export class Over extends Message.make("Over", { standings: Schema.Array(Standing) }) {}
export const Arena = Node.simulation({
  name: "Arena",
  base: World2D,
  props: { bots: Schema.Int, drones: Schema.Int },
  shares: { width: Schema.Finite, height: Schema.Finite },
  accepts: [Launch],
  emits: [Over]
})

// ---------------------------------------------------------------------------------------------------------------------
// The car and its parts
// ---------------------------------------------------------------------------------------------------------------------

const MaxSteer = 0.6
const ShellSpeed = 30

export const WheelScene = Wheel.scene({
  state: { spin: Schema.Finite },
  init: () => ({ spin: 0 }),
  share: ({ state }) => ({ spin: state.spin }),
  on: {
    Turn(self, { steer, speed }) {
      if (self.props.steers) self.transform.angle = steer * MaxSteer
      self.state.spin = Scalar.wrap(self.state.spin + speed * self.dt * 3, 0, Math.PI * 2)
    }
  }
})

/** Knows how to turn and when it may fire. It does not know what a shell is, or what it is mounted on. */
export const TurretScene = Turret.scene({
  timers: { reload: () => {} },
  on: {
    Aim(self, { angle, trigger }) {
      const turn = Scalar.angleDelta(self.pose.angle, angle)
      self.transform.angle += Scalar.clamp(turn, -5 * self.dt, 5 * self.dt)
      if (!trigger || self.timers.reload.left !== null) return
      self.timers.reload.start(20)
      const { x, y, angle: at } = self.pose
      self.emit(new Fired({ x: x + Scalar.cos(at) * 1.6, y: y + Scalar.sin(at) * 1.6, angle: at }))
    }
  }
})

/** The solver keeps the list of what is inside, so the sensor keeps no state. It never notices the car it is part of. */
export const SensorScene = Sensor.scene({
  area: ({ radius }) => ({ shape: Shape.circle(radius) }),
  meets: [Car],
  share: ({ touching }) => ({ near: touching(Car) })
})

export const CarScene = Car.scene({
  needs: [Driver, Arena],
  state: { health: Schema.Finite, boost: BoostState },
  body: () => Body.dynamic({ shape: Shape.box(2.4, 1.3), linearDamping: 0.6, angularDamping: 4 }),
  parts: {
    frontLeft: Node.part(WheelScene, { props: { steers: true }, at: { x: 0.8, y: -0.7 } }),
    frontRight: Node.part(WheelScene, { props: { steers: true }, at: { x: 0.8, y: 0.7 } }),
    backLeft: Node.part(WheelScene, { props: { steers: false }, at: { x: -0.8, y: -0.7 } }),
    backRight: Node.part(WheelScene, { props: { steers: false }, at: { x: -0.8, y: 0.7 } }),
    turret: Node.part(TurretScene),
    sensor: Node.part(SensorScene, { props: { radius: 14 } })
  },
  timers: {
    burnt(self) {
      self.state.boost = "cooling"
      self.timers.cooled.start(4 * Hz)
    },
    cooled(self) {
      self.state.boost = "ready"
    }
  },
  init: () => ({ health: 100, boost: "ready" }),
  share: ({ state, parts }) => ({ health: state.health, boost: state.boost, near: parts.sensor.shared.near }),
  on: {
    Drive(self, { throttle, steer, aim, fire, boost }) {
      if (boost && self.state.boost === "ready") {
        self.state.boost = "burning"
        self.timers.burnt.start(Hz)
      }
      const { angle } = self.pose
      const ahead = { x: Scalar.cos(angle), y: Scalar.sin(angle) }
      const speed = self.velocity.x * ahead.x + self.velocity.y * ahead.y
      const push = throttle * (self.state.boost === "burning" ? 120 : 60)
      self.applyForce({ x: ahead.x * push, y: ahead.y * push })
      self.velocity.x = ahead.x * speed
      self.velocity.y = ahead.y * speed
      self.velocity.angular = steer * Scalar.clamp(speed / 6, -1, 1) * 2.5

      const turn = new Turn({ steer, speed })
      for (const wheel of [self.parts.frontLeft, self.parts.frontRight, self.parts.backLeft, self.parts.backRight]) {
        wheel.send(turn)
      }
      self.parts.turret.send(new Aim({ angle: aim, trigger: fire }))
    },
    Hit(self, { damage, by }) {
      if (self.state.health === 0) return
      self.state.health = Math.max(0, self.state.health - damage)
      if (self.state.health > 0) return
      self.emit(new Destroyed({ by }))
      self.free()
    },
    Collected(self, { perk }) {
      switch (perk) {
        case "repair":
          self.state.health = Math.min(100, self.state.health + 50)
          return
        case "boost":
          self.timers.cooled.stop()
          if (self.state.boost === "cooling") self.state.boost = "ready"
          return
        default:
          return perk satisfies never
      }
    }
  },
  hears: {
    Turret: {
      /** The turret says where its muzzle was. The car adds what only it knows, and asks the arena for a shell. */
      Fired(self, { x, y, angle }) {
        self.above(Arena).send(new Launch({
          x, y, angle, vx: self.velocity.x, vy: self.velocity.y, firer: self.ref, by: self.above(Driver).ref
        }))
      }
    }
  }
})

// ---------------------------------------------------------------------------------------------------------------------
// What lies and flies around
// ---------------------------------------------------------------------------------------------------------------------

export const ShellScene = Shell.scene({
  body: () => Body.dynamic({ shape: Shape.circle(0.2), sensor: true, ccd: true }),
  timers: { expired: self => self.free() },
  ready: self => self.timers.expired.start(2 * Hz),
  meets: [Car, Wreck, Wall, Horde],
  touch: {
    Car(self, car) {
      if (car.ref === self.props.firer) return
      car.send(new Hit({ damage: 25, by: self.props.by }))
      self.free()
    },
    Wreck: self => self.free(),
    Wall: self => self.free(),
    Horde: self => self.free()
  }
})

const PickupScene = Pickup.scene({
  state: { taken: Schema.Boolean },
  area: () => ({ shape: Shape.circle(0.8) }),
  timers: {
    back(self) {
      self.state.taken = false
    }
  },
  init: () => ({ taken: false }),
  share: ({ state }) => ({ taken: state.taken }),
  meets: [Car],
  touch: {
    Car(self, car) {
      if (self.state.taken) return
      self.state.taken = true
      self.timers.back.start(10 * Hz)
      car.send(new Collected({ perk: self.props.perk }))
    }
  }
})

export const WreckScene = Wreck.scene({ body: () => Body.fixed({ shape: Shape.box(2.4, 1.3) }) })
export const WallScene = Wall.scene({ body: ({ width, height }) => Body.fixed({ shape: Shape.box(width, height) }) })

/**
 * One node and as many drones as the props say. The drones are rows of the same physics world as the cars, so a
 * shell hits one like anything else, and each side of that touch does its own half.
 */
const HordeScene = Horde.scene({
  body: () => Body.dynamic({ shape: Shape.circle(0.35), linearDamping: 1 }),
  ready(self) {
    for (let at = 0; at < self.props.count; at++) {
      const angle = self.random.between(0, Math.PI * 2)
      self.rows.spawn({ at: { x: Scalar.cos(angle) * 28, y: Scalar.sin(angle) * 18 } })
    }
  },
  step(self) {
    const cars = self.all(Car)
    self.rows.forEach(({ pose, velocity }) => {
      let nearest = Infinity
      for (const car of cars) {
        const x = car.pose.x - pose.x, y = car.pose.y - pose.y
        const distance = Math.sqrt(x * x + y * y)
        if (distance >= nearest || distance === 0) continue
        nearest = distance
        velocity.x = x / distance * 5
        velocity.y = y / distance * 5
      }
    })
  },
  meets: [Shell, Car],
  touch: {
    Shell(self, _, { mine }) {
      if (mine !== null) self.rows.remove(mine)
    },
    Car(self, car, { mine }) {
      if (mine !== null) self.rows.remove(mine)
      car.send(new Hit({ damage: 5, by: null }))
    }
  }
})

// ---------------------------------------------------------------------------------------------------------------------
// Drivers: one kind, two scenes. The car cannot tell them apart.
// ---------------------------------------------------------------------------------------------------------------------

const KillsToWin = 5
/** Two pairs that face each other along a row. Neither row crosses the block in the middle. */
const Starts = [{ x: -22, y: -12 }, { x: 22, y: -12, angle: Math.PI }, { x: -22, y: 12 }, { x: 22, y: 12, angle: Math.PI }]

interface Situation {
  readonly car: Node.Of<typeof Car>
  readonly cars: readonly Node.Of<typeof Car>[]
  readonly pad: Input.Values<typeof Pad>
  readonly room: { readonly width: number; readonly height: number }
}

const seat = (cars: Slot<typeof CarScene>, { name, start }: { readonly name: string; readonly start: number }) =>
  cars.spawn({ props: { name }, at: Starts[start % Starts.length] ?? { x: 0, y: 0 } })

/**
 * A driver's life is the same whoever thinks: seat a car, tell it what to do each tick, count kills. Its car is the
 * node in its `car` slot. Nothing keeps a second note of which car that is.
 */
const driver = (think: (situation: Situation) => Drive) =>
  Driver.scene({
    needs: [Arena],
    state: { kills: Schema.Int },
    slots: { car: CarScene },
    timers: { respawn: self => void seat(self.slots.car, self.props) },
    init: () => ({ kills: 0 }),
    share: ({ state }) => ({ kills: state.kills }),
    ready: self => void seat(self.slots.car, self.props),
    step(self) {
      const car = self.slots.car.first
      if (car) car.send(think({ car, cars: self.all(Car), pad: self.input, room: self.above(Arena).shared }))
    },
    on: {
      Scored(self) {
        self.state.kills += 1
        if (self.state.kills === KillsToWin) self.emit(new Won())
      }
    },
    hears: {
      Car: {
        /** The car has freed itself. `car` is how it stood when it was removed, which is where the wreck belongs. */
        Destroyed(self, { by }, car) {
          self.timers.respawn.start(3 * Hz)
          self.emit(new Lost({ by, x: car.pose.x, y: car.pose.y, angle: car.pose.angle }))
        }
      }
    }
  })

export const HumanDriver = driver(({ pad }) =>
  new Drive({
    throttle: pad.Throttle, steer: pad.Steer, aim: Scalar.atan2(pad.AimY, pad.AimX), fire: pad.Fire, boost: pad.Boost
  }))

const BotDriver = driver(({ car, cars, room }) => {
  const seen = cars.find(other => car.shared.near.includes(other.ref))
  const goal = seen?.pose ?? { x: 0, y: 0 }
  const lost = Math.abs(car.pose.x) > room.width * 0.45 || Math.abs(car.pose.y) > room.height * 0.45
  const to = lost ? { x: 0, y: 0 } : goal
  const aim = Scalar.atan2(goal.y - car.pose.y, goal.x - car.pose.x)
  const heading = Scalar.atan2(to.y - car.pose.y, to.x - car.pose.x)
  return new Drive({
    throttle: 0.8, steer: Scalar.clamp(Scalar.angleDelta(car.pose.angle, heading), -1, 1), aim, fire: seen !== undefined,
    boost: car.shared.health < 30
  })
})

// ---------------------------------------------------------------------------------------------------------------------
// The arena: the root of the simulation. Who is in it follows from its props and the roster. What flies is spawned.
// ---------------------------------------------------------------------------------------------------------------------

const Walls = [
  { key: "north", props: { width: 62, height: 1 }, at: { x: 0, y: -20.5 } },
  { key: "south", props: { width: 62, height: 1 }, at: { x: 0, y: 20.5 } },
  { key: "west", props: { width: 1, height: 40 }, at: { x: -30.5, y: 0 } },
  { key: "east", props: { width: 1, height: 40 }, at: { x: 30.5, y: 0 } },
  { key: "block", props: { width: 6, height: 6 }, at: { x: 0, y: 0 } }
]

export const ArenaScene = Arena.scene({
  physics: { gravity: { x: 0, y: 0 }, substeps: 2 },
  parts: {
    repair: Node.part(PickupScene, { props: { perk: "repair" }, at: { x: 0, y: -10 } }),
    boost: Node.part(PickupScene, { props: { perk: "boost" }, at: { x: 0, y: 10 } })
  },
  slots: {
    walls: Node.each(WallScene),
    humans: Node.each(HumanDriver),
    bots: Node.each(BotDriver),
    horde: Node.each(HordeScene),
    shells: ShellScene,
    wrecks: WreckScene
  },
  /** A member who joins gets a driver, and one who leaves takes driver and car along. No handler does either. */
  select: ({ props, roster }) => ({
    walls: Walls,
    humans: roster.map((player, at) => ({ key: player, owner: player, props: { name: player, start: at } })),
    bots: Array.from({ length: props.bots }, (_, at) => ({
      key: `bot-${at}`, props: { name: `Bot ${at + 1}`, start: roster.length + at }
    })),
    horde: props.drones > 0 && { props: { count: props.drones } }
  }),
  share: () => ({ width: 60, height: 40 }),
  on: {
    Launch(self, { x, y, angle, vx, vy, firer, by }) {
      self.slots.shells.spawn({
        props: { firer, by },
        at: { x, y, angle },
        velocity: { x: vx + Scalar.cos(angle) * ShellSpeed, y: vy + Scalar.sin(angle) * ShellSpeed }
      })
    }
  },
  hears: {
    Driver: {
      Lost(self, { by, x, y, angle }, loser) {
        self.slots.wrecks.spawn({ props: { name: loser.props.name }, at: { x, y, angle } })
        if (by !== null && by !== loser.ref) self.get(Driver, by)?.send(new Scored())
      },
      Won(self) {
        const standings = self.all(Driver).map(({ props, shared }) => ({ name: props.name, kills: shared.kills }))
        self.emit(new Over({ standings: standings.sort((a, b) => b.kills - a.kills) }))
      }
    }
  }
})

// ---------------------------------------------------------------------------------------------------------------------
// The application: title, match, pause, results. All of it is on this machine and none of it is in a checkpoint.
// Which screen exists, whether a session runs and whether its clock is stopped all follow from state.
// ---------------------------------------------------------------------------------------------------------------------

const Game = Schema.Struct({ room: Schema.NullOr(Schema.String), drones: Schema.Int })

class Play extends Message.make("Play", { game: Game }) {}
class Resume extends Message.make("Resume") {}
export class Quit extends Message.make("Quit") {}
class Finished extends Message.make("Finished", { standings: Schema.Array(Standing) }) {}

const Pause = Node.local({ name: "Pause", accepts: [Resume, Quit], emits: [Resume, Quit], captures: "all" })
const PauseScene = Pause.scene({ on: { Resume: (self, message) => self.emit(message), Quit: (self, message) => self.emit(message) } })

const Match = Node.local({ name: "Match", props: { game: Game }, emits: [Finished, Quit], input: Menu })
const MatchScene = Match.scene({
  state: { paused: Schema.Boolean, seed: Schema.Int },
  slots: { arena: Session.slot(ArenaScene, { modes: ["local", "online"] }), pause: Node.each(PauseScene) },
  select: ({ props: { game }, state }) => ({
    arena: {
      props: { bots: game.room === null ? 3 : 0, drones: game.drones },
      session: game.room === null ? Session.local({ seats: 1, seed: state.seed }) : Session.online({ room: game.room, seats: 1 }),
      frozen: state.paused && game.room === null
    },
    pause: state.paused && {}
  }),
  init: ({ random }) => ({ paused: false, seed: random.int(0, 1e9) }),
  press: {
    Pause(self) {
      self.state.paused = true
    }
  },
  hears: {
    Pause: {
      Resume(self) {
        self.state.paused = false
      },
      Quit: self => self.emit(new Quit())
    },
    /** The root of the session, heard once the tick is confirmed. */
    Arena: { Over: (self, { standings }) => self.emit(new Finished({ standings })) }
  }
})

const Title = Node.local({ name: "Title", accepts: [Play], emits: [Play] })
const TitleScene = Title.scene({ on: { Play: (self, message) => self.emit(message) } })

const Results = Node.local({
  name: "Results", props: { standings: Schema.Array(Standing) }, accepts: [Quit], emits: [Quit]
})
const ResultsScene = Results.scene({ on: { Quit: (self, message) => self.emit(message) } })

const Showing = Schema.Union([
  Schema.TaggedStruct("Title", {}),
  Schema.TaggedStruct("Match", { game: Game }),
  Schema.TaggedStruct("Results", { standings: Schema.Array(Standing) })
])

const App = Node.local({ name: "App" })
const AppScene = App.scene({
  state: { showing: Showing },
  slots: { title: Node.each(TitleScene), match: Node.each(MatchScene), results: Node.each(ResultsScene) },
  /** One value says what is on screen, so two screens can never show at once. */
  select: ({ state: { showing } }) => ({
    title: showing._tag === "Title" && {},
    match: showing._tag === "Match" && { props: { game: showing.game } },
    results: showing._tag === "Results" && { props: { standings: showing.standings } }
  }),
  init: () => ({ showing: { _tag: "Title" } }),
  hears: {
    Title: {
      Play(self, { game }) {
        self.state.showing = { _tag: "Match", game }
      }
    },
    Match: {
      Finished(self, { standings }) {
        self.state.showing = { _tag: "Results", standings }
      },
      Quit(self) {
        self.state.showing = { _tag: "Title" }
      }
    },
    Results: {
      Quit(self) {
        self.state.showing = { _tag: "Title" }
      }
    }
  }
})

// ---------------------------------------------------------------------------------------------------------------------
// Looks and cues. Each look draws one kind around its own origin, and the stage puts a car together from its parts.
// ---------------------------------------------------------------------------------------------------------------------

const boom = Asset.sound("./boom.mp3")
const engine = Asset.sound("./engine.mp3")

const box = (width: number, height: number, fill: string) => ({ x: -width / 2, y: -height / 2, width, height, fill })

export const CarLook = Canvas.look(Car, (h, { shared }) => [
  h.rect("chassis", box(2.4, 1.3, shared.health < 30 ? "#a33" : "#3a7")),
  shared.boost === "burning" ? h.circle("flame", { x: -1.4, y: 0, radius: 0.4, fill: "#fb3" }) : null
])
const WheelLook = Canvas.look(Wheel, (h, { shared }) => [
  h.rect("tyre", box(0.5, 0.25, "#111")),
  h.rect("tread", { ...box(0.06, 0.25, "#555"), x: Scalar.cos(shared.spin) * 0.2 })
])
const TurretLook = Canvas.look(Turret, h => h.rect("barrel", { x: 0, y: -0.12, width: 1.6, height: 0.24, fill: "#256" }))
const ShellLook = Canvas.look(Shell, h => h.circle("shell", { x: 0, y: 0, radius: 0.2, fill: "#fff" }), { layer: 1 })
const PickupLook = Canvas.look(Pickup, (h, { props, shared }, { time }) =>
  shared.taken ? null : h.circle("perk", {
    x: 0, y: 0, radius: 0.7 + Math.sin(time * 4) * 0.1, fill: props.perk === "repair" ? "#5d5" : "#fb3"
  }))
const WreckLook = Canvas.look(Wreck, h => h.rect("hulk", box(2.4, 1.3, "#444")), { layer: -1 })
const WallLook = Canvas.look(Wall, (h, { props }) => h.rect("wall", box(props.width, props.height, "#765")))
const HordeLook = Canvas.look(Horde, (h, { rows }) =>
  h.paint("drones", ctx => {
    ctx.fillStyle = "#c4c"
    rows.forEach(({ pose }) => ctx.fillRect(pose.x - 0.35, pose.y - 0.35, 0.7, 0.7))
  }))
/** Drawn the moment this machine predicts the car is gone, and taken back if a rollback says it is not. */
const Flash = Canvas.cue(Car, Destroyed, h => h.circle("flash", { x: 0, y: 0, radius: 3, fill: "#fe8" }))

export const ArenaStage = Canvas.stage(ArenaScene, {
  size: [1280, 720],
  looks: [CarLook, WheelLook, TurretLook, ShellLook, PickupLook, WreckLook, WallLook, HordeLook, Canvas.unseen(Sensor)],
  cues: [Flash],
  /** A car is owned by whoever owns its driver, so the car of this machine needs no lookup through the driver. */
  camera({ all, seats }, [width, height]) {
    const { x, y } = all(Car).find(({ owner }) => owner === seats[0]?.player)?.pose ?? { x: 0, y: 0 }
    return Camera2D.make({ viewport: Viewport.make(width, height), center: { x, y }, zoom: 24 })
  }
})

/**
 * A second stage over the same nodes. The engine follows what this machine predicts, as the picture does. The bang
 * waits for the tick to be confirmed, so a predicted explosion never sounds twice.
 */
const ArenaSound = Sound.stage(ArenaScene, {
  looks: [
    Sound.look(Car, (h, { velocity }) =>
      h.loop("engine", { clip: engine, gain: 0.4, rate: 0.7 + Math.hypot(velocity.x, velocity.y) / 20 }))
  ],
  cues: [Sound.cue(Car, Destroyed, h => h.shot("boom", { clip: boom, gain: 0.8 }), { when: "confirmed" })]
})

// ---------------------------------------------------------------------------------------------------------------------
// Pages
// ---------------------------------------------------------------------------------------------------------------------

const PausePage = Page.view(PauseScene, h =>
  h.div.attrs({ class: "pause" }).children(
    h.button.on("click", new Resume()).children("Resume"), h.button.on("click", new Quit()).children("Quit")
  ))

/** The HUD is not a node. It is a few lines of the match page that read the session, as the canvas does. */
const MatchPage = Page.view(MatchScene, ({ main, aside, p, li, slots, seats }) => {
  const frame = slots.arena.frame
  const cars = frame?.all(Car) ?? []
  return main.children(
    slots.arena.show(ArenaStage, ArenaSound),
    aside.attrs({ class: "hud" }).children(
      ...seats.map(({ player }) => {
        const car = cars.find(({ owner }) => owner === player)
        return p.key(player).children(car ? `${Math.ceil(car.shared.health)} hp, boost ${car.shared.boost}` : "Next car soon")
      }),
      ...(frame?.all(Driver) ?? []).map(({ ref, props, shared }) => li.key(ref).children(`${props.name}: ${shared.kills}`))
    ),
    slots.pause(PausePage)
  )
})
const TitlePage = Page.view(TitleScene, h =>
  h.div.children(
    h.button.on("click", new Play({ game: { room: null, drones: 0 } })).children("Play"),
    h.button.on("click", new Play({ game: { room: null, drones: 2000 } })).children("Horde"),
    h.button.on("click", new Play({ game: { room: "scrapyard", drones: 0 } })).children("Online")
  ))
const ResultsPage = Page.view(ResultsScene, (h, { props }) =>
  h.div.children(
    ...props.standings.map(({ name, kills }) => h.li.key(name).children(`${name}: ${kills}`)),
    h.button.on("click", new Quit()).children("Again")
  ))
export const AppPage = Page.view(AppScene, h =>
  h.div.children(h.slots.title(TitlePage), h.slots.match(MatchPage), h.slots.results(ResultsPage)))

/** Without the solver, the mixer, the asset store or a transport this does not compile. */
export const main = (element: Element, transport: Layer.Layer<Session.Transport>) =>
  Page.run(AppPage, element, { input: [Pad, Menu] }).pipe(
    Effect.provide(Layer.mergeAll(Rapier2D.layer, WebAudio.layer(), Asset.layer(), transport)),
    Effect.scoped
  )

// ---------------------------------------------------------------------------------------------------------------------
// Tests: no page, no renderer, the same rules
// ---------------------------------------------------------------------------------------------------------------------

const ana = Player.Id.make("ana"), ben = Player.Id.make("ben")

it("fires through the turret and gives a destroyed driver a new car", () =>
  Effect.gen(function*() {
    const story = yield* Story.simulate(ArenaScene, { seed: 7, roster: [ana, ben], props: { bots: 0, drones: 0 } })
    const carOf = (player: Player.Id) => story.all(Car).find(({ owner }) => owner === player)
    const killsOf = (player: Player.Id) => story.all(Driver).find(({ owner }) => owner === player)?.shared.kills
    yield* story.run()
    const mine = carOf(ana), target = carOf(ben)
    if (!mine || !target) throw new Error("Both drivers start with a car")

    // Nothing is spawned or told by hand: Ana aims at Ben and holds the trigger.
    const trigger = (held: boolean) =>
      story.hold(ana, Pad, { AimX: target.pose.x - mine.pose.x, AimY: target.pose.y - mine.pose.y, Fire: held })
    trigger(true)
    yield* story.until(() => story.all(Shell).length > 0, { within: Hz })
    yield* story.until(() => carOf(ben)?.shared.health === 75, { within: 2 * Hz })
    expect(story.state(CarScene, target.ref)?.boost).toBe("ready")
    const before = story.checkpoint()

    const play = Effect.gen(function*() {
      trigger(true)
      yield* story.until(() => story.all(Wreck).length === 1, { within: 3 * Hz })
      expect(story.get(Car, target.ref)).toBeUndefined()
      expect(killsOf(ana)).toBe(1)
      trigger(false)
      yield* story.run(3 * Hz - 1)
      expect(carOf(ben)).toBeUndefined()
      yield* story.run()
      expect(carOf(ben)?.shared.health).toBe(100)
      expect(story.all(Wreck)).toHaveLength(1)
      return story.checkpoint()
    })
    const first = yield* play
    expect(story.heard(Car, Destroyed).map(({ from }) => from)).toEqual([target.ref])
    // Everything that was spawned comes back from the checkpoint, and the same story follows.
    yield* story.restore(before)
    expect(yield* play).toBe(first)
  }).pipe(Effect.provide(Rapier2D.layer), Effect.scoped, Effect.runPromise))

it("takes the driver and the car of a member who leaves", () =>
  Effect.gen(function*() {
    const story = yield* Story.simulate(ArenaScene, { roster: [ana, ben], props: { bots: 0, drones: 0 } })
    yield* story.run()
    expect(story.all(Car)).toHaveLength(2)
    story.leave(ben)
    yield* story.run()
    expect(story.all(Driver).map(({ owner }) => owner)).toEqual([ana])
    expect(story.all(Car)).toHaveLength(1)
  }).pipe(Effect.provide(Rapier2D.layer), Effect.scoped, Effect.runPromise))

it("aims a turret without a car or an arena", () =>
  Effect.gen(function*() {
    const story = yield* Story.alone(TurretScene, {})
    story.tell(Turret, story.root.ref, new Aim({ angle: 0, trigger: true }))
    yield* story.run()
    expect(story.emitted(Fired)).toHaveLength(1)
  }).pipe(Effect.provide(Rapier2D.layer), Effect.scoped, Effect.runPromise))
