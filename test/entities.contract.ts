/**
 * What the compiler refuses of the definitions of a game. Nothing here runs. Each `@ts-expect-error` fails the type
 * check when the mistake below it compiles. A sentence in quotes is what the compiler answers.
 */
import { Schema } from "effect"
import { Behavior, Component, Entity, Field, Input, Message, Player, Relation, Resource, Scene, System, World } from "arcadekit"
import { Body, Physics2D, Shape } from "arcadekit/physics/2d"
import { Story } from "arcadekit/testing"
import { Mount, RoofGun, Wind } from "./fixtures/entities/convoy.ts"
import { Boost, Bot, Car, chassis, Drive, Human, Intent } from "./fixtures/entities/driving.ts"
import { Frozen, Guard } from "./fixtures/entities/frozen.ts"
import { Mine } from "./fixtures/entities/mine.ts"
import { Heading, Position, Velocity } from "./fixtures/entities/parts.ts"
import { Coin, Spin } from "./fixtures/entities/spin.ts"
import { Health, Hurt, Wrecked } from "./fixtures/entities/turret.ts"

class Rang extends Message.make("Rang") {}

// --- An entity whose parts do not fit --------------------------------------------------------------------------------

// @ts-expect-error "Spin needs Heading. Add it to has"
Entity.make("Coin", { has: [Position, Spin] })
// @ts-expect-error The same with values to start from
Entity.make("Coin", { has: [Position, Spin({ rate: 2 })] })
// @ts-expect-error And for a part that may only be attached later
Entity.make("Coin", { has: [Position], can: [Spin] })
// The order of a list means nothing.
Entity.make("Coin", { has: [Spin, Heading] })

// @ts-expect-error "Human and Bot both write Intent. Use change in the one that adjusts it, or order them with after"
Entity.make("Car", { has: [...chassis, Drive, Human, Bot] })
const Push = Behavior.make("Push", { write: [Velocity], step: ({ velocity }) => { velocity.x += 1 } })
// @ts-expect-error "Drive and Push both write Velocity. …"
Entity.make("Car", { has: [...chassis, Drive, Push] })
// Boost changes what the driver wrote, so the order is clear.
Entity.make("Car", { has: [Position, Heading, Velocity, Intent, Bot, Boost] })
// Somebody chose an order, so it is no mistake.
const Shove = Behavior.make("Shove", { write: [Velocity], after: [Drive], step: ({ velocity }) => { velocity.x += 1 } })
Entity.make("Car", { has: [...chassis, Drive, Shove] })
// The two never run on one entity at the same time.
const Skid = Behavior.make("Skid", { write: [Velocity], suspends: [Drive], step: ({ velocity }) => { velocity.x = 0 } })
Entity.make("Car", { has: [...chassis, Drive], can: [Skid] })

// A list that several entities share works without `as const` too.
const frame = [Position, Heading, Velocity, Intent, Boost]
const Kart = Entity.make("Kart", { has: [...frame, Drive({ speed: 7 }), Bot] })
// @ts-expect-error And finds the same mistakes, though it cannot say at which part
Entity.make("Kart", { has: [...frame, Human, Bot] })

// --- Whose an entity is -----------------------------------------------------------------------------------------------

const Stick = Input.actions("Stick", { Pull: Input.axis([Input.keys("KeyA", "KeyD")]) })
const Label = Behavior.make("Label", { read: [Entity.Owner], step: ({ owner }) => { owner satisfies Player.Id | "anyone" } })
const Row = Behavior.make("Row", { input: Stick, step: ({ owner }) => { owner satisfies Player.Id | "anyone" } })
// @ts-expect-error "Label needs Entity.Owner. Add it to has"
Entity.make("Crate", { has: [Position, Label] })
// @ts-expect-error A part that may only come later does not bring it
Entity.make("Crate", { has: [Label], can: [Entity.Owner] })
// It is there when somebody lists it, and when a rule hears a player: one it has, one it may have, or its own.
const Bolt = Entity.make("Bolt", { has: [Position, Label, Entity.Owner] })
Entity.make("Boat", { has: [Label, Row] })
Entity.make("Boat", { has: [Label], can: [Row] })
const Boat = Entity.make("Boat", { has: [Label], input: Stick })
const Ferry = Entity.make("Ferry", { has: [Entity.Owner("anyone"), Row] })
// @ts-expect-error A rule that hears its player can read whose it is, and not change that
Behavior.make("Thief", { input: Stick, step: $ => { $.owner = "anyone" } })
Behavior.make("Thief", { input: Stick, write: [Entity.Owner], step: $ => { $.owner = "anyone" } })
// @ts-expect-error An owner is a player or anyone
Behavior.make("Thief", { write: [Entity.Owner], step: $ => { $.owner = "somebody" } })
// The own rule of an entity can set each of its parts, and this one too.
Entity.make("Boat", { has: [Row], step: $ => { $.owner = "anyone" } })
const Pirate = Behavior.make("Pirate", { write: [Entity.Owner], step: () => {} })
const Captain = Behavior.make("Captain", { write: [Entity.Owner], step: () => {} })
// @ts-expect-error "Pirate and Captain both write Entity.Owner. …"
Entity.make("Boat", { has: [Row, Pirate, Captain] })

declare const harbor: World.Writer<typeof Bolt | typeof Boat | typeof Ferry | typeof Coin | typeof Entity.Owner>
// @ts-expect-error A bolt that knows whose it is has to be told
harbor.spawn(Bolt, { position: { x: 0, y: 0 } })
// @ts-expect-error
harbor.spawn(Boat)
harbor.spawn(Boat, { owner: "anyone" })
harbor.spawn(Ferry)
harbor.rows(Bolt)[0]!.owner satisfies Player.Id | "anyone"
harbor.rows(Boat)[0]!.owner satisfies Player.Id | "anyone"
harbor.rows({ read: [Entity.Owner] })[0]!.owner satisfies Player.Id | "anyone"
harbor.set(harbor.rows(Boat)[0]!.entity, Entity.Owner, "anyone")
// @ts-expect-error A coin is nobody's
harbor.rows(Coin)[0]!.owner
// @ts-expect-error
harbor.spawn(Coin, { position: { x: 0, y: 0 }, owner: "anyone" })

// --- Names -------------------------------------------------------------------------------------------------------------

const Wind2 = Component.make("Air.Velocity", { x: Field.f32(0) })
// @ts-expect-error "Velocity and Air.Velocity are both velocity here. Rename one of them"
Entity.make("Jet", { has: [Position, Velocity, Wind2] })
// @ts-expect-error A part that may come later needs a name of its own as well
Entity.make("Jet", { has: [Velocity], can: [Wind2] })
// @ts-expect-error
Behavior.make("Both", { read: [Velocity], write: [Wind2] })
// @ts-expect-error
System.make("Look", { queries: { all: { read: [Velocity, Wind2] } }, step: () => {} })
// @ts-expect-error
System.make("Look", { queries: { all: { read: [Velocity], change: [Wind2] } }, step: () => {} })
// In two entities they are two things, and another name tells them apart in one.
System.make("Look", { queries: { cars: { read: [Velocity] }, jets: { read: [Wind2] } }, step: () => {} })
Entity.make("Jet", { has: [Velocity, Wind2.as("Wind")] })
// @ts-expect-error "Velocity is listed twice. A rule can read what it writes"
Behavior.make("Twice", { read: [Velocity], write: [Velocity] })

// @ts-expect-error "tick is a name of $. Call this something else"
Component.make("Tick", { x: Field.f32(0) })
// @ts-expect-error
Component.value("Input", Schema.Int)
// @ts-expect-error
Component.make("Owner")
// @ts-expect-error
Behavior.make("Game.State", {})
// @ts-expect-error
Entity.make("Queries", {})
// @ts-expect-error
Relation.one("Entity")
// @ts-expect-error
Resource.make("Random", Schema.Int, () => 0)
// @ts-expect-error
Spin.as("Dt")

// --- Options that are not there ----------------------------------------------------------------------------------------

// @ts-expect-error "There is no option stpe"
Entity.make("Odd", { has: [Position], stpe: () => {} })
// @ts-expect-error
Behavior.make("Typo", { stpe: () => {} })
// @ts-expect-error A system has queries and hears nobody
System.make("Hears", { accepts: [Rang], step: () => {} })
// @ts-expect-error Parts stand in a list, because each has a name already
Behavior.make("Record", { read: { at: Position } })
// @ts-expect-error A preset has only the fields of its component
Spin({ speed: 3 })
// @ts-expect-error "left is a timer. Only the state of a behavior or an entity can have one"
Component.make("Fuse", { left: Field.timer(3) })
// @ts-expect-error Only a rule can sleep
Behavior.make("Odd", { suspends: [Position] })

// --- A rule that reaches for more than it asked for --------------------------------------------------------------------

// @ts-expect-error It reads the position and cannot set it
Behavior.make("Reader", { read: [Position], step: ({ position }) => { position.x = 1 } })
// @ts-expect-error Nothing here says that there is a heading
Behavior.make("Stranger", { read: [Position], step: ({ heading }) => { heading.angle = 1 } })
// @ts-expect-error What a definition finds can only be read
System.make("Mover", { queries: { coins: Coin }, step: ({ queries }) => queries.coins.forEach(coin => { coin.position.x = 1 }) })
// @ts-expect-error A rule cannot wait
Behavior.make("Waiting", { step: async () => {} })
// @ts-expect-error A message in accepts has to be handled
Behavior.make("Deaf", { accepts: [Rang] })
// @ts-expect-error It has no timer of that name
Behavior.make("Late", { state: { left: Field.timer(3) }, on: { lfet: () => {} } })
// @ts-expect-error "List Rang in emits of this rule"
Behavior.make("Silent", { step: ({ emit }) => { emit(new Rang()) } })
// @ts-expect-error "List Rang in sends of this rule"
Behavior.make("Silent", { step: ({ send, entity }) => { send(entity, new Rang()) } })
// @ts-expect-error "List Coin in spawns of this rule"
Behavior.make("Barren", { step: ({ spawn }) => { spawn(Coin, { position: { x: 0, y: 0 } }) } })
// @ts-expect-error Nobody can hear an entity that is only beginning
Behavior.make("Early", { emits: [Rang], init: ({ emit }) => { emit(new Rang()) } })
// @ts-expect-error A mark has nothing to write. Attach and detach it
Behavior.make("Marker", { write: [Component.make("Mark")] })

// --- A spawn that leaves something out ---------------------------------------------------------------------------------

declare const world: World.Writer<typeof Coin | typeof Car | typeof Kart | typeof Guard | typeof RoofGun | typeof Position | typeof Frozen>
world.spawn(Coin, { position: { x: 0, y: 0 } })
world.spawn(Coin, { position: { x: 0, y: 0 }, spin: { rate: 9 } })
// @ts-expect-error A position has no default
world.spawn(Coin)
// @ts-expect-error x without y
world.spawn(Coin, { position: { x: 0 } })
// @ts-expect-error A coin has no velocity
world.spawn(Coin, { position: { x: 0, y: 0 }, velocity: { x: 1, y: 0 } })
// @ts-expect-error A car hears a player, so a spawn has to say whose it is
world.spawn(Car, { position: { x: 0, y: 0 } })
world.spawn(Car, { position: { x: 0, y: 0 }, owner: "anyone" })
world.spawn(Kart, { position: { x: 0, y: 0 }, bot: { x: 9 } })
// @ts-expect-error The shared list still says that a kart has a position
world.spawn(Kart)
// @ts-expect-error A gun on a truck has to say which, or null
world.spawn(RoofGun)
world.spawn(RoofGun, { mount: null })
world.spawn(Guard, { position: { x: 0, y: 0 }, frozen: { left: 3 }, shielded: true })
const [guard] = world.rows(Guard)
// @ts-expect-error It may not be frozen
guard!.frozen.left
// @ts-expect-error "This scene has no Mine. Add it to entities"
world.spawn(Mine, { position: { x: 0, y: 0 } })
// @ts-expect-error
world.rows(Mine)
// @ts-expect-error "No entity of this scene accepts Rang. Add it to accepts of one that should"
world.send(Guard, new Rang())

// --- A scene that does not fit its entities ----------------------------------------------------------------------------

const Dummy = Entity.make("Dummy", { has: [Position, Health] })
// @ts-expect-error "Dummy emits Wrecked. List it in accepts of this scene to handle it, or in emits to pass it on"
Scene.simulation({ name: "Range", entities: [Dummy] })
Scene.simulation({ name: "Range", entities: [Dummy], emits: [Wrecked] })

const Ringer = Behavior.make("Ringer", { sends: [Rang], step: ({ send, entity }) => send(entity, new Rang()) })
const Clown = Entity.make("Clown", { has: [Ringer] })
// @ts-expect-error "Clown sends Rang, and no entity of this scene accepts it. Add it to accepts of one that should"
Scene.simulation({ name: "Circus", entities: [Clown] })
const Ear = Entity.make("Ear", { accepts: [Rang], on: { Rang: () => {} } })
Scene.simulation({ name: "Circus", entities: [Clown, Ear] })
// @ts-expect-error A system is held to the same
Scene.simulation({ name: "Circus", entities: [Coin], systems: [System.make("Bell", { sends: [Rang], step: () => {} })] })

const Score = System.make("Score", { queries: { all: { read: [Entity.Owner] } }, step: () => {} })
// @ts-expect-error "Score looks for Entity.Owner, which no entity of this scene has"
Scene.simulation({ name: "Track", entities: [Coin], systems: [Score] })
// @ts-expect-error Also of an entity that is defined on the spot
Scene.simulation({ name: "Track", entities: [Entity.make("Dot", { has: [Position] })], systems: [Score] })

const Ball = Entity.make("Ball", { has: Body.parts(Body.dynamic({ shape: Shape.circle(1) })) })
// @ts-expect-error "Ball needs a Physics2D in systems"
Scene.simulation({ name: "Drop", entities: [Ball] })
const Drop = Scene.simulation({ name: "Drop", entities: [Ball], systems: [Physics2D.define()] })
const DropLogic = Drop.logic({
  init: ({ world }) => {
    world.spawn(Ball, { pose: { x: 0, y: 1 } })
    // @ts-expect-error This scene has no coins
    world.spawn(Coin, { position: { x: 0, y: 0 } })
  }
})
// The solver is asked of whoever runs the scene.
Story.simulate(DropLogic) satisfies { readonly "~effect/Effect": unknown }

// --- What an author never writes: a type -------------------------------------------------------------------------------

type Same<A, B> = (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false
const is = <A, B>(_: Same<A, B>) => {}

const Pad = Input.actions("Pad", { Go: Input.axis([Input.keys("KeyA", "KeyD")]), Jump: Input.button([Input.key("Space")]) })
const Stage = Resource.make("Stage", Schema.Int, () => 1)
const Everything = Behavior.make("Everything", {
  state: { left: Field.u8(3), rest: Field.timer(9), mode: Field.value(Schema.Literals(["up", "down"]), "up") },
  read: [Mount, Wind, Relation.many("Crew")],
  write: [Position, Stage],
  change: [Heading],
  input: Pad,
  accepts: [Hurt],
  sends: [Hurt],
  spawns: [Coin],
  queries: { cars: { read: [Position], write: [Velocity], with: [Car] }, guards: Guard, spins: { read: [Spin], change: [Heading] } },
  on: {
    Hurt: ({ state }, message) => {
      is<typeof message.points, number>(true)
      is<typeof state.mode, "up" | "down">(true)
      is<typeof state.rest, number>(true)
      state.rest = 30
    },
    Jump: ({ mount, crew, owner }) => {
      is<typeof mount, Entity.Id | undefined>(true)
      is<typeof crew, readonly Entity.Id[]>(true)
      owner satisfies string
    },
    rest: ({ state, detach }) => { if (state.left === 0) detach() }
  },
  step: $ => {
    is<typeof $.position.x, number>(true)
    is<typeof $.input, { readonly Go: number; readonly Jump: boolean }>(true)
    is<typeof $.wind, number>(true)
    $.stage = $.stage + 1
    $.heading.angle += 1
    $.queries.cars.forEach(({ position, velocity }) => { velocity.x = position.x })
    $.queries.guards.forEach(({ health, frozen }) => {
      is<typeof health.points, number>(true)
      is<typeof frozen, { readonly left: number } | undefined>(true)
    })
    $.queries.spins.forEach(({ spin }) => is<typeof spin.rate, number>(true))
    const other = $.get($.entity, Heading)
    is<typeof other, { readonly angle: number } | undefined>(true)
    // One message or another, both of which it lists
    $.send(Guard, $.tick % 2 === 0 ? new Hurt({ points: 1 }) : new Hurt({ points: 2 }))
  }
})
// The own rule of an entity finds all that the entity has, without a list.
Entity.make("Whole", {
  has: [Position, Heading, Mount, Relation.many("Crew"), Everything], can: [Velocity], state: { n: Field.u8(0) },
  step: ({ position, everything, state }) => { state.n = position.x > 0 ? everything.left : 0 }
})
// A function can define entities for a caller and still knows every part.
const crate = <const N extends string>(name: N, points: number) => Entity.make(name, { has: [Position, Health({ points })] })
Story.entity(crate("Crate", 3), { position: { x: 0, y: 0 } })

// --- One entity alone ---------------------------------------------------------------------------------------------------

Story.entity(Coin, { position: { x: 0, y: 0 } })
// @ts-expect-error The same props as a spawn, so the position is missing
Story.entity(Coin)
