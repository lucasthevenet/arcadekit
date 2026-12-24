import { box, type Boxes } from "./parts.ts"
import type { Build } from "./skeleton.ts"

/** SAGI, the heron: slender and long-legged, about 1.8 m to the crown. */
export const sagiBuild: Build = {
  hip: 0.085, thigh: 0.44, shin: 0.44, ankle: 0.08, pelvisToBelly: 0.09, bellyToChest: 0.15, chestToNeck: 0.26,
  neckToHead: 0.07, shoulder: [0.18, 0.205, -0.005], upperArm: 0.28, forearm: 0.26
}
export const sagiBoxes: Boxes = {
  pelvis: box(0, 0, 0, 0.16, 0.13, 0.13),
  belly: box(0, 0.06, 0, 0.13, 0.14, 0.11),
  chest: box(0, 0.14, 0, 0.22, 0.19, 0.15),
  neck: box(0, 0.03, 0, 0.07, 0.12, 0.07),
  head: box(0, 0.10, 0.015, 0.12, 0.15, 0.14),
  crest: box(0, 0.23, -0.02, 0.12, 0.11, 0.06),
  shoulder: box(0, 0, 0, 0.1, 0.1, 0.1),
  upperArm: box(0, -0.14, 0, 0.075, 0.21, 0.075),
  forearm: box(0, -0.13, 0, 0.07, 0.19, 0.07),
  fist: box(0, -0.05, 0, 0.055, 0.065, 0.065),
  palm: box(0, -0.08, 0, 0.045, 0.115, 0.055),
  thigh: box(0, -0.21, 0, 0.1, 0.31, 0.1),
  shin: box(0, -0.21, 0, 0.085, 0.29, 0.095),
  foot: box(0, -0.035, 0.05, 0.065, 0.06, 0.15),
  skirtFront: box(0, -0.14, 0, 0.115, 0.17, 0.03),
  skirtSide: box(0, -0.12, 0, 0.03, 0.15, 0.105)
}
