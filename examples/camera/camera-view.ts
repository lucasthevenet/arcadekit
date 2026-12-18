import { Camera2D, Viewport } from "arcadekit/camera"
import { Canvas } from "arcadekit/browser"
import { map, setup, surface, travel } from "./camera.ts"

const canvas = document.querySelector("canvas")!
const ctx = canvas.getContext("2d")!
const overview = document.querySelector("output")!
const zoom = document.querySelector("input")!
const mode = document.querySelector<HTMLButtonElement>("#mode")!
const forest = document.createElement("canvas")
forest.width = 1920
forest.height = 960
const g = forest.getContext("2d")!
g.fillStyle = "#91c96a"
g.fillRect(0, 0, forest.width, forest.height)
function dot(c: CanvasRenderingContext2D, x: number, y: number, r: number, color: string) {
  c.fillStyle = color
  c.beginPath()
  c.arc(x, y, r, 0, 2 * Math.PI)
  c.fill()
}

let seed = 17
const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647
for (let i = 0; i < 1600; i++) {
  const x = rand() * 1920, y = rand() * 960
  dot(g, x, y, rand() * 16, "#82bf67")
  dot(g, x + 6, y, 2, "#ffed94")
}
const path = new Path2D("M-40 740 C300 740 520 240 900 380 S1280 620 1470 360 S1800 100 1970 360 M910 -40 Q1100 470 660 1000")
for (const [width, color] of [[90, "#c9d775"], [77, "#d7ac6e"], [68, "#ffe2a2"]] as const) {
  g.strokeStyle = color
  g.lineWidth = width
  g.stroke(path)
}
g.setLineDash([9, 12])
g.lineWidth = 4
g.strokeStyle = "#eabe83"
g.stroke(path)
g.setLineDash([])
g.lineWidth = 130
for (let i = 0; i < 800; i++) {
  const x = rand() * 1920, y = rand() * 960, r = 12 + rand() * 26
  if (g.isPointInStroke(path, x, y)) continue
  dot(g, x + 6, y + 9, r, "#34563948")
  dot(g, x, y, r, "#16624d")
  dot(g, x - 2, y - 6, r * .87, rand() < .4 ? "#46a353" : "#28895a")
  dot(g, x - r * .3, y - r * .58, r * .39, "#6dbd57")
}

let rovers = setup(true, 1)
let active = 0
let shake = 30
mode.onclick = () => {
  rovers = setup(rovers.length === 1, +zoom.value)
  active = 0
  mode.textContent = rovers.length === 1 ? "Split view" : "Solo view"
}
zoom.oninput = () => {
  for (const r of rovers) r.camera = Camera2D.make({ ...r.camera, zoom: +zoom.value })
}
document.querySelector<HTMLButtonElement>("#shake")!.onclick = () => { shake = 0 }
canvas.onpointerdown = event => {
  const p = Viewport.pointer(surface, canvas.getBoundingClientRect(), event)
  if (Viewport.contains(map.viewport, p)) rovers[active]!.goal = map.screenToWorld(p)
  else {
    const index = rovers.findIndex(r => Viewport.contains(r.camera.viewport, p))
    if (index < 0) return
    active = index
    rovers[index]!.goal = rovers[index]!.camera.screenToWorld(p)
  }
}
function paint() {
  ctx.fillStyle = "#142f2d"
  ctx.fillRect(0, 0, 960, 480)
  rovers.forEach((r, i) => {
    travel(r)
    if (active === i && shake < 30) r.camera = Camera2D.shake(r.camera, { amplitude: 14, elapsed: shake++, duration: 30 })
  })
  for (const { camera } of rovers) Canvas.withCamera(ctx, camera, () => {
    ctx.drawImage(forest, 0, 0)
    for (const { goal, color, at, heading } of rovers) {
      dot(ctx, goal.x, goal.y, 11, "#fff")
      dot(ctx, goal.x, goal.y, 8, color)
      ctx.save()
      ctx.translate(at.x, at.y)
      ctx.rotate(heading)
      ctx.fillStyle = "#123333"
      ctx.fillRect(-18, -18, 36, 36)
      ctx.fillStyle = color
      ctx.beginPath()
      ctx.roundRect(-23, -14, 46, 28, 9)
      ctx.fill()
      ctx.fillStyle = "#245252"
      ctx.fillRect(0, -11, 9, 22)
      for (const y of [-8, 8]) dot(ctx, 19, y, 3, "#fffbc9")
      ctx.restore()
    }
  })
  ctx.fillStyle = "#142f2d"
  ctx.fillRect(365, 345, 230, 120)
  Canvas.withCamera(ctx, map, () => { ctx.drawImage(forest, 0, 0) })
  for (const { camera, color, at } of rovers) {
    const p = map.worldToScreen(at)
    const a = map.worldToScreen(camera.visible.min), b = map.worldToScreen(camera.visible.max)
    ctx.strokeStyle = color
    ctx.lineWidth = 3
    ctx.strokeRect(a.x, a.y, b.x - a.x, b.y - a.y)
    dot(ctx, p.x, p.y, 7, "#142f2d")
    dot(ctx, p.x, p.y, 5, color)
  }
  const r = rovers[active]!
  overview.value = `${active ? "Blue" : "Red"} · ${Math.round(r.at.x)}, ${Math.round(r.at.y)}`
  requestAnimationFrame(paint)
}
paint()
