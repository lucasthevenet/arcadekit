import { Effect } from "effect"
import { type Game, type Scene, Input } from "arcadekit"
import { BrowserHost, Canvas } from "arcadekit/browser"
import { Arena, Boost, CancelSearch, Leave, Play, Rally, type RallySession } from "./rally.ts"

export function display(stage: "practice" | "search" | "join" | "race" | "ended") {
  const button = (name: string) => document.querySelector<HTMLButtonElement>("#" + name)!
  button("play").hidden = stage !== "practice"
  button("cancel").hidden = stage !== "search" && stage !== "join"
  button("leave").hidden = button("drop").hidden = stage !== "race"
  document.querySelector<HTMLSelectElement>("#scenario")!.disabled = stage !== "practice"
  document.body.dataset.stage = stage
}

// One device, with actions addressed to the instance that received input.
export function track(canvas: HTMLCanvasElement): Game.View<RallySession, Canvas.CanvasUnavailable> {
  const status = document.querySelector<HTMLElement>("#status")!
  const score = document.querySelector<HTMLElement>("#score")!
  const mode = document.querySelector<HTMLElement>("#mode")!
  const view = BrowserHost.view(canvas, {
    layout: {},
    onPress: { Space: new Boost() },
    triggers: [Input.press(Input.mouse(), new Boost()), Input.press(Input.touch(), new Boost())],
    mount: Effect.gen(function*() {
      const ctx = canvas.getContext("2d")
      if (!ctx) return yield* Effect.fail(new Canvas.CanvasUnavailable())
      canvas.focus()
      let previous: number | undefined
      let root: RallySession | undefined
      for (const [id, action] of [
        ["play", new Play({ playlist: "race" })], ["cancel", new CancelSearch()], ["leave", new Leave()]
      ] as const) {
        const button = document.querySelector<HTMLButtonElement>("#" + id)!
        yield* Effect.acquireRelease(
          Effect.sync(() => {
            button.onclick = () => {
              if (!root) return
              canvas.focus()
              if (id === "cancel") status.textContent = "Search canceled. Practice continues."
              if (id === "leave") status.textContent = "Back in practice. Your party is still here."
              Effect.runFork(Effect.ignore(root.send(Rally, action)))
            }
          }),
          () => Effect.sync(() => { button.onclick = null })
        )
      }
      return (live: RallySession, { commands }: BrowserHost.ViewFrame<{}, Boost>) => Effect.gen(function*() {
        root = live
        const { current, pending } = yield* live.read(s => s)
        if (current.name !== "Slipstream") return
        const { state, id } = current
        const online = !!current.hosted
        if (previous !== id) {
          previous = id
          canvas.dataset.instance = String(id)
          if (online) status.textContent = "Racing a second client on a local server."
        } else {
          const player = live.player(Arena, { instance: id })
          for (const action of commands) yield* Effect.ignore(player.send(action))
        }
        if (pending === undefined) display(online ? "race" : "practice")
        draw(ctx, state)
        mode.textContent = online ? "Match · Circuit" : "Solo · Training"
        score.textContent = state.model.boosts + " boosts"
        canvas.dataset.tick = String(state.tick)
        canvas.dataset.map = state.props.map
      })
    })
  })
  return view
}

function draw(ctx: CanvasRenderingContext2D, { model, props }: Scene.State<typeof Arena.spec>) {
  const live = props.map === "circuit"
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
    const offset = model.distance * (i + 1) * 0.2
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
    for (let i = -1; i <= 12; i++) ctx.fillRect(72 * i - model.distance % 72, y, y === 270 ? 28 : 68, 3)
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
  const gap = live ? 225 * Math.tanh((model.distance - model.rival) / 280) : 0
  if (live) racer(400 - gap, 231, model.rivalSpeed, "#ff9085")
  racer(400 + gap, live ? 305 : 231, model.speed, "#80f8cb")
  ctx.fillStyle = "#fff"
  ctx.font = "bold 18px monospace"
  ctx.fillText(live ? "RIVAL  /  " + Math.round(model.rival) + " m" : "TRAINING TRACK", 26, 38)
  ctx.fillText("YOU    /  " + Math.round(model.distance) + " m", 26, 65)
}
