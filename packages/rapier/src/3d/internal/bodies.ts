import R from "@dimforge/rapier3d-compat"
import * as Schema from "effect/Schema"
import { Entity } from "arcadekit/ecs"
import { Quat, Vec3 } from "arcadekit/math"
import { Body, Groups, type Joint, type Physics3D, Shape } from "arcadekit/physics/3d"
import { pace as setPace, reconcile, type Binding as Link } from "../../internal/bodies.js"
import { connect } from "../../internal/joints.js"

export type Binding = Link<Body.Definition>

/** JSON has no -0, and the bytes of the solver do. A peer that joins would differ. */
const plain = ({ x, y, z }: Vec3.Vec3) => ({ x: x + 0, y: y + 0, z: z + 0 })

/** Rapier makes wrong faces from points that nearly coincide, so keep one of them. */
function corners(points: readonly Vec3.Vec3[]) {
  const size = (axis: "x" | "y" | "z") => Math.max(...points.map(p => p[axis])) - Math.min(...points.map(p => p[axis]))
  const near = 1e-4 * Math.max(size("x"), size("y"), size("z")), kept: Vec3.Vec3[] = []
  for (const p of points) if (!kept.some(k => Vec3.distance(k, p) <= near)) kept.push(plain(p))
  return Float32Array.from(kept.flatMap(p => [p.x, p.y, p.z]))
}

export function geometry(shape: Shape.Shape): R.Shape {
  switch (shape.kind) {
    case "sphere": return new R.Ball(shape.radius)
    case "box": return new R.Cuboid(shape.width / 2, shape.height / 2, shape.depth / 2)
    case "capsule": return new R.Capsule(shape.length / 2, shape.radius)
    case "cylinder": return new R.Cylinder(shape.height / 2, shape.radius)
    case "cone": return new R.Cone(shape.height / 2, shape.radius)
    case "hull": return new R.ConvexPolyhedron(corners(shape.points))
    case "mesh": {
      const { vertices, triangles } = Shape.read(shape)
      // Without the flag, bodies catch on the edges. The one for a single side lets them fall through a floor that faces down.
      return new R.TriMesh(vertices, triangles, R.TriMeshFlags.FIX_INTERNAL_EDGES_TWO_SIDED)
    }
    case "compound": return new R.Compound(
      shape.parts.map(p => geometry(p.shape)),
      shape.parts.map(p => plain(p.position ?? Vec3.zero)),
      shape.parts.map(({ rotation: q = Quat.identity }) => ({ ...plain(q), w: q.w + 0 }))
    )
  }
}

/** See `Native.mixed`. A mesh that moves may meet another one. */
export const mixed = ({ config: { kind, shape } }: Binding) => shape.kind === "compound" || shape.kind === "mesh" && kind === "kinematic"

const partsOf = (shape: Shape.Solid): readonly Shape.Part[] => shape.kind === "compound" ? shape.parts : [{ shape }]

/** Rapier 0.21 finds a thin hull too light. Its faces weigh what they should as a mesh, so weigh those in a world of their own. */
function weigh(parts: readonly Shape.Part[], density: number) {
  const world = new R.World(Vec3.zero)
  try {
    const body = world.createRigidBody(R.RigidBodyDesc.dynamic())
    for (const { shape, position: p = Vec3.zero, rotation = Quat.identity } of parts) {
      let solid = geometry(shape)
      if (shape.kind === "hull") {
        const hull = world.createCollider(new R.ColliderDesc(solid))
        solid = new R.TriMesh(hull.vertices(), hull.indices()!, R.TriMeshFlags.ORIENTED)
      }
      world.createCollider(new R.ColliderDesc(solid).setDensity(density).setTranslation(p.x, p.y, p.z).setRotation(rotation), body)
    }
    // It also turns a very light or heavy body around the wrong axes. So weigh it again as if its inertia were about 1000.
    const heaviest = () => {
      body.recomputeMassPropertiesFromColliders()
      const { x, y, z } = body.principalInertia()
      return Math.max(x, y, z)
    }
    const by = 1000 / heaviest()
    for (let i = 0; i < body.numColliders(); i++) body.collider(i).setDensity(density * by)
    heaviest()
    return [body.mass() / by, body.localCom(), Vec3.scale(body.principalInertia(), 1 / by), body.principalInertiaLocalFrame()] as const
  } finally {
    world.free()
  }
}

function colliderOf({ kind, shape, density = 1 }: Body.Definition) {
  // A body turns around the middle of its mass. A surface has none, so a mesh without a mass turns around its place.
  if (shape.kind === "mesh") return new R.ColliderDesc(geometry(shape)).setDensity(0)
  const desc = new R.ColliderDesc(geometry(shape)), parts = kind === "dynamic" ? partsOf(shape) : []
  return parts.some(p => p.shape.kind === "hull") ? desc.setMassProperties(...weigh(parts, density)) : desc.setDensity(density)
}

const angular = (v: Body.Motion) => ({ x: v.angularX, y: v.angularY, z: v.angularZ })

/** A node takes any definition, also one that no schema has seen, and Rapier traps on some of them. */
const check = Schema.decodeUnknownSync(Body.schema)

function create(world: R.World, { entity, body: config, pose, velocity }: Physics3D.Row): Binding {
  check(config)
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
  const collider = world.createCollider(colliderOf(config).setSensor(config.sensor ?? false)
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
  const result = reconcile(previous, rows, link => world.removeRigidBody(world.getRigidBody(link.body)), (row: Physics3D.Row, old) => {
    const link = old ?? create(world, row)
    const rb = world.getRigidBody(link.body)
    const { impulse, pace = 1 } = row
    setPace(R.RigidBodyType, rb, row.body, pace)
    if (old) push(rb, row)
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
