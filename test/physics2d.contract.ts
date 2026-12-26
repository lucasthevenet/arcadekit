import { Effect, type Layer, Schema, type Scope } from "effect"
import { Node, Session } from "arcadekit"
import { Browser, Canvas } from "arcadekit/browser"
import { Entity, Phase, Prefab, Query, Resource, System, World } from "arcadekit/ecs"
import { Body, Groups, Physics2D, Shape } from "arcadekit/physics/2d"
import { Plugin } from "arcadekit/plugins"
import { Replay } from "arcadekit/replay"
import { SessionHost } from "arcadekit/server"
import { Property, Story } from "arcadekit/testing"
import type { Transport } from "arcadekit/transport"
import { Rapier2D } from "@arcadekit/rapier/2d"

declare const ref: Entity.Ref
const physics: Physics2D.Definition = Physics2D.define({ gravity: { x: 0, y: -10 } })
const running: Layer.Layer<Physics2D.Engine, Rapier2D.InitializationError> = Rapier2D.layer
void running
// @ts-expect-error the solver can fail to load
const infallible: Layer.Layer<Physics2D.Engine> = Rapier2D.layer
// @ts-expect-error the options belong to the definition
Rapier2D.layer({ substeps: 2 })
// @ts-expect-error a game never names the solver
Rapier2D.define({ substeps: 2 })
const orb = Body.dynamic({ shape: Shape.circle(0.5), groups: Groups.make(1, 2) })
const prefab = Prefab.make("Orb", Body.parts)
const level = World.define(physics)
const state = level.initial(world => {
  const id = world.spawn(prefab, Body.at(orb, { x: 0, y: 1 }))
  world.set(id, Body.Velocity, { x: 1, y: 0, angular: 0 })
  // @ts-expect-error entity refs from contacts require resolution
  world.despawn(ref)
  // @ts-expect-error packed poses include a rotation
  world.set(id, Body.Pose, { x: 1, y: 2 })
})
const frame = state.resource(physics.frame)
for (const { a, b } of frame.contacts) {
  state.resolve(a)
  frame.manifolds(a, b)
}
// @ts-expect-error contacts from the last solver step are immutable
frame.contacts.pop()
// @ts-expect-error a query direction needs both coordinates
frame.raycast({ x: 0, y: 0 }, { y: 1 }, 2)
// @ts-expect-error only supported shape kinds can reach the solver
Body.fixed({ shape: { kind: "sphere", radius: 1 } })
// @ts-expect-error a physics system needs its frame resource
World.define({ components: physics.components, systems: physics.systems })

const steer = Query.make({ write: { v: Body.Velocity }, read: { pose: Body.Pose } })
System.define("Steer", { query: steer, phase: Phase.motion, read: { last: physics.frame } }).make($ => {
  $.rows.forEach(({ v, pose }) => {
    v.x = pose.y
    // @ts-expect-error read-only pose
    pose.angle++
  })
  $.rows.chunks(({ v }) => {
    const x: Float32Array = v.x
    x.fill(1)
  })
  // @ts-expect-error the last contact frame is read-only
  $.resources.last = frame
})

// A node needs the solver because its world has physics. Nobody writes that down, and nothing else changes.
type Equal<X, Y> = [X, Y] extends [Y, X] ? true : false
type Runs<R> = Effect.Effect<unknown, unknown, R>
/** What a story of a game asks for, which is what the game asks for. */
type Asks<T extends Runs<any>> = Effect.Services<T>
const Mine = Resource.make("Mine", Schema.Int, () => 0)
class Drop extends Node.Service<Drop>()("Drop", {
  make: Effect.fnUntraced(function*() {
    const held = yield* World.add("World", level)
    yield* Node.process(held.change(world => void world.size))
  })
}) {}
const DropGame = Node.simulation(Drop)
const dropped = Story.simulate(DropGame)
const solver: Equal<Asks<typeof dropped>, Physics2D.Engine> = true
const extended = Story.simulate(Node.simulation(Node.Service<{ readonly Extended: true }>()("Extended", {
  make: () => Effect.asVoid(World.add("World", World.define({ ...physics, resources: [...physics.resources, Mine] })))
})))
const still: Equal<Asks<typeof extended>, Physics2D.Engine> = true
const build = Plugin.assemble([Plugin.define({ id: "physics", version: 1, ...physics })])
const plugged = Story.simulate(Node.simulation(Node.Service<{ readonly Plugged: true }>()("Plugged", {
  make: () => Effect.asVoid(World.add("World", build.world))
})))
const kept: Equal<Asks<typeof plugged>, Physics2D.Engine> = true
const above = Story.simulate(Node.simulation(Node.Service<{ readonly Above: true }>()("Above", {
  make: () => Effect.asVoid(Drop.add("Drop"))
})))
const inherited: Equal<Asks<typeof above>, Physics2D.Engine> = true
class Plain extends Node.Service<Plain>()("Plain", {
  make: () => Effect.asVoid(World.add("World", World.define({ components: [Body.Pose], resources: [Mine] })))
}) {}
const PlainGame = Node.simulation(Plain)
const plain = Story.simulate(PlainGame)
const none: Equal<Asks<typeof plain>, never> = true
void [solver, still, kept, inherited, none]

class Dropped extends Node.Service<Dropped>()("Dropped", {
  make: (_: Node.Observed<typeof Drop>) => Canvas.paint(() => null)
}) {}
const DropView = Browser.game(DropGame, Dropped, { size: [1, 1] })
const page = Browser.run(DropView, document.body)
void (page satisfies Runs<Canvas.Canvas2D | Physics2D.Engine | Scope.Scope>)
// @ts-expect-error the page is never given a solver
void (page satisfies Runs<Canvas.Canvas2D | Scope.Scope>)
// @ts-expect-error nor is a page the caller ticks
void (Browser.attach(DropView, document.body) satisfies Runs<Canvas.Canvas2D | Scope.Scope>)
// @ts-expect-error nor is a headless one
void (Story.run(DropView) satisfies Runs<Canvas.Canvas2D | Scope.Scope>)
void (Story.run(DropView) satisfies Runs<Canvas.Canvas2D | Physics2D.Engine | Scope.Scope>)

const session = Session.run(Session.local(DropGame))
void (session satisfies Runs<Physics2D.Engine>)
// @ts-expect-error a session ticks its physics
Effect.runSync(session)
declare const open: Effect.Success<typeof session>
// The session holds the solver it was opened with, so ticking it asks for nothing more.
void (open.tick() satisfies Runs<never>)
void (open.confirm(1) satisfies Runs<never>)
// A headless run opens no room, so it needs no transport.
void (Session.run(Session.online(DropGame, { room: "drop" })) satisfies Runs<Physics2D.Engine>)
void (Session.run(Session.online(PlainGame, { room: "plain" })) satisfies Runs<never>)
void (Session.run(Session.local(PlainGame)) satisfies Runs<never>)

declare const link: Transport.Connection
declare const tape: Replay.Recording
const wire = { match: "drop", signature: "drop/1" }
// @ts-expect-error a host runs the match
void (SessionHost.host(Session.online(DropGame, { room: "drop" }), wire) satisfies Runs<Canvas.Canvas2D | Scope.Scope>)
void (SessionHost.host(Session.online(PlainGame, { room: "plain" }), wire) satisfies Runs<Canvas.Canvas2D | Scope.Scope>)
// @ts-expect-error and a client predicts it
void (SessionHost.join(DropGame, link, { ...wire, player: "0" }) satisfies Runs<Canvas.Canvas2D | Scope.Scope>)
void (SessionHost.join(PlainGame, link, { ...wire, player: "0" }) satisfies Runs<Canvas.Canvas2D | Scope.Scope>)
// @ts-expect-error a replay steps the solver again
Effect.runSync(Replay.run(DropGame, tape))
// @ts-expect-error and so does a check of one
Effect.runSync(Replay.verify(DropGame, tape))
void (Replay.verify(PlainGame, tape) satisfies Runs<never>)

// @ts-expect-error a story runs the same simulation
Effect.runSync(Story.simulate(DropGame))
// @ts-expect-error and a property runs it many times
Effect.runSync(Property.check(DropGame))
// @ts-expect-error or once
Effect.runSync(Property.run(DropGame, { seed: 1, roster: [], ticks: [] }))
Effect.runSync(Story.simulate(PlainGame))
Effect.runSync(Property.check(PlainGame))
