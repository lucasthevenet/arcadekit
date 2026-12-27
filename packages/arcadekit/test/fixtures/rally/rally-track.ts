/** The picture of Slipstream: the track, with your racer in front. */
import { Effect, Option } from "effect"
import { Node, type Player, type Session } from "arcadekit"
import { Canvas } from "arcadekit/browser"
import type { ArenaGame, Lane } from "./rally.ts"

type Drawn = Pick<Lane, "distance" | "speed" | "boosts">
const idle: Drawn = { distance: 0, speed: 0, boosts: 0 }

/** Your racer and your rival's, out of the members the match holds. A practice match has no rival. */
export const sides = (lanes: readonly Lane[], me: Player.Id | undefined) => ({
  you: lanes.find(lane => lane.player === me) ?? idle,
  rival: lanes.find(lane => lane.player !== me)
})

/** It draws the whole track by itself, so it asks the match and follows none of its nodes. */
export class Track extends Node.Service<Track>()("Track", {
  make: ({ match }: { readonly match: Session.MatchOf<typeof ArenaGame> }) => Canvas.paint(Effect.fnUntraced(function*(h) {
    const now = Option.getOrUndefined(yield* match.predicted(({ map, lanes }) =>
      Effect.all({ map: Effect.succeed(map), lanes, tick: Node.tick })))
    if (!now) return null
    const { you, rival } = sides(now.lanes, (yield* match.mine)[0]?.player.id)
    return h.paint("draw", ctx => {
      ctx.canvas.dataset["map"] = now.map
      ctx.canvas.dataset["tick"] = String(now.tick)
      draw(ctx, you, now.map === "circuit" ? rival ?? idle : undefined)
    })
  }))
}) {}

function draw(ctx: CanvasRenderingContext2D, you: Drawn, rival: Drawn | undefined) {
  const live = rival !== undefined
  const sky = ctx.createLinearGradient(0, 0, 0, 196)
  sky.addColorStop(0, live ? "#292358" : "#103957")
  sky.addColorStop(1, live ? "#ff9389" : "#80d5d1")
  ctx.fillStyle = sky
  ctx.fillRect(0, 0, 800, 210)
  ctx.fillStyle = "#ffdf9c"
  ctx.beginPath()
  ctx.arc(608, 102, 55, 0, 2 * Math.PI)
  ctx.fill()
  for (let i = 0; i < 2; i++) {
    ctx.fillStyle = i ? "#1c3153" : "#42557b"
    ctx.beginPath()
    ctx.moveTo(0, 195)
    const offset = you.distance * (i + 1) * 0.2
    for (let x = 0; x <= 800; x += 8) {
      const n = x + offset
      ctx.lineTo(x, 124 + i * 29 + 18 * Math.sin(n / 53) + 9 * Math.cos(n / 19))
    }
    ctx.lineTo(800, 195)
    ctx.fill()
  }
  ctx.fillStyle = "#111b31"
  ctx.fillRect(0, 192, 800, 168)
  for (const y of [195, 270, 345]) {
    ctx.fillStyle = "#556783"
    for (let i = -1; i <= 12; i++) ctx.fillRect(72 * i - you.distance % 72, y, y === 270 ? 28 : 68, 3)
  }
  function racer(x: number, y: number, speed: number, color: string) {
    ctx.save()
    ctx.translate(x, y)
    ctx.fillStyle = color
    for (let i = 0; i < 3; i++) {
      ctx.globalAlpha = 0.65 - i * 0.18
      ctx.fillRect(-48 - speed * (13 + i * 3), -7 + i * 6, 15 + speed * 13, 3)
    }
    ctx.globalAlpha = 1
    ctx.beginPath()
    ctx.roundRect(-39, -13, 88, 25, 10)
    ctx.roundRect(-18, -26, 43, 22, 10)
    ctx.fill()
    ctx.fillStyle = "#21374e"
    ctx.fillRect(-11, -22, 29, 9)
    ctx.fillStyle = "#ffefb1"
    ctx.fillRect(42, -6, 7, 6)
    for (const wheel of [-22, 29]) {
      ctx.fillStyle = "#080f23"
      ctx.beginPath()
      ctx.arc(wheel, 10, 12, 0, 2 * Math.PI)
      ctx.fill()
      ctx.fillStyle = "#d3e1f7"
      ctx.beginPath()
      ctx.arc(wheel, 10, 5, 0, 2 * Math.PI)
      ctx.fill()
    }
    ctx.restore()
  }
  const gap = rival ? 225 * Math.tanh((you.distance - rival.distance) / 280) : 0
  if (rival) racer(400 - gap, 231, rival.speed / 30, "#ff9085")
  racer(400 + gap, rival ? 305 : 231, you.speed / 30, "#80f8cb")
  ctx.fillStyle = "#fff"
  ctx.font = "bold 18px monospace"
  ctx.fillText(rival ? "RIVAL  /  " + Math.round(rival.distance) + " m" : "TRAINING TRACK", 26, 38)
  ctx.fillText("YOU    /  " + Math.round(you.distance) + " m", 26, 65)
}
