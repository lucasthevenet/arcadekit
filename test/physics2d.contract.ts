import { Effect, type Layer, Schema, type Scope } from "effect"
import { Entity, Resource, Scene, Session, System, World } from "arcadekit"
import { Browser, Canvas } from "arcadekit/browser"
import { Body, Groups, Physics2D, Shape } from "arcadekit/physics/2d"
import { Plugin } from "arcadekit/plugins"
import { Replay } from "arcadekit/replay"
import { SessionHost } from "arcadekit/server"
import { Property, Story } from "arcadekit/testing"
import type { Transport } from "arcadekit/transport"
import { Rapier2D } from "@arcadekit/rapier/2d"

declare const ref: Entity.Id
const physics: Physics2D.Definition = Physics2D.define({ gravity: { x: 0, y: -10 } })
const running: Layer.Layer<Physics2D.Engine, Rapier2D.InitializationError> = Rapier2D.layer
void running
// @ts-expect-error the solver can fail to load
const infallible: Layer.Layer<Physics2D.Engine> = Rapier2D.layer
// @ts-expect-error the options belong to the definition
Rapier2D.layer({ substeps: 2 })
// @ts-expect-error a scene never names the solver
Rapier2D.define({ substeps: 2 })
const orb = Body.dynamic({ shape: Shape.circle(0.5), groups: Groups.make(1, 2) })
const Orb = Entity.make("Orb", { has: Body.parts() })
const level = World.make({ entities: [Orb], systems: [physics] })
const state = level.initial(world => {
  const id = world.spawn(Orb, { body: orb, pose: { x: 0, y: 1 } })
  world.set(id, Body.Velocity, { x: 1, y: 0, angular: 0 })
  world.despawn(ref)
  world.set(id, Body.Pose, { x: 1, y: 2 })
  // @ts-expect-error a flat pose has no depth
  world.set(id, Body.Pose, { z: 2 })
})
const frame = state.resource(physics.frame)
for (const { a, b } of frame.contacts) {
  state.has(a)
  frame.manifolds(a, b)
}
// @ts-expect-error contacts from the last solver step are immutable
frame.contacts.pop()
// @ts-expect-error a query direction needs both coordinates
frame.raycast({ x: 0, y: 0 }, { y: 1 }, 2)
// @ts-expect-error only supported shape kinds can reach the solver
Body.fixed({ shape: { kind: "sphere", radius: 1 } })

System.make("Steer", {
  queries: { bodies: { write: { v: Body.Velocity }, read: { pose: Body.Pose } } }, phase: "motion", read: { last: physics.frame },
  step: $ => {
    $.queries.bodies.forEach(({ v, pose }) => {
      v.x = pose.y
      // @ts-expect-error read-only pose
      pose.angle++
    })
    $.queries.bodies.chunks(({ v }) => {
      const x: Float32Array = v.x
      x.fill(1)
    })
    // @ts-expect-error the last contact frame is read-only
    $.last = frame
  }
})

// A scene needs the solver because it has physics in its systems. Nobody writes that down, and nothing else changes.
type Equal<X, Y> = [X, Y] extends [Y, X] ? true : false
type Runs<R> = Effect.Effect<unknown, unknown, R>
const Mine = Resource.make("Mine", Schema.Int, () => 0)
const Dig = System.make("Dig", { write: { mine: Mine }, step: $ => { $.mine++ } })
const Drop = Scene.simulation({ name: "Drop", entities: [Orb], systems: [physics] })
const DropLogic = Drop.logic({ step: $ => $.write(world => void world.size) })
const solver: Equal<Scene.ServicesOf<typeof DropLogic>, Physics2D.Engine> = true
const extended = Scene.simulation({
  name: "Extended", entities: [Orb], systems: [physics, Dig]
}).logic({})
const still: Equal<Scene.ServicesOf<typeof extended>, Physics2D.Engine> = true
const build = Plugin.assemble([Plugin.define({ id: "physics", version: 1, entities: [Orb], systems: [physics] })])
const plugged = Scene.simulation({ name: "Plugged", ...build.world }).logic({})
const kept: Equal<Scene.ServicesOf<typeof plugged>, Physics2D.Engine> = true
const Above = Scene.simulation({ name: "Above" })
const AboveLogic = Above.logic({ children: () => ({ drop: Scene.child(DropLogic) }) })
const inherited: Equal<Scene.ServicesOf<typeof AboveLogic>, Physics2D.Engine> = true
const PlainLogic = Scene.simulation({ name: "Plain", systems: [Dig] }).logic({})
const none: Equal<Scene.RequirementsOf<typeof PlainLogic>, never> = true
// Code that knows nothing of a logic is not asked for its solver.
const unknown: Equal<Scene.ServicesOf<Scene.AnyLogic>, never> = true
void [solver, still, kept, inherited, none, unknown]

const DropView = Canvas.scene(DropLogic).make({ size: [1, 1], view: () => [] })
const page = Browser.run(Browser.game(DropView), document.body)
void (page satisfies Runs<Physics2D.Engine | Scope.Scope>)
// @ts-expect-error the page is never given a solver
void (page satisfies Runs<Scope.Scope>)
// @ts-expect-error nor is a tree the caller ticks
void (Browser.attach(Browser.game(DropView), document.body) satisfies Runs<Scope.Scope>)
// @ts-expect-error nor is a headless one
void (Story.run(Browser.game(DropView)) satisfies Runs<Scope.Scope>)
void (Story.run(Browser.game(DropView)) satisfies Runs<Physics2D.Engine | Scope.Scope>)

const session = Session.run(Session.local(DropLogic))
void (session satisfies Runs<Physics2D.Engine>)
// @ts-expect-error a session ticks its physics
Effect.runSync(session)
declare const open: Effect.Success<typeof session>
// The session holds the solver it was opened with, so ticking it asks for nothing more.
void (open.tick() satisfies Runs<never>)
void (open.confirm(1) satisfies Runs<never>)
// A headless run opens no room, so it needs no transport.
void (Session.run(Session.online(DropLogic, { room: "drop" })) satisfies Runs<Physics2D.Engine>)
void (Session.run(Session.online(PlainLogic, { room: "plain" })) satisfies Runs<never>)
void (Session.run(Session.local(PlainLogic)) satisfies Runs<never>)

declare const link: Transport.Connection
declare const tape: Replay.Recording
const wire = { match: "drop", signature: "drop/1" }
// @ts-expect-error a host runs the match
void (SessionHost.host(Session.online(DropLogic, { room: "drop" }), wire) satisfies Runs<Scope.Scope>)
void (SessionHost.host(Session.online(PlainLogic, { room: "plain" }), wire) satisfies Runs<Scope.Scope>)
// @ts-expect-error and a client predicts it
void (SessionHost.join(DropLogic, link, { ...wire, player: "0" }) satisfies Runs<Scope.Scope>)
void (SessionHost.join(PlainLogic, link, { ...wire, player: "0" }) satisfies Runs<Scope.Scope>)
// @ts-expect-error a replay steps the solver again
Effect.runSync(Replay.run(DropLogic, tape))
// @ts-expect-error and so does a check of one
Effect.runSync(Replay.verify(DropLogic, tape))
void (Replay.verify(PlainLogic, tape) satisfies Runs<never>)

// @ts-expect-error a story runs the same simulation
Effect.runSync(Story.simulate(DropLogic))
// @ts-expect-error with stubs too
Effect.runSync(Story.scene(DropLogic, { stubs: [] }))
// @ts-expect-error and a property runs it many times
Effect.runSync(Property.check(DropLogic))
// @ts-expect-error or once
Effect.runSync(Property.run(DropLogic, { seed: 1, roster: [], ticks: [] }))
Effect.runSync(Story.simulate(PlainLogic))
Effect.runSync(Story.scene(PlainLogic, { stubs: [] }))
Effect.runSync(Property.check(PlainLogic))
const Missing = Scene.simulation({ name: "Missing", shares: () => 1 })
const Lost = Scene.simulation({ name: "Lost", entities: [Orb], systems: [physics] }).logic({ uses: [Missing] })
// @ts-expect-error a scene out of scope is still refused
Story.simulate(Lost)
// @ts-expect-error before it becomes a session too
Session.local(Lost)
void (Story.scene(Lost, { stubs: [Story.stub(Missing, 1)] }) satisfies Runs<Physics2D.Engine>)
