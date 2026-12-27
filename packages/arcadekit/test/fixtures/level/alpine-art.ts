import type { Context } from "effect"
import type { Depot, Letter } from "./level.ts"

export const width = 1040, height = 416
/** What the painter draws of the route. */
interface Picture {
  /** Where the train is shown. */
  readonly x: number
  readonly direction: number
  readonly left: boolean
  readonly depots: readonly Context.Service.Shape<typeof Depot>[]
  readonly letters: readonly Context.Service.Shape<typeof Letter>[]
}
type Brush = CanvasRenderingContext2D
const ink = "#203646", steel = "#39546a", brass = "#ffbf48", red = "#d94031"
const tau = 2 * Math.PI

function box(c: Brush, color: string, x: number, y: number, w: number, h: number, r = 0) {
  c.fillStyle = color
  c.beginPath()
  c.roundRect(x, y, w, h, r)
  c.fill()
}
function dot(c: Brush, color: string, x: number, y: number, r: number) {
  c.fillStyle = color
  c.beginPath()
  c.arc(x, y, r, 0, tau)
  c.fill()
}
function shape(c: Brush, color: string, d: string) {
  c.fillStyle = color
  c.fill(new Path2D(d))
}
function peak(c: Brush, x: number, y: number, scale: number) {
  c.save()
  c.translate(x, y)
  c.scale(scale, scale)
  shape(c, "#809ec1", "M-260 247 -62 57 -49 52 0 0 52 45 91 108 116 123 248 247Z")
  shape(c, "#607eab", "M0 0 52 45 91 108 116 123 248 247 60 247 3 125 29 142 -9 62Z")
  shape(c, "#fff9e9", "M-147 139 -62 57 -49 52 0 0 52 45 91 108 47 76 49 98 5 58 -21 114 -25 73 -68 119 -61 92Z")
  shape(c, "#d2e3f5", "M0 0 52 45 91 108 47 76 49 98 5 58 -21 114 -9 63 15 33Z")
  c.restore()
}
function pine(c: Brush, x: number, y: number, scale: number, color: string, light: string) {
  c.save()
  c.translate(x, y)
  c.scale(scale, scale)
  box(c, color, -3, -36, 6, 36)
  shape(c, color, "M-29 -13 -12 -41 -23 -41 -10 -62 -17 -62 0 -99 17 -62 10 -62 23 -41 12 -41 29 -13Z")
  shape(c, light, "M-29 -13 -12 -41 -23 -41 -10 -62 -17 -62 0 -99 0 -13Z")
  c.restore()
}

// Distant peaks stay fixed. A second, repeating ridge scrolls behind the track.
function backdrop(c: Brush) {
  const sky = c.createLinearGradient(0, 0, 0, 285)
  sky.addColorStop(0, "#78c8e1")
  sky.addColorStop(0.7, "#ffe4b3")
  sky.addColorStop(1, "#ffd88e")
  c.fillStyle = sky
  c.fillRect(0, 0, width, height)
  dot(c, "#fff7b952", 275, 94, 85)
  dot(c, "#fff5c0", 275, 94, 65)
  for (const [x, y, s] of [[77, 59, 0.94], [443, 82, 0.62], [973, 53, 1], [686, 46, 0.42]] as const) {
    c.save()
    c.translate(x, y)
    c.scale(s, s)
    shape(c, "#fff9eb", "M-109 10 Q-99 -3 -62 -4 Q-39 -35 -16 -25 Q31 -66 62 -9 Q99 -8 110 10Z")
    c.restore()
  }
  for (const [x, y, s] of [[61, 95, 0.9], [364, 116, 0.7], [861, 84, 0.97], [591, 40, 1.08], [1090, 114, 0.7]] as const) {
    peak(c, x, y, s)
  }
  shape(c, "#508d9e", "M0 155 Q162 159 311 215 Q554 116 711 180 T1040 148 V416 H0Z")
  shape(c, "#2e7781", "M0 190 Q150 148 345 235 T762 202 Q923 154 1040 200 V416 H0Z")
  box(c, "#54abb4", 0, 350, width, 66)
  for (let i = 0; i < 85; i++) box(c, "#a0e7d7", i * 119 % width, 361 + (i * 109) % 54, i % 3 * 8 + 6, 2, 1)
}

function ridge(c: Brush) {
  for (let layer = 0; layer < 2; layer++) {
    const top = layer ? 263 : 222
    const color = layer ? "#175b55" : "#267373"
    for (let i = -3; i <= 67; i++) {
      const h = Math.sin(i * Math.PI / 16) * 17
      const s = 0.35 + (i * 43 & 63) / 100
      box(c, color, i * 16, top + h, 17, 336 - top)
      pine(c, i * 16, top + h + 7, s, color, layer ? "#277563" : "#358577")
    }
  }
  box(c, "#326b55", 0, 268, 1024, 74)
  box(c, "#75a758", 0, 268, 1024, 22)
  box(c, "#b6ca61", 0, 269, 1024, 7)
}

function bridge(c: Brush, x: number) {
  c.save()
  c.translate(x, 294)
  shape(c, "#634e51", "M0 0 H160 V180 H132 V98 A52 52 0 0 0 28 98 V180 H0Z")
  shape(c, "#b57b5d", "M0 16 H160 V180 H141 V92 A61 61 0 0 0 19 92 V180 H0Z")
  for (let i = 0; i < 13; i++) {
    c.save()
    c.translate(80, 92)
    c.rotate((i + 0.5) * Math.PI / 13)
    box(c, i % 2 ? "#dcaa79" : "#f4c68f", -71, -7, 11, 14, 1)
    c.restore()
  }
  for (let i = 0; i < 5; i++) box(c, "#976258", i * 37, 25 + i % 2 * 10, 17, 6, 1)
  for (let i = 0; i < 8; i++) box(c, "#573f3c", i * 20, 4, 12, 7)
  box(c, "#f0bb7d", 0, 12, 160, 7)
  box(c, "#715354", 0, 19, 160, 4)
  box(c, "#243543", 0, -1, 160, 6)
  box(c, "#f6d8a7", 0, -4, 160, 3)
  c.restore()
}

function depot(c: Brush, name: string, roof: "red" | "green" | "blue") {
  const color = { red: "#bc453c", green: "#29826d", blue: "#3b76a4" }[roof]
  box(c, "#92533d", -89, -82, 178, 83)
  box(c, "#ffdc9d", -85, -80, 170, 76)
  for (let x = -78; x <= 80; x += 10) box(c, "#f7c489", x, -71, 2, 67)
  box(c, "#744236", -22, -52, 44, 49, 3)
  box(c, "#5a8492", -17, -48, 34, 28)
  for (const x of [-75, 36]) {
    box(c, "#794835", x, -56, 39, 43, 2)
    box(c, "#fff3b5", x + 4, -52, 31, 35)
    box(c, "#c5814a", x + 18, -52, 3, 35)
    box(c, "#c5814a", x + 4, -36, 31, 3)
  }
  box(c, "#ad5941", 52, -132, 19, 37)
  box(c, "#793d38", 48, -135, 27, 8)
  shape(c, color, "M-103 -81 -77 -118 H77 L103 -81Z")
  box(c, "#753e3a", -103, -83, 206, 10, 2)
  box(c, "#ffefc0", -68, -102, 136, 36, 5)
  box(c, "#31463f", -65, -99, 130, 30, 3)
  c.textAlign = "center"
  c.font = "bold 18px system-ui"
  c.fillStyle = "#fff8dd"
  c.fillText(name, 0, -78, 118)
  box(c, "#ecc393", -118, -3, 236, 9)
  box(c, "#745451", -118, 6, 236, 10)
}

function envelope(c: Brush, time: number) {
  dot(c, "#ffdc576c", 0, 0, 39 + Math.sin(time / 11) * 4)
  dot(c, "#ffc742", 0, 0, 32)
  box(c, "#9a4628", -26, -17, 52, 37, 4)
  box(c, "#fffcdf", -24, -15, 48, 32, 3)
  shape(c, "#ec8053", "M-24 -13 0 2 24 -13 24 -8 0 9 -24 -8Z")
  dot(c, "#c33924", 0, 5, 5)
  shape(c, "#fffac3", "M22 -42 25 -34 33 -31 25 -28 22 -20 19 -28 11 -31 19 -34Z")
}

function train(c: Brush, phase: number) {
  // The origin is at rail height, under the locomotive.
  box(c, ink, -174, -29, 202, 8)
  box(c, ink, -196, -77, 117, 59, 6)
  box(c, "#eda333", -192, -72, 109, 48)
  for (let x = -185; x < -84; x += 10) box(c, "#cc732b", x, -71, 2, 44)
  box(c, "#ffdb75", -192, -66, 109, 5)
  box(c, ink, -201, -85, 126, 13, 7)
  box(c, steel, -196, -85, 115, 6, 4)
  box(c, "#fff6d7", -158, -62, 42, 28, 3)
  shape(c, red, "M-158 -61 -137 -47 -116 -61 -116 -56 -137 -42 -158 -56Z")
  box(c, ink, -64, -92, 61, 68, 4)
  box(c, red, -60, -90, 54, 60)
  box(c, ink, -71, -104, 73, 14, 6)
  box(c, steel, -68, -104, 67, 6, 4)
  box(c, "#852f28", -52, -83, 37, 41, 5)
  box(c, "#96e3e6", -48, -80, 29, 34, 3)
  shape(c, "#e6fcf6", "M-47 -78 H-34 L-48 -58Z")
  box(c, ink, 29, -96, 22, 43, 4)
  box(c, ink, 23, -101, 34, 11, 3)
  box(c, brass, 25, -95, 30, 5)
  box(c, brass, 4, -85, 15, 20, 7)
  box(c, "#89312b", -9, -73, 68, 46, 10)
  box(c, red, -9, -73, 64, 34, 9)
  box(c, "#ff8160", -5, -67, 54, 6, 3)
  for (const x of [-3, 24, 47]) box(c, ink, x, -74, 6, 46, 2)
  box(c, ink, 53, -71, 12, 40, 5)
  dot(c, ink, 64, -58, 10)
  dot(c, "#fff0a3", 65, -58, 7)
  shape(c, red, "M50 -23 H67 L82 -4 H47Z")
  box(c, ink, -69, -34, 138, 14, 4)
  box(c, brass, -68, -34, 135, 5, 2)
  for (const x of [-170, -106, -38, 0, 38]) {
    const r = x < -70 ? 13 : 18
    dot(c, ink, x, -r, r)
    dot(c, "#8da6af", x, -r, r - 4)
    dot(c, ink, x, -r, r - 7)
    dot(c, brass, x, -r, 4)
  }
  box(c, "#ffcf81", -42 + Math.cos(phase) * 7, -21 + Math.sin(phase) * 7, 84, 6, 3)
}

function cache(w: number, h: number, draw: (c: Brush) => void) {
  const image = document.createElement("canvas")
  image.width = 2 * w
  image.height = 2 * h
  const c = image.getContext("2d")!
  c.scale(2, 2)
  draw(c)
  return image
}

export function painter() {
  const back = cache(width, height, backdrop), woods = cache(1024, 350, ridge)
  return (c: Brush, { x: center, direction, left: west, depots, letters }: Picture, tick: number, zoom: number) => {
    const focus = 335
    c.drawImage(back, 0, 0, width, height)
    for (let x = -Math.round(center * 0.64 % 2048) / 2; x < width; x += 1024) c.drawImage(woods, x, 0, 1024, 350)
    c.save()
    c.translate(focus, 294)
    c.scale(zoom, zoom)
    c.translate(-center, -294)
    const left = Math.floor((center - focus / zoom) / 160) * 160
    for (let x = left; x < center + width / zoom; x += 160) bridge(c, x)
    for (const station of depots) {
      c.save()
      c.translate(station.at.x, station.at.y)
      depot(c, station.name, station.roof)
      c.restore()
    }
    for (const mail of letters) {
      c.save()
      c.translate(mail.at.x, mail.at.y + Math.sin(tick / 11) * 6)
      envelope(c, tick)
      c.restore()
    }
    c.translate(center, 290)
    c.scale(west ? -1 : 1, 1)
    for (let i = 0; i < 7; i++) {
      const t = (tick / 70 + i / 7) % 1
      c.globalAlpha = (1 - t) * 0.91
      dot(c, "#fffdf0", 38 - t * (direction ? 128 : 45) + Math.sin(t * 10) * 5, -112 - t * 102, 8 + 18 * t)
    }
    c.globalAlpha = 1
    train(c, center / 18)
    c.restore()
  }
}
