import { Quat, Vec3 } from "arcadekit/math"
import { Body as Body2, Joint as Joint2 } from "arcadekit/physics/2d"
import { Body, Joint, Physics3D } from "arcadekit/physics/3d"
const parent = { index: 1, generation: 1 }
Joint2.revolute({ parent })
Joint.revolute({ parent, axis: { x: 0, y: 0, z: 1 }, limits: [0, 2] })
// @ts-expect-error specify the hinge axis in three dimensions
Joint.revolute({ parent })
// @ts-expect-error prismatic axis needs three coordinates
Joint.prismatic({ parent, axis: { x: 1, y: 0 } })
// @ts-expect-error a spring needs damping
Joint2.spring({ parent, length: 1, stiffness: 100 })
declare const frame: Physics3D.Frame
// @ts-expect-error 3D movement needs a z coordinate
frame.moveCharacter(parent, { x: 1, y: 0 })

const pull = { target: Quat.identity, strength: 85 }
Joint.spherical({ parent, axis: Vec3.unitX, rotation: Quat.identity, limits: { swing: 1, twist: [-.5, .5] }, motor: pull })
// @ts-expect-error a ball joint has no single range
Joint.spherical({ parent, limits: [0, 1] })
// @ts-expect-error twist is a range
Joint.spherical({ parent, limits: { twist: 1 } })
// @ts-expect-error a ball joint aims for a rotation
Joint.spherical({ parent, motor: { target: 1, strength: 85 } })
// @ts-expect-error a ball joint has no speed motor
Joint.spherical({ parent, motor: { speed: 1, factor: 1 } })
// @ts-expect-error a muscle needs a strength
Joint.spherical({ parent, motor: { target: Quat.identity } })
Joint.prismatic({ parent, axis: Vec3.unitX, motor: { target: 1, strength: 85, stiffness: 100, damping: 5 } })
// @ts-expect-error a hinge aims for an angle
Joint.revolute({ parent, axis: Vec3.unitX, motor: pull })
// @ts-expect-error a hinge in 2D aims for an angle too
Joint2.revolute({ parent, motor: pull })
declare const limb: Body.Definition, flipper: Body2.Definition
Body.drive(limb, pull, 1) satisfies Body.Definition
Body.drive(limb, { speed: 1, factor: 2 })
// @ts-expect-error a motor either has a speed or a target
Body.drive(limb, { speed: 1, strength: 2 })
// @ts-expect-error there is no motor to drop with
Body.drive(limb, undefined)
Body2.drive(flipper, { target: 1, strength: 2 }) satisfies Body2.Definition
// @ts-expect-error a 2D body turns by an angle
Body2.drive(flipper, pull)
