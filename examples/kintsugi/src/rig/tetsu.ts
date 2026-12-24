import { box, type Boxes } from "./parts.ts"
import type { Build } from "./skeleton.ts"

/** TETSU, the iron kettle: broad, long-armed and heavy, about 1.9 m to the crown and 2.05 m to the horns. */
export const tetsuBuild: Build = {
  hip: 0.12, thigh: 0.43, shin: 0.42, ankle: 0.10, pelvisToBelly: 0.11, bellyToChest: 0.18, chestToNeck: 0.31,
  neckToHead: 0.06, shoulder: [0.29, 0.235, -0.01], upperArm: 0.33, forearm: 0.31
}
export const tetsuBoxes: Boxes = {
  pelvis: box(0, 0, 0, 0.21, 0.15, 0.17),
  belly: box(0, 0.07, 0, 0.19, 0.17, 0.16),
  chest: box(0, 0.16, 0, 0.31, 0.24, 0.21),
  neck: box(0, 0.03, 0, 0.10, 0.12, 0.10),
  head: box(0, 0.12, 0.02, 0.16, 0.18, 0.18),
  crest: box(0, 0.27, 0, 0.24, 0.15, 0.12),
  shoulder: box(0, -0.02, 0, 0.17, 0.17, 0.17),
  upperArm: box(0, -0.165, 0, 0.11, 0.26, 0.11),
  forearm: box(0, -0.155, 0, 0.115, 0.25, 0.115),
  fist: box(0, -0.07, 0, 0.09, 0.105, 0.10),
  palm: box(0, -0.10, 0, 0.075, 0.15, 0.09),
  thigh: box(0, -0.2, 0, 0.14, 0.32, 0.15),
  shin: box(0, -0.2, 0, 0.125, 0.29, 0.135),
  foot: box(0, -0.045, 0.05, 0.095, 0.07, 0.19),
  skirtFront: box(0, -0.16, 0, 0.16, 0.20, 0.045),
  skirtSide: box(0, -0.14, 0, 0.045, 0.18, 0.15)
}
