import R from "@dimforge/rapier3d-compat"
import { Entity } from "arcadekit/ecs"
import { Quat, Vec3 } from "arcadekit/math"
import { Body, Groups, type Joint, type Physics3D, type Shape } from "arcadekit/physics/3d"
import { reconcile, type Binding as Link } from "../../internal/bodies.js"
import { connect } from "../../internal/joints.js"
import { aside, heightfield } from "./heightfield.js"

export type Binding = Link<Body.Definition>

export function geometry(shape: Shape.Shape | Shape.Heightfield): R.Shape {
  switch (shape.kind) {
    case "sphere": return new R.Ball(shape.radius)
    case "box": return new R.Cuboid(shape.width / 2, shape.height / 2, shape.depth / 2)
    case "capsule": return new R.Capsule(shape.length / 2, shape.radius)
    case "cylinder": return new R.Cylinder(shape.height / 2, shape.radius)
    case "cone": return new R.Cone(shape.height / 2, shape.radius)
    case "compound": return new R.Compound(
      shape.parts.map(p => geometry(p.shape)),
      shape.parts.map(p => p.position ?? Vec3.zero),
      shape.parts.map(p => p.rotation ?? Quat.identity)
    )
    case "heightfield": return heightfield(shape)
    default: {
      const never: never = shape
      return never
    }
  }
}

export const isField = ({ shape }: Body.Definition) => shape.kind === "heightfield"
export const hasParts = (config: Body.Definition) => config.shape.kind === "compound" || isField(config)

const angular = (v: Body.Motion) => ({ x: v.angularX, y: v.angularY, z: v.angularZ })

function create(world: R.World, { entity, body: config, pose, velocity }: Physics3D.Row): Binding {
  const desc = config.kind === "dynamic" ? R.RigidBodyDesc.dynamic()
    : config.kind === "kinematic" ? R.RigidBodyDesc.kinematicVelocityBased() : R.RigidBodyDesc.fixed()
  desc.setTranslation(pose.x, pose.y, pose.z).setRotation(Body.rotation(pose))
    .setGravityScale(config.gravityScale ?? 1).setCanSleep(config.canSleep ?? true)
    .setLinearDamping(config.linearDamping ?? 0).setAngularDamping(config.angularDamping ?? 0)
    .setCcdEnabled(config.ccd ?? false)
  if (config.kind !== "fixed") {
    desc.setLinvel(velocity.x, velocity.y, velocity.z).setAngvel(angular(velocity))
  }
  if (config.lockRotation) desc.lockRotations()
  const rb = world.createRigidBody(desc)
  const { x, y, z } = isField(config) ? aside : Vec3.zero
  const collider = world.createCollider(new R.ColliderDesc(geometry(config.shape)).setTranslation(x, y, z)
    .setDensity(config.density ?? 1).setSensor(config.sensor ?? false)
    .setRestitution(config.restitution ?? 0).setFriction(config.friction ?? 0.5)
    .setCollisionGroups(config.groups ?? Groups.all)
    .setActiveCollisionTypes(R.ActiveCollisionTypes.ALL)
    .setActiveEvents(R.ActiveEvents.COLLISION_EVENTS), rb)
  return { entity: Entity.ref(entity), config, body: rb.handle, collider: collider.handle }
}

function push(rb: R.RigidBody, { pose, velocity, body }: Physics3D.Row) {
  const p = rb.translation()
  if (p.x !== pose.x || p.y !== pose.y || p.z !== pose.z) rb.setTranslation(pose, true)
  // Check the exact f32s that were published. Renormalizing unchanged rotations
  // can round differently, teleport the body and prevent sleeping.
  const q = rb.rotation()
  if (q.x !== pose.qx || q.y !== pose.qy || q.z !== pose.qz || q.w !== pose.qw) {
    rb.setRotation(Body.rotation(pose), true)
  }
  if (body.kind === "fixed") return
  const v = rb.linvel()
  if (v.x !== velocity.x || v.y !== velocity.y || v.z !== velocity.z) rb.setLinvel(velocity, true)
  const a = rb.angvel()
  if (a.x !== velocity.angularX || a.y !== velocity.angularY || a.z !== velocity.angularZ) {
    rb.setAngvel(angular(velocity), true)
  }
}

function descriptor(j: Joint.Definition) {
  const a = j.parentAnchor ?? Vec3.zero, b = j.anchor ?? Vec3.zero
  switch (j.kind) {
    case "fixed": return R.JointData.fixed(a, j.rotation ?? Quat.identity, b, Quat.identity)
    case "revolute": return R.JointData.revolute(a, b, Vec3.normalize(j.axis))
    case "prismatic": return R.JointData.prismatic(a, b, Vec3.normalize(j.axis))
    case "spherical": return R.JointData.spherical(a, b)
    case "spring": return R.JointData.spring(j.length, j.stiffness, j.damping, a, b)
    case "rope": return R.JointData.rope(j.length, a, b)
  }
}

export function synchronize(world: R.World, previous: readonly Binding[], rows: Physics3D.Rows) {
  const result = reconcile(previous, rows, link => world.removeRigidBody(world.getRigidBody(link.body)), (row, old) => {
    const link = old ?? create(world, row)
    const rb = world.getRigidBody(link.body)
    if (old) push(rb, row)
    const { impulse } = row
    const linear = impulse.x || impulse.y || impulse.z
    const torque = impulse.angularX || impulse.angularY || impulse.angularZ
    if (linear || torque) {
      if (row.body.kind !== "dynamic") throw new TypeError("Only dynamic bodies can receive impulses")
      if (linear) rb.applyImpulse(impulse, true)
      if (torque) rb.applyTorqueImpulse(angular(impulse), true)
      impulse.x = impulse.y = impulse.z = 0
      impulse.angularX = impulse.angularY = impulse.angularZ = 0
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

export function publish(world: R.World, links: readonly Binding[], rows: Physics3D.Rows) {
  let index = 0
  rows.forEach(({ pose, velocity }) => {
    const rb = world.getRigidBody(links[index++]!.body)
    const p = rb.translation()
    const q = rb.rotation()
    const v = rb.linvel()
    const a = rb.angvel()
    pose.x = p.x
    pose.y = p.y
    pose.z = p.z
    pose.qx = q.x
    pose.qy = q.y
    pose.qz = q.z
    pose.qw = q.w
    velocity.x = v.x
    velocity.y = v.y
    velocity.z = v.z
    velocity.angularX = a.x
    velocity.angularY = a.y
    velocity.angularZ = a.z
  })
}
