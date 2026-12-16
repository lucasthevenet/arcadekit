import { Joint as Joint2 } from "arcadekit/physics/2d"
import { Joint, Physics3D } from "arcadekit/physics/3d"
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
