/**
 * The inspector panel of a game: the transport, the tick window, the tabs and the exports.
 *
 * It lives in an iframe of its own so the page's styles, fonts and scripts cannot reach it, and it reads a window the
 * tracker retains, so scrubbing never asks the game to run a tick again. The page draws the selected tick from the
 * same window.
 */
import * as Effect from "effect/Effect"
import * as Exit from "effect/Exit"
import { checkpoint as checkpointFormat } from "../internal/formats.js"
import { load, save } from "../internal/kernel/checkpoint.js"
import type { Program } from "../internal/kernel/program.js"
import type { Link, State } from "../internal/kernel/records.js"
import { inspected } from "../internal/node/look.js"
import { View } from "../internal/node/tree.js"
import { decode, encode, over, type Recording } from "../replay/recording.js"
import { charts } from "./profileView.js"
import { frame as markup } from "./shell.js"
import type { Options } from "./Inspector.js"
import { overlay as collisionOverlay } from "./collisionOverlay.js"
import { icon } from "./icons.js"
import { hostOf, nodesOf, sessionsOf, type Simulation, type Source } from "./source.js"
import { styles } from "./styles.js"
import type { Entry, Tracked } from "./tracking.js"
import { type Frame, type Tab, views } from "./views.js"

/** A checkpoint or a recording the panel opened from a file, browsed beside the live game. */
interface Opened {
  readonly label: string
  readonly first: number
  readonly last: number
  readonly state: (tick: number) => State
}

const tabs = ["nodes", "activity", "world", "profile"] as const

/** Why a session of a page has no nodes to show, by how it stands with its room. */
const silent: Readonly<Record<Link["status"], string>> = {
  connecting: "The room has not answered yet.",
  live: "Another machine runs this match.",
  lost: "The link to the room is lost.",
  desynced: "This machine and its peers disagreed.",
  rejected: "The checkpoint does not belong to this game."
}

export function panel(host: HTMLIFrameElement, source: Source, tracked: Tracked, options: Options) {
  const win = host.ownerDocument.defaultView!
  const doc = host.contentDocument!
  const style = doc.createElement("style")
  style.textContent = styles
  doc.head.append(style)
  doc.body.innerHTML = markup
  const el = (id: string) => doc.getElementById(id)!
  const button = (id: string) => el(id) as HTMLButtonElement
  const main = doc.querySelector("main")!
  const filters = doc.querySelector<HTMLElement>(".filters")!
  const cursor = doc.querySelector<HTMLInputElement>("#cursor")!
  const picker = doc.querySelector<HTMLSelectElement>("#session")!
  const file = doc.querySelector<HTMLInputElement>("#file")!
  const corner = button("position")
  const corners = el("corners")
  const choices = [...corners.querySelectorAll("button")]
  corner.value = options.position ?? "BottomRight"
  const live = hostOf(source)
  const hz = live?.clock.hz ?? options.hz ?? 60

  let tab: Tab | "profile" = options.tab ?? "nodes"
  let entries: readonly Entry[] = []
  let held = false
  let tick = 0
  let at = ""
  let error = ""
  let rendered = -1
  let opened: Opened | undefined

  /** The entry the panel shows. While it follows live, that is whatever the tracker has settled by now. */
  function current(): Entry | undefined {
    if (!held && opened === undefined) {
      entries = tracked.entries()
      tick = entries.at(-1)?.tick ?? tick
    }
    return entryAt(tick)
  }
  const entryAt = (target: number) => entries.find(entry => entry.tick === target)
  const sessionAt = (path: string): Simulation | undefined =>
    live === undefined ? source as Simulation : live.page.sessions.get(path)?.running

  /** What the node and world tabs read: the opened file, else the selected session at the selected tick, or the page. */
  function frame(): Frame {
    const page = opened === undefined && at === "" ? live?.page : undefined
    const held = opened === undefined ? live?.page.sessions.get(at) : undefined
    const state = opened ? opened.state(tick) : entryAt(tick)?.commits.get(at)
    const before = opened ? undefined : entryAt(tick - 1)?.commits.get(at)
    return {
      at, entries,
      nodes: () => page ? inspected(page.tree) : state ? nodesOf(state) : [],
      // Only the node that is open asks, so a tick in the past is restored once.
      before: node => before && nodesOf(before).find(it => it.id === node),
      link: path => page ? page.sessions.get(path)?.link : path.includes("/") ? undefined : held?.link,
      whole: state === undefined ? {} : {
        ...(state.model !== undefined && { Model: state.model }),
        Match: { tick: state.tick, seed: state.seed, players: state.players, random: state.game.image.random }
      },
      note: page && "A page keeps no past, so this is how it is now.",
      missing: held && !held.running ? silent[held.link.status] : "Nothing has committed this tick here."
    }
  }

  const view = views(doc, render, target => {
    goto(target)
    render()
  })
  // The overlay belongs to the page, over the game's own canvas, not to the panel's own document.
  const collisions = options.collisions === undefined ? undefined
    : collisionOverlay(host.ownerDocument, options.collisions, () => {
      if (opened) return { tick, games: [opened.state(tick).game] }
      const commits = [...entryAt(tick)?.commits.values() ?? []], page = live?.page.tree
      return { tick, games: [...page ? [new View(page, page.image)] : [], ...commits.map(({ game }) => game)] }
    })
  const graphs = charts(doc, live !== undefined, collisions, render, target => {
    goto(target)
    render()
  })

  function place() {
    for (const choice of choices) {
      const selected = choice.value === corner.value
      choice.setAttribute("aria-pressed", String(selected))
      choice.autofocus = selected
    }
    const top = corner.value.startsWith("Top")
    const left = corner.value.endsWith("Left")
    const box = host.style
    box.top = top ? "12px" : "auto"
    box.bottom = top ? "auto" : "12px"
    box.left = left ? "12px" : "auto"
    box.right = left ? "auto" : "12px"
    box.width = main.hidden ? "108px" : "min(468px, 100vw - 24px)"
    box.height = main.hidden ? "40px" : "min(630px, 100dvh - 24px)"
    box.borderRadius = main.hidden ? "20px" : "14px"
  }

  /** The parts to choose between, with the page first. The select hides itself when there is only one. */
  function sessions() {
    const paths = live === undefined ? [""] : ["", ...live.page.sessions.keys()]
    const names = paths.map(path => path !== "" ? path : live === undefined ? "Session" : "Page")
    if (!paths.includes(at)) at = paths[0] ?? ""
    const same = picker.options.length === paths.length &&
      paths.every((path, index) => picker.options[index]!.value === path)
    if (!same) {
      picker.replaceChildren(...paths.map((path, index) => {
        const option = doc.createElement("option")
        option.value = path
        option.textContent = names[index]!
        return option
      }))
    }
    picker.value = at
  }

  function transport() {
    const first = entries[0]?.tick ?? tick
    const last = entries.at(-1)?.tick ?? tick
    const lowest = opened?.first ?? first
    const highest = opened?.last ?? last
    const paused = held || (live?.clock.paused ?? false)
    const status = el("status")
    status.textContent = opened ? "Opened" : tick < last ? "History" : paused ? live ? "Paused" : "Frozen" : "Live"
    status.className = paused || opened ? "idle" : "live"
    const pause = button("pause")
    const title = live ? paused ? "Resume game" : "Pause game" : paused ? "Follow live" : "Freeze history"
    if (pause.title !== title || !pause.dataset.ready) {
      pause.innerHTML = icon(paused ? "play" : "pause")
      pause.title = title
      pause.setAttribute("aria-label", title)
      pause.dataset.ready = "true"
    }
    button("previous").disabled = tick <= lowest
    button("next").disabled = tick >= highest && (opened !== undefined || live === undefined)
    button("latest").disabled = !opened && tick >= last && !held
    cursor.min = String(lowest)
    cursor.max = String(highest)
    cursor.value = String(tick)
    cursor.disabled = highest === lowest
    cursor.setAttribute("aria-valuetext", "Tick " + tick)
    const span = highest - lowest
    el("played").style.width = (span ? (tick - lowest) / span * 100 : 100) + "%"
    el("oldest").textContent = String(lowest)
    el("newest").textContent = String(highest)
    el("tick").textContent = "Tick " + tick
    el("rate").textContent = hz + " Hz"
    el("range").textContent = span + (span === 1 ? " tick" : " ticks")
    el("notice").textContent = error || (opened ? opened.label : live === undefined && held ? "Game runs on" : "")
    el("checkpoint").hidden = tab === "profile"
    el("replay").hidden = tab === "profile" || opened !== undefined
    el("report").hidden = tab !== "profile"
  }

  function timeline() {
    let count = 0
    // A busy game emits thousands of rows. One mark per rail pixel is all the rail can show.
    const marks = new Map<number, string>()
    const markers = doc.createDocumentFragment()
    const span = (entries.at(-1)?.tick ?? 0) - (entries[0]?.tick ?? 0)
    for (const entry of entries) {
      count += entry.rows.length
      const kind = view.marker(entry.rows)
      if (kind === undefined || span === 0) continue
      marks.set(Math.round((entry.tick - entries[0]!.tick) / span * 400), kind)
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

  /** Stop the game on the tick the panel holds and draw its sessions there. An opened file leaves the game alone. */
  function rewind() {
    const browsing = held && opened === undefined
    if (live === undefined || !(browsing || live.clock.paused)) return
    const past = browsing && tick < tracked.latest ? current()?.commits : undefined
    try {
      live.clock.pause(past)
    } catch {
      live.clock.pause()
      error = "The page cannot draw this tick"
    }
  }

  function render() {
    if (main.hidden) return
    if (!held && !opened) {
      entries = tracked.entries()
      tick = entries.at(-1)?.tick ?? tick
    } else if (!opened) {
      entries = tracked.entries()
      if (!entryAt(tick)) tick = entries[0]?.tick ?? tick
    }
    if (rendered !== tracked.latest) {
      rendered = tracked.latest
      timeline()
    }
    sessions()
    rewind()
    transport()
    for (const name of tabs) el(name).setAttribute("aria-pressed", String(tab === name))
    filters.hidden = tab !== "activity"
    if (tab === "profile") graphs.draw(tracked.report(), tick, held)
    else view.draw(tab, frame())
    collisions?.paint()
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
      el("content").replaceChildren()
    }
  }

  function resume() {
    held = false
    opened = undefined
    error = ""
    live?.clock.resume()
    view.reset()
  }

  function download(kind: "checkpoint" | "replay" | "profile") {
    try {
      const json = kind === "profile" ? JSON.stringify(tracked.report()) : export_(kind)
      const url = URL.createObjectURL(new Blob([json], { type: "application/json" }))
      const anchor = doc.createElement("a")
      anchor.download = named() + "-" + tick + "." + kind + ".json"
      anchor.href = url
      try { anchor.click() } finally { URL.revokeObjectURL(url) }
      error = ""
    } catch (cause) {
      error = cause instanceof Error ? cause.message : "Could not export " + kind
    }
    render()
  }

  /**
   * The session an export acts on: the selected one, else the first one the page holds. A checkpoint and a recording
   * belong to a game, and a page has neither, so selecting it still exports the game on it.
   */
  function chosen(): { readonly at: string; readonly session: Simulation } {
    const found = sessionAt(at)
    if (found !== undefined) return { at, session: found }
    const first = [...sessionsOf(source)][0]
    return { at: first?.[0] ?? at, session: need(first?.[1], "This page runs no session to export") }
  }

  /** What to call a downloaded file. */
  const named = () => {
    const found = sessionAt(at) ?? [...sessionsOf(source).values()][0]
    return found?.program.name ?? "arcadekit"
  }

  /** A checkpoint of the selected tick, or the recording the session kept, as JSON. */
  function export_(kind: "checkpoint" | "replay") {
    const { at: where, session } = chosen()
    if (kind === "replay") return encode(need(session.recording(), "This session does not record"))
    return save(session.program, need(opened ? undefined : current()?.commits.get(where), "No commit for this tick"))
  }

  function need<A>(value: A | undefined | null, why: string): A {
    if (value === undefined || value === null) throw new Error(why)
    return value
  }

  /** Open a checkpoint or a recording and browse it beside the game. The selected session says which game it is of. */
  function read(text: string) {
    const program = need(sessionAt(at), "Select a session to read the file against").program
    const parsed: unknown = JSON.parse(text)
    const format = typeof parsed === "object" && parsed !== null && "format" in parsed ? parsed.format : undefined
    const found = format === checkpointFormat ? loaded(load(program, text)) : replayed(program, recordingIn(text))
    // What cannot be shown is not opened, and the panel stays where it was.
    found.state(found.last)
    opened = found
    tick = found.last
    held = true
    view.reset()
    error = ""
  }

  function recordingIn(text: string): Recording {
    const decoded = Effect.runSyncExit(decode(text))
    if (Exit.isFailure(decoded)) throw new Error("Not a checkpoint or a recording")
    return decoded.value
  }

  const loaded = (state: State): Opened =>
    ({ label: "Checkpoint of tick " + state.tick, first: state.tick, last: state.tick, state: () => state })

  /** A recording, replayed to whichever tick the slider asks for. Every tick is recomputed from the nearest anchor. */
  function replayed(program: Program, recording: Recording): Opened {
    const last = recording.start + recording.ticks.length
    let known: State | undefined
    return {
      label: "Replay of " + recording.game + " · " + recording.ticks.length + " ticks",
      first: recording.start,
      last,
      state(target) {
        if (known?.tick === target) return known
        const exit = Effect.runSyncExit(over(program, recording, { at: target, seek: true }))
        if (Exit.isFailure(exit)) throw new Error("Cannot replay tick " + target)
        return known = exit.value.state
      }
    }
  }

  /** Show one tick of the window or of the opened file. A tick the window no longer holds is left alone. */
  function goto(target: number) {
    held = true
    if (opened) {
      const wanted = Math.min(opened.last, Math.max(opened.first, target))
      try {
        opened.state(wanted)
        tick = wanted
        error = ""
      } catch (cause) {
        error = cause instanceof Error ? cause.message : "Cannot replay this tick"
      }
      return true
    }
    entries = tracked.entries()
    if (!entryAt(target)) return false
    tick = target
    error = ""
    return true
  }

  function step(by: 1 | -1) {
    // Past the newest retained tick, a paused host runs one more. A session a test steps has no clock to ask.
    if (!goto(tick + by) && by === 1 && live !== undefined) {
      held = false
      live.clock.pause()
      live.clock.step()
    }
    render()
  }

  el("launcher").onclick = () => {
    show(true)
    el("pause").focus()
  }
  el("close").onclick = () => show(false)
  // The browser dismisses an outside click inside the iframe. Dismiss on a return to the game too.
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
    el(name).onclick = () => {
      tab = name
      view.reset()
      render()
    }
  }
  el("query").oninput = el("kind").onchange = () => {
    view.reset()
    render()
  }
  picker.onchange = () => {
    at = picker.value
    opened = undefined
    view.reset()
    render()
  }
  el("pause").onclick = () => {
    if (held || opened || live?.clock.paused) resume()
    else {
      held = true
      live?.clock.pause()
      entries = tracked.entries()
      tick = entries.at(-1)?.tick ?? tick
    }
    render()
  }
  el("previous").onclick = () => step(-1)
  el("next").onclick = () => step(1)
  el("latest").onclick = () => {
    resume()
    render()
  }
  cursor.oninput = () => {
    goto(cursor.valueAsNumber)
    render()
  }
  // Clearing drops the window and the selection. A paused game stays paused, so the next tick is still the user's.
  el("clear").onclick = () => {
    tracked.clear()
    held = false
    opened = undefined
    error = ""
    view.reset()
    rendered = -1
    render()
  }
  el("load").onclick = () => file.click()
  file.onchange = () => {
    const chosen = file.files?.[0]
    file.value = ""
    if (!chosen) return
    chosen.text().then(text => {
      try {
        read(text)
      } catch (cause) {
        error = cause instanceof Error ? cause.message : "Could not open this file"
      }
      render()
    }).catch(() => {
      error = "Could not read this file"
      render()
    })
  }
  el("checkpoint").onclick = () => download("checkpoint")
  el("replay").onclick = () => download("replay")
  el("report").onclick = () => download("profile")
  show(options.open ?? false)

  // A live panel refreshes on its own, slower than the game, and never under a press on the rows a refresh replaces.
  // The profile keeps its controls.
  const timer = win.setInterval(() => {
    if (main.hidden || (tab !== "profile" && view.active)) return
    if (!held && !opened) render()
    else collisions?.paint()
  }, 100)

  return {
    show,
    report: () => tracked.report(),
    checkpoint: () => export_("checkpoint"),
    recording: () => need(chosen().session.recording(), "This session does not record"),
    dispose() {
      win.clearInterval(timer)
      collisions?.show(false)
      live?.clock.resume()
      host.remove()
      entries = []
    }
  }
}
