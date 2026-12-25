import { stance } from "./pose.ts"

// A regular rider: the left foot leads, the chest looks to the right of travel and the back to the left.

/** Folded behind the front knee, back flat, hands together on the small of the back. */
export const tuck = stance({
  hips: [-0.075, 0.52, 0.175],
  pelvis: [24, 58, 0],
  chest: [10, 84, 0],
  head: [0, 14, 0],
  left: { hand: [-0.12, -0.42, 0.14], elbow: [1, 0, -0.35], palm: [80, 10] },
  right: { hand: [-0.12, -0.42, 0.14], elbow: [1, 0, -0.35], palm: [80, 10] },
  front: { at: [0.2, 0.0], toes: 38 },
  back: { at: [-0.13, 0.0], toes: 32, heel: 48 },
  knees: [0, 0]
})

/** Rolling along, side-on and at ease. */
export const cruise = stance({
  hips: [-0.03, 0.93, 0.03],
  pelvis: [62, 14, 0],
  chest: [44, 22, 0],
  head: [6, 6, 0],
  left: { hand: [0.2, -0.4, -0.08], elbow: [0.6, 0, 1], palm: [10, 8] },
  right: { hand: [0.22, -0.4, 0.02], elbow: [0.6, 0, 1], palm: [10, 8] },
  front: { at: [0.215, 0], toes: 58 },
  back: { at: [-0.215, 0], toes: 82 }
})

/** Sitting back over the heels into a left bend. */
export const heelside = stance({
  hips: [-0.13, 0.78, 0.05],
  pelvis: [42, 20, -10],
  chest: [-8, 26, -26],
  head: [-14, 8, 12],
  left: { hand: [0.25, -0.44, 0.02], elbow: [0.5, 0, 1], palm: [0, 14] },
  right: { hand: [0.43, 0.28, 0.05], elbow: [0.2, -1, 0.5], palm: [-20, 22] },
  front: { at: [0.215, 0], toes: 58 },
  back: { at: [-0.215, 0], toes: 80 }
})

/** Over the toes into a right bend, knees driven in. */
export const toeside = stance({
  hips: [-0.19, 0.94, 0.04],
  pelvis: [58, 12, 0],
  chest: [38, 20, -4],
  head: [16, 6, -8],
  left: { hand: [0.42, 0.1, -0.14], elbow: [0.2, -0.5, 1], palm: [-20, 14] },
  right: { hand: [0.24, -0.42, 0.12], elbow: [0.4, 0, 1], palm: [0, 14] },
  front: { at: [0.215, 0], toes: 60 },
  back: { at: [-0.215, 0], toes: 80, heel: 14 }
})

/** The board across the road, the chest down the hill, weight on the left hand. */
export const heelSlide = stance({
  hips: [-0.17, 0.43, 0.12],
  pelvis: [14, 32, -20],
  chest: [6, 56, -36],
  head: [2, 12, 4],
  left: { hand: [0.24, -0.42, 0.1], elbow: [0.5, 0, 1] },
  right: { hand: [0.36, -0.22, -0.28], elbow: [0.8, -0.2, 0.8], palm: [-20, 20] },
  front: { at: [0.2, 0.01], toes: 74 },
  back: { at: [-0.2, 0.01], toes: 96 },
  knees: [30, 14]
})

/** Chest up the hill, knees low, weight on the right hand, eyes over the left shoulder. */
export const toeSlide = stance({
  hips: [-0.06, 0.56, 0.0],
  pelvis: [110, 60, 10],
  chest: [92, 104, 22],
  head: [16, 14, 0],
  left: { hand: [0.44, 0.16, 0.2], elbow: [0.3, -0.6, 0.6], palm: [-20, 14] },
  right: { hand: [0.2, -0.44, -0.12], elbow: [0.5, 0, 1] },
  front: { at: [0.22, 0], toes: 58, heel: 8 },
  back: { at: [-0.19, 0], toes: 78, heel: 34 },
  knees: [46, -22]
})

/** Up tall and turned against the slide that is about to come. */
export const windUp = stance({
  hips: [0.02, 0.9, 0.04],
  pelvis: [74, 14, 4],
  chest: [78, 20, 6],
  head: [2, 4, 0],
  left: { hand: [0.34, -0.1, -0.3], elbow: [0.5, -0.4, 0.8], palm: [-20, 10] },
  right: { hand: [0.42, 0.04, 0.24], elbow: [0.3, -0.4, 1], palm: [-20, 10] },
  front: { at: [0.215, 0], toes: 58 },
  back: { at: [-0.215, 0], toes: 82 }
})

/** Low and square, arms out, when the wheels begin to shake. */
export const wobble = stance({
  hips: [-0.05, 0.74, 0.05],
  pelvis: [54, 20, 0],
  chest: [32, 34, 0],
  head: [2, 8, 0],
  left: { hand: [0.46, -0.02, -0.12], elbow: [0.2, -0.6, 1], palm: [-10, 10] },
  right: { hand: [0.47, 0.03, -0.04], elbow: [0.2, -0.6, 1], palm: [-10, 10] },
  front: { at: [0.215, 0], toes: 56 },
  back: { at: [-0.215, 0], toes: 78 }
})

/** After the line: straight up, arms loose, time to look around. */
export const ease = stance({
  hips: [-0.02, 0.99, 0.02],
  pelvis: [60, 3, 0],
  chest: [44, 2, 0],
  head: [14, 0, 0],
  left: { hand: [0.16, -0.46, -0.05], elbow: [0.5, 0, 1], palm: [10, 10] },
  right: { hand: [0.17, -0.46, -0.03], elbow: [0.5, 0, 1], palm: [10, 10] },
  front: { at: [0.2, 0], toes: 56 },
  back: { at: [-0.2, 0], toes: 80 }
})
