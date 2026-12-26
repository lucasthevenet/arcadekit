/** Eleven small games whose entities say what they do, each played as a scene, and their behaviors played alone. */
import { Effect } from "effect"
import { describe, expect, it } from "@effect/vitest"
import { Rapier2D } from "@arcadekit/rapier/2d"
import { Entity, Player } from "arcadekit"
import { Physics2D } from "arcadekit/physics/2d"
import { Story } from "arcadekit/testing"
import { Cart, Controls, Walker, Yard, YardLogic } from "./fixtures/entities/cart.ts"
import { Convoy, ConvoyLogic, RoofGun, Truck, Weather } from "./fixtures/entities/convoy.ts"
import { Boost, Car, Ignite, Intent, Rival, Street, StreetLogic, Wheel } from "./fixtures/entities/driving.ts"
import { Frozen, Gate, GateLogic, Guard, Magic } from "./fixtures/entities/frozen.ts"
import { Ball, Landing, LandingLogic } from "./fixtures/entities/gate.ts"
import {
  EngineHeat, GunHeat, Panel, Proving, ProvingLogic, Racer as Hot, Shot, Tank, Turret as Hotshot
} from "./fixtures/entities/heat.ts"
import { Lift, Shaft, ShaftLogic } from "./fixtures/entities/lift.ts"
import { Barrel, Car as Layer, Hands, Mine, Minefield, MinefieldLogic, Pedals } from "./fixtures/entities/mine.ts"
import { Heading, Position } from "./fixtures/entities/parts.ts"
import { Crowd, Feet, Racer, StadiumLogic, Track, TrackLogic } from "./fixtures/entities/race.ts"
import { Coin, Key, Room, RoomLogic, Sign, Spin } from "./fixtures/entities/spin.ts"
import { Bullet, Health, Hurt, Range, RangeLogic, Target, Turret, Wrecked } from "./fixtures/entities/turret.ts"

const one = Player.Id.make("0"), two = Player.Id.make("1")

/** Go on from a checkpoint, and find the same end as the story that never stopped. */
const repeats = (story: Pick<Story.Story, "checkpoint" | "restore">, act: () => void) => {
  const saved = story.checkpoint()
  act()
  const end = story.checkpoint()
  story.restore(saved)
  expect(story.checkpoint()).toBe(saved)
  act()
  expect(story.checkpoint()).toBe(end)
}

describe("coins and keys spin", () => {
  it.effect("each at a rate of its own, and a sign does not", () => Effect.gen(function*() {
    const story = yield* Story.simulate(RoomLogic)
    repeats(story, () => story.tick(60))
    const world = story.world(Room)!
    expect(world.rows(Coin).map(coin => coin.heading.angle)).toEqual([expect.closeTo(3), expect.closeTo(6)])
    expect(world.rows(Key).map(key => key.heading.angle)).toEqual([expect.closeTo(1)])
    expect(world.rows(Sign).map(sign => sign.heading.angle)).toEqual([1])
  }))
  it.effect("in an entity made for the test", () => Effect.gen(function*() {
    const top = yield* Story.entity(Entity.make("Top", { has: [Heading, Spin] }), { spin: { rate: 2 } })
    top.tick(30)
    expect(top.now()!.heading.angle).toBeCloseTo(1)
  }))
})

describe("a player and a bot drive the same car", () => {
  it.effect("by the same rules", () => Effect.gen(function*() {
    const story = yield* Story.simulate(StreetLogic)
    story.hold(one, Wheel.Throttle, 1)
    repeats(story, () => story.tick(30))
    const [mine, other] = story.world(Street)!.rows(Car)
    expect(mine!.position.x).toBeCloseTo(4)
    expect(other!.position.x).toBe(0)
    expect(story.world(Street)!.rows(Rival)[0]!.position.x).toBeCloseTo(7, 0)
  }))
  it.effect("and a boost lasts for thirty ticks", () => Effect.gen(function*() {
    const story = yield* Story.simulate(StreetLogic, { roster: [one] })
    const velocity = () => story.world(Street)!.rows(Car)[0]!.velocity.x
    story.hold(one, Wheel.Throttle, 1)
    story.raise(one, Wheel.Nitro)
    story.tick(30)
    expect(velocity()).toBe(16)
    story.tick()
    expect(velocity()).toBe(8)
  }))
  it.effect("and it obeys the player that it belongs to", () => Effect.gen(function*() {
    const car = yield* Story.entity(Car, { owner: one, position: { x: 0, y: 0 } })
    car.hold(two, Wheel.Throttle, 1)
    car.tick()
    expect(car.now()!.velocity.x).toBe(0)
    car.hold(one, Wheel.Throttle, 1)
    car.tick()
    expect(car.now()!.velocity.x).toBe(8)
  }))
  it.effect("and a boost alone goes on after a restore", () => Effect.gen(function*() {
    const engine = yield* Story.entity(Entity.make("Engine", { has: [Intent, Boost] }))
    engine.send(new Ignite())
    engine.tick(10)
    repeats(engine, () => {
      engine.tick(20)
      expect(engine.now()!.boost.left).toBe(1)
      engine.tick()
      expect(engine.now()!.boost.left).toBe(0)
    })
  }))
})

describe("two players run for one coin", () => {
  it.effect("one of them gets it, and the scenes outside hear who", () => Effect.gen(function*() {
    const story = yield* Story.simulate(StadiumLogic)
    story.hold(one, Feet.Run, 1)
    story.hold(two, Feet.Run, -1)
    repeats(story, () => story.tick(40))
    expect(story.model(Track)).toEqual({ points: { 0: 1, 1: 0 } })
    expect(story.model(Crowd)).toEqual({ cheers: 1 })
    expect(story.world(Track)!.count(Coin)).toBe(0)
    expect(story.world(Track)!.count(Racer)).toBe(2)
  }))
  it.effect("and the race needs no crowd", () => Effect.gen(function*() {
    const story = yield* Story.simulate(TrackLogic)
    story.hold(two, Feet.Run, -1)
    story.tick(60)
    expect(story.emitted.map(fact => fact.tag)).toEqual(["Scored"])
  }))
})

describe("a player gets into a cart", () => {
  const play = Effect.map(Story.simulate(YardLogic), story => ({
    story,
    cart: () => story.world(Yard)!.rows(Cart)[0]!,
    walkers: () => story.world(Yard)!.rows(Walker).map(({ owner, position }) => [owner, position.x])
  }))

  it.effect("and it obeys them until they get out", () => Effect.gen(function*() {
    const { story, cart, walkers } = yield* play
    story.hold(two, Controls.Go, 1)
    story.tick(5)
    expect(cart()).toMatchObject({ owner: "anyone", position: { x: 0 }, steer: undefined })
    story.hold(two, Controls.Go, 0)
    story.hold(one, Controls.Go, 1)
    // Input follows in the tick of the press.
    repeats(story, () => {
      story.raise(one, Controls.Use)
      story.tick()
      expect(cart()).toMatchObject({ owner: one, position: { x: expect.closeTo(8 / 60) } })
      expect(walkers().map(([owner]) => owner)).toEqual([two])
      story.tick(29)
    })
    expect(cart().position.x).toBeCloseTo(4)
    // It is taken, and out of reach.
    story.press(two, Controls.Use)
    expect(cart().owner).toBe(one)
    story.hold(one, Controls.Go, 0)
    const { x } = cart().position
    repeats(story, () => story.press(one, Controls.Use))
    expect(cart()).toMatchObject({ owner: "anyone", position: { x }, steer: undefined })
    expect(walkers()).toEqual([[one, x], [two, expect.anything()]])
  }))
  it.effect("and of two who ask in one tick the first gets it", () => Effect.gen(function*() {
    const { story, cart, walkers } = yield* play
    story.raise(two, Controls.Use)
    story.raise(one, Controls.Use)
    story.tick()
    expect(cart().owner).toBe(one)
    expect(walkers()).toEqual([[two, 1]])
  }))
})

describe("an engine and a gun get hot", () => {
  it.effect("the engine jams and the gun does not, and later it works again", () => Effect.gen(function*() {
    const story = yield* Story.simulate(ProvingLogic)
    const world = () => story.world(Proving)!
    story.hold(one, Panel.Boost, true)
    repeats(story, () => story.tick(45))
    expect(world().rows(Hot)[0]!.engineHeat.jammed).toBe(true)
    expect(world().rows(Hot)[0]!.speed.metres).toBe(10)
    expect(world().rows(Tank)[0]).toMatchObject({ engineHeat: { jammed: true }, gunHeat: { heat: 0, jammed: false } })
    story.press(two, Panel.Fire)
    expect(story.emitted).toHaveLength(2)
    story.hold(one, Panel.Boost, false)
    story.tick(150)
    expect(world().rows(Hot)[0]!.engineHeat).toMatchObject({ heat: 0, jammed: false })
    // The tank cools at half the pace.
    expect(world().rows(Tank)[0]!.engineHeat.jammed).toBe(true)
  }))
  it.effect("the gun fires until it is hot", () => Effect.gen(function*() {
    const story = yield* Story.simulate(ProvingLogic)
    for (let i = 0; i < 5; i++) story.press(one, Panel.Fire)
    expect(story.world(Proving)!.rows(Hotshot)[0]!.gunHeat.jammed).toBe(true)
    // Three shots from each of the two, and then nothing.
    expect(story.emitted.map(fact => fact.body)).toEqual(Array.from({ length: 6 }, () => new Shot()))
    expect(story.world(Proving)!.count({ with: [EngineHeat, GunHeat] })).toBe(1)
  }))
})

describe("a turret aims and fires", () => {
  it.effect("its bullets fly, hurt, and are gone", () => Effect.gen(function*() {
    const story = yield* Story.simulate(RangeLogic)
    const world = () => story.world(Range)!
    story.tick(20)
    expect(world().count(Bullet)).toBe(2)
    repeats(story, () => story.tick(30))
    expect(world().rows(Target)[0]!.health.points).toBe(3)
    story.tick(60)
    expect(world().count(Target)).toBe(0)
    expect(story.model(Range)).toEqual({ wrecks: 1 })
    story.tick(300)
    // Each flies for 90 ticks, so one turret has five in the air at most, and the other has three.
    expect(world().count(Bullet)).toBeLessThanOrEqual(8)
  }))
  it.effect("without a scene that lists the bullet", () => Effect.gen(function*() {
    const turret = yield* Story.entity(Turret, { position: { x: 0, y: 0 } })
    turret.tick(20)
    const [bullet] = turret.world().rows(Bullet)
    // A timer ends before the phases of its tick, so the bullet has flown for one tick.
    expect(bullet).toMatchObject({ position: { x: Math.fround(0.2), y: 0 }, velocity: { x: 12, y: 0 } })
    expect(bullet!.bullet).toEqual({ from: turret.id, damage: 2, left: 90 })
    turret.tick(89)
    expect(turret.world().has(bullet!.entity)).toBe(true)
    turret.tick()
    expect(turret.world().has(bullet!.entity)).toBe(false)
  }))
  it.effect("health goes down, and takes its entity along", () => Effect.gen(function*() {
    const box = yield* Story.entity(Entity.make("Box", { has: [Health] }), { health: { points: 3 } })
    box.send(new Hurt({ points: 2 }))
    box.tick()
    expect(box.now()!.health.points).toBe(1)
    box.send(new Hurt({ points: 2 }))
    box.tick()
    expect(box.now()).toBeUndefined()
    expect(box.emitted.map(fact => fact.body)).toEqual([new Wrecked()])
  }))
  it.effect("and two hits in one tick wreck it once", () => Effect.gen(function*() {
    const box = yield* Story.entity(Entity.make("Box", { has: [Health] }), { health: { points: 3 } })
    box.send(new Hurt({ points: 9 }))
    box.send(new Hurt({ points: 9 }))
    box.tick()
    expect(box.now()).toBeUndefined()
    expect(box.emitted.map(fact => fact.body)).toEqual([new Wrecked()])
  }))
})

describe("a guard is something for a while", () => {
  it.effect("it freezes for sixty ticks, and goes on", () => Effect.gen(function*() {
    const story = yield* Story.simulate(GateLogic)
    const [x, tired] = [0, 1].map(i => () => story.world(Gate)!.rows(Guard)[i]!.position.x)
    story.tick(30)
    expect(x!()).toBeCloseTo(1)
    expect(tired!()).toBeCloseTo(0.5)
    story.press(one, Magic.Freeze)
    const at = x!()
    repeats(story, () => story.tick(58))
    expect(x!()).toBe(at)
    expect(story.world(Gate)!.rows(Guard)[0]!.frozen).toEqual({ left: 1 })
    story.tick()
    expect(story.world(Gate)!.rows(Guard)[0]!.frozen).toBeUndefined()
    story.tick(30)
    expect(x!()).toBeCloseTo(at + 1, 1)
  }))
  it.effect("and its gun does not reload in the ice", () => Effect.gen(function*() {
    const story = yield* Story.simulate(GateLogic)
    story.tick(30)
    story.press(one, Magic.Freeze)
    const left = () => story.world(Gate)!.rows(Guard)[0]!.gun.reload
    const frozen = left()
    story.tick(58)
    expect(left()).toBe(frozen)
    expect(story.world(Gate)!.count(Bullet)).toBe(0)
    story.tick(frozen + 1)
    expect(story.world(Gate)!.count(Bullet)).toBe(2)
  }))
  it.effect("a shield keeps hits from one of them", () => Effect.gen(function*() {
    const story = yield* Story.simulate(GateLogic)
    const points = () => story.world(Gate)!.rows(Guard).map(guard => guard.health.points)
    story.press(one, Magic.Shield)
    story.press(one, Magic.Strike)
    expect(points()).toEqual([10, 7])
    story.tick(40)
    story.press(one, Magic.Strike)
    expect(points()).toEqual([7, 4])
  }))
  it.effect("and it can start that way", () => Effect.gen(function*() {
    const guard = yield* Story.entity(Guard, { position: { x: 0, y: 0 }, frozen: { left: 5 } })
    guard.tick(4)
    expect(guard.now()).toMatchObject({ position: { x: 0 }, frozen: { left: 1 } })
    guard.tick()
    expect(guard.now()!.frozen).toBeUndefined()
    expect(guard.world().has(guard.id, Frozen)).toBe(false)
    expect(guard.now()!.position.x).toBeGreaterThan(0)
  }))
})

describe("a lift goes up and down", () => {
  it.effect("and waits at each end", () => Effect.gen(function*() {
    const story = yield* Story.simulate(ShaftLogic)
    const y = () => story.world(Shaft)!.rows(Lift)[0]!.position.y
    story.tick(29)
    expect(y()).toBe(0)
    repeats(story, () => story.tick(121))
    expect(y()).toBe(4)
    story.tick(150)
    expect(y()).toBe(0)
  }))
})

describe("a truck carries a gun", () => {
  it.effect("the wind pushes it, and the gun goes when it goes", () => Effect.gen(function*() {
    const story = yield* Story.simulate(ConvoyLogic)
    const world = () => story.world(Convoy)!
    story.tick(60)
    expect(world().rows(Truck)[0]!.position.x).toBeCloseTo(3)
    expect(world().rows(RoofGun)[0]!.position).toEqual(world().rows(Truck)[0]!.position)
    expect(world().count(Bullet)).toBeGreaterThan(0)
    story.press(one, Weather.Gust)
    repeats(story, () => story.tick(58))
    expect(world().rows(Truck)[0]!.position.x).toBeCloseTo(11, 0)
    story.press(one, Weather.Crash)
    expect(world().rows(RoofGun).map(gun => gun.position.x)).toEqual([-9])
  }))
})

describe("a ball falls through a gate", () => {
  it.effect("and hears what it touches", () => Effect.gen(function*() {
    const story = yield* Story.simulate(LandingLogic)
    story.tick(20)
    repeats(story, () => story.tick(70))
    expect(story.model(Landing)!.crossed).toBe(true)
    expect(story.emitted.map(fact => fact.tag)).toContain("Landed")
    expect(story.world(Landing)!.rows(Ball)[0]!.pose.y).toBeCloseTo(0.25, 1)
  }).pipe(Effect.provide(Rapier2D.layer)))
  it.effect("alone, once it is given the physics", () => Effect.gen(function*() {
    const ball = yield* Story.entity(Ball, { pose: { x: 0, y: 5 } }, { systems: [Physics2D.define()] })
    ball.tick(30)
    expect(ball.now()!.pose.y).toBeLessThan(4)
    // It would hang in the air and say nothing, so it is refused.
    expect(() => Effect.runSync(Story.entity(Ball, { pose: { x: 0, y: 5 } }))).toThrow("Ball needs a Physics2D in systems")
  }).pipe(Effect.provide(Rapier2D.layer)))
})

describe("a car drops a mine", () => {
  const play = Effect.gen(function*() {
    const story = yield* Story.simulate(MinefieldLogic)
    const world = () => story.world(Minefield)!
    return {
      story, mine: () => world().rows(Mine)[0]?.mine, mines: () => world().count(Mine),
      cars: () => world().rows(Layer), barrels: () => world().rows(Barrel)
    }
  })

  it.effect("it arms after two seconds, and explodes under whoever is still there", () => Effect.gen(function*() {
    const { story, mines, barrels, cars } = yield* play
    // It is spawned in tick 1, so it is armed in tick 121.
    story.press(one, Hands.Drop)
    repeats(story, () => {
      story.tick(118)
      expect(mines()).toBe(1)
      expect(story.model(Minefield)).toEqual({ explosions: 0 })
      story.tick()
      expect(mines()).toBe(0)
      expect(story.model(Minefield)).toEqual({ explosions: 1 })
    })
    // Four units away it flies off, and six units away nothing happens to it.
    expect(barrels().map(({ velocity }) => velocity)).toEqual([{ x: 0, y: 12 }, { x: 0, y: 0 }])
    expect(cars()[1]!.velocity).toEqual({ x: 0, y: 0 })
  }))
  it.effect("it blinks faster as a car comes closer, and goes off within two units", () => Effect.gen(function*() {
    const { story, mine, mines, cars } = yield* play
    story.press(one, Hands.Drop)
    story.hold(one, Pedals.Throttle, 1)
    story.tick(60)
    story.hold(one, Pedals.Throttle, 0)
    story.tick(90)
    const blinks = (ticks: number) => {
      let count = 0
      for (let i = 0; i < ticks; i++) {
        const lit = mine()!.lit
        story.tick()
        if (mine()!.lit !== lit) count++
      }
      return count
    }
    const far = blinks(60)
    story.hold(one, Pedals.Throttle, -0.25)
    while (cars()[0]!.position.x > 3.5) story.tick()
    story.hold(one, Pedals.Throttle, 0)
    story.tick(60)
    expect(blinks(60)).toBeGreaterThan(far * 2)
    story.hold(one, Pedals.Throttle, -0.25)
    while (mines() > 0) story.tick()
    // The car is thrown back the way it came.
    expect(cars()[0]!.position.x).toBeCloseTo(2, 1)
    expect(cars()[0]!.velocity.x).toBeGreaterThan(9)
    expect(story.model(Minefield)).toEqual({ explosions: 1 })
  }))
  it.effect("and its button defuses one within three units", () => Effect.gen(function*() {
    const { story, mines, cars } = yield* play
    story.press(one, Hands.Drop)
    story.press(two, Hands.Defuse)
    expect(mines()).toBe(1)
    story.press(one, Hands.Defuse)
    expect(mines()).toBe(0)
    story.press(one, Hands.Drop)
    story.hold(one, Pedals.Throttle, 1)
    while (cars()[0]!.position.x < 4) story.tick()
    story.press(one, Hands.Defuse)
    expect(mines()).toBe(1)
    expect(story.model(Minefield)).toEqual({ explosions: 0 })
  }))
})

it.effect("a commit keeps every entity as it was", () => Effect.gen(function*() {
  const story = yield* Story.simulate(RoomLogic)
  const before = story.world(Room)!
  story.tick(10)
  expect(before.rows(Coin)[0]!.heading.angle).toBe(0)
  expect(before.count({ with: [Position] })).toBe(4)
}))
