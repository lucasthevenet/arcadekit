import { arm, stance } from "./pose.ts"

// A regular rider: the left foot leads, the chest looks to the right of travel and the back to the left.

/** Folded behind the front knee, back flat, hands together on the small of the back. */
export const tuck = stance({
  hips: [-0.043, 0.487, 0.072],
  pelvis: [26, 41, 9],
  chest: [15, 77, 5],
  head: [0, 12, 0],
  left: { hand: [-0.12, -0.42, 0.14], elbow: [1, 0, -0.35], palm: [80, 10] },
  right: { hand: [-0.12, -0.42, 0.14], elbow: [1, 0, -0.35], palm: [80, 10] },
  front: { at: [0.135, -0.033], toes: 27 },
  back: { at: [-0.29, 0.021], toes: -2, heel: 57 },
  knees: [13, -5]
})

/** Another way to hold the arms in a tuck: straight back beside the hips. */
export const trailing = {
  left: arm("L", { hand: [0.19, -0.48, -0.02], elbow: [1, 0, 0.6], palm: [30, 6] }),
  right: arm("R", { hand: [0.19, -0.48, -0.02], elbow: [1, 0, 0.6], palm: [30, 6] })
}

/** Wide out and back. The arms bend their way towards it between the front of the body and its back. */
export const swept = {
  left: arm("L", { hand: [0.52, 0.04, 0.2], elbow: [0.2, -0.4, 1], palm: [30, 10] }),
  right: arm("R", { hand: [0.52, 0.04, 0.2], elbow: [0.2, -0.4, 1], palm: [30, 10] })
}

/** Close to the body, for whoever has little room beside him: elbows at the ribs, hands before the belly. */
export const narrow = {
  left: arm("L", { hand: [-0.02, -0.36, -0.26], elbow: [0.3, -0.4, 1], palm: [10, 10] }),
  right: arm("R", { hand: [-0.02, -0.36, -0.26], elbow: [0.3, -0.4, 1], palm: [10, 10] })
}

/** Rolling along, side-on and at ease. */
export const cruise = stance({
  hips: [-0.076, 0.942, 0.036],
  pelvis: [56, 14, 1],
  chest: [32, 17, 1],
  head: [4, 4, 0],
  left: { hand: [0.21, -0.46, -0.06], elbow: [0.5, 0, 1], palm: [20, 8] },
  right: { hand: [0.23, -0.45, 0.03], elbow: [0.5, 0, 1], palm: [20, 8] },
  front: { at: [0.235, 0.001], toes: 46 },
  back: { at: [-0.225, 0.016], toes: 84 },
  knees: [-1, 6]
})

/** Sitting back over the heels into a left bend. */
export const heelside = stance({
  hips: [-0.072, 0.824, 0.074],
  pelvis: [28, 12, -18],
  chest: [-2, 8, 3],
  head: [-10, 6, 8],
  left: { hand: [0.37, -0.36, -0.1], elbow: [0.53, -0.01, 1.06], palm: [0, 14] },
  right: { hand: [0.46, 0.23, -0.1], elbow: [0.19, -1.01, 0.46], palm: [-20, 22] },
  front: { at: [0.235, 0.007], toes: 49 },
  back: { at: [-0.225, -0.004], toes: 84 },
  knees: [-4, 21]
})

/** Over the toes into a right bend, knees driven in. */
export const toeside = stance({
  hips: [-0.056, 0.853, 0.08],
  pelvis: [55, 28, 7],
  chest: [27, 6, -7],
  head: [10, 6, -8],
  left: { hand: [0.5, 0.13, 0.07], elbow: [0.42, -0.94, 0.37], palm: [-20, 14] },
  right: { hand: [0.31, -0.37, -0.19], elbow: [0.39, 0.04, 1.16], palm: [0, 14] },
  front: { at: [0.235, 0.022], toes: 42 },
  back: { at: [-0.225, 0.022], toes: 72, heel: 29 },
  knees: [24, -8]
})

/** The board across the road, the chest down the hill, weight on the left hand. */
export const heelSlide = stance({
  hips: [-0.082, 0.604, 0.244],
  pelvis: [13, 0, -47],
  chest: [11, 20, -41],
  head: [2, 10, 2],
  left: { hand: [0.24, -0.46, 0.05], elbow: [0.5, 0, 1] },
  right: { hand: [0.43, -0.13, -0.22], elbow: [0.62, -0.07, 0.67], palm: [-20, 20] },
  front: { at: [0.21, 0.023], toes: 74 },
  back: { at: [-0.21, 0.021], toes: 100 },
  knees: [-4, 9]
})

/** Chest up the hill, knees low, weight on the right hand, eyes over the left shoulder. */
export const toeSlide = stance({
  hips: [-0.03, 0.675, 0.034],
  pelvis: [110, 46, -30],
  chest: [52, 58, 41],
  head: [23, 14, 4],
  left: { hand: [0.31, -0.19, 0.37], elbow: [0.03, -1.05, 0.52], palm: [-20, 14] },
  right: { hand: [0.2, -0.46, -0.1], elbow: [0.5, 0, 1] },
  front: { at: [0.21, -0.025], toes: 67, heel: 28 },
  back: { at: [-0.21, 0.021], toes: 85, heel: 48 },
  knees: [6, 18]
})

/** Up tall and wound to the right, against the slide to the left that is about to come. */
export const windHeel = stance({
  hips: [0.026, 0.994, 0.035],
  pelvis: [67, 15, 5],
  chest: [62, 12, 7],
  head: [2, 4, 0],
  left: { hand: [0.36, -0.2, -0.28], elbow: [0.5, -0.5, 0.7], palm: [-20, 10] },
  right: { hand: [0.42, -0.12, 0.26], elbow: [0.3, -0.5, 0.9], palm: [-20, 10] },
  front: { at: [0.235, 0.001], toes: 46 },
  back: { at: [-0.225, 0.009], toes: 84 },
  knees: [-1, -3]
})

/** The same before a slide to the right. */
export const windToe = stance({
  hips: [-0.121, 0.984, 0.051],
  pelvis: [32, 7, -4],
  chest: [4, 10, -9],
  head: [4, 4, 0],
  left: { hand: [0.42, -0.16, 0.22], elbow: [0.3, -0.5, 0.9], palm: [-20, 10] },
  right: { hand: [0.38, -0.16, -0.26], elbow: [0.5, -0.5, 0.7], palm: [-20, 10] },
  front: { at: [0.235, 0.001], toes: 46 },
  back: { at: [-0.225, -0.001], toes: 81 },
  knees: [1, 13]
})

/** Low and square, arms out, when the wheels begin to shake. */
export const wobble = stance({
  hips: [-0.155, 0.796, 0.035],
  pelvis: [65, 33, 4],
  chest: [32, 32, 5],
  head: [2, 8, 0],
  left: { hand: [0.46, 0, -0.14], elbow: [0.2, -0.8, 0.8], palm: [-10, 10] },
  right: { hand: [0.47, 0.06, -0.08], elbow: [0.2, -0.8, 0.8], palm: [-10, 10] },
  front: { at: [0.24, -0.001], toes: 46 },
  back: { at: [-0.23, 0.02], toes: 90 },
  knees: [-3, 24]
})

/** After the line: straight up, arms loose, time to look around. */
export const ease = stance({
  hips: [-0.027, 1.053, 0.013],
  pelvis: [45, 2, 4],
  chest: [32, 3, 0],
  head: [10, 0, 0],
  left: { hand: [0.17, -0.49, -0.04], elbow: [0.5, 0, 1], palm: [20, 10] },
  right: { hand: [0.18, -0.49, -0.02], elbow: [0.5, 0, 1], palm: [20, 10] },
  front: { at: [0.2, 0], toes: 44 },
  back: { at: [-0.2, 0], toes: 78 }
})

/** Two ways to be glad about the line: both arms open to the evening, or one hand up to whoever is watching. */
export const glad = {
  arms: {
    left: arm("L", { hand: [0.47, 0.2, 0.12], elbow: [0.2, -1, 0.4], palm: [-60, -8] }),
    right: arm("R", { hand: [0.47, 0.24, 0.12], elbow: [0.2, -1, 0.4], palm: [-60, -8] })
  },
  hand: {
    left: arm("L", { hand: [0.2, 0.5, -0.06], elbow: [1, -0.2, 0.1], palm: [-60, 0] }),
    right: arm("R", { hand: [0.26, -0.44, 0.06], elbow: [0.6, 0, 1], palm: [20, 10] })
  }
}
