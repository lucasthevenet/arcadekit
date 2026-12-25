import R from "@dimforge/rapier2d-compat"
import { Vec2 } from "arcadekit/math"
import type { Joint } from "arcadekit/physics/2d"
import { limit, type Maker, move } from "../../internal/joints.js"

const { LinX, AngX } = R.JointAxis

function descriptor(j: Joint.Definition) {
  const a = j.parentAnchor ?? Vec2.zero, b = j.anchor ?? Vec2.zero
  switch (j.kind) {
    case "fixed": return R.JointData.fixed(a, j.rotation ?? 0, b, 0)
    case "revolute": return R.JointData.revolute(a, b)
    case "prismatic": return R.JointData.prismatic(a, b, Vec2.normalize(j.axis))
    case "spring": return R.JointData.spring(j.length, j.stiffness, j.damping, a, b)
    case "rope": return R.JointData.rope(j.length, a, b)
    default: {
      const never: never = j
      throw new TypeError(`Unknown joint ${JSON.stringify(never)}`)
    }
  }
}

export function joints(world: R.World): Maker<Joint.Definition> {
  const { impulseJoints } = world
  return {
    create(parent, body, j) {
      const joint = world.createImpulseJoint(descriptor(j), world.getRigidBody(parent), world.getRigidBody(body), true)
      joint.setContactsEnabled(j.contacts ?? false)
      if (j.kind === "revolute") limit(impulseJoints, joint.handle, AngX, j.limits)
      if (j.kind === "prismatic") limit(impulseJoints, joint.handle, LinX, j.limits)
      return joint.handle
    },
    drive(_parent, _body, j, handles) {
      if (j.kind === "revolute") move(impulseJoints, handles[0]!, AngX, true, j)
      if (j.kind === "prismatic") move(impulseJoints, handles[0]!, LinX, false, j)
      return handles
    }
  }
}
