import R from "@dimforge/rapier2d-compat"
import { Entity } from "arcadekit/ecs"
import { Vec2 } from "arcadekit/math"
import { type Body, Groups, type Joint, type Physics2D, type Shape } from "arcadekit/physics/2d"
import { pace as setPace, reconcile, type Binding as Link } from "../../internal/bodies.js"
import { connect } from "../../internal/joints.js"
import { convex, massOf, triangles } from "./outline.js"

export type Binding = Link<Body.Definition>

/**
 * The edges inside a cut polygon are hidden, so that nothing catches on them. Not in a body that moves by itself: Rapier
 * then takes the floor for one of those edges, and throws the body into the air.
 */
export function geometry(shape: Shape.Shape, moves = false): R.Shape {
  switch (shape.kind) {
    case "circle": return new R.Ball(shape.radius)
    case "box": return new R.Cuboid(shape.width / 2, shape.height / 2)
    case "capsule": return new R.Capsule(shape.length / 2, shape.radius)
    case "polygon": {
      // JSON has no -0, and the bytes of the solver do. A peer that joins would differ.
      const points = shape.points.map(({ x, y }) => ({ x: x + 0, y: y + 0 }))
      if (convex(points)) return new R.ConvexPolygon(Float32Array.from(points.flatMap(p => [p.x, p.y])), false)
      const parts = triangles(points).map(([a, b, c]) => new R.Triangle(a, b, c))
      return new R.Compound(parts, parts.map(() => Vec2.zero), parts.map(() => 0), moves ? undefined : R.CompoundFlags.FIX_INTERNAL_EDGES)
    }
  }
}

/** See `Native.mixed`. */
export const mixed = ({ config: { shape } }: Binding) => shape.kind === "polygon" && !convex(shape.points)

function colliderOf({ kind, shape, density = 1 }: Body.Definition) {
  if (kind !== "dynamic" || shape.kind !== "polygon" || convex(shape.points)) return new R.ColliderDesc(geometry(shape)).setDensity(density)
  // Rapier 0.21 takes the inertia of a triangle about its corner, and then a cut body is slow to turn.
  const { area, centre, inertia } = massOf(shape.points)
  return new R.ColliderDesc(geometry(shape, true)).setMassProperties(area * density, centre, inertia * density)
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
  const collider = world.createCollider(colliderOf(config).setSensor(config.sensor ?? false)
    .setRestitution(config.restitution ?? 0).setFriction(config.friction ?? 0.5)
    .setCollisionGroups(config.groups ?? Groups.all)
    .setActiveCollisionTypes(R.ActiveCollisionTypes.ALL)
    .setActiveEvents(R.ActiveEvents.COLLISION_EVENTS), rb)
  return { entity: Entity.ref(entity), config, body: rb.handle, collider: collider.handle }
}

function push(rb: R.RigidBody, { pose, velocity, body }: Physics2D.Row) {
  // Rewriting unmodified positions would teleport bodies and prevent sleeping.
  const p = rb.translation()
  if (p.x !== pose.x || p.y !== pose.y) rb.setTranslation(pose, true)
  if (rb.rotation() !== pose.angle) rb.setRotation(pose.angle, true)
  if (body.kind === "fixed") return
  const v = rb.linvel()
  if (v.x !== velocity.x || v.y !== velocity.y) rb.setLinvel(velocity, true)
  if (rb.angvel() !== velocity.angular) rb.setAngvel(velocity.angular, true)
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
  const result = reconcile(previous, rows, link => world.removeRigidBody(world.getRigidBody(link.body)), (row: Physics2D.Row, old) => {
    const link = old ?? create(world, row)
    const rb = world.getRigidBody(link.body)
    const { impulse, pace = 1 } = row
    setPace(R.RigidBodyType, rb, row.body, pace)
    if (old) push(rb, row)
    if (impulse.x || impulse.y || impulse.angular) {
      if (row.body.kind !== "dynamic") throw new TypeError("Only dynamic bodies can receive impulses")
      rb.applyImpulse(impulse, true)
      rb.applyTorqueImpulse(impulse.angular, true)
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
