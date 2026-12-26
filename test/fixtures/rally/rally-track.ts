/**
 * The views of Slipstream: the canvas the track is drawn on, the HTML around it, and the page that queues for a match.
 *
 * The canvas and the HTML are two views of one node, so the track places its own surface with `h.viewport`. Which
 * racer is yours comes from `h.seats`, which inside a session is this machine's own station.
 */
import { Effect } from "effect"
import type { Player } from "arcadekit"
import { Canvas, Browser } from "arcadekit/browser"
import { Arena, type Lane, Practice, Race, Rally } from "./rally.ts"

type Drawn = Pick<Lane, "distance" | "speed" | "boosts">
const idle: Drawn = { distance: 0, speed: 0, boosts: 0 }

/** Your racer and your rival's, out of the members the match holds. A practice match has no rival. */
const sides = (lanes: readonly Lane[], me: Player.Id | undefined) => ({
  you: lanes.find(lane => lane.player === me) ?? idle,
  rival: lanes.find(lane => lane.player !== me)
})

const Track = Canvas.node(Arena, { size: [800, 360] }, Effect.fnUntraced(function*(h, { map, lanes }) {
  const { you, rival } = sides(yield* lanes, h.seats[0]?.player)
  return h.paint("draw", ctx => {
    ctx.canvas.dataset["map"] = map
    ctx.canvas.dataset["tick"] = String(h.tick)
    draw(ctx, you, map === "circuit" ? rival ?? idle : undefined)
  })
}))

/** The track with the page furniture around it. */
const ArenaScreen = Browser.node(Arena, (h, { map, lanes }) => Effect.map(lanes, lanes =>
  h.div.class("hud").children(
    h.header(
      h.div(h.small("Rally  /  One shared track"), h.h1("Slipstream")),
      h.output(map === "circuit" ? "Match · Circuit" : "Solo · Training")
    ),
    h.viewport(Track, { label: "Slipstream. Tap or press Space to boost the mint racer." }),
    h.footer(
      h.p("Tap the track or press Space to boost the mint racer."),
      h.strong.attr("id", "score").children(sides(lanes, h.seats[0]?.player).you.boosts + " boosts")
    )
  )
))

const PracticeScreen = Browser.node(Practice, (h, { match }) => h.session(match, ArenaScreen))
const RaceScreen = Browser.node(Race, (h, { match }) => h.session(match, ArenaScreen))

export const WebRally = Browser.node(Rally, Effect.fnUntraced(function*(h, rally) {
  const race = yield* rally.race
  const live = race !== undefined && (yield* race.match.link).status === "live"
  return h.div(
    // One track is on screen at a time: the match once its link is live, and practice until then.
    h.div.class("arena").attr("data-lap", String(yield* rally.runs))
      .children(...h.nodes(live ? RaceScreen : PracticeScreen)),
    race !== undefined ? h.button.attr("id", "leave").on("click", rally.leave).children("Leave match")
      : (yield* rally.searching) ? h.button.attr("id", "cancel").on("click", rally.cancel).children("Cancel search")
      : h.button.attr("id", "play").on("click", rally.play).children("Find match")
  )
}))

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
