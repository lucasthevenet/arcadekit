import { Effect, Option, pipe } from "effect"
import { Node, Node2D, Session } from "arcadekit"
import { Component, Entity, Phase, System, Transform2D, Transform3D, World } from "arcadekit/ecs"
import { Bounds2, Mat3, Mat4, Quat, Vec2, Vec3 } from "arcadekit/math"
import { Spatial2D, Spatial3D } from "arcadekit/spatial"

declare const id: Entity.Entity
const point = pipe(Vec2.unitX, Vec2.rotate(1), Vec2.add(Vec2.one))
const turned: Vec3.Vec3 = pipe(Quat.identity, Quat.rotate(Vec3.unitZ))
void turned
// @ts-expect-error two dimensions cannot supply a 3D rotation axis
Quat.fromAxisAngle(point, 1)
// @ts-expect-error the inverse is optional
Mat3.transformPoint(Mat3.inverse(Mat3.identity), point)
// @ts-expect-error matrix dimensions do not match
Mat4.multiply(Mat3.identity, Mat4.identity)
// @ts-expect-error immutable vectors
point.x = 5
// @ts-expect-error immutable matrices
Mat4.identity[0] = 3
const Tag = Component.tag("Ship")
const plan = World.define({ components: [Tag, Transform2D.Local], relations: [Transform2D.Parent] })
const view = plan.initial()
const transforms: Transform2D.Hierarchy = Transform2D.hierarchy(view)
const items = transforms.bounds(Bounds2.point(point))
const index = Spatial2D.grid(items, item => item.bounds, { cellSize: 16 })
// @ts-expect-error an index of volumes needs volumes
Spatial3D.bvh(items, item => item.bounds)
// @ts-expect-error a filter gets what the list holds
Spatial2D.bvh([1, 2], () => Bounds2.point(point)).nearest(point, { where: (item: string) => item === "" })
// @ts-expect-error a grid needs the size of a cell
Spatial2D.grid([1, 2], () => Bounds2.point(point))
const names: readonly string[] = Spatial2D.bvh(["a", "b"], () => Bounds2.point(point)).overlap(Bounds2.point(point))
void names
// @ts-expect-error a snapshot has no write access
Transform2D.reparent(view, id, undefined)
// @ts-expect-error no 3D transforms in this world
Transform3D.world(view, id)
const hit = Option.getOrThrow(index.nearest(point))
transforms.world(hit.item.entity)
// @ts-expect-error a portable reference must be resolved before use
transforms.world(Entity.ref(hit.item.entity))
plan.commands(view, writer => {
  Transform2D.reparent(writer, id, undefined)
  // @ts-expect-error the queued value must match its component
  writer.set(id, Transform2D.Local, { x: 2 }, { defer: true })
})
System.define("Scan", { phase: Phase.contacts, query: Transform2D.query }).make($ => {
  // @ts-expect-error hierarchy queries require the parent relation
  Transform2D.hierarchy($)
})

// Nodes that are near
class Rock extends Node.Service<Rock>()("Rock", {
  make: Effect.as(Effect.andThen(Node2D.place(point), Spatial2D.member({ radius: 2 })), { weight: 3 })
}) {}
class Miner extends Node.Service<Miner>()("Miner", {
  make: Node.process(Effect.gen(function*() {
    const { node, part, pose, distance } = Option.getOrThrow(yield* Spatial2D.nearest(Rock, { within: 5 }))
    const weight: number = part.weight, angle: number = pose.angle, ref: Node.Ref = node
    void [weight, angle, ref, distance]
    // @ts-expect-error a rock offers its weight and nothing else
    void part.size
    // @ts-expect-error a pose in the plane has no depth
    void pose.z
    const { pose: far } = Option.getOrThrow(yield* Spatial3D.nearest(Rock))
    void [far.z, far.rotation]
  }))
}) {}
void Miner
class Late extends Node.Service<Late>()("Late", { make: Node.process(Spatial2D.member()) }) {}
// @ts-expect-error a node is a member from `make` on, and not from a handler
Session.run(Node.simulation(Late))
// @ts-expect-error a program is no node, so nothing is near it
Effect.runSync(Spatial2D.nearest(Rock))
// @ts-expect-error the class says what is looked for, and not its name
Spatial2D.nearest("Rock")
