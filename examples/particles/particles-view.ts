import { Viewport } from "arcadekit/camera"
import type { Particles } from "arcadekit/particles"
import { Vec2 } from "arcadekit/math"
import { bloom } from "./particles.ts"

const canvas = document.querySelector("canvas")!
const ctx = canvas.getContext("2d")!
const area = Viewport.make(canvas.width, canvas.height)
const { sparks, trail } = bloom()
const row = {} as Particles.Quad
const output = document.querySelector("output")!
const pause = document.querySelector<HTMLButtonElement>("#pause")!
const stars = Array.from({ length: 230 }, (_, i) => [
  i * 1837.7 % 860, i ** 2 * 3.789 % 430, .35 + i % 4 * .22
] as const)
const sky = ctx.createRadialGradient(465, 185, 5, 430, 200, 480)
sky.addColorStop(0, "#2d1c57")
sky.addColorStop(1, "#060d23")
const colors = new Map<number, string>()
let at: Vec2.Vec2 | undefined, paused = false, tick = 0, last = 0
function paint() {
  ctx.fillStyle = sky
  ctx.fillRect(0, 0, 860, 430)
  ctx.fillStyle = "#c8e8ff"
  for (const [x, y, r] of stars) ctx.fillRect(x, y, r, r)
  ctx.save()
  ctx.globalCompositeOperation = "lighter"
  ctx.fillStyle = "#6fd9ff"
  trail.forEach((x, y, strength) => {
    ctx.beginPath()
    ctx.arc(x, y, strength * 8, 0, 2 * Math.PI)
    ctx.globalAlpha = strength
    ctx.fill()
  })
  for (let i = 0; i < sparks.count; i++) {
    sparks.write(row, i)
    if (!colors.has(row.tint)) colors.set(row.tint, "#" + row.tint.toString(16).padStart(6, "0"))
    ctx.fillStyle = colors.get(row.tint)!
    ctx.save()
    ctx.translate(row.x + row.width / 2, row.y + row.height / 2)
    ctx.rotate(row.rotation)
    ctx.globalAlpha = row.alpha * .065
    ctx.beginPath()
    ctx.arc(0, 0, row.width * 2, 0, Math.PI * 2)
    ctx.fill()
    ctx.globalAlpha = row.alpha
    ctx.fillRect(-row.width, -1, row.width * 2, 2)
    ctx.restore()
  }
  ctx.restore()
  output.value = `${sparks.count} sparks · ${sparks.dropped} dropped`
}
function step() {
  const point = at ?? Vec2.make(430 + 273 * Math.sin(tick * .024), 179 + 108 * Math.sin(tick * .048))
  sparks.step(point)
  trail.step(point)
  if (!at && tick % 70 === 0) sparks.burst(point, 330)
  tick++
}
function frame(now: number) {
  last = Math.max(now - 80, last)
  if (!paused) {
    while (now - last >= 1000 / 60) { step(); last += 1000 / 60 }
    paint()
  }
  requestAnimationFrame(frame)
}
const pointer = (e: PointerEvent) => Viewport.pointer(area, canvas.getBoundingClientRect(), e)
canvas.onpointerdown = e => {
  canvas.setPointerCapture(e.pointerId)
  at = pointer(e)
  trail.reset()
  sparks.burst(at, 250)
  paint()
}
canvas.onpointermove = e => { if (canvas.hasPointerCapture(e.pointerId)) at = pointer(e) }
canvas.onlostpointercapture = () => { at = undefined }
document.querySelector<HTMLButtonElement>("#burst")!.onclick = () => { sparks.burst(Viewport.center(area), 500); paint() }
document.querySelector<HTMLButtonElement>("#clear")!.onclick = () => { sparks.reset(); trail.reset(); tick = 1; paint() }
pause.onclick = () => {
  paused = !paused
  last = performance.now()
  pause.textContent = paused ? "Resume" : "Pause"
}
for (let i = 0; i < 38; i++) step()
paint()
if (matchMedia("(prefers-reduced-motion: reduce)").matches) pause.click()
requestAnimationFrame(frame)
