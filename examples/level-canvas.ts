import { Effect, Stream } from "effect"
import { Asset } from "arcadekit/assets"
import { BrowserHost, Canvas, Renderer } from "arcadekit/browser"
import { Region } from "arcadekit/level"
import { Alpine, catalog, Drive, length, Ready, request, Reset, sections } from "./level.ts"
import { height, painter, width } from "./alpine-art.ts"

export const play = (sources: readonly string[]) => Effect.scoped(Effect.gen(function*() {
  const canvas = document.querySelector("canvas")!
  const zoom = document.querySelector<HTMLInputElement>("#zoom")!
  const maps = catalog(sources)
  const renderer = Renderer.define<null, Renderer.Frame<typeof Alpine.spec>, Canvas.CanvasUnavailable>({
    draw: null,
    open: (surface, size) => Effect.gen(function*() {
      const c = surface.getContext("2d")
      if (!c) return yield* Effect.fail(new Canvas.CanvasUnavailable())
      const paint = painter()
      const resize = ([w, h]: Renderer.Size) => {
        surface.width = w
        surface.height = h
        c.setTransform(w / width, 0, 0, h / height, 0, 0)
      }
      resize(size)
      return {
        resize,
        present(batches) {
          for (const batch of batches) for (const frame of batch.nodes) paint(c, frame, zoom.valueAsNumber / 100)
        }
      }
    })
  })
  const west = new Drive({ direction: -1 }), east = new Drive({ direction: 1 }), stop = new Drive({ direction: 0 })
  const screen = renderer.scene(Alpine).make({
    size: [width * 2, height * 2],
    onPress: { ArrowLeft: west, ArrowRight: east, Space: stop, KeyR: new Reset() },
    view: (_, frame) => frame
  })
  const host = yield* BrowserHost.mountEffect(screen, {}, canvas)
  const controller = new AbortController()
  yield* Effect.addFinalizer(() => Effect.sync(() => controller.abort()))
  const el = (id: string) => document.getElementById(id)!
  const button = (id: string, action: Drive | Reset) => el(id).addEventListener("click",
    () => Effect.runSync(host.send(action)), { signal: controller.signal })
  button("east", east)
  button("west", west)
  button("stop", stop)
  button("reset", new Reset())
  zoom.addEventListener("input", () => { el("scale").textContent = zoom.value + "%" }, { signal: controller.signal })
  const text = (id: string, value: string) => {
    if (el(id).textContent !== value) el(id).textContent = value
  }
  yield* Effect.forkScoped(host.changes(s => s.model).pipe(Stream.runForEach(m => Effect.sync(() => {
    const { tick, active, pending } = m.regions
    text("count", String(m.collected.length))
    text("location", m.collected.length === sections.length ? "Mail run complete" :
      "Section " + (Math.floor(m.x / length) + 1) + " of " + sections.length)
    const remaining = pending[0] ? pending[0].tick - tick : 0
    text("phase", remaining ? "Switch in " + remaining + (remaining === 1 ? " tick" : " ticks") : request(m).enter.length ? "Loading…" :
      active.length + (active.length === 1 ? " active section" : " active sections"))
    for (const id of sections) {
      const part = el("zone" + id)
      const status = active.some(c => c.id === id) ? "active" : pending.some(p => p.enter.some(c => c.id === id)) ? "queued" : ""
      const classes = m.collected.includes(id) ? (status + " collected").trim() : status
      if (part.className !== classes) part.className = classes
    }
    const marker = el("marker")
    const percent = (m.x / (length * sections.length) * 100).toFixed(2) + "%"
    if (marker.style.left !== percent) marker.style.left = percent
    for (const [i, id] of ["west", "stop", "east"].entries()) {
      const value = String(i - 1 === m.direction)
      if (el(id).getAttribute("aria-pressed") !== value) el(id).setAttribute("aria-pressed", value)
    }
  }))))

  // Outside simulation time, only fetch the newly requested sections. Record a Ready action
  // with immutable plans. Replays and restores never need the original editor files.
  const loading = host.changes(s => ({ ...request(s.model), restart: s.model.restart })).pipe(
    Stream.changesWith((a, b) =>
      a.restart === b.restart && a.enter.join() === b.enter.join() && a.leave.join() === b.leave.join()),
    Stream.runForEach(({ enter, leave }) => {
      if (!enter.length && !leave.length) return Effect.void
      return Effect.scoped(Effect.flatMap(Region.load(maps, enter), chunks => host.send(new Ready({ chunks }))))
    })
  )
  yield* Effect.raceFirst(loading, host.awaitExit)
})).pipe(Effect.provide(Asset.layer({ maxEntries: 2 })))
