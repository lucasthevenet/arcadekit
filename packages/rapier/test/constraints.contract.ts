import { Joint } from "arcadekit/physics/2d"
const parent = { index: 1, generation: 1 }
Joint.revolute({ parent })
// @ts-expect-error a spring needs damping
Joint.spring({ parent, length: 1, stiffness: 100 })
