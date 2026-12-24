import type { Model } from "./server.ts"

/** The court, drawn once into an offscreen canvas and blitted under the paddles and the ball on every frame. */
let background: HTMLCanvasElement | undefined

function backdrop() {
  if (background) return background
  const canvas = document.createElement("canvas")
  canvas.width = 1840
  canvas.height = 980
  const brush = canvas.getContext("2d")!
  brush.scale(2, 2)
  brush.translate(60, 45)
  const water = brush.createLinearGradient(0, -45, 120, 445)
  water.addColorStop(0, "#52c7be")
  water.addColorStop(1, "#168f9a")
  brush.fillStyle = water
  brush.fillRect(-60, -45, 920, 490)
  brush.lineCap = "round"
  for (let i = 0; i < 430; i++) {
    const x = (137 * i) % 940 - 75, y = (i * 83) % 490 - 45
    brush.strokeStyle = i % 3 ? "#87eee948" : "#fffaca77"
    brush.lineWidth = i % 4 + 1
    brush.beginPath()
    brush.moveTo(x, y)
    brush.lineTo(x + 5 + (i * 7) % 32, y)
    brush.stroke()
  }
  brush.fillStyle = "#00566165"
  brush.fillRect(-22, -6, 844, 443)
  brush.fillStyle = "#895c45"
  brush.fillRect(-22, -22, 844, 451)
  for (let x = -22, i = 0; x < 822; x += 22, i++) {
    brush.fillStyle = ["#f8ce92", "#f2bb85", "#f8ca8a"][i % 3]!
    brush.fillRect(x, -22, Math.min(21, 822 - x), 444)
    brush.fillStyle = "#a65e4180"
    for (const y of [-16, 414]) brush.fillRect(x + 6, y, 2, 2)
  }
  const surface = brush.createLinearGradient(0, 0, 0, 400)
  surface.addColorStop(0, "#247463")
  surface.addColorStop(1, "#26997a")
  brush.fillStyle = surface
  brush.fillRect(0, 0, 800, 400)
  for (let x = 0; x < 800; x += 100) {
    brush.fillStyle = "#063b3820"
    brush.fillRect(x, 0, 50, 400)
  }
  brush.lineWidth = 4
  brush.strokeStyle = "#e7f7cecf"
  brush.strokeRect(2, 2, 796, 396)
  brush.strokeStyle = "#ceeed28c"
  brush.lineWidth = 3
  brush.strokeRect(42, 52, 716, 296)
  brush.strokeRect(218, 52, 364, 296)
  brush.beginPath()
  brush.moveTo(218, 200)
  brush.lineTo(582, 200)
  brush.stroke()
  brush.fillStyle = "#05262426"
  brush.fillRect(402, 0, 7, 400)
  brush.fillStyle = "#fff8dd"
  for (let y = 4; y < 400; y += 18) brush.fillRect(398, y, 4, 9)
  for (const y of [-6, 406]) {
    brush.fillStyle = "#144b40"
    brush.beginPath()
    brush.arc(400, y, 8, 0, Math.PI * 2)
    brush.fill()
  }

  // Fan-shaped leaves frame the corners, clear of the paddle lanes.
  for (const [x, y, angle] of [[-48, -54, .3], [858, 454, 3.5], [858, -55, 2.1], [-60, 454, -.9]] as const) {
    brush.save()
    brush.translate(x, y)
    brush.rotate(angle)
    for (let i = 0; i < 7; i++) {
      brush.rotate(.24)
      const length = 86 + (i * 47) % 46
      brush.fillStyle = i % 2 ? "#134f41" : "#20654b"
      brush.beginPath()
      brush.moveTo(0, 0)
      brush.quadraticCurveTo(length * .65, -24, length, -8)
      brush.quadraticCurveTo(length * .6, 14, 0, 0)
      brush.fill()
      brush.fillStyle = i % 2 ? "#308258" : "#499963"
      brush.beginPath()
      brush.moveTo(0, 0)
      brush.quadraticCurveTo(length * .65, -24, length, -8)
      brush.lineTo(0, 0)
      brush.fill()
    }
    brush.restore()
  }

  background = canvas
  return canvas
}

/**
 * Draw one commit of the court. `ball` is where the ball sits between the last two commits, so it glides at the
 * display rate while the simulation runs at thirty ticks a second.
 */
export function court(
  ctx: CanvasRenderingContext2D, m: Model, ball: { readonly x: number; readonly y: number }, yours: "coral" | "blue" | null
) {
  ctx.translate(60, 45)
  function paddle(x: number, y: number, color: string, yours: boolean) {
    for (const offset of [6, 0]) {
      ctx.fillStyle = offset ? "#0c392e99" : color
      ctx.beginPath()
      ctx.roundRect(x - 10, y - 46 + offset, 20, 92, 9)
      ctx.fill()
      if (!offset) {
        ctx.lineWidth = 3
        ctx.strokeStyle = "#fff9dc"
        ctx.stroke()
      }
    }
    if (yours) {
      const d = x < 400 ? -1 : 1
      ctx.fillStyle = "#edff7e"
      ctx.beginPath()
      ctx.moveTo(x + 16 * d, y)
      ctx.lineTo(x + 26 * d, y + 8)
      ctx.lineTo(x + 26 * d, y - 8)
      ctx.fill()
    }
  }
  ctx.drawImage(backdrop(), -60, -45, 920, 490)
  paddle(38, m.coral.y, "#ff6040", yours === "coral")
  paddle(762, m.blue.y, "#377af3", yours === "blue")
  ctx.save()
  ctx.translate(ball.x, ball.y)
  ctx.beginPath()
  ctx.ellipse(1, 9, 11, 8, 0, 0, Math.PI * 2)
  ctx.fillStyle = "#0b413675"
  ctx.fill()
  if (m.dx) {
    ctx.lineWidth = 9
    ctx.strokeStyle = "#eaff7355"
    ctx.beginPath()
    ctx.moveTo(0, 0)
    ctx.lineTo(-m.dx * 1.6, -m.dy * 1.6)
    ctx.stroke()
  }
  ctx.beginPath()
  ctx.arc(0, 0, 11, 0, Math.PI * 2)
  ctx.fillStyle = "#e1f644"
  ctx.fill()
  ctx.strokeStyle = "#ffffd7"
  ctx.lineWidth = 2
  ctx.stroke()
  ctx.rotate(m.x / 19)
  ctx.beginPath()
  ctx.moveTo(-11, 0)
  ctx.quadraticCurveTo(0, 0, 0, -11)
  ctx.moveTo(11, 0)
  ctx.quadraticCurveTo(0, 0, 0, 11)
  ctx.stroke()
  ctx.restore()
}
