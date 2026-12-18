import type { Scene } from "arcadekit"
import type { Track } from "../multiplayer/multiplayer.ts"

type State = Scene.State<typeof Track.spec>

export function draw(ctx: CanvasRenderingContext2D, predicted: State, confirmed: State) {
  const rect = (color: string, x: number, y: number, w: number, h: number) => {
    ctx.fillStyle = color
    ctx.fillRect(x, y, w, h)
  }
  // A fixed course lets both views use the same distance scale, even across a lap boundary.
  const sky = ctx.createLinearGradient(0, 0, 0, 124)
  sky.addColorStop(0, "#1d2142")
  sky.addColorStop(0.65, "#8a587b")
  sky.addColorStop(1, "#ee956e")
  ctx.fillStyle = sky
  ctx.fillRect(0, 0, 960, 128)
  for (let i = 0; i < 40; i++) rect("#ffe4d993", (i * 383) % 960, i * i % 65, 2, 2)
  for (let y = -44; y < 44; y += 4) {
    const half = Math.round(Math.sqrt(44 ** 2 - y ** 2))
    rect("#ffcd8f", 744 - half, 72 + y, half * 2, y < 0 ? 4 : 2)
  }
  for (let i = 0; i < 48; i++) {
    const height = 12 + i * 13 % 55
    rect("#523e60", i * 20, 124 - height, 20, height)
    const h = 14 + i * 41 % 46
    rect("#27263f", i * 20, 124 - h, 23, h)
    for (let j = 0; j < h - 9; j += 8) {
      if ((i + j) % 3 !== 0) rect("#eca981", i * 20 + 5, 129 - h + j, 5, 3)
    }
  }
  rect("#111628", 0, 124, 960, 176)
  rect("#686685", 0, 124, 960, 4)
  for (let x = 130; x < 930; x += 34) rect("#434459", x, 205, 18, 3)
  for (const [i, player] of (["coral", "mint"] as const).entries()) {
    const y = 162 + i * 78
    const color = i ? "#6ce5bf" : "#ff806c"
    ctx.font = "bold 15px monospace"
    ctx.fillStyle = color
    ctx.fillText(i ? "MINT" : "CORAL", 24, y + 6)
    for (let n = 0; n < 8; n++) {
      rect("#bebed2", 922 + n % 2 * 6, y - 24 + n * 6, 6, 6)
    }
    const at = (state: State) => 112 + Math.round((state.model[player] % 200) * 4)
    const x = at(predicted)
    const shadow = at(confirmed)
    rect("#070c18", x - 21, y + 13, 50, 4)
    rect(color, x - 20, y - 4, 44, 13)
    rect(color, x - 13, y - 12, 22, 8)
    rect(color, x - 11, y - 15, 13, 3)
    rect("#dceeff", x - 2, y - 12, 9, 8)
    rect("#202641", x - 11, y - 12, 7, 8)
    rect("#fff7d0", x + 19, y - 2, 5, 5)
    rect("#ffd098", x - 30, y, 8, 3)
    for (const offset of [-14, 10]) {
      rect("#080b16", x + offset, y + 6, 10, 9)
      rect("#949bb7", x + offset + 3, y + 8, 4, 4)
    }
    ctx.strokeStyle = "#e7eaf5"
    ctx.lineWidth = 2
    ctx.setLineDash([4, 4])
    ctx.strokeRect(shadow - 22, y - 18, 48, 36)
    ctx.setLineDash([])
  }
}
