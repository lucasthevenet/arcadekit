import { flowers, height, width } from "./ai.ts"

// Paint the landscape and animation frames once. All measurements are in game units.
type Brush = CanvasRenderingContext2D
const turn = Math.PI * 2

export function paint(w: number, h: number, run: (c: Brush) => void) {
  const image = document.createElement("canvas")
  image.width = w * 2
  image.height = h * 2
  const c = image.getContext("2d")!
  c.scale(2, 2)
  c.lineCap = c.lineJoin = "round"
  run(c)
  return image
}

function oval(c: Brush, color: string, x: number, y: number, w: number, h = w, angle = 0) {
  c.beginPath()
  c.ellipse(x, y, w, h, angle, 0, turn)
  c.fillStyle = color
  c.fill()
}

function path(c: Brush, d: string, fill: string, stroke?: string, line = 2) {
  const shape = new Path2D(d)
  c.fillStyle = fill
  c.fill(shape)
  if (stroke) {
    c.strokeStyle = stroke
    c.lineWidth = line
    c.stroke(shape)
  }
}

function leaf(c: Brush, x: number, y: number, angle: number, scale: number, dark: string, light: string) {
  c.save()
  c.translate(x, y)
  c.rotate(angle)
  c.scale(scale, scale)
  path(c, "M0 0 Q-31 -26 0 -60 Q33 -20 0 0", dark)
  path(c, "M0 0 Q-31 -26 0 -60 Q-6 -29 0 0", light)
  c.restore()
}

function hive(c: Brush) {
  c.save()
  c.translate(151, 202)
  oval(c, "#47794555", 0, 169, 132, 17)
  for (const x of [-70, 55]) {
    c.fillStyle = "#75452e"
    c.fillRect(x, 90, 21, 74)
    c.fillStyle = "#af6b3c"
    c.fillRect(x, 102, 15, 60)
  }
  path(c, "M-111 77 L-96 67 H97 L112 78 V95 H-111 Z", "#72422b")
  path(c, "M-111 77 L-96 67 H97 L112 78 Z", "#ffc06a")
  path(c, "M-111 78 H112 V90 H-111 Z", "#c47b40")
  for (const x of [-65, 65]) oval(c, "#633d27", x, 84, 3)
  oval(c, "#603c204d", 0, 75, 96, 7)
  oval(c, "#ad6325", 0, -66, 17, 20)
  oval(c, "#ffc456", 0, -67, 15, 18)
  oval(c, "#9adbeb", 0, -68, 7, 10)
  for (let i = 0; i < 6; i++) {
    const y = -65 + 24 * i, w = [37, 60, 75, 84, 89, 91][i]!
    c.beginPath()
    c.roundRect(-w, y - 3, 2 * w, 37, 19)
    c.fillStyle = "#aa511f"
    c.fill()
    c.beginPath()
    c.roundRect(-w + 1, y - 4, 2 * w - 3, 33, 17)
    c.fillStyle = "#ec8d24"
    c.fill()
    c.beginPath()
    c.roundRect(-w + 3, y - 4, 2 * w - 18, 28, 14)
    c.fillStyle = "#ffbc39"
    c.fill()
    c.beginPath()
    c.roundRect(-w + 11, y, w * 1.1, 6, 3)
    c.fillStyle = "#ffdc67"
    c.fill()
    for (let x = -w + 14; x < w - 5; x += 17) oval(c, "#e7862459", x, y + 15, 1.6, 4, 0.4)
  }
  path(c, "M-29 77 V44 A29 29 0 1 1 29 44 V77", "#8b441e", "#ffd05a", 5)
  path(c, "M-23 77 V47 A23 23 0 1 1 23 47 V77", "#422731")
  for (let i = 0; i < 11; i++) leaf(c, i * 10 - 110, 177, (i - 5) * 0.25, 0.6 + i % 3 * 0.22, "#25865d", "#61bc61")
  c.restore()
}

const petals = [
  ["#b63551", "#ff6761", "#ff9b81"],
  ["#7742b4", "#aa74ed", "#d9a6ff"],
  ["#cf6623", "#ffad31", "#ffda66"]
] as const

function flower(c: Brush, index: number) {
  const { x, y } = flowers[index]!
  const [shade, mid, highlight] = petals[index]!
  c.save()
  c.translate(x, y)
  const h = 422 - y
  const stem = "M0 0 Q-20 " + h * 0.55 + " 0 " + h
  path(c, stem, "transparent", "#196641", 15)
  path(c, stem, "transparent", "#50a948", 8)
  for (const sign of [-1, 1]) {
    leaf(c, -9, h * 0.75 + sign * 19, sign * 1.02, 1.6, "#117953", "#60bf56")
    leaf(c, -4, h * 0.95 + sign * 5, sign * 1.34, 1.15, "#1a8750", "#8bce56")
  }
  for (let i = 0; i < 10; i++) {
    c.rotate(turn / 10)
    oval(c, shade, 0, -40, 19, 30)
    oval(c, mid, 0, -43, 17, 29)
    oval(c, highlight, -5, -52, 8, 14, 0.25)
    oval(c, shade, 1, -31, 2.6, 9, -0.12)
  }
  oval(c, "#8f4932", 0, 2, 32)
  oval(c, "#ff9e20", 0, 0, 30)
  oval(c, "#ffcf39", -1, -3, 28, 25)
  oval(c, "#ffe479", -5, -10, 19, 14)
  for (let i = 0; i < 22; i++) {
    const r = Math.sqrt(i) * 5, a = i * 2.4
    oval(c, i % 3 ? "#ed8924" : "#fff6a1", Math.cos(a) * r, Math.sin(a) * r - 2, 2.5)
  }
  c.restore()
}

export function meadow(c: Brush, wet: boolean) {
  let seed = 82
  const random = () => (seed = Math.imul(seed, 16807) >>> 0) / 0x1_0000_0000
  const sky = c.createLinearGradient(0, 0, 0, 300)
  sky.addColorStop(0, wet ? "#5b819f" : "#82d7f5")
  sky.addColorStop(1, wet ? "#b3d7df" : "#fffdce")
  c.fillStyle = sky
  c.fillRect(0, 0, width, height)
  if (!wet) {
    for (let i = 0; i < 12; i++) {
      const a = turn * i / 12
      oval(c, "#fff9bd", 318 + 52 * Math.cos(a), 80 + 52 * Math.sin(a), 8, 3, a)
    }
    oval(c, "#fff8b9", 318, 80, 41)
    oval(c, "#ffda62", 318, 80, 35)
  }
  for (const [x, y, s] of [[37, 74, 1], [489, 88, 0.65], [789, 98, 1.2], [1008, 73, 0.84]] as const) {
    c.save()
    c.translate(x, y)
    c.scale(s, s)
    path(c, "M-99 16 Q-110 -14 -71 -10 Q-54 -46 -23 -29 C-7 -82 53 -65 53 -16 Q81 -22 88 3 Q106 -2 112 16 Z",
      wet ? "#466484" : "#fffdf0")
    c.restore()
  }
  path(c, "M0 227 Q140 112 325 224 T610 211 T1040 163 V456 H0 Z", "#86cabb")
  path(c, "M0 158 Q224 326 412 233 T800 216 T1040 220 V456 H0 Z", "#5db395")
  path(c, "M0 240 Q224 211 550 312 Q860 224 1040 246 V456 H0 Z", "#98d55a")
  for (let i = 0; i < 50; i++) {
    const x = random() * width, y = 314 + 30 * Math.sin(x / 143), r = random() * 52 + 12
    oval(c, "#57b269", x, y, r)
    oval(c, "#79c65f", x - 3, y - 4, r * 0.86)
  }
  path(c, "M0 279 Q298 353 609 303 Q871 274 1040 316 V456 H0 Z", "#b1df60")
  path(c, "M0 341 Q318 297 659 360 Q808 389 1040 319 V456 H0 Z", "#73be51")
  for (let i = 0; i < 420; i++) {
    const x = random() * width, y = 312 + random() * 153
    oval(c, i % 3 ? "#2e8e5159" : "#e4f16c", x, y, 4, 1.8, -0.15)
    if (i % 5 === 0) {
      for (let j = 0; j < 5; j++) oval(c, i % 2 ? "#fffde3" : "#ffdd49", x + 4 * Math.cos(j * 1.26), y + 4 * Math.sin(j * 1.26), 2.7)
      oval(c, "#f79731", x, y, 3)
    }
  }
  hive(c)
  for (const i of [0, 1, 2]) flower(c, i)
  for (let i = 0; i < 180; i++) {
    const scale = 0.4 + random() * 1.35
    leaf(c, random() * width, height + 22, random() * 2 - 1, scale, "#167558", "#319953")
  }
  for (let i = 0; i < 85; i++) leaf(c, random() * width, height + 24, random() * 2 - 1, 1, "#155c4b", "#24825a")
  if (wet) {
    c.fillStyle = "#17376252"
    c.fillRect(0, 0, width, height)
  }
}

export function bee(c: Brush, left: boolean, flap: number, loaded: boolean) {
  c.translate(62, 62)
  if (left) c.scale(-1, 1)
  const ink = "#422738"
  path(c, "M-34 -2 L-51 0 L-33 9 Z", ink)
  path(c, "M-6 15 L-12 26 M6 13 L11 24", "transparent", ink, 5)
  for (const a of [-0.68, 0.23]) {
    c.save()
    c.translate(-8, -13)
    c.rotate(a - flap * 0.56)
    oval(c, "#397386", 0, -16, 14, 24)
    oval(c, "#cef6ff", 0, -16, 11, 21)
    oval(c, "#ffffff", -3, -19, 5, 12, 0.2)
    c.restore()
  }
  oval(c, ink, -7, 2, 35, 25)
  oval(c, "#ffa918", -7, 2, 32, 22)
  oval(c, "#ffda38", -6, -2, 31, 18)
  path(c, "M-25 -17 Q-38 0 -24 22 L-15 24 Q-28 0 -15 -20 Z M-4 -21 Q-13 1 -3 24 L8 22 Q-2 0 7 -19 Z", ink)
  path(c, "M17 -17 Q10 -34 1 -34 M27 -17 Q29 -34 41 -32", "transparent", ink, 3)
  oval(c, ink, 1, -34, 4)
  oval(c, ink, 41, -32, 4)
  oval(c, ink, 23, 0, 24)
  oval(c, "#ffcc39", 23, 0, 21)
  oval(c, "#ffe35d", 23, -3, 20, 17)
  for (const x of [18, 36]) {
    oval(c, ink, x, -2, 3.6, 5.5)
    oval(c, "#fff", x + 1, -4, 1.35)
    oval(c, "#ff8d54", x === 18 ? 12 : 40, 6, 4.5, 3)
  }
  path(c, "M23 5 Q27 12 32 5", "transparent", ink, 2.4)
  if (loaded) {
    oval(c, ink, -19, 22, 13)
    oval(c, "#ff9221", -19, 22, 10)
    oval(c, "#fff07c", -22, 19, 5)
  }
}
