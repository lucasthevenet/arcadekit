import { box, type Boxes } from "./parts.ts"
import type { Build } from "./skeleton.ts"

/** SAGI, the heron: slender and long-legged, about 1.8 m to the crown. */
export const sagiBuild: Build = {
  hip: 0.085, thigh: 0.44, shin: 0.44, ankle: 0.08, pelvisToBelly: 0.09, bellyToChest: 0.15, chestToNeck: 0.26,
  neckToHead: 0.07, shoulder: [0.18, 0.205, -0.005], upperArm: 0.28, forearm: 0.26
}
export const sagiBoxes: Boxes = {
  pelvis: box(0, -0.018, -0.011, 0.140, 0.098, 0.134),
  belly: box(0, 0.055, 0, 0.108, 0.130, 0.096),
  chest: box(0, 0.124, -0.002, 0.172, 0.164, 0.118),
  neck: box(0, 0.040, 0.000, 0.066, 0.084, 0.066),
  head: box(0, 0.104, 0.010, 0.082, 0.122, 0.128),
  crest: box(0, 0.227, -0.121, 0.099, 0.086, 0.182),
  shoulder: box(0.022, -0.016, 0, 0.070, 0.094, 0.082),
  upperArm: box(0, -0.105, 0, 0.056, 0.160, 0.058),
  forearm: box(0, -0.107, -0.009, 0.058, 0.154, 0.066),
  fist: box(-0.012, -0.036, 0.003, 0.050, 0.068, 0.056),
  palm: box(-0.004, -0.078, 0.003, 0.032, 0.110, 0.060),
  thigh: box(0.002, -0.186, 0.004, 0.090, 0.248, 0.094),
  shin: box(0, -0.177, 0, 0.068, 0.236, 0.076),
  foot: box(0, -0.027, 0.056, 0.050, 0.062, 0.117),
  skirtFront: box(0, -0.107, 0.022, 0.112, 0.152, 0.056),
  skirtSide: box(0.015, -0.076, 0, 0.050, 0.120, 0.104)
}
