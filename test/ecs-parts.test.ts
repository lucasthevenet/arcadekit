/** Parts and their names, rules that suspend or order each other, messages between entities, and definitions as queries. */
import { strict as assert } from "node:assert"
import { Effect, Schema } from "effect"
import { it } from "@effect/vitest"
import { Rapier2D } from "@arcadekit/rapier/2d"
import { Rapier3D } from "@arcadekit/rapier/3d"
import { Behavior, Component, Entity, Field, Input, Message, Player, Relation, Resource, Scene, System, World } from "arcadekit"
import { Vec3 } from "arcadekit/math"
import { Body as Flat, Physics2D, Shape as Shape2 } from "arcadekit/physics/2d"
import { Body as Solid, Physics3D, Shape as Shape3 } from "arcadekit/physics/3d"
import { Story } from "arcadekit/testing"

const you = Player.Id.make("0")
const Position = Component.make("Position", { x: Field.f32(), y: Field.f32(0) })
const Open = Component.value("Open", Schema.Boolean)
const namesOf = (members: Parameters<typeof World.make>[0]) => World.make(members).plan.map(step => step.name)

it("a part is called with values to start from, and a spawn has the last word", () => {
  const Spin = Behavior.make("Spin", { state: { rate: Field.f32(1), sound: Field.bool(true) }, step: () => {} })
  const Door = Entity.make("Door", { has: [Position({ x: 4 }), Open(false), Spin({ rate: 3 })] })
  const world = World.make({ entities: [Door] })
  const rows = world.initial(w => {
    w.spawn(Door)
    w.spawn(Door, { position: { x: 5, y: 1 }, open: true, spin: { sound: false } })
  }).rows(Door)
  assert.deepEqual(rows.map(({ position, open, spin }) => ({ position, open, spin })), [
    { position: { x: 4, y: 0 }, open: false, spin: { rate: 3, sound: true } },
    { position: { x: 5, y: 1 }, open: true, spin: { rate: 3, sound: false } }
  ])
  assert.throws(() => Spin({ speed: 3 } as never), /Spin has no field speed/)
  assert.throws(() => world.initial(w => { w.spawn(Door, { open: 3 } as never) }), /Door\.open/)
})

it.effect("what a rule sees of a part can be given to another entity as it is", () => Effect.gen(function*() {
  const Copy = Entity.make("Copy", { has: [Position] })
  const Source = Entity.make("Source", {
    has: [Position], spawns: [Copy], step: ({ position, spawn }) => { spawn(Copy, { position }) }
  })
  const story = yield* Story.entity(Source, { position: { x: 2, y: 7 } })
  story.tick()
  assert.deepEqual(story.world().rows(Copy)[0]!.position, { x: 2, y: 7 })
}))

it.effect("one behavior under two names is two rules, each with state and timers of its own", () => Effect.gen(function*() {
  class Heard extends Message.make("Heard", { by: Schema.String, tick: Schema.Int }) {}
  class Warm extends Message.make("Warm", { by: Schema.Finite }) {}
  const Heat = Behavior.make("Heat", {
    state: { level: Field.f32(0), cold: Field.timer(3), says: Field.value(Schema.String, "") },
    accepts: [Warm], emits: [Heard],
    on: {
      Warm: ({ state }, { by }) => { state.level += by },
      cold: ({ state, tick, emit }) => emit(new Heard({ by: state.says, tick }))
    },
    step: ({ state }) => { state.level /= 2 }
  })
  const Gun = Heat.as("Gun")
  // A rule can work with one of the two and leave the other alone.
  const Fan = Behavior.make("Fan", { change: [Gun], step: ({ gun }) => { gun.level -= 1 } })
  const Tank = Entity.make("Tank", { has: [Heat({ says: "engine" }), Gun({ says: "gun", cold: 5 }), Fan] })
  const tank = yield* Story.entity(Tank)
  tank.send(new Warm({ by: 8 }))
  tank.tick()
  // The fan changes what the gun wrote.
  assert.deepEqual([tank.now()!.heat.level, tank.now()!.gun.level], [4, 3])
  tank.tick(5)
  assert.deepEqual(tank.emitted.map(fact => fact.body), [new Heard({ by: "engine", tick: 3 }), new Heard({ by: "gun", tick: 5 })])
  assert.deepEqual(World.make({ entities: [Tank] }).plan.map(({ name, writes, changes }) => ({ name, writes, changes })), [
    { name: "Heat", writes: [], changes: [] }, { name: "Gun", writes: [], changes: [] }, { name: "Fan", writes: [], changes: ["Gun"] }
  ])
  // A component can have two names as well.
  const Velocity = Component.make("Velocity", { x: Field.f32(0) }), Wind = Velocity.as("Wind")
  const Leaf = Entity.make("Leaf", { has: [Velocity({ x: 1 }), Wind({ x: 2 })] })
  const [leaf] = World.make({ entities: [Leaf] }).initial(w => { w.spawn(Leaf) }).rows(Leaf)
  assert.deepEqual([leaf!.velocity, leaf!.wind], [{ x: 1 }, { x: 2 }])
}))

it("a name is taken in one definition and not in a world", () => {
  const Ground = Component.make("Ground.Speed", { x: Field.f32(1) }), Air = Component.make("Air.Speed", { x: Field.f32(2) })
  const Car = Entity.make("Car", { has: [Ground] }), Plane = Entity.make("Plane", { has: [Air] })
  const world = World.make({ entities: [Car, Plane] }).initial(w => { w.spawn(Car); w.spawn(Plane) })
  assert.deepEqual([world.rows(Car)[0]!.speed, world.rows(Plane)[0]!.speed], [{ x: 1 }, { x: 2 }])
  assert.throws(() => Entity.make("Jet", { has: [Ground, Air] } as never), /Jet: Air\.Speed and Ground\.Speed are both speed here\. Rename one of them/)
  assert.throws(() => Entity.make("Jet", { has: [Ground], can: [Air] } as never), /are both speed here/)
  assert.throws(() => Entity.make("Speed", { has: [Ground], state: { x: Field.u8(0) } } as never), /are both speed here/)
  assert.throws(() => System.make("Wind", { queries: { all: { read: [Ground, Air] } }, step: () => {} } as never), /are both speed here/)
})

it.effect("a game can have a component called Player, beside the player that an entity belongs to", () => Effect.gen(function*() {
  const Pad = Input.actions("Named", { Go: Input.button() })
  const Player_ = Component.make("Player", { lives: Field.u8(3) })
  const Hero = Entity.make("Hero", {
    has: [Player_], input: Pad, on: { Go: ({ player, owner }) => { if (owner === you) player.lives-- } }
  })
  const story = yield* Story.entity(Hero, { owner: you, player: { lives: 9 } })
  story.press(you, Pad.Go)
  assert.deepEqual(story.now()!.player, { lives: 8 })
}))

it.effect("a rule that sleeps still suspends what it lists, and may name a rule the scene does not have", () => Effect.gen(function*() {
  const steps: string[] = []
  const note = (name: string) => () => { steps.push(name) }
  const C = Behavior.make("C", { step: note("C") })
  const Stranger = Behavior.make("Stranger", { step: note("Stranger") })
  const B = Behavior.make("B", { suspends: [C, Stranger], step: note("B") })
  const A = Behavior.make("A", { suspends: [B], step: note("A") })
  const All = Entity.make("All", { has: [C], can: [A, B], step: note("All") })
  const story = yield* Story.entity(All, { a: true, b: true })
  story.tick()
  assert.deepEqual(steps, ["A", "All"])
  // A kind has a rule of its own, and that can sleep too. Its behaviors go on.
  const Pause = Behavior.make("Pause", { suspends: [All] })
  const Paused = Entity.make("Paused", { has: [C], can: [Pause], step: note("Paused") })
  assert.deepEqual(namesOf({ entities: [Paused, All] }), ["C", "A", "B", "Paused", "All"])
}))

it.effect("the own rule of a kind can suspend, and can be suspended", () => Effect.gen(function*() {
  const Walk = Behavior.make("Walk", { write: [Position], step: ({ position }) => { position.x++ } })
  // Both write the position, and they never run on one entity.
  const Statue = Entity.make("Statue", { has: [Position], step: ({ position }) => { position.y++ } })
  const Asleep = Behavior.make("Asleep", { write: [Position], suspends: [Walk, Statue], step: ({ position }) => { position.x = -1 } })
  const Sleeper = Entity.make("Sleeper", { has: [Position, Walk], can: [Asleep] })
  const Scene_ = Scene.simulation({ name: "Sleep", entities: [Sleeper, Statue] })
  const story = yield* Story.simulate(Scene_.logic({
    init: ({ world }) => {
      world.spawn(Sleeper, { position: { x: 0 } })
      world.spawn(Sleeper, { position: { x: 0 }, asleep: true })
    }
  }))
  story.tick(2)
  assert.deepEqual(story.world(Scene_)!.rows(Sleeper).map(row => row.position.x), [2, -1])
}))

it("two own rules that write the same need an order, and after gives one", () => {
  const Score = Resource.make("Score", Schema.Int, () => 0)
  const Early = Entity.make("Early", { write: [Score], step: $ => { $.score = 1 } })
  const Lost = Entity.make("Lost", { write: [Score], step: $ => { $.score *= 2 } })
  const Late = Entity.make("Late", { write: [Score], after: [Early], step: $ => { $.score *= 2 } })
  assert.throws(() => namesOf({ entities: [Lost, Early] }), /Lost and Early both write Score in act\. Say which runs first with after/)
  for (const entities of [[Early, Late], [Late, Early]]) assert.deepEqual(namesOf({ entities }), ["Early", "Late"])
  const First = Entity.make("First", { write: [Score], before: [Early], step: () => {} })
  assert.deepEqual(namesOf({ entities: [Early, First] }), ["First", "Early"])
  // The own rule of an entity stays behind the behaviors of its phase.
  const Spin = Behavior.make("Spin", { step: () => {} })
  const Hasty = Entity.make("Hasty", { has: [Spin], before: [Spin], step: () => {} })
  assert.throws(() => namesOf({ entities: [Hasty] }), /Hasty says it runs before Spin, and the own rule of an entity runs after the behaviors/)
})

it("a circle names each of its links", () => {
  const X = Component.make("X", { n: Field.u8(0) }), Y = Component.make("Y", { n: Field.u8(0) }), Z = Component.make("Z", { n: Field.u8(0) })
  const step = () => {}
  const A = Behavior.make("A", { read: [Z], write: [X], step })
  const B = Behavior.make("B", { read: [X], write: [Y], step })
  const C = Behavior.make("C", { read: [Y], write: [Z], step })
  const All = Entity.make("All", { has: [X, Y, Z, A, B, C] })
  assert.throws(() => namesOf({ entities: [All] }), new RegExp(
    "Nothing can run first in act: .*A writes X, which B reads.*Say which runs first with after"
  ))
  assert.throws(() => namesOf({ entities: [All] }), /B writes Y, which C reads/)
  assert.throws(() => namesOf({ entities: [All] }), /C writes Z, which A reads/)
  const Chosen = Behavior.make("Chosen", { read: [Z], write: [X], before: [B], step })
  const Last = Behavior.make("Last", { read: [Y], write: [Z], after: [B, Chosen], step })
  assert.deepEqual(namesOf({ entities: [Entity.make("Some", { has: [X, Y, Z, Last, B, Chosen] })] }), ["Chosen", "B", "Last"])
})

it("the plan says of each step what it reads, writes and changes", () => {
  const Speed = Component.make("Speed", { x: Field.f32(0) }), Wind = Resource.make("Wind", Schema.Finite, () => 0)
  const Leader = Relation.one("Leader")
  const Blow = System.make("Blow", { phase: "decide", every: 3, write: [Wind], step: $ => { $.wind++ } })
  const Walk = Behavior.make("Walk", { read: [Wind, Leader], write: [Position], change: [Speed], step: () => {} })
  const Ant = Entity.make("Ant", { has: [Position, Speed, Leader, Walk] })
  const Count = System.make("Count", { queries: { ants: Ant }, step: () => {} })
  assert.deepEqual(World.make({ entities: [Ant], systems: [Count, Blow] }).plan, [
    { name: "Blow", phase: "decide", every: 3, reads: [], writes: ["Wind"], changes: [] },
    { name: "Walk", phase: "act", every: 1, reads: ["Wind", "Leader"], writes: ["Position"], changes: ["Speed"] },
    { name: "Count", phase: "resolve", every: 1, reads: ["Position", "Speed", "Walk", "Leader"], writes: [], changes: [] }
  ])
})

it.effect("a definition is a query, and gives what its entities have and what they hold themselves", () => Effect.gen(function*() {
  const Badge = Component.make("Badge", { rank: Field.u8(1) }), Leader = Relation.one("Leader")
  const Fuse = Behavior.make("Fuse", { state: { left: Field.timer(9) } })
  const Bomb = Entity.make("Bomb", { has: [Position, Fuse, Leader], can: [Badge], state: { power: Field.u8(5) } })
  const seen: unknown[] = []
  const Look = System.make("Look", {
    queries: { bombs: Bomb, powers: { read: [Bomb], with: [Badge] } },
    step: ({ queries }) => {
      queries.bombs.forEach(row => {
        seen.push([row.position.x, row.fuse.left, row.leader, row.badge?.rank, row.bomb.power])
        assert.throws(() => Reflect.set(row.bomb, "power", 1), /Cannot set Bomb\.power/)
      })
      queries.powers.forEach(({ bomb }) => { seen.push(bomb.power) })
    }
  })
  const Yard = Scene.simulation({ name: "Yard", entities: [Bomb], systems: [Look] })
  let first: Entity.Id | undefined
  const story = yield* Story.simulate(Yard.logic({
    init: ({ world }) => {
      first = world.spawn(Bomb, { position: { x: 1 }, leader: null })
      world.spawn(Bomb, { position: { x: 2 }, leader: first, badge: { rank: 3 }, state: { power: 7 } })
    }
  }))
  story.tick()
  assert.deepEqual(seen, [[1, 8, undefined, undefined, 5], [2, 8, first, 3, 7], 7])
  const world = story.world(Yard)!
  assert.equal(world.count(Bomb), 2)
  assert.deepEqual(world.rows(Bomb).map(({ entity: _, ...row }) => row), [
    { position: { x: 1, y: 0 }, fuse: { left: 8 }, leader: undefined, badge: undefined, bomb: { power: 5 } },
    { position: { x: 2, y: 0 }, fuse: { left: 8 }, leader: first, badge: { rank: 3 }, bomb: { power: 7 } }
  ])
}))

it("a query that changes a component runs after the rule that writes it", () => {
  const Write = Behavior.make("Write", { write: [Position], step: () => {} })
  const Dot = Entity.make("Dot", { has: [Position, Write] })
  const Look = System.make("Look", { phase: "act", queries: { dots: Dot }, step: () => {} })
  const Bend = System.make("Bend", { phase: "act", queries: { dots: { change: [Position] } }, step: () => {} })
  assert.deepEqual(namesOf({ entities: [Dot], systems: [Look, Bend] }), ["Write", "Bend", "Look"])
})

it.effect("a message that nobody accepts is refused, and one entity may ignore what others accept", () => Effect.gen(function*() {
  class Hit extends Message.make("Hit") {}
  const heard: string[] = []
  const Barrel = Entity.make("Barrel", { accepts: [Hit], on: { Hit: () => { heard.push("barrel") } } })
  const Wall = Entity.make("Wall", {})
  const Shoot = System.make("Shoot", {
    sends: [Hit], queries: { all: {} }, step: ({ queries, send }) => queries.all.forEach(({ entity }) => send(entity, new Hit()))
  })
  assert.throws(() => Scene.simulation({ name: "Deaf", entities: [Wall], systems: [Shoot] } as never),
    /Shoot sends Hit, and no entity of this scene accepts it\. Add it to accepts of one that should/)
  const Yard = Scene.simulation({ name: "Yard", entities: [Wall, Barrel], systems: [Shoot] })
  const story = yield* Story.simulate(Yard.logic({ init: ({ world }) => { world.spawn(Wall); world.spawn(Barrel) } }))
  story.tick()
  assert.deepEqual(heard, ["barrel"])

  const Sneak = Entity.make("Sneak", { step: ({ send, entity }) => { send(entity, new Hit() as never) } })
  const sneak = yield* Story.entity(Sneak)
  assert.throws(() => sneak.tick(), /Sneak does not list Hit in sends/)
  const Quiet = Scene.simulation({ name: "Quiet", entities: [Wall] })
  const quiet = yield* Story.simulate(Quiet.logic({ step: $ => $.write(world => { world.send(Wall, new Hit() as never) }) }))
  assert.throws(() => quiet.tick(), /No entity of this scene accepts Hit\. Add it to accepts of one that should/)
}))

it.effect("a kind that the scene does not have cannot be spawned", () => Effect.gen(function*() {
  const Wall = Entity.make("Wall", {}), Mine = Entity.make("Mine", {})
  const Yard = Scene.simulation({ name: "Yard", entities: [Wall] })
  const story = yield* Story.simulate(Yard.logic({ step: $ => $.write(world => { world.spawn(Mine as never as typeof Wall) }) }))
  assert.throws(() => story.tick(), /This scene has no Mine\. Add it to entities/)
  assert.throws(() => story.world(Yard)!.rows(Mine as never), /This scene has no Mine\. Add it to entities/)
}))

it.effect("a scene can have a flat world and a solid one, and a contact of one is not a contact of the other", () => Effect.gen(function*() {
  class Bumped extends Message.make("Bumped", { who: Schema.String }) {}
  // The two messages have one tag. This one never comes to a flat body.
  const Never = Behavior.make("Never", {
    accepts: [Physics3D.Touch], emits: [Bumped], on: { Touch: ({ emit }) => emit(new Bumped({ who: "wrong" })) }
  })
  const Ball2 = Entity.make("Ball2", {
    has: [...Flat.parts(Flat.dynamic({ shape: Shape2.circle(0.5) })), Never], accepts: [Physics2D.Touch], emits: [Bumped],
    on: { Touch: ({ emit }, { phase }) => { if (phase === "begin") emit(new Bumped({ who: "flat" })) } }
  })
  const Ball3 = Entity.make("Ball3", {
    has: Solid.parts(Solid.dynamic({ shape: Shape3.sphere(0.5) })), accepts: [Physics3D.Touch], emits: [Bumped],
    on: { Touch: ({ emit }, { phase }) => { if (phase === "begin") emit(new Bumped({ who: "solid" })) } }
  })
  const Floor2 = Entity.make("Floor2", { has: Flat.parts(Flat.fixed({ shape: Shape2.box(9, 1) })) })
  const Floor3 = Entity.make("Floor3", { has: Solid.parts(Solid.fixed({ shape: Shape3.box(9, 1, 9) })) })
  const Both = Scene.simulation({
    name: "Both", entities: [Ball2, Ball3, Floor2, Floor3], model: Schema.Struct({ flat: Schema.Int }),
    systems: [Physics2D.define({ gravity: { x: 0, y: -10 } }), Physics3D.define({ gravity: Vec3.make(0, -10, 0) })],
    accepts: [Physics2D.Contact], emits: [Bumped]
  })
  const story = yield* Story.simulate(Both.logic({
    init: ({ world }) => {
      world.spawn(Floor2, { pose: { x: 0, y: 0 } })
      world.spawn(Floor3, { pose: Solid.pose(Vec3.zero) })
      world.spawn(Ball2, { pose: { x: 0, y: 1.2 } })
      world.spawn(Ball3, { pose: Solid.pose(Vec3.make(0, 3, 0)) })
      return { flat: 0 }
    },
    on: { Contact: ($, { phase }) => phase === "begin" ? $.evolve({ flat: n => n + 1 }) : $ }
  }))
  story.tick(120)
  assert.deepEqual(story.emitted.map(fact => (fact.body as Bumped).who), ["flat", "solid"])
  assert.deepEqual(story.model(Both), { flat: 1 })
  const saved = story.checkpoint()
  story.tick(20)
  const end = story.checkpoint()
  story.restore(saved)
  story.tick(20)
  assert.equal(story.checkpoint(), end)
}).pipe(Effect.provide(Rapier2D.layer), Effect.provide(Rapier3D.layer)))
