import R from "@dimforge/rapier2d-compat"
import { Entity } from "arcadekit/ecs"
import { Vec2 } from "arcadekit/math"
import { type Body, Groups, type Joint, type Physics2D, type Shape } from "arcadekit/physics/2d"
import { pace, reconcile, type Binding as Link } from "../../internal/bodies.js"
import { connect } from "../../internal/joints.js"

export type Binding = Link<Body.Definition>

export function geometry(shape: Shape.Shape): R.Shape {
  switch (shape.kind) {
    case "circle": return new R.Ball(shape.radius)
    case "box": return new R.Cuboid(shape.width / 2, shape.height / 2)
    case "capsule": return new R.Capsule(shape.length / 2, shape.radius)
  }
}

function create(world: R.World, { entity, body: config, pose, velocity }: Physics2D.Row): Binding {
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

type Motion = Physics2D.Row["velocity"]
/** A motion of the body as the solver has it, which knows no time but its own. */
const scaled = (own: Motion, speed: number): Motion => speed === 1 ? own : {
  x: Math.fround(own.x * speed), y: Math.fround(own.y * speed), angular: Math.fround(own.angular * speed)
}

function push(rb: R.RigidBody, { pose, velocity: own, body }: Physics2D.Row, speed: number) {
  // Rewriting unmodified positions would teleport bodies and prevent sleeping.
  const p = rb.translation()
  if (p.x !== pose.x || p.y !== pose.y) rb.setTranslation(pose, true)
  if (rb.rotation() !== pose.angle) rb.setRotation(pose.angle, true)
  if (body.kind === "fixed") return
  const v = rb.linvel(), velocity = scaled(own, speed)
  if (v.x !== velocity.x || v.y !== velocity.y) rb.setLinvel(velocity, true)
  if (rb.angvel() !== velocity.angular) rb.setAngvel(velocity.angular, true)
  // One that is only slow because its time is would fall asleep, and stop for good.
  if (speed !== 1 && (velocity.x || velocity.y || velocity.angular)) rb.wakeUp()
}

function descriptor(j: Joint.Definition) {
  const a = j.parentAnchor ?? Vec2.zero, b = j.anchor ?? Vec2.zero
  switch (j.kind) {
    case "fixed": return R.JointData.fixed(a, j.rotation ?? 0, b, 0)
    case "revolute": return R.JointData.revolute(a, b)
    case "prismatic": return R.JointData.prismatic(a, b, Vec2.normalize(j.axis))
    case "spring": return R.JointData.spring(j.length, j.stiffness, j.damping, a, b)
    case "rope": return R.JointData.rope(j.length, a, b)
  }
}

export function synchronize(world: R.World, previous: readonly Binding[], rows: Physics2D.Rows) {
  const result = reconcile(previous, rows, link => world.removeRigidBody(world.getRigidBody(link.body)), (row, old) => {
    const link = old ?? create(world, row)
    const rb = world.getRigidBody(link.body), { speed = 1 } = row
    if (row.speed !== undefined) pace(R.RigidBodyType, rb, row.body, speed)
    if (old || speed !== 1) push(rb, row, speed)
    const { impulse } = row
    if (speed === 0) return link
    if (impulse.x || impulse.y || impulse.angular) {
      if (row.body.kind !== "dynamic") throw new TypeError("Only dynamic bodies can receive impulses")
      const given = scaled(impulse, speed)
      rb.applyImpulse(given, true)
      rb.applyTorqueImpulse(given.angular, true)
      impulse.x = impulse.y = impulse.angular = 0
    }
    return link
  })
  connect(previous, result.links, (parent, body, j: Joint.Definition) => {
    const joint = world.createImpulseJoint(descriptor(j), world.getRigidBody(parent), world.getRigidBody(body), true)
    joint.setContactsEnabled(j.contacts ?? false)
    if (j.kind === "prismatic" || j.kind === "revolute") {
      const unit = joint as R.PrismaticImpulseJoint | R.RevoluteImpulseJoint
      if (j.limits) unit.setLimits(...j.limits)
      if (j.motor) unit.configureMotorVelocity(j.motor.speed, j.motor.factor)
    }
  })
  return result
}

export function publish(world: R.World, links: readonly Binding[], rows: Physics2D.Rows) {
  let index = 0
  rows.forEach(({ pose, velocity, speed = 1 }) => {
    const rb = world.getRigidBody(links[index++]!.body)
    if (speed === 0) return
    const p = rb.translation()
    const v = rb.linvel()
    pose.x = p.x
    pose.y = p.y
    pose.angle = rb.rotation()
    velocity.x = v.x / speed
    velocity.y = v.y / speed
    velocity.angular = rb.angvel() / speed
  })
}
