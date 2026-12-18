import { height, range, width, type Chart, type Contact, type Treasure } from "./replication.ts"

type Pen = CanvasRenderingContext2D
type Point = { x: number; y: number }
function disk(p: Pen, x: number, y: number, r: number, fill: string | CanvasGradient, outline?: string) {
  p.beginPath()
  p.arc(x, y, r, 0, 2 * Math.PI)
  p.fillStyle = fill
  p.fill()
  if (outline) { p.strokeStyle = outline; p.stroke() }
}
function shape(p: Pen, d: string, fill: string | CanvasGradient, stroke?: string) {
  const path = new Path2D(d)
  p.fillStyle = fill
  p.fill(path)
  if (stroke) { p.strokeStyle = stroke; p.stroke(path) }
}
function glow(p: Pen, x: number, y: number, r: number, color: string) {
  const g = p.createRadialGradient(x, y, 0, x, y, r)
  g.addColorStop(0, color)
  g.addColorStop(1, color.slice(0, 7) + "00")
  disk(p, x, y, r, g)
}

export function specimen(p: Pen, kind: Treasure) {
  p.save()
  p.lineWidth = 1.5
  p.lineJoin = "round"
  if (kind === "Starfish") {
    p.rotate(0.25)
    shape(p, "M0 -17Q4 -6 6 -5L17 -4L8 4L10 15L0 9L-10 15L-8 4L-17 -4L-5 -5Z", "#ff745e", "#ffd49b")
    for (let i = 0; i < 5; i++) {
      disk(p, 0, -6, 1.35, "#ffda93")
      disk(p, 0, -10, 0.8, "#ffda93")
      p.rotate(2 * Math.PI / 5)
    }
    disk(p, 0, 0, 3, "#ffba68")
  } else if (kind === "Scallop") {
    p.rotate(-0.25)
    shape(p, "M-6 10 Q-22 -6 -13 -8 Q-12 -14 -6 -12 Q0 -18 6 -12 Q13 -14 13 -8 Q22 -6 6 10L8 14H-8Z",
      "#ce9bfd", "#ffe1ed")
    shape(p, "M0 11L-12 -7M0 11L-6 -12M0 11L0 -14M0 11L6 -12M0 11L12 -7M-6 10H6", "#0000", "#ffe5ef")
  } else {
    const pearl = p.createRadialGradient(-3, -5, 0, 0, 0, 12)
    pearl.addColorStop(0, "#ffffff")
    pearl.addColorStop(0.6, "#b6fbff")
    pearl.addColorStop(1, "#6e9edd")
    disk(p, 0, 0, 12, pearl, "#dcfaff")
    disk(p, -4, -4, 3, "#ffffff")
  }
  p.restore()
}

// The painted reef is decorative. Cache it separately from moving network entities.
function seabed() {
  const canvas = document.createElement("canvas")
  canvas.width = width * 2
  canvas.height = height * 2
  const p = canvas.getContext("2d")!
  p.scale(2, 2)
  let n = 741
  const random = () => (n = n * 16807 % 2147483647) / 2147483647
  const sea = p.createLinearGradient(0, 0, 0, height)
  sea.addColorStop(0, "#157487")
  sea.addColorStop(0.45, "#0b4b62")
  sea.addColorStop(1, "#06283e")
  p.fillStyle = sea
  p.fillRect(0, 0, width, height)
  glow(p, 380, 35, 480, "#1bb6b869")
  for (let i = 0; i < 19; i++) {
    const x = random() * 1300, w = random() * 95
    const light = p.createLinearGradient(0, 0, 0, 410)
    light.addColorStop(0, "#bcfff619")
    light.addColorStop(1, "#bcfff600")
    shape(p, `M${x} 0h${w}l-235 420h${-w * 1.4}Z`, light)
  }
  for (let i = 0; i < 620; i++) disk(p, random() * width, random() * height, random() * 1.6, "#a0fbed34")
  for (let x = 0; x <= width; x += 60) {
    for (let y = 0; y <= height; y += 60) {
      p.strokeStyle = "#a7f5fa34"
      p.stroke(new Path2D(`M${x - 3} ${y}h6m-3 -3v6`))
    }
  }
  p.lineCap = "round"
  function fan(x: number, y: number, scale: number, color: string) {
    p.save()
    p.translate(x, y)
    p.scale(scale, scale)
    const branch = (depth: number) => {
      if (!depth) return
      p.strokeStyle = color
      p.lineWidth = 1 + depth * 1.15
      p.stroke(new Path2D("M0 1Q-1 -8 0 -15"))
      for (const turn of [-1, 1]) {
        p.save()
        p.translate(0, -15)
        p.rotate(turn * (0.2 + random() * 0.62))
        p.scale(0.91, 0.91)
        branch(depth - 1)
        p.restore()
      }
    }
    branch(5)
    p.restore()
  }
  function grass(x: number, y: number, size: number, color: string) {
    p.save()
    p.translate(x, y)
    for (let i = 0; i < 6; i++) {
      p.save()
      p.rotate((random() - 0.5) * 2.4)
      p.scale(size, (0.5 + random() * 0.75) * size)
      shape(p, "M0 0Q-24 -37 -2 -68Q13 -49 0 0", color)
      shape(p, "M0 0Q-7 -30 -2 -59Q-2 -25 0 0", "#adedde40")
      p.restore()
    }
    p.restore()
  }
  for (const [x, y, size] of [[-5, 300, 1.5], [956, 183, 1.6], [42, 485, 1.65], [245, 510, 1],
    [564, 538, 1.6], [900, 496, 1.65], [725, 488, 0.72], [378, 508, 0.76]] as const) {
    grass(x, y, size * 1.26, "#0b5460")
    for (let i = 0; i < 9; i++) {
      const dx = x + (random() - 0.5) * 110 * size
      disk(p, dx, y, size * (12 + random() * 32), i < 5 ? "#117076" : "#062c42")
    }
    fan(x - 18, y - 25, size, x === 245 || x === 900 || x === -5 ? "#e98272" : "#239c98")
    grass(x + 20, y - 3, size, "#178583")
    grass(x - 18, y + 12, size * 0.9, "#063347")
    for (let i = 0; i < 12; i++) disk(p, x + (random() - 0.5) * 60, y - 18 - random() * 20, 2 + random() * 4, "#f8ac68")
  }
  for (const x of [0, 960]) {
    p.save()
    p.translate(x, 0)
    p.scale(x ? -1 : 1, 1)
    for (let i = 0; i < 14; i++) {
      const dx = random() * 168
      disk(p, dx, -16, 23 + 44 * (1 - dx / 168), "#06475a")
      for (let j = 1; j < 8; j++) {
        disk(p, dx + Math.sin(j) * 4, (1 - dx / 168) * j * 14, 9 - j * 0.75, j % 2 ? "#12877c" : "#1a9c8c")
      }
    }
    p.restore()
  }
  return canvas
}

function submarine(p: Pen, sub: Extract<Contact, { _tag: "Sub" }>, mine: boolean, time: number) {
  const amber = sub.pilot === "amber", light = amber ? "#ffce59" : "#5de3eb", dark = amber ? "#db6b23" : "#167fac"
  const ink = "#092537"
  p.save()
  p.translate(sub.x, sub.y + Math.sin(time * 2.3) * 1.5)
  p.font = "bold 11px system-ui"
  p.textAlign = "center"
  p.fillStyle = mine ? "#fffbe3" : light
  p.fillText(mine ? "YOU" : sub.pilot.toUpperCase(), 0, -46)
  shape(p, "M-5 -41H5L0 -35Z", p.fillStyle)
  p.scale(sub.facing, 1)
  const beam = p.createLinearGradient(28, 0, 148, 0)
  beam.addColorStop(0, "#fff8ad73")
  beam.addColorStop(1, "#fffbd600")
  shape(p, "M26 -3L148 -50V50L26 4Z", beam)
  for (let i = 0; i < 7; i++) {
    const f = (i * 0.38 + time * 0.65) % 1
    p.globalAlpha = 1 - f
    disk(p, -46 - f * 50, Math.sin(i * 5) * 7 - f * f * 28, 2 + 2 * f, "#a1e7ff37", "#94f2fa")
  }
  p.globalAlpha = 1
  p.lineWidth = 2.5
  shape(p, "M-15 -14V-21H-8V-29H2V-23H-2V-16ZM-18 11L-23 23H-11L-3 12Z", dark, ink)
  shape(p, "M-23 -6L-38 -14V14L-23 6Z", light, ink)
  p.fillStyle = ink
  p.fillRect(-44, -2, 9, 4)
  p.beginPath()
  p.ellipse(-43, 0, 3.5, 4 + Math.abs(Math.sin(time * 10)) * 7, 0, 0, 2 * Math.PI)
  p.fillStyle = "#ffc476"
  p.fill()
  const body = p.createLinearGradient(0, -19, 0, 18)
  body.addColorStop(0, "#fff7c2")
  body.addColorStop(0.22, light)
  body.addColorStop(0.68, light)
  body.addColorStop(0.75, dark)
  body.addColorStop(1, dark)
  shape(p, "M-30 -4 Q-22 -20 6 -19C39 -19 40 19 6 19Q-22 20 -30 5Z", body, ink)
  disk(p, 9, -1, 12, "#ebf6ed", ink)
  disk(p, 9, -1, 9, "#12607c", ink)
  disk(p, 12, -4, 3.2, "#90fbf5")
  disk(p, 30, 2, 4, "#fffadd")
  glow(p, 31, 2, 21, "#ffff7fab")
  for (const x of [-20, -15, -10]) shape(p, `M${x} -3v6`, "#0000", ink)
  p.restore()
}

export function ocean(canvas: HTMLCanvasElement) {
  const p = canvas.getContext("2d")!, bed = seabed()
  let left = 0, span = width
  return {
    point(event: PointerEvent) {
      const rect = canvas.getBoundingClientRect()
      const unit = (v: number) => Math.max(0, Math.min(1, v))
      return { x: left + unit((event.clientX - rect.left) / rect.width) * span,
        y: unit((event.clientY - rect.top) / rect.height) * height }
    },
    draw(view: Chart, time: number, goal: Point | undefined) {
      const own = view.entities.find(e => e.id === view.player)?.value
      const rect = canvas.getBoundingClientRect()
      if (!rect.width || !rect.height) return
      span = Math.min(width, height * rect.width / rect.height)
      left = Math.max(0, Math.min(width - span, (own?.x ?? width / 2) - span / 2))
      const scale = Math.min(devicePixelRatio, 2)
      const w = Math.round(rect.width * scale), h = Math.round(rect.height * scale)
      if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h }
      p.setTransform(w / span, 0, 0, h / height, -left * w / span, 0)
      p.drawImage(bed, 0, 0, width, height)
      for (let i = 0; i < 24; i++) {
        p.save()
        const dir = i < 12 ? 1 : -1
        p.translate(480 + dir * (((200 + time * 21 + i % 12 * 19) % 1200) - 600),
          (i < 12 ? 95 : 380) + Math.cos(i * 42) * 28 + Math.sin(time * 2 + i) * 4)
        p.scale(dir * 0.8, 0.7 + Math.cos(i * 18) * 0.25)
        shape(p, "M9 0Q3 -7 -7 -1L-12 -5V5L-7 1Q3 7 9 0", "#061f364a")
        p.restore()
      }
      if (own) {
        p.save()
        p.translate(own.x, own.y)
        glow(p, 0, 0, range, "#28e7b73a")
        p.lineWidth = 1.5
        disk(p, 0, 0, range, "#40ffca0f", "#72ffe598")
        p.setLineDash([4, 7])
        disk(p, 0, 0, range - 7, "#0000", "#80ffea62")
        p.setLineDash([])
        const r = time * 62 % range
        p.globalAlpha = 1 - r / range
        disk(p, 0, 0, r, "#0000", "#85fbe077")
        p.restore()
        if (goal && Math.hypot(own.x - goal.x, own.y - goal.y) > 12) {
          p.setLineDash([4, 6])
          p.strokeStyle = "#f5fbe7a1"
          p.stroke(new Path2D(`M${own.x} ${own.y}L${goal.x} ${goal.y}`))
          p.setLineDash([])
          disk(p, goal.x, goal.y, 8, "#ffffff33", "#ffffff")
        }
      }
      for (const { value } of view.entities) {
        if (value._tag !== "Find") continue
        p.save()
        p.translate(value.x, value.y + 2 * Math.sin(time * 2 + value.x))
        if (value.kind === view.owner?.target) {
          glow(p, 0, 0, 42, "#ffdc659f")
          p.lineWidth = 2
          disk(p, 0, 0, 23 + 2 * Math.sin(time * 4), "#0a30465c", "#ffe583")
        } else {
          disk(p, 0, 0, 20, "#05233975", "#b5f5ff45")
          p.scale(0.85, 0.85)
        }
        specimen(p, value.kind)
        p.restore()
      }
      for (const { id, value } of view.entities) {
        if (value._tag === "Sub") submarine(p, value, id === view.player, time)
      }
    }
  }
}
