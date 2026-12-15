import { Effect } from "effect"
import { BrowserHost, Canvas, Renderer } from "arcadekit/browser"
import { Cancel, Cast, islands, Reset, Skybloom, Spells, validTarget, type Island, type Model } from "./abilities.ts"
import { garden, height, width } from "./skybloom-art.ts"

type Spell = typeof Spells.id.Type
type Frame = Renderer.Frame<typeof Skybloom.spec>
const names = ["left", "middle", "right"]
const spells = ["Rain", "Sunbeam", "Bloom"] as const
const hz = Skybloom.spec.clock.hz

export const play = Effect.scoped(Effect.gen(function*() {
  const el = (id: string) => document.getElementById(id)!
  const button = (id: string) => el(id) as HTMLButtonElement
  const text = (id: string, value: string) => {
    if (el(id).textContent !== value) el(id).textContent = value
  }
  const canvas = document.querySelector("canvas")!
  const reduced = matchMedia("(prefers-reduced-motion: reduce)")
  const paint = garden()
  let selected: Island = 0
  let previous: Model | undefined
  const request = (id: Spell): typeof Spells.request.Type =>
    id === "Bloom" ? { _tag: "Bloom" } : { _tag: id, target: selected }
  const hud = (m: Model) => {
    const { active, resources, timers } = m.spells
    const cast = active?.request
    const last = previous?.spells.active?.request
    if (last?._tag === "Sunbeam" && !active && last.target === selected && m.trees[selected].growth === 3) {
      selected = islands.find(i => m.trees[i].growth < 3) ?? selected
    }
    previous = m
    const target = m.trees[selected]
    const done = m.bloomedAt !== null
    const blooming = cast?._tag === "Bloom"
    for (const i of islands) {
      const b = button("island" + i)
      const value = String(!done && !blooming && selected === i)
      if (b.getAttribute("aria-pressed") !== value) b.setAttribute("aria-pressed", value)
      if (b.disabled !== (done || blooming)) b.disabled = done || blooming
      const tree = m.trees[i]
      const label = names[i] + " island, " + (done ? "blooming" : tree.wateredAt === null ? "dry" :
        tree.growth === 3 ? "grown" : "watered, growth " + tree.growth + " of 3")
      if (b.getAttribute("aria-label") !== label) b.setAttribute("aria-label", label)
    }
    text("light", String(resources.light))
    for (let i = 0; i < 9; i++) el("pip" + i).classList.toggle("lit", i < resources.light)
    const hint = done ? "Garden restored! All three trees are in bloom." :
      blooming ? "Bloom is opening every flower…" :
      cast?._tag === "Sunbeam" ? "Channeling Sunbeam over the " + names[cast.target] + " island…" :
      resources.light === 9 ? "Your sunlight is full. Cast Bloom to wake the garden." :
      target.growth === 3 ? "Choose another island to grow its tree." :
      target.wateredAt === null ? "Cast Rain to water the highlighted sapling." :
      "Cast Sunbeam to grow the watered sapling."
    text("hint", hint)
    const showCancel = cast?._tag === "Sunbeam"
    if (el("cancel").hidden === showCancel) el("cancel").hidden = !showCancel
    if (el("again").hidden === done) el("again").hidden = !done
    el("game").classList.toggle("won", done)
    for (const id of spells) {
      const b = button(id)
      const status = Spells.status(m.spells, id)
      const valid = validTarget(m, request(id))
      const running = cast?._tag === id
      const disabled = !valid || !status.ready
      if (b.disabled !== disabled) b.disabled = disabled
      b.classList.toggle("casting", running)
      let label = "Ready", progress = 0
      if (done) label = "Complete"
      else if (running && active) {
        const spec = Spells.get(id)
        const frames = (spec.windup ?? 0) + (spec.channel ? (spec.channel.pulses - 1)*spec.channel.every : 0) + 1
        progress = active.elapsed / frames
        label = active.elapsed <= (spec.windup ?? 0) ? "Casting…" : "Channeling…"
      } else if (id === "Bloom" && resources.light < 9) label = blooming ? "Casting…" : "Needs 9 light"
      else if (!valid) label = id === "Rain" ? "Watered" : target.growth === 3 ? "Grown" : "Water first"
      else if (active) label = "Casting " + cast!._tag
      else if (status.failure && "remaining" in status.failure && status.failure.remaining) {
        const delay = Math.max(status.cooldown, status.shared, m.spells.recovery, status.charges === 0 ? status.recharge : 0)
        label = "Ready in " + (Math.ceil(delay*10/hz)/10).toFixed(1) + "s"
      } else if (id === "Rain") label = status.charges === 1 ? "1 charge" : "2 charges"
      else if (id === "Sunbeam") label = "3 pulses"
      else label = "Spend 9 light"
      if (id === "Rain" && timers.Rain.recharge) {
        progress = 1 - timers.Rain.recharge / Spells.get("Rain").charges!.recharge!
      }
      const value = progress.toFixed(3)
      if (b.style.getPropertyValue("--progress") !== value) b.style.setProperty("--progress", value)
      text(id + "State", label)
    }
  }

  const renderer = Renderer.define<null, Frame, Canvas.CanvasUnavailable>({
    draw: null,
    open: (surface, size) => Effect.gen(function*() {
      const c = surface.getContext("2d")
      if (!c) return yield* Effect.fail(new Canvas.CanvasUnavailable())
      const resize = ([w, h]: Renderer.Size) => {
        surface.width = w
        surface.height = h
        c.setTransform(w / width, 0, 0, h / height, 0, 0)
      }
      resize(size)
      return {
        resize,
        present(batches) {
          for (const batch of batches) for (const frame of batch.nodes) {
            hud(frame.model)
            paint(c, frame, selected, reduced.matches)
          }
        }
      }
    })
  })
  const screen = renderer.scene(Skybloom).make({ size: [width * 2, height * 2], view: (_, frame) => frame })
  const host = yield* BrowserHost.mountEffect(screen, {}, canvas)
  const listeners = new AbortController()
  yield* Effect.addFinalizer(() => Effect.sync(() => listeners.abort()))
  const options = { signal: listeners.signal }
  const click = (id: string, run: () => void) => button(id).addEventListener("click", run, options)
  const send = (action: Cast | Reset | Cancel) => Effect.runSync(host.send(action))
  for (const i of islands) click("island" + i, () => { selected = i })
  for (const id of spells) click(id, () => send(new Cast({ request: request(id) })))
  click("cancel", () => send(new Cancel()))
  const reset = () => {
    previous = undefined
    selected = 0
    send(new Reset())
  }
  click("reset", reset)
  click("again", reset)
  window.addEventListener("keydown", e => {
    if (e.repeat || e.altKey || e.metaKey || e.ctrlKey) return
    const key = { Digit1: "Rain", Digit2: "Sunbeam", Digit3: "Bloom", KeyR: "reset", Escape: "cancel" }[e.code]
    if (e.code === "ArrowRight" || e.code === "ArrowLeft") {
      e.preventDefault()
      button("island" + (selected + (e.code === "ArrowRight" ? 1 : 2)) % 3).click()
    } else if (key && !button(key).hidden) button(key).click()
  }, options)
  yield* host.awaitExit
}))
