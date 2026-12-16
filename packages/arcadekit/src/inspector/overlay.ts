import type { Controlled, Host } from "../browser/controls.js"
import { encode } from "../replay/format.js"
import { items, recording, type history } from "./history.js"
import type { Options } from "./Inspector.js"
import { icon, shell } from "./shell.js"
import { styles } from "./styles.js"
import { type Tab, views } from "./views.js"
import type { recorder } from "./recorder.js"
import type { Report } from "./Profiler.js"
import { overlay as collisionOverlay } from "./collisionOverlay.js"
import { profileView } from "./profileView.js"

export function overlay(
  frame: HTMLIFrameElement, log: ReturnType<typeof history>, host: Controlled[typeof Host] | undefined,
  options: Options, profile: ReturnType<typeof recorder> | undefined
) {
  const win = frame.ownerDocument.defaultView!
  const doc = frame.contentDocument!
  const style = doc.createElement("style")
  style.textContent = styles
  doc.head.append(style)
  doc.body.innerHTML = shell
  const el = (id: string) => doc.getElementById(id)!
  const button = (id: string) => el(id) as HTMLButtonElement
  const main = doc.querySelector("main")!
  const filters = doc.querySelector<HTMLElement>(".filters")!
  const cursor = doc.querySelector<HTMLInputElement>("#cursor")!
  const corner = button("position")
  const corners = el("corners")
  const choices = [...corners.querySelectorAll("button")]
  corner.value = options.position ?? "BottomRight"
  let tab: Tab | "profile" = options.tab === "profile" && !profile ? "scenes" : options.tab ?? "scenes"
  let entries = log.entries()
  let held = false
  let index = 0
  let error = ""
  let rendered = -1
  let stopped = false
  let report: Report | undefined
  const tabs = ["scenes", "activity", "world", "profile"] as const
  el("profile").hidden = !profile
  const panel = views(doc, render, select)
  const collisions = host && options.collisions && profile ? collisionOverlay(host, options.collisions, () => {
    const sample = held ? entries[index]!.sample : log.current()
    if (held && sample.scenes.some(s => !log.current().scenes.some(live => live.id === s.id))) return
    return sample
  }) : undefined
  const charts = profileView(doc, collisions, render, tick => {
    const target = tick - entries[0]!.sample.tick
    if (target >= 0 && target < entries.length) select(target)
  })

  function place() {
    for (const choice of choices) {
      const selected = choice.value === corner.value
      choice.setAttribute("aria-pressed", String(selected))
      choice.autofocus = selected
    }
    const top = corner.value.startsWith("Top")
    const left = corner.value.endsWith("Left")
    const box = frame.style
    box.top = top ? "12px" : "auto"
    box.bottom = top ? "auto" : "12px"
    box.left = left ? "12px" : "auto"
    box.right = left ? "auto" : "12px"
    box.width = main.hidden ? "108px" : "min(468px, 100vw - 24px)"
    box.height = main.hidden ? "40px" : "min(630px, 100dvh - 24px)"
    box.borderRadius = main.hidden ? "20px" : "14px"
  }

  function select(target: number) {
    // A live game can advance between a paint and a click. Keep the tick the user saw.
    const tick = entries[target]!.sample.tick
    if (!held && log.latest !== rendered) {
      const live = log.entries()
      if (tick >= live[0]!.sample.tick) {
        entries = live
        report = profile?.report()
      }
    }
    index = tick - entries[0]!.sample.tick
    if (!held && !report) report = profile?.report()
    held = true
    host?.hold(tick === log.latest ? undefined : entries[index]!.sample)
    error = ""
    render()
  }

  function resume() {
    held = false
    host?.resume()
    error = ""
    panel.reset()
    render()
    if (frame.ownerDocument.activeElement === frame) host?.canvas.focus({ preventScroll: true })
  }

  function transport() {
    const last = entries.length - 1
    const latest = entries[last]!.sample
    const sample = entries[index]!.sample
    const paused = held || !!host?.paused
    const status = el("status")
    stopped = host?.closed ?? false
    const past = sample.tick < (host ? log.latest : latest.tick)
    status.textContent = stopped ? "Stopped" : past ? "History" : paused ? host ? "Paused" : "Frozen" : "Live"
    status.className = paused || stopped ? "idle" : "live"
    const pause = button("pause")
    const title = host ? paused ? "Resume game" : "Pause game" : paused ? "Follow live" : "Freeze history"
    if (pause.title !== title || !pause.dataset.ready) {
      pause.innerHTML = icon(paused ? "play" : "pause")
      pause.title = title
      pause.setAttribute("aria-label", title)
      pause.dataset.ready = "true"
    }
    button("previous").disabled = index === 0
    button("next").disabled = index === last && (!host || host.closed)
    button("latest").disabled = !past && !(held && !host)
    cursor.max = String(last)
    cursor.value = String(index)
    cursor.disabled = last === 0
    cursor.setAttribute("aria-valuetext", "Tick " + sample.tick)
    el("played").style.width = (last ? index / last * 100 : 100) + "%"
    el("oldest").textContent = String(entries[0]!.sample.tick)
    el("newest").textContent = String(latest.tick)
    el("tick").textContent = "Tick " + sample.tick
    el("rate").textContent = sample.scenes[0]!.scene.spec.clock.hz + " Hz"
    el("range").textContent = last + (last === 1 ? " tick" : " ticks")
    const live = host && latest.tick !== log.latest ? log.entries().at(-1)!.sample : latest
    const retired = sample.scenes.some(s => !live.scenes.some(scene => scene.id === s.id))
    el("notice").textContent = error || (host && retired ? "Retired scene · canvas at latest" :
      !host && held ? "Game runs independently" : "")
  }

  function timeline() {
    let count = 0
    // A busy game can emit thousands of events. Limit marks to the resolution of the rail.
    const marks = new Map<number, string>()
    const markers = doc.createDocumentFragment()
    for (let i = entries.length - 1; i >= 1; i--) {
      const { rows, marker } = items(entries[i]!)
      count += rows.length
      if (!marker) continue
      const position = Math.round(i / (entries.length - 1) * 400)
      if (!marks.has(position) || marker === "Rejected" || marker === "Failed") marks.set(position, marker)
    }
    for (const [position, kind] of marks) {
      const mark = doc.createElement("i")
      mark.className = kind
      mark.style.left = position / 4 + "%"
      markers.append(mark)
    }
    el("markers").replaceChildren(markers)
    el("count").textContent = String(count)
  }

  function render() {
    if (main.hidden) return
    if (!held) {
      entries = log.entries()
      index = entries.length - 1
      report = tab === "profile" ? profile?.report() : undefined
    }
    if (rendered !== entries.at(-1)!.sample.tick) {
      rendered = entries.at(-1)!.sample.tick
      timeline()
    }
    transport()
    for (const name of tabs) el(name).setAttribute("aria-pressed", String(tab === name))
    filters.hidden = tab !== "activity"
    el("report").hidden = tab !== "profile"
    if (tab === "profile") charts.draw(report!, entries[index]!.sample.tick, held)
    else panel.draw(tab, entries, index)
    if (stopped) collisions?.show(false)
  }

  function show(open: boolean) {
    if (!open) corners.hidePopover()
    main.hidden = !open
    el("launcher").hidden = open
    place()
    collisions?.show(open)
    if (open) render()
    else {
      resume()
      entries = []
      report = undefined
      el("content").replaceChildren()
    }
  }

  const retained = () => held ? entries : log.entries()
  const selected = () => held ? entries[index]!.sample : log.current()
  const exportProfile = () => held ? report : profile?.report()
  const exportReplay = () => recording(retained(), options.build)
  function download(kind: "checkpoint" | "replay" | "profile") {
    try {
      const sample = selected()
      const json = kind === "profile" ? JSON.stringify(exportProfile()) :
        kind === "replay" ? encode(exportReplay()) : sample.checkpoint()
      const url = URL.createObjectURL(new Blob([json], { type: "application/json" }))
      const anchor = doc.createElement("a")
      const tick = kind === "checkpoint" ? sample.tick : retained().at(-1)!.sample.tick
      anchor.download = sample.name + "-" + tick + "." + kind + ".json"
      anchor.href = url
      try { anchor.click() } finally { URL.revokeObjectURL(url) }
      error = ""
    } catch {
      error = "Could not export " + kind
    }
    render()
  }

  el("launcher").onclick = () => { show(true); el("pause").focus() }
  el("close").onclick = () => show(false)
  // The browser handles outside clicks inside the iframe. Dismiss on return to the game too.
  doc.defaultView!.onblur = () => corners.hidePopover()
  corners.addEventListener("focusout", event => {
    const next = event.relatedTarget as Node | null
    if (next && next !== corner && !corners.contains(next)) corners.hidePopover()
  })
  for (const [index, choice] of choices.entries()) {
    choice.onclick = () => {
      corner.value = choice.value
      corners.hidePopover()
      place()
    }
    choice.onkeydown = event => {
      const row = index < 2 ? 0 : 2
      const col = index % 2
      const target = event.key === "ArrowLeft" ? row : event.key === "ArrowRight" ? row + 1 :
        event.key === "ArrowUp" ? col : event.key === "ArrowDown" ? col + 2 : undefined
      if (target === undefined) return
      event.preventDefault()
      choices[target]!.focus()
    }
  }
  doc.onkeydown = event => {
    if (!main.hidden && event.key === "Escape" && !corners.matches(":popover-open")) show(false)
  }
  for (const name of tabs) {
    el(name).onclick = () => { tab = name; panel.reset(); render() }
  }
  el("query").oninput = el("kind").onchange = () => { panel.reset(); render() }
  el("pause").onclick = () => {
    if (held || host?.paused) resume()
    else { entries = log.entries(); select(entries.length - 1) }
  }
  el("previous").onclick = () => {
    if (!held) render()
    select(index - 1)
  }
  el("next").onclick = () => {
    if (index < entries.length - 1) select(index + 1)
    else if (host) {
      held = false
      if (!host.paused || rendered !== log.latest) host.hold()
      host.step()
      render()
    }
  }
  el("latest").onclick = () => {
    if (host) { held = false; host.hold(); render() }
    else resume()
  }
  cursor.oninput = () => select(cursor.valueAsNumber)
  el("clear").onclick = () => {
    log.clear()
    profile?.clear()
    held = false
    rendered = -1
    error = ""
    if (host?.paused) host.hold()
    panel.reset()
    render()
  }
  el("checkpoint").onclick = () => download("checkpoint")
  el("replay").onclick = () => download("replay")
  el("report").onclick = () => download("profile")
  show(options.open ?? false)
  const timer = win.setInterval(() => {
    if (main.hidden || panel.active) return
    if ((!held && (rendered !== log.latest || (tab === "profile" && !host?.paused))) || stopped !== !!host?.closed) render()
  }, 100)
  return {
    show,
    recording: exportReplay,
    profile: exportProfile,
    checkpoint: () => selected().checkpoint(),
    dispose() {
      win.clearInterval(timer)
      collisions?.show(false)
      host?.resume()
      frame.remove()
      log.close()
      entries = []
    }
  }
}
