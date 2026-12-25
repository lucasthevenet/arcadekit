import R from "@dimforge/rapier3d-compat"
import { Quat, Scalar, Vec3 } from "arcadekit/math"
import type { Joint } from "arcadekit/physics/3d"
import { limit, type Maker, move, pull } from "../../internal/joints.js"

type Ball = Extract<Joint.Definition, { readonly kind: "spherical" }>
const { LinX, AngX, AngY, AngZ } = R.JointAxis

function descriptor(j: Joint.Definition) {
  const a = j.parentAnchor ?? Vec3.zero, b = j.anchor ?? Vec3.zero
  switch (j.kind) {
    case "fixed": return R.JointData.fixed(a, j.rotation ?? Quat.identity, b, Quat.identity)
    case "revolute": return R.JointData.revolute(a, b, Vec3.normalize(j.axis))
    case "prismatic": return R.JointData.prismatic(a, b, Vec3.normalize(j.axis))
    case "spherical": return R.JointData.spherical(a, b)
    case "spring": return R.JointData.spring(j.length, j.stiffness, j.damping, a, b)
    case "rope": return R.JointData.rope(j.length, a, b)
    default: {
      const never: never = j
      throw new TypeError(`Unknown joint ${JSON.stringify(never)}`)
    }
  }
}

/** The frames of a ball joint in the parent and in the body. They agree at rest, and X lies along the limb in both. */
function frames({ axis = Vec3.unitY, rotation = Quat.identity }: Ball) {
  const { x, y, z } = Vec3.normalize(axis)
  const limb = x === -1 ? Quat.make(0, 0, 1, 0) : Quat.make(0, -z, y, 1 + x)
  return { limb, rest: Quat.multiply(rotation, limb) }
}

const tangent = (angle: number) => Scalar.sin(angle / 2) / Scalar.cos(angle / 2)

/**
 * Bring a target within the limits, both in the frame of the limb. Rapier compares a limit with twice the arctangent of
 * x, y or z over w. A strong muscle would push through a limit and stay there.
 */
function within(q: Quat.Quat, { swing, twist }: NonNullable<Ball["limits"]> = {}) {
  const w = Math.max(Math.abs(q.w), 1e-9) * (q.w < 0 ? -1 : 1)
  const fit = (n: number, [low, high]: readonly [number, number]) =>
    Math.min(tangent(high), Math.max(tangent(low), n / w))
  const free = [-Math.PI, Math.PI] as const
  const across = swing === undefined ? free : [-swing, swing] as const
  return Quat.make(fit(q.x, twist ?? free), fit(q.y, across), fit(q.z, across), 1)
}

export function joints(world: R.World): Maker<Joint.Definition> {
  const { impulseJoints } = world
  const add = (data: R.JointData, parent: number, body: number, contacts = false) => {
    const joint = world.createImpulseJoint(data, world.getRigidBody(parent), world.getRigidBody(body), true)
    joint.setContactsEnabled(contacts)
    return joint
  }

  /** A muscle is a joint of its own that locks nothing. Motors on the ball joint itself make a limb spin at wide angles. */
  function muscle(parent: number, body: number, j: Ball, [joint, old]: readonly number[]) {
    if (!j.motor?.strength) {
      if (old !== undefined) impulseJoints.remove(old, true)
      return [joint!]
    }
    const { target } = j.motor, { limb, rest } = frames(j)
    // Contacts between two bodies are off when any joint between them says so.
    const own = old === undefined ? add(R.JointData.generic(
      j.parentAnchor ?? Vec3.zero, j.anchor ?? Vec3.zero, Vec3.unitX, 0 as R.JointAxesMask
    ), parent, body, j.contacts) : world.getImpulseJoint(old)
    if (old === undefined) own.setFrameX2(limb)
    own.setFrameX1(Quat.multiply(rest, within(Quat.multiply(Quat.inverse(limb), Quat.multiply(target, limb)), j.limits)))
    for (const axis of [AngX, AngY, AngZ]) pull(impulseJoints, own.handle, axis, 0, j.motor)
    return [joint!, own.handle]
  }

  return {
    create(parent, body, j) {
      const joint = add(descriptor(j), parent, body, j.contacts), { handle } = joint
      if (j.kind === "revolute") limit(impulseJoints, handle, AngX, j.limits)
      if (j.kind === "prismatic") limit(impulseJoints, handle, LinX, j.limits)
      if (j.kind === "spherical") {
        const { limb, rest } = frames(j), { swing, twist } = j.limits ?? {}
        joint.setFrameX1(rest)
        joint.setFrameX2(limb)
        limit(impulseJoints, handle, AngX, twist)
        if (swing !== undefined) for (const axis of [AngY, AngZ]) limit(impulseJoints, handle, axis, [-swing, swing])
      }
      return handle
    },
    drive(parent, body, j, handles) {
      if (j.kind === "spherical") return muscle(parent, body, j, handles)
      if (j.kind === "revolute") move(impulseJoints, handles[0]!, AngX, true, j)
      if (j.kind === "prismatic") move(impulseJoints, handles[0]!, LinX, false, j)
      return handles
    }
  }
}
