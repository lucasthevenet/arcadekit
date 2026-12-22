import { finish, type Model, type Side } from "./rooms.ts"

/** The harbour, drawn once at twice the logical size, with the two boats laid over it on every frame. */
export function paint() {
  const still = document.createElement("canvas")
  still.width = 1840
  still.height = 760
  const c = still.getContext("2d")!
  c.scale(2, 2)
  const ink = "#143d56", cream = "#fffae0", red = "#fa593b"
  function path(color: string, d: string) {
    c.fillStyle = color
    c.fill(new Path2D(d))
  }
  function disk(x: number, y: number, radius: number, color: string) {
    c.fillStyle = color
    c.beginPath()
    c.arc(x, y, radius, 0, 2 * Math.PI)
    c.fill()
  }
  const sky = c.createLinearGradient(0, 0, 0, 156)
  sky.addColorStop(0, "#8ed5eb")
  sky.addColorStop(1, "#ffe2ad")
  c.fillStyle = sky
  c.fillRect(0, 0, 920, 160)
  disk(654, 84, 61, "#fff7c333")
  disk(654, 84, 46, "#fff4bd")
  for (const [x, y, scale] of [[40, 42, 1], [320, 63, .68], [690, 32, .62]] as const) {
    c.save()
    c.translate(x, y)
    c.scale(scale, scale)
    path("#fffbe8cb", "M0 16Q10 5 35 7Q43 -10 63 -6C82 -34 112 -19 116 0Q136 -4 148 11Q172 9 181 16Z")
    c.restore()
  }
  c.lineWidth = 2.5
  c.strokeStyle = ink
  c.lineCap = "round"
  for (const [x, y, size] of [[490, 43, 11], [517, 29, 8], [531, 53, 6], [215, 66, 6]] as const) {
    c.beginPath()
    c.moveTo(x - size, y)
    c.quadraticCurveTo(x - 3, y, x, y + size / 2)
    c.quadraticCurveTo(x + 2, y, x + size, y - 2)
    c.stroke()
  }
  path("#86b4b3", "M0 112L65 85L104 102L227 74L360 115L430 104L618 151L822 120L920 74V160H0Z")
  path("#4b9390", "M0 67L88 101L140 99L292 151L402 126L526 150L669 158L817 130L920 91V160H0Z")
  path("#216670", "M0 91L43 116L100 117L153 139L293 153V160H0Z")
  const sea = c.createLinearGradient(0, 152, 0, 380)
  sea.addColorStop(0, "#46bec0")
  sea.addColorStop(.5, "#198ca9")
  sea.addColorStop(1, "#135578")
  c.fillStyle = sea
  c.fillRect(0, 152, 920, 228)
  for (let i = 0; i < 360; i++) {
    const x = i * 1999 % 941 - 16, y = 157 + i * 217 % 222
    c.fillStyle = Math.abs(x - 650) < 50 ? "#fff0a170" : i % 2 ? "#8be9dc50" : "#114e6d30"
    c.fillRect(x, y, 6 + i * 113 % 33, i % 3 + 1)
  }
  path("#27645b", "M631 161L737 129L831 111L920 130V172H710Z")
  for (let i = 0; i < 24; i++) {
    const x = i < 9 ? i * 14 : 730 + (i - 9) * 14
    const y = i < 9 ? 117 + i * 3 : 140 - Math.sin(i / 3) * 9
    c.fillStyle = "#16504d"
    c.beginPath()
    c.moveTo(x - 12, y)
    c.lineTo(x, y - 20 - i * 39 % 31)
    c.lineTo(x + 10, y)
    c.fill()
  }
  path("#163d4c", "M618 161L678 145L718 148L798 127L863 151L920 142V176L806 164L710 170Z")
  c.save()
  c.translate(813, 39)
  path(cream, "M-22 97L-12 25H12L22 97Z")
  path(red, "M-15 44H15L17 61H-17ZM-20 80H20L22 97H-22Z")
  path(ink, "M-11 25V6H11V25ZM-19 24H19V30H-19ZM-17 7L0 -8L17 7Z")
  path("#ffdb77", "M-7 10H7V21H-7Z")
  path(ink, "M-5 97V84Q0 77 5 84V97Z")
  c.restore()
  c.strokeStyle = "#a3f0dc74"
  c.setLineDash([12, 16])
  c.stroke(new Path2D("M0 268H920"))
  c.setLineDash([])
  for (const y of [219, 336]) {
    c.fillStyle = "#155271"
    c.fillRect(862, y - 52, 3, 50)
    for (let j = 0; j < 12; j++) {
      c.fillStyle = (j + Math.floor(j / 4)) % 2 ? cream : ink
      c.fillRect(865 + j % 4 * 7, y - 52 + Math.floor(j / 4) * 7, 7, 7)
    }
    disk(863, y, 9, "#ffb629")
  }

  function boat(id: Side, x: number, y: number, speed: number, tick: number) {
    const color = id === "red" ? red : "#2e67cf"
    c.save()
    c.translate(x, y + Math.sin(tick / 6 + y) * 2)
    c.fillStyle = "#103c536b"
    c.beginPath()
    c.ellipse(-6, 9, 51, 6, 0, 0, Math.PI * 2)
    c.fill()
    if (speed) {
      for (let i = 0; i < 14; i++) {
        const d = (tick * 5 + i * 23) % (42 + speed * 5)
        disk(-30 - d, i * 7 % 9 + (i % 3 - 1) * d * .073 + 4, 1.5 + i % 4, "#d1fff6b0")
      }
    }
    path(ink, "M-53 -11L56 -14Q45 8 25 9H-37Z")
    path(cream, "M-54 -13L56 -16L50 -8L-51 -5Z")
    path(color, "M-48 -3L46 -6L41 -2L-45 1Z")
    path(ink, "M-4 -13V-105H0V-13Z")
    path(color, "M-2 -105L-36 -98L-2 -91Z")
    path(cream, "M2 -89Q18 -54 47 -24L2 -19Z")
    path("#fbdb9c", "M2 -89L12 -31L47 -24L2 -19Z")
    path(cream, "M-7 -90L-7 -20L-51 -19Q-21 -55 -7 -90Z")
    path(color, "M-7 -90L-7 -27L-49 -25Q-21 -55 -7 -90Z")
    path("#ffffffd9", "M-7 -57L-23 -49L-30 -39L-7 -49Z")
    c.restore()
  }
  const background = document.createElement("canvas")
  background.width = still.width
  background.height = still.height
  background.getContext("2d")!.drawImage(still, 0, 0)
  /** `sailed` is how far each boat is between the last two commits, so it glides at the display rate. */
  return (
    ctx: CanvasRenderingContext2D, model?: Model, tick = 0,
    sailed: (side: Side) => number = side => model?.[side].distance ?? 0
  ) => {
    ctx.drawImage(background, 0, 0, 920, 380)
    c.clearRect(0, 0, 920, 380)
    const position = (id: Side) => model ? 68 + 741 * Math.min(1, sailed(id) / finish) : id === "red" ? 315 : 557
    boat("red", position("red"), 216, model?.red.speed ?? 10, tick)
    boat("blue", position("blue"), 333, model?.blue.speed ?? 15, tick)
    ctx.drawImage(still, 0, 0, 920, 380)
  }
}
