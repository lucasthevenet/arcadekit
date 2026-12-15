import { crossing, gates, height, radius, speed, type Pose, type State } from "./testing.ts"

type Pen = CanvasRenderingContext2D
const ink = "#173747", ivory = "#fff4d4"
function path(p: Pen, d: string, fill: string, stroke?: string) {
  const shape = new Path2D(d)
  p.fillStyle = fill
  p.fill(shape)
  if (stroke) { p.strokeStyle = stroke; p.stroke(shape) }
}
function oval(p: Pen, x: number, y: number, w: number, h: number, color: string, stroke?: string) {
  p.beginPath()
  p.ellipse(x, y, w, h, 0, 0, 2 * Math.PI)
  p.fillStyle = color
  p.fill()
  if (stroke) { p.strokeStyle = stroke; p.stroke() }
}

const span = 1320
function panorama(paint: (p: Pen) => void) {
  const canvas = document.createElement("canvas")
  canvas.width = span * 2
  canvas.height = height * 2
  const p = canvas.getContext("2d")!
  p.scale(2, 2)
  paint(p)
  return (p: Pen, offset: number) => {
    const x = -(offset % span)
    p.drawImage(canvas, x, 0, span, height)
    p.drawImage(canvas, x + span, 0, span, height)
  }
}

function peaks(p: Pen) {
  for (const [x, y, size] of [[0, 154, 0.95], [195, 115, 1.15], [370, 159, 1], [570, 116, 1.05],
    [820, 62, 1.35], [1040, 122, 1.1], [1185, 170, 1], [span, 154, 0.95]] as const) {
    p.save()
    p.translate(x, y)
    p.scale(size, size)
    path(p, "M-245 213L-158 112L-121 87L-91 49L-65 62L-37 31L-25 28L0 0L34 40L51 50L73 74L90 62L124 107L153 117L245 213V290H-245Z", "#8ab8bd")
    path(p, "M-217 207L-91 49L-59 101L-25 55L0 0L34 40L51 50L73 74L90 62L69 111L85 101L36 171L11 133L-34 184L-36 148L-97 218Z", "#598da0")
    path(p, "M-140 109L-91 49L-65 62L-37 31L-25 28L0 0L34 40L51 50L73 74L90 62L117 99L89 81L80 99L59 79L46 84L21 56L13 70L-2 42L-42 94L-36 69L-67 93L-85 70L-114 99L-109 87Z", "#fff1ce")
    path(p, "M0 0L34 40L51 50L73 74L90 62L80 99L59 79L46 84L21 56L13 70L-2 42L-15 55L-8 38L-26 48Z", "#c3e0de")
    path(p, "M-8 46L-24 97L-19 94L-61 148L-34 98Z M39 92L77 131L44 113L14 82Z", "#98c2c5")
    p.restore()
  }
  path(p, "M0 255L125 179L169 205L270 166L364 231L455 183L502 209L629 139L724 200L790 179L905 237L1030 165L1171 221L1220 182L1320 255V370H0Z", "#41798a")
  path(p, "M0 226L110 250L270 207L357 252L512 223L554 263L720 211L880 268L1010 217L1150 262L1250 205L1320 226V370H0Z", "#629794")
  p.fillStyle = "#86c1b4"
  p.fillRect(0, 269, span, 101)
  p.fillStyle = "#f7e3ab88"
  for (let i = 0; i < 160; i++) p.fillRect(i * 73 % span, 273 + (i * 17 % 64), i % 63, 1.5)
}

function forest(p: Pen) {
  let seed = 61
  const rand = () => (seed = seed * 16807 % 2147483647) / 2147483647
  const trees = ["#3f756d", "#275963", "#15404a"]
  for (let j = 0; j < 3; j++) {
    for (let x = 0; x < span; x += 2 + 4 * j) {
      const hill = Math.cos(x / span * Math.PI * 6 + j * 4)
      const y = 283 + j * 31 + hill * 29
      const color = rand() > 0.972 && j !== 2 ? "#d99245" : trees[j]!
      p.fillStyle = trees[j]!
      p.fillRect(x, y + 7, 3 + 4 * j, 140)
      p.save()
      p.translate(x, y + 10)
      const s = (0.2 + j * 0.28) * (0.4 + rand())
      p.scale(s, s)
      path(p, "M0 -48L-8 -29H-5L-13 -16H-8L-17 -1H-2V10H2V-1H17L8 -16H13L5 -29H8Z", color)
      p.restore()
    }
  }
}

function airplane(p: Pen, y: number, v: number, echo: boolean, tick: number) {
  const paint = echo ? "#5bc7f8" : "#ffc13a"
  const shade = echo ? "#1663ad" : "#f36c25"
  p.save()
  p.translate(0, y)
  p.rotate(v * 0.052)
  if (echo) p.scale(0.82, 0.82)
  p.lineWidth = 2
  p.lineJoin = "round"
  path(p, "M-27 -4L-43 -20L-34 -22L-18 -9 M-18 -8L-21 -24L-1 -24L10 -8Z", shade, ink)
  oval(p, -2, -10, 14, 10, "#a6e3eb", ink)
  path(p, "M-9 -16Q-18 -14 -16 -6H6L1 -18L-3 -18L-4 -10Z", "#326477")
  path(p, "M-39 -7 Q-2 -16 20 -11L30 -4L29 7C19 17 -12 11 -39 1Z", paint, ink)
  path(p, "M-32 -3L15 0L25 -4V6Q7 12 -13 6Z", shade)
  path(p, "M-40 -7L-29 -10L-30 3L-38 1Z", ivory, ink)
  path(p, "M-14 1L12 -1L-6 23L-30 23Z", paint, ink)
  path(p, "M-26 19H-4L-7 22H-28Z", shade)
  path(p, "M14 -11L24 -11L28 -6V7L23 11L14 11Z", ivory, ink)
  path(p, "M21 -10V10M26 -6V6", "#0000", shade)
  oval(p, 31, 0, 7, 25, "#fbfeff67")
  oval(p, 31, 0, 2, 9 + Math.abs(Math.sin(tick * 0.9)) * 17, ink)
  oval(p, 31, 0, 5, 5, shade, ink)
  p.restore()
}

export function course(canvas: HTMLCanvasElement) {
  const p = canvas.getContext("2d")!, mountains = panorama(peaks), trees = panorama(forest)
  const clouds = panorama(p => {
    for (const [x, y, s] of [[40, 102, 0.75], [178, 48, 1.17], [488, 77, 0.8], [818, 28, 0.51],
      [930, 108, 1.19], [1190, 55, 0.83]] as const) {
      p.save()
      p.translate(x, y)
      p.scale(s, s)
      path(p, "M0 0Q4 -9 21 -9Q29 -29 51 -21Q78 -67 108 -23Q135 -26 140 -10Q165 -11 172 0Z", "#fff7dc")
      path(p, "M-8 8H76L37 11H-8Z M93 9H197L152 13H93Z", "#fff7dcbd")
      p.restore()
    }
  })
  const sky = p.createLinearGradient(0, 0, 0, 263)
  sky.addColorStop(0, "#60baca")
  sky.addColorStop(0.78, "#ffe6ab")
  sky.addColorStop(1, "#ffca80")
  return (state: State, echo: Pose, alpha: number) => {
    const rect = canvas.getBoundingClientRect()
    if (!rect.width || !rect.height) return
    const width = height * rect.width / rect.height
    const scale = Math.min(2, devicePixelRatio)
    const w = Math.round(rect.width * scale), h = Math.round(rect.height * scale)
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h }
    p.setTransform(w / width, 0, 0, h / height, 0, 0)
    p.fillStyle = sky
    p.fillRect(0, 0, width, height)
    const tick = state.tick + alpha, x = Math.max(183, width * 0.26)
    oval(p, width * 0.67, 92, 76, 76, "#ffe4a863")
    oval(p, width * 0.67, 92, 57, 57, "#fff4cd")
    clouds(p, tick * 0.16)
    mountains(p, tick * 0.44)
    trees(p, tick * 1.45)
    for (const [i, y] of gates.entries()) {
      const distance = x + (crossing(i) - tick) * speed
      if (distance < -40 || distance > width + 40) continue
      p.save()
      p.translate(distance, y)
      p.rotate(0.08)
      oval(p, 0, 0, 15, radius + 3, "#00000000")
      p.strokeStyle = "#803821"
      p.lineWidth = 11
      p.stroke()
      p.strokeStyle = "#fb6131"
      p.lineWidth = 8
      p.stroke()
      p.setLineDash([13, 18])
      p.strokeStyle = ivory
      p.stroke()
      p.restore()
    }
    p.translate(x, 0)
    const behind = (echo.tick - tick) * speed
    if (state.tick !== echo.tick) {
      p.save()
      p.translate(behind, 0)
      airplane(p, echo.y, echo.velocity, true, tick)
      p.restore()
    }
    const { y, velocity } = state.model
    for (let i = 0; i < 9; i++) {
      const age = (tick + i * 4) % 36
      p.globalAlpha = (1 - age / 36) * 0.6
      oval(p, -37 - age * 4, y - velocity * 1.4 + Math.sin(i) * 3, 3 + age * 0.36, 2 + age * 0.24, ivory)
    }
    p.globalAlpha = 1
    airplane(p, y + velocity * alpha, velocity, false, tick)
  }
}
