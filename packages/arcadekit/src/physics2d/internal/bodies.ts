import R from "@dimforge/rapier2d-compat"
import * as Equal from "effect/Equal"
import * as Entity from "../../ecs/Entity.js"
import * as Query from "../../ecs/Query.js"
import * as Body from "../Body.js"
import * as Groups from "../Groups.js"
import type * as Shape from "../Shape.js"

export const bodies = Query.make({
  read: { body: Body.Config },
  write: { pose: Body.Pose, velocity: Body.Velocity, impulse: Body.Impulse }
})
type Rows = Query.Rows<typeof bodies>
type Row = Query.Row<typeof bodies>

export interface Binding {
  readonly entity: Entity.Ref
  readonly config: Body.Definition
  readonly body: number
  readonly collider: number
}

export function geometry(shape: Shape.Shape): R.Shape {
  switch (shape.kind) {
    case "circle": return new R.Ball(shape.radius)
    case "box": return new R.Cuboid(shape.width / 2, shape.height / 2)
    case "capsule": return new R.Capsule(shape.length / 2, shape.radius)
  }
}

function create(world: R.World, { entity, body: config, pose, velocity }: Row): Binding {
  const desc = config.kind === "dynamic" ? R.RigidBodyDesc.dynamic()
    : config.kind === "kinematic" ? R.RigidBodyDesc.kinematicVelocityBased() : R.RigidBodyDesc.fixed()
  desc.setTranslation(pose.x, pose.y).setRotation(pose.angle)
    .setGravityScale(config.gravityScale ?? 1).setCanSleep(config.canSleep ?? true)
    .setLinearDamping(config.linearDamping ?? 0).setAngularDamping(config.angularDamping ?? 0)
    .setCcdEnabled(config.ccd ?? false)
  if (config.kind !== "fixed") desc.setLinvel(velocity.x, velocity.y).setAngvel(velocity.angular)
  if (config.lockRotation) desc.lockRotations()
  const rb = world.createRigidBody(desc)
  const collider = world.createCollider(new R.ColliderDesc(geometry(config.shape))
    .setDensity(config.density ?? 1).setSensor(config.sensor ?? false)
    .setRestitution(config.restitution ?? 0).setFriction(config.friction ?? 0.5)
    .setCollisionGroups(config.groups ?? Groups.all)
    .setActiveCollisionTypes(R.ActiveCollisionTypes.ALL)
    .setActiveEvents(R.ActiveEvents.COLLISION_EVENTS), rb)
  return { entity: Entity.ref(entity), config, body: rb.handle, collider: collider.handle }
}

function push(rb: R.RigidBody, { pose, velocity, body }: Row) {
  // Rewriting unmodified positions would teleport bodies and prevent sleeping.
  const p = rb.translation()
  if (p.x !== pose.x || p.y !== pose.y) rb.setTranslation(pose, true)
  if (rb.rotation() !== pose.angle) rb.setRotation(pose.angle, true)
  if (body.kind === "fixed") return
  const v = rb.linvel()
  if (v.x !== velocity.x || v.y !== velocity.y) rb.setLinvel(velocity, true)
  if (rb.angvel() !== velocity.angular) rb.setAngvel(velocity.angular, true)
}

/** Reconcile in ECS slot order. Generation changes and body replacements retire old contacts. */
export function synchronize(world: R.World, previous: readonly Binding[], rows: Rows) {
  const prior = new Map(previous.map(link => [link.entity.index, link]))
  const retired = new Set(prior.keys())
  if (prior.size) rows.forEach(({ entity, body }) => {
    const link = prior.get(entity.index)
    if (link && link.entity.generation === entity.generation && Equal.equals(link.config, body)) {
      retired.delete(entity.index)
    }
  })
  for (const index of retired) {
    world.removeRigidBody(world.getRigidBody(prior.get(index)!.body))
    prior.delete(index)
  }

  const links: Binding[] = []
  const colliders = new Map<number, Binding>()
  rows.forEach(row => {
    const old = prior.get(row.entity.index)
    const link = old ?? create(world, row)
    const rb = world.getRigidBody(link.body)
    if (old) push(rb, row)
    const { impulse } = row
    if (impulse.x || impulse.y || impulse.angular) {
      if (row.body.kind !== "dynamic") throw new TypeError("Only dynamic bodies can receive impulses")
      rb.applyImpulse(impulse, true)
      rb.applyTorqueImpulse(impulse.angular, true)
      impulse.x = impulse.y = impulse.angular = 0
    }
    links.push(link)
    colliders.set(link.collider, link)
  })
  return { links, colliders, retired }
}

export function publish(world: R.World, links: readonly Binding[], rows: Rows) {
  let index = 0
  rows.forEach(({ pose, velocity }) => {
    const rb = world.getRigidBody(links[index++]!.body)
    const p = rb.translation()
    const v = rb.linvel()
    pose.x = p.x
    pose.y = p.y
    pose.angle = rb.rotation()
    velocity.x = v.x
    velocity.y = v.y
    velocity.angular = rb.angvel()
  })
}
