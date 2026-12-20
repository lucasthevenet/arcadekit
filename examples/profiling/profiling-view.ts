import { Cause, Deferred, Effect, Schema, Stream } from "effect"
import { Subscription } from "effect/ui"
import { Html } from "effect/ui/html"
import { Browser, BrowserHost, Canvas } from "arcadekit/browser"
import { Inspector, Profiler } from "arcadekit/inspector"
import { Transport } from "arcadekit/transport"
import { Drop, marbles, pegDrop, pegs, scale, scores } from "./profiling.ts"

const panel = document.getElementById("ui")!
const colors = ["#7baaff", "#bd9bff", "#59eccb", "#ffc15b", "#59eccb", "#bd9bff", "#7baaff"]
const board = document.createElement("canvas")
board.width = 1120
board.height = 840
const ctx = board.getContext("2d")!
ctx.scale(2, 2)
const background = ctx.createLinearGradient(0, 0, 0, 420)
background.addColorStop(0, "#1e2e46")
background.addColorStop(1, "#0e1829")
ctx.fillStyle = background
ctx.fillRect(0, 0, 560, 420)
for (let x = 5; x < 560; x += 10) {
  for (let y = 5; y < 420; y += 10) {
    ctx.fillStyle = "#638bb535"
    ctx.fillRect(x, y, 1, 1)
  }
}
for (const { x, y } of pegs) {
  ctx.save()
  ctx.translate(x * scale, y * scale)
  for (const [radius, offset, fill] of [
    [8, 2, "#0b1324"], [6.5, 0, "#3c536f"], [5, 0, "#89a6c4"], [4.5, -1, "#d5e4f5"], [2, -2, "#fff"]
  ] as const) {
    ctx.fillStyle = fill
    ctx.beginPath()
    ctx.arc(0, offset, radius, 0, Math.PI * 2)
    ctx.fill()
  }
  ctx.restore()
}
ctx.textAlign = "center"
ctx.font = "bold 20px monospace"
scores.forEach((value, i) => {
  const x = i * 80, color = colors[i]!
  const fill = ctx.createLinearGradient(0, 360, 0, 420)
  fill.addColorStop(0, color + "00")
  fill.addColorStop(1, color + "46")
  ctx.fillStyle = fill
  ctx.fillRect(x + 2, 360, 76, 60)
  ctx.fillStyle = color
  ctx.fillRect(x + 5, 414, 70, 4)
  ctx.fillText(String(value), x + 40, 402)
  if (i) {
    ctx.fillStyle = "#64799b"
    ctx.fillRect(x - 2, 362, 4, 58)
  }
})

const play = Effect.gen(function*() {
  const scene = yield* pegDrop
  let aim = 280
  const rain = new Drop({ burst: true, x: 5.6 })
  const screen = Canvas.configure({ pixelRatio: 2 }).scene(scene).make({
    size: [560, 420], profiles: [{ name: "Controls", onPress: { Space: rain } }],
    view(h) {
      const nodes = [h.image("board", { image: board, x: 0, y: 0, width: 560, height: 420 })]
      const marker = new Path2D()
      marker.moveTo(aim - 8, 9)
      marker.lineTo(aim + 8, 9)
      marker.lineTo(aim, 18)
      marker.closePath()
      nodes.push(h.path("aim", { path: marker, fill: "#ffc15b" }))
      for (const { entity, pose } of h.world.rows(marbles)) {
        const x = pose.x * scale, y = pose.y * scale
        const key = "ball" + entity.index
        nodes.push(
          h.circle(key + "-halo", { x, y, radius: 14, fill: "#ffbc4726" }),
          h.circle(key, { x, y, radius: 8.5, fill: "#de7122" }),
          h.circle(key + "-gold", { x, y: y - 1, radius: 7.5, fill: "#ffc15b" }),
          h.circle(key + "-light", { x: x - 2, y: y - 3, radius: 3, fill: "#fff7c9" })
        )
      }
      return nodes
    }
  })
  // Loopback scoreboard. The inspector sees the real bytes in both directions.
  const traffic = Profiler.traffic()
  const [link, scoreboard] = yield* Transport.pair()
  const client = traffic.wrap(link)
  let total = 0
  yield* Effect.forkScoped(Effect.forever(Effect.gen(function*() {
    total += Number(yield* scoreboard.receive)
    yield* scoreboard.send(String(total))
  })))
  const updates = Stream.fromEffectRepeat(client.receive).pipe(Stream.catch(() => Stream.make("Offline")))
  const ready = yield* Deferred.make<void>()
  const pick = ({ canvas, send }: Browser.Surface<typeof scene.spec>) => Effect.gen(function*() {
    function move(event: PointerEvent) {
      const rect = canvas.getBoundingClientRect()
      aim = Math.max(20, Math.min(540, (event.clientX - rect.left) * 560 / rect.width))
    }
    canvas.onpointermove = move
    canvas.onpointerdown = event => {
      move(event)
      canvas.focus({ preventScroll: true })
      send(new Drop({ x: aim / scale, burst: false }))
    }
    yield* Effect.addFinalizer(() => Effect.sync(() => {
      canvas.onpointermove = canvas.onpointerdown = null
    }))
    canvas.focus({ preventScroll: true })
    yield* Deferred.succeed(ready, undefined)
  })
  const Score = Html.component({
    name: "Score", model: Schema.String, message: Schema.String
  }).make({
    init: () => "0",
    subscriptions: () => [Subscription.make("scoreboard", updates)],
    update: ($, score) => $.set(score),
    view: (h, score) => h.output.attr("id", "score").children(score.padStart(6, "0"))
  })
  const Controls = Browser.scene(scene).make({
    view: h => h.div(
      h.header(
        h.div(
          h.div.class("label").children(h.i(), " ARCADEKIT ", h.b("/"), " PROFILING"),
          h.h1("Peg ", h.em("Drop"))
        ),
        h.div.class("score").children(h.span("LIVE SCORE"), Score(h, {}))
      ),
      h.div.class("board").children(h.viewport(screen, {
        label: "Pegboard. Tap to drop a marble or press space for a burst.",
        onMount: pick
      })),
      h.section(
        h.div(
          h.strong("Tap the board to drop a marble."),
          h.p.attr("id", "hint").children("Aim for the gold slot. Press ", h.kbd("Space"), " for a burst.")
        ),
        h.button.attr("id", "burst").on("click", () => {
          panel.querySelector("canvas")?.focus({ preventScroll: true })
          return rain
        }).children(
          h.svg.attrs({ viewBox: "0 0 24 24", width: "22", height: "22", fill: "currentColor", "aria-hidden": "true" })
            .children(
              h.circle.attrs({ cx: "6", cy: "8", r: "4" }), h.circle.attrs({ cx: "17", cy: "6", r: "4" }),
              h.circle.attrs({ cx: "13", cy: "17", r: "4" })
            ), "Burst ×20"
        )
      )
    )
  })
  const game = yield* BrowserHost.mountEffect(Controls, {}, panel)
  yield* Effect.forkScoped(Stream.runForEach(game.events, ({ event }) =>
    event._tag === "Scored" ? client.send(String(event.points)) : Effect.void
  ))
  yield* Effect.raceFirst(Deferred.await(ready), game.awaitExit)
  yield* Inspector.mount(game, {
    open: innerWidth >= 940, tab: "profile", maxTicks: 240, profile: { network: traffic.read },
    collisions: { project: ({ x, y }) => ({ x: x * scale, y: y * scale }) }
  })
  yield* game.send(rain)
  yield* game.awaitExit
})

const run = Effect.runFork(Effect.scoped(play).pipe(Effect.catchCause(cause => Effect.sync(() => {
  if (Cause.hasInterruptsOnly(cause)) return
  console.error(cause)
  panel.textContent = "Game unavailable"
}))))
window.addEventListener("pagehide", () => run.interruptUnsafe(), { once: true })
