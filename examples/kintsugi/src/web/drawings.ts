import type { H } from "./ink.ts"

/** A tea bowl in three states: struck, filled with gold, and whole again. */
export function bowl(h: H, stage: 0 | 1 | 2) {
  const cracks = [
    "M96 26 88 42 95 55 82 70 86 84 74 101", "M88 42 66 50 58 66 40 72", "M95 55 116 60 128 74", "M82 70 64 82"
  ]
  return h.svg.attrs({ class: "bowl", viewBox: "0 0 170 124", "aria-hidden": "true" }).children(
    h.path.attrs({ class: "body", d: "M20 32C22 78 38 104 66 106L68 115H102L104 106C132 104 148 78 150 32Z" }),
    h.ellipse.attrs({ class: "rim", cx: "85", cy: "32", rx: "65", ry: "11" }),
    ...cracks.map((d, i) => h.path.attrs({ class: stage === 0 || stage === 1 && i > 1 ? "crack" : "seam", d })),
    stage === 0
      ? h.path.attrs({ class: "blow", d: "M112 2 104 16M128 6 112 18M136 18 118 22M96 0 97 14" })
      : stage === 1
        ? h.path.attrs({ class: "pour", d: "M96 0C99 9 97 16 96 26" })
        : h.path.attrs({ class: "shine", d: "M34 44C36 66 44 84 56 93" })
  )
}
