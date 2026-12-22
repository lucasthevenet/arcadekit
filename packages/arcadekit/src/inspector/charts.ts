/**
 * The profile panel of the kernel inspector: one canvas chart per mode, and the samples of the selected tick below it.
 *
 * Phase 6 renames this file to `profileView.ts`, once the old inspector is gone.
 */
import type { overlay } from "./lines.js"
import type { Frame, Network, Report, Tick } from "./Profile.js"
import { accent, green } from "./styles.js"

const ms = (n: number | null | undefined) => n == null ? "—" : n.toFixed(2) + " ms"
function bytes(n: number | undefined) {
  if (n === undefined) return "—"
  if (n < 1024) return n + " B"
  return n < 1048576 ? (n / 1024).toFixed(1) + " KiB" : (n / 1048576).toFixed(1) + " MiB"
}

const modes = ["Ticks", "Frames", "Memory", "Network"] as const
interface Bar {
  readonly tick: number
  readonly value: number | null
  readonly part?: number
  readonly frame?: Frame
}

export function charts(
  doc: Document, collisions: ReturnType<typeof overlay> | undefined, render: () => void, select: (tick: number) => void
) {
  const viewport = doc.getElementById("content")!
  let mode: typeof modes[number] = "Ticks"
  let selectedFrame: Frame | undefined
  const canvas = node("canvas", "chart")
  const content = node("div", "")
  const buttons = modes.map(name => control(name, name === mode, () => {
    mode = name
    for (const button of buttons) button.setAttribute("aria-pressed", String(button.dataset.key === mode))
    viewport.scrollTop = 0
    render()
  }))
  const toolbar = node("div", "modes", ...buttons)
  if (collisions) {
    const toggle = control("Collisions", collisions.enabled, () => {
      collisions.toggle()
      toggle.setAttribute("aria-pressed", String(collisions.enabled))
      render()
    })
    toggle.id = "collisions"
    toolbar.append(toggle)
  }

  function node<K extends keyof HTMLElementTagNameMap>(tag: K, style: string, ...children: (Node | string)[]) {
    const element = doc.createElement(tag)
    element.className = style
    element.append(...children)
    return element
  }
  function control(label: string, active: boolean, onClick: () => void) {
    const button = node("button", "", label)
    button.dataset.key = label
    button.setAttribute("aria-pressed", String(active))
    button.onclick = onClick
    return button
  }
  function row(label: string, value: number | string | undefined, style = "") {
    content.append(node("div", "metric " + style, node("span", "", label), node("code", "", String(value ?? "—"))))
  }
  function summary(...items: [string, string | number][]) {
    content.append(node("div", "totals", ...items.map(([name, n]) =>
      node("div", "", node("span", "muted", name), node("strong", "", String(n))))))
  }

  // One canvas regardless of history size. Clicking selects the same tick as the transport rail.
  function chart(bars: readonly Bar[], tick: number, label: string, budget?: number, frame?: Frame) {
    if (!bars.length) return
    const unit = mode === "Ticks" || mode === "Frames" ? ms : bytes
    const peak = bars.reduce((max, b) => Math.max(max, b.value ?? 0), 0)
    const scale = bars.reduce((max, b) => Math.max(max, b.part ?? 0), Math.max(.1, peak)) * 1.1
    const caption = node("span", "muted", "Peak " + unit(peak))
    canvas.setAttribute("aria-label", label + ". Use the tick slider to select a sample.")
    content.append(node("div", "metric caption", node("strong", "", label), caption), canvas)
    const ratio = doc.defaultView!.devicePixelRatio || 1
    const w = Math.round(canvas.clientWidth * ratio)
    const h = Math.round(canvas.clientHeight * ratio)
    if (canvas.width !== w) canvas.width = w
    if (canvas.height !== h) canvas.height = h
    const ctx = canvas.getContext("2d")
    if (!ctx) return
    ctx.clearRect(0, 0, w, h)
    const step = w / bars.length
    const width = Math.max(1, step - (step > 3 ? 1 : 0))
    const height = (value: number) => Math.max(ratio * 1.5, h * value / scale)
    for (const [i, b] of bars.entries()) {
      if (b.value !== null) {
        ctx.fillStyle = accent
        if (budget !== undefined && b.value > budget) ctx.fillStyle = "#ff9778"
        const y = height(b.value)
        ctx.fillRect(i * step, h - y, width, y)
      }
      if (b.part) {
        ctx.fillStyle = green
        ctx.fillRect(i * step, h - height(b.part), width, height(b.part))
      }
    }
    if (budget !== undefined && budget < scale) {
      ctx.fillStyle = "#ffcc89"
      for (let x = 0; x < w; x += 6 * ratio) ctx.fillRect(x, h - height(budget), 3 * ratio, ratio)
    }
    const selected = bars.findLastIndex(b => frame ? b.frame === frame : b.tick === tick)
    if (selected !== -1) {
      ctx.fillStyle = "#fff"
      ctx.fillRect(Math.max(0, Math.min(w - ratio * 2, (selected + .5) * step - ratio)), 0, ratio * 2, h)
    }
    const at = (event: MouseEvent) => bars[Math.min(bars.length - 1,
      Math.max(0, Math.floor(event.offsetX / canvas.clientWidth * bars.length)))]!
    canvas.onpointermove = e => {
      const bar = at(e)
      caption.textContent = "#" + bar.tick + " · " + (bar.value === null ? "—" : unit(bar.value))
    }
    canvas.onpointerleave = () => { caption.textContent = "Peak " + unit(peak) }
    canvas.onclick = e => {
      const bar = at(e)
      selectedFrame = bar.frame
      select(bar.tick)
    }
  }

  function timings(report: Report, tick: number, sample?: Tick) {
    const { summary: stats, ticks } = report
    summary(["Mean", ms(stats.meanMs)], ["P95", ms(stats.p95Ms)], ["Over budget", stats.overBudget + " / " + ticks.length])
    chart(ticks.map(t => ({ tick: t.tick, value: t.ms })), tick, "Simulation · " + ms(stats.budgetMs) + " budget", stats.budgetMs)
    if (!sample) return row("No timing for this tick", "—")
    if (!sample.nodes.length) row("No scene with an ECS world ran", "—")
    for (const scene of sample.nodes) {
      row(scene.path, ms(scene.ms), "groupTitle")
      for (const system of scene.systems) {
        const track = node("div", "trackTime", node("i", ""))
        const block = track.firstElementChild as HTMLElement
        block.style.left = 100 * system.offsetMs / (scene.ms || 1) + "%"
        block.style.width = 100 * system.ms / (scene.ms || 1) + "%"
        const line = node("div", "metric system",
          node("span", "", system.name, node("small", "muted", system.phase)), track, node("code", "", ms(system.ms)))
        line.title = system.name + " · " + ms(system.offsetMs) + " after step start"
        content.append(line)
      }
      if (!scene.systems.length) row("No ECS systems ran", "—")
    }
    if (sample.ms === null) row("Unmeasured tick", "—")
    else row("Whole tick", ms(sample.ms))
  }

  function display(report: Report, tick: number) {
    const frames = report.frames
    if (!frames.length) return row("No display frames recorded", "—")
    // Several refreshes can present one tick, and one refresh can run several steps.
    const frame = selectedFrame ?? frames.findLast(f => f.tick === tick || (f.tick > tick && f.tick - f.steps < tick))
    const elapsed = frames.reduce((sum, f) => sum + (f.intervalMs ?? 0), 0)
    const count = frames.filter(f => f.intervalMs !== null).length
    summary(["Mean FPS", elapsed ? (count * 1000 / elapsed).toFixed(1) : "—"], ["Draw", ms(frame?.drawMs)], ["Dropped steps", report.summary.dropped])
    const anchor = report.ticks.length ? report.ticks[0]!.tick - 1 : tick
    const bars = frames.filter(f => f.tick >= anchor).map(f => ({ tick: f.tick, value: f.intervalMs, part: f.drawMs, frame: f }))
    chart(bars, tick, "Display interval · draw in green", undefined, frame)
    if (!frame) return row("No display frame for this tick", "—")
    row("Displayed tick", frame.tick)
    row("Frame interval", ms(frame.intervalMs))
    row("Simulation steps", frame.steps)
    row("Backlog", frame.backlog)
    row("Dropped steps", frame.dropped)
  }

  function storage(report: Report, tick: number, sample?: Tick) {
    if (!sample) return row("No memory sample for this tick", "—")
    const mem = sample.memory
    summary(["Entities", mem.entities], ["Bodies", mem.bodies], ["Contacts", mem.contacts])
    chart(report.ticks.map(({ tick, memory: m }) => ({
      tick, value: m.columnBytes + m.physicsBytes, part: m.physicsBytes
    })), tick, "ECS + physics · physics in green")
    row("ECS columns and presence", bytes(mem.columnBytes))
    row("Entity slots", mem.slots)
    row("Physics snapshots", bytes(mem.physicsBytes))
    row("JS heap", mem.heapUsed === undefined ? "Unavailable" : bytes(mem.heapUsed))
    row("Retained ticks / frames", report.ticks.length + " / " + report.frames.length)
  }

  function network(report: Report, tick: number, data?: Network) {
    if (!data) {
      content.append(node("div", "empty", "No network samples",
        node("p", "", "Open an online session, or pass a Profile.traffic reader.")))
      return
    }
    summary(["Sent", bytes(data.sentBytes)], ["Received", bytes(data.receivedBytes)], ["Round trip", ms(data.rttMs)])
    if (data.sentBytes !== undefined || data.receivedBytes !== undefined) chart(report.ticks.map((t, i) => {
      const before = report.ticks[i - 1]?.network
      const sent = Math.max(0, (t.network?.sentBytes ?? 0) - (before?.sentBytes ?? t.network?.sentBytes ?? 0))
      const received = Math.max(0, (t.network?.receivedBytes ?? 0) - (before?.receivedBytes ?? t.network?.receivedBytes ?? 0))
      return { tick: t.tick, value: sent + received, part: received }
    }), tick, "Traffic per tick · inbound in green")
    row("Packets sent / received", (data.sentPackets ?? "—") + " / " + (data.receivedPackets ?? "—"))
    if (data.connections !== undefined) row("Connections", data.connections)
    row("Backpressure events", data.backpressure)
    row("Queued packets", data.queued)
    row("Packets lost", data.lostPackets)
    row("Prediction lead", data.lead)
    row("Rollbacks", data.rollbacks)
  }

  function draw(report: Report, tick: number, held: boolean) {
    if (!held || selectedFrame?.tick !== tick) selectedFrame = undefined
    const scroll = viewport.scrollTop
    // A live refresh can land between pointerdown and click. Keep the controls mounted.
    if (toolbar.parentNode !== viewport) viewport.replaceChildren(toolbar, content)
    content.replaceChildren()
    const sample = report.ticks.find(t => t.tick === tick)
    if (collisions?.error) row("Cannot project collision lines", "!")
    if (report.summary.sampleErrors) row("Invalid diagnostic samples", report.summary.sampleErrors)
    if (mode === "Ticks") timings(report, tick, sample)
    if (mode === "Frames") display(report, tick)
    if (mode === "Memory") storage(report, tick, sample)
    if (mode === "Network") network(report, tick, held ? sample?.network : report.network)
    viewport.scrollTop = scroll
  }
  return { draw }
}
