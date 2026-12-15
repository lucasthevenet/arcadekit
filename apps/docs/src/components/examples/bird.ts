import { Animation } from "arcadekit/animation"

export const sheet = Animation.sheet({ width: 32, height: 48, columns: 4, rows: 2 })
export const Bird = Animation.define({
  name: "Bird", sheet, initial: "Idle",
  clips: {
    Idle: { frames: [0, 1], ticks: 8, on: { Jump: { to: "Fly", blend: 3 } } },
    Fly: { frames: [2, 3, { frame: 4, ticks: 6 }], ticks: 3,
      markers: [{ tick: 6, name: "Peak" }], next: "Idle" }
  }
})
