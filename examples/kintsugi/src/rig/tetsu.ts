import { box, type Boxes } from "./parts.ts"
import type { Build } from "./skeleton.ts"

/** TETSU, the iron kettle: broad, long-armed and heavy, about 1.9 m to the crown and 2.05 m to the horns. */
export const tetsuBuild: Build = {
  hip: 0.12, thigh: 0.43, shin: 0.42, ankle: 0.10, pelvisToBelly: 0.11, bellyToChest: 0.18, chestToNeck: 0.31,
  neckToHead: 0.06, shoulder: [0.29, 0.235, -0.01], upperArm: 0.33, forearm: 0.31
}
export const tetsuBoxes: Boxes = {
  pelvis: box(0, 0.005, 0.01, 0.208, 0.130, 0.200),
  belly: box(0, 0.045, 0, 0.185, 0.130, 0.160),
  chest: box(0, 0.135, -0.010, 0.275, 0.225, 0.210),
  neck: box(0, 0.024, -0.005, 0.165, 0.130, 0.160),
  head: box(0, 0.055, 0.0975, 0.142, 0.146, 0.113),
  crest: box(0, 0.241, -0.0205, 0.268, 0.251, 0.2015),
  shoulder: box(0.072, 0.004, 0, 0.127, 0.153, 0.215),
  upperArm: box(0, -0.1605, 0.004, 0.085, 0.2325, 0.096),
  forearm: box(0, -0.1385, 0, 0.147, 0.1965, 0.145),
  fist: box(-0.0120, -0.0525, 0.0105, 0.0990, 0.1215, 0.1010),
  palm: box(-0.017, -0.112, 0.0125, 0.088, 0.178, 0.1325),
  thigh: box(0.010, -0.2065, -0.001, 0.118, 0.2915, 0.128),
  shin: box(0, -0.164, 0.002, 0.114, 0.277, 0.135),
  foot: box(0, -0.0265, 0.0700, 0.10, 0.0835, 0.1810),
  skirtFront: box(0, -0.143, -0.005, 0.139, 0.160, 0.040),
  skirtSide: box(0.0460, -0.143, 0, 0.0785, 0.160, 0.126)
}
