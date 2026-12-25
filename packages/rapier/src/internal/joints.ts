import { Scalar } from "arcadekit/math"
import { alike, type Binding, type Material } from "./bodies.js"

type Joint = NonNullable<Material["joints"]>[number]

/** The joints of a native world. Rapier 0.21.0 has no class for a ball joint with limits and motors, only these calls. */
export interface Joints {
  readonly raw: {
    contains(handle: number): boolean
    jointBodyHandle1(handle: number): number
    jointBodyHandle2(handle: number): number
    jointSetLimits(handle: number, axis: number, min: number, max: number): void
    jointConfigureMotorModel(handle: number, axis: number, model: number): void
    jointConfigureMotor(handle: number, axis: number, target: number, speed: number, stiffness: number, damping: number): void
    jointSetMotorMaxForce(handle: number, axis: number, force: number): void
  }
  len(): number
  remove(handle: number, wake: boolean): void
}

/** What one dimension makes of a joint. */
export interface Maker<J> {
  /** Join two bodies, with everything but the motor. */
  readonly create: (parent: number, body: number, joint: J) => number
  /** Set the motor of a joint, and return the handles of all that now belongs to it. */
  readonly drive: (parent: number, body: number, joint: J, handles: readonly number[]) => readonly number[]
}

/** Plain data without a -0. A save turns it into 0, and a loaded world has to make the same joint as the one that went on. */
function unsigned<A>(data: A): A
function unsigned(data: unknown): unknown {
  if (typeof data === "number") return data + 0
  if (Array.isArray(data)) return data.map(unsigned)
  if (typeof data !== "object" || data === null) return data
  return Object.fromEntries(Object.entries(data).map(([key, value]) => [key, unsigned(value)]))
}

/**
 * Bring the native joints in line with the bodies. A joint stays as long as nothing but its motor changes. Setting a
 * motor wakes both bodies, so one with the same values is left alone.
 */
export function connect<J extends Joint, B extends { readonly joints?: readonly J[] }>(
  native: Joints, previous: readonly Binding<B>[], links: readonly Binding<B>[], maker: Maker<J>
): readonly Binding<B>[] {
  if (!links.some(l => l.joints ?? l.config.joints)) return links
  const before = new Map(previous.map(l => [l.body, l]))
  const parents = new Map(links.map(l => [l.entity.index, l]))
  // Rapier removes the joints of a body that goes. Only this lookup tells a handle from a later one in the same slot.
  const alive = (handles: readonly number[] = []) => handles.filter(handle => native.raw.contains(handle))
  const remove = (handles: readonly number[]) => {
    for (const handle of handles) native.remove(handle, true)
  }
  return links.map(link => {
    const { joints: old = [], ...rest } = link
    const last = before.get(link.body)?.config.joints ?? [], next = link.config.joints ?? []
    remove(alive(old.slice(next.length).flat()))
    if (!next.length) return rest
    const joints = next.map((joint, i) => {
      const found = parents.get(joint.parent.index)
      const parent = found?.entity.generation === joint.parent.generation ? found : undefined
      if (parent === link) throw new TypeError("Cannot join a body to itself")
      const handles = alive(old[i]), was = last[i]
      if (parent && handles.length && was && alike(was, joint, "motor")) {
        return alike(was.motor, joint.motor) ? handles : maker.drive(parent.body, link.body, unsigned(joint), handles)
      }
      remove(handles)
      if (!parent) return []
      const plain = unsigned(joint)
      return maker.drive(parent.body, link.body, plain, [maker.create(parent.body, link.body, plain)])
    })
    return { ...rest, joints }
  })
}

/** Check that the saved handles are the joints of a loaded world. */
export function verify(native: Joints, links: readonly Binding[]) {
  const { raw } = native
  const bodies = new Map(links.map(l => [l.entity.index, l.body]))
  const seen = new Set<number>()
  for (const { body, config, joints = [] } of links) {
    const parents = (config.joints ?? []).map(({ parent }) => bodies.get(parent.index))
    if (joints.length !== parents.length) throw new TypeError("Unexpected Rapier joint count")
    joints.forEach((handles, i) => {
      for (const handle of handles) {
        if (seen.has(handle) || !raw.contains(handle) || raw.jointBodyHandle1(handle) !== parents[i] ||
            raw.jointBodyHandle2(handle) !== body) {
          throw new TypeError("Invalid Rapier joint mapping")
        }
        seen.add(handle)
      }
    })
  }
  if (native.len() !== seen.size) throw new TypeError("Unexpected Rapier joint count")
}

type Range = readonly [lowest: number, highest: number]
interface Pull {
  readonly strength: number
  readonly stiffness?: number
  readonly damping?: number
}
interface Unit {
  readonly limits?: Range
  readonly motor?: { readonly speed: number; readonly factor: number } | (Pull & { readonly target: number })
}

const acceleration = 0, force = 1
/** The largest torque or force of a motor that Rapier has not been told one for. */
const unlimited = 3.4028234663852886e38

/** Keep one axis within its limits, if it has any. */
export function limit({ raw }: Joints, handle: number, axis: number, limits: Range | undefined) {
  if (limits) raw.jointSetLimits(handle, axis, ...limits)
}

/** Pull one axis towards a position in N, N m and radians. Sets all there is to a motor, whatever it was before. */
export function pull({ raw }: Joints, handle: number, axis: number, target: number, motor: Pull) {
  const { strength } = motor
  // Rapier takes a motor with neither stiffness nor damping for a rigid brake. The damping follows from the clamped
  // stiffness, or it would hold back a muscle of enormous strength for good.
  const stiffness = Scalar.clamp(motor.stiffness ?? 5 * strength, 1e-9, 1e30)
  raw.jointConfigureMotorModel(handle, axis, force)
  raw.jointConfigureMotor(handle, axis, target, 0, stiffness, motor.damping ?? stiffness / 20)
  raw.jointSetMotorMaxForce(handle, axis, strength)
}

/** Where a muscle aims: the target if the limits allow it, or the end closest to it. */
function aim(target: number, turns: boolean, limits: Range | undefined) {
  const [low, high] = limits ?? (turns ? [-Math.PI, Math.PI] : [-Infinity, Infinity])
  const within = (n: number) => Math.min(high, Math.max(low, n))
  if (!turns) return within(target)
  // Rapier goes the wrong way or never arrives when a hinge has to turn to an angle beyond half a turn.
  const middle = (low + high) / 2
  return Scalar.wrap(within(Scalar.wrap(target, middle - Math.PI, middle + Math.PI)), -Math.PI, Math.PI)
}

/** Set the motor of the free axis of a hinge or a slider. */
export function move(native: Joints, handle: number, axis: number, turns: boolean, { limits, motor }: Unit) {
  const { raw } = native
  // A native motor cannot be taken off again, but one without force does nothing.
  if (!motor) raw.jointSetMotorMaxForce(handle, axis, 0)
  else if ("target" in motor) {
    pull(native, handle, axis, aim(motor.target, turns, limits), motor)
  } else {
    raw.jointConfigureMotorModel(handle, axis, acceleration)
    raw.jointConfigureMotor(handle, axis, 0, motor.speed, 0, motor.factor)
    raw.jointSetMotorMaxForce(handle, axis, unlimited)
  }
}
