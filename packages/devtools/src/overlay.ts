/**
 * The inspector panel of a game: the transport, the tick window, the tabs and the exports.
 *
 * It reads a window the tracker retains, so scrubbing never asks the game to run a tick again. The page draws the
 * selected tick from the same window.
 */
import * as Effect from "effect/Effect"
import type { Session } from "arcadekit"
import { Inspect } from "arcadekit/inspect"
import { Replay } from "arcadekit/replay"
import { charts } from "./profileView.js"
import type { Options } from "./DevTools.js"
import type { Report } from "./Profiler.js"
import { overlay as collisionOverlay } from "./collisionOverlay.js"
import type { Dock } from "./dock.js"
import type { Kept } from "./games.js"
import { icon } from "./icons.js"
import { hostOf, hzOf, linesOf, sessionsOf, type Simulation, type Source } from "./source.js"
import type { Entry } from "./tracking.js"
import { type Frame, type Tab, views } from "./views.js"

/** A checkpoint or a recording the panel opened from a file, browsed beside the live game at a tick of its own. */
interface Opened {
  readonly label: string
  readonly first: number
  readonly last: number
  tick: number
  readonly state: (tick: number) => Session.State
}

/** One game in the window. */
export interface Panel {
  readonly report: () => Report
  readonly checkpoint: () => string
  readonly recording: () => Replay.Recording
  /** The part it shows. */
  readonly at: string
  readonly look: (part: string) => void
  /** The options with what the user chose since, for the panel of the next game. */
  readonly settings: Options
  readonly dispose: () => void
}

const tabs = ["nodes", "activity", "world", "profile"] as const

/** Why a session of a page has no nodes to show, by how it stands with its room. */
const silent: Readonly<Record<Session.Link["status"], string>> = {
  connecting: "The room has not answered yet.",
  live: "Another machine runs this match.",
  lost: "The link to the room is lost.",
  desynced: "This machine and its peers disagreed.",
  refused: "The room said no, or the versions differ."
}

/**
 * Fill the window with one game, from a part of it on. `shows` hears which part that is with each draw. What the panel
 * adds to the window goes with `dispose`, so that the window can take another game.
 */
export function panel(
  dock: Dock, source: Source, kept: Kept, options: Options, part: string, shows: (part: string) => void
): Panel {
  const { doc, el, main, owner } = dock
  const { cursor, tracked } = kept
  const win = owner.defaultView!
  const gone = new AbortController(), { signal } = gone
  const button = (id: string) => el(id) as HTMLButtonElement
  const on = (id: string, event: string, listener: () => void) => el(id).addEventListener(event, listener, { signal })
  const filters = doc.querySelector<HTMLElement>(".filters")!
  const slider = doc.querySelector<HTMLInputElement>("#cursor")!
  const file = doc.querySelector<HTMLInputElement>("#file")!
  const live = hostOf(source)
  const hz = hzOf(source, options.hz)

  let tab: Tab | "profile" = options.tab ?? "nodes"
  let entries: readonly Entry[] = []
  /** The tick it shows: that of the opened file, else where the cursor of the game is. */
  let tick = 0
  let at = part
  let error = ""
  /** The newest tick that the timeline shows. */
  let rendered: number | undefined
  let opened: Opened | undefined
  /** How many rows the ticks of the timeline have. */
  let rows = 0
  /** The moves of the cursor that it has drawn. */
  let moves = 0

  /** Read the window again, and go where the cursor is. */
  function refresh() {
    entries = tracked.entries()
    tick = opened?.tick ?? cursor.held ?? entries.at(-1)?.tick ?? tick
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
      at, entries, logs: kept.logs,
      nodes: () => page ? Inspect.nodes(page) : state ? Inspect.nodes(state.game) : [],
      // Only the node that is open asks, so a tick in the past is restored once.
      before: node => before && Inspect.nodes(before.game).find(it => it.id === node),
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
  }, signal)
  // The overlay belongs to the page, over the game's own canvas, not to the panel's own document.
  const collisions = options.collisions === undefined ? undefined
    : collisionOverlay(owner, options.collisions, () => {
      if (opened) return { tick, solvers: linesOf(opened.state(tick).game) }
      const commits = [...entryAt(tick)?.commits.values() ?? []]
      return { tick, solvers: [...live ? linesOf(live.page) : [], ...commits.flatMap(({ game }) => linesOf(game))] }
    })
  const graphs = charts(doc, live !== undefined, collisions, render, target => {
    goto(target)
    render()
  })

  /** Say which part the panel shows. A session that is gone leaves its page. */
  function tell() {
    if (!live?.page.sessions.has(at)) at = ""
    shows(at)
  }

  function transport() {
    const first = entries[0]?.tick ?? tick
    const last = entries.at(-1)?.tick ?? tick
    const lowest = opened?.first ?? first
    const highest = opened?.last ?? last
    const held = cursor.held !== undefined, paused = opened !== undefined || cursor.paused
    const status = el("status")
    status.textContent = opened ? "Opened" : tick < last ? "History" : paused ? live ? "Paused" : "Frozen" : "Live"
    status.className = paused ? "idle" : "live"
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
    slider.min = String(lowest)
    slider.max = String(highest)
    slider.value = String(tick)
    slider.disabled = highest === lowest
    slider.setAttribute("aria-valuetext", "Tick " + tick)
    const span = highest - lowest
    el("played").style.width = (span ? (tick - lowest) / span * 100 : 100) + "%"
    el("oldest").textContent = String(lowest)
    el("newest").textContent = String(highest)
    el("tick").textContent = "Tick " + tick
    el("rate").textContent = hz + " Hz"
    el("range").textContent = span + (span === 1 ? " tick" : " ticks")
    el("notice").textContent = error || (opened ? opened.label
      : cursor.undrawn ? "The page cannot draw this tick" : live === undefined && held ? "Game runs on" : "")
    el("count").textContent = String(rows + kept.logs().length)
    el("checkpoint").hidden = tab === "profile"
    el("replay").hidden = tab === "profile" || opened !== undefined
    el("report").hidden = tab !== "profile"
  }

  function timeline() {
    rows = 0
    // A busy game emits thousands of rows. One mark per rail pixel is all the rail can show.
    const marks = new Map<number, string>()
    const markers = doc.createDocumentFragment()
    const span = (entries.at(-1)?.tick ?? 0) - (entries[0]?.tick ?? 0)
    for (const entry of entries) {
      rows += entry.rows.length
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
  }

  function render() {
    if (main.hidden) return
    refresh()
    moves = cursor.moves
    if (rendered !== tracked.latest) {
      rendered = tracked.latest
      timeline()
    }
    tell()
    transport()
    for (const name of tabs) el(name).setAttribute("aria-pressed", String(tab === name))
    filters.hidden = tab !== "activity"
    if (tab === "profile") graphs.draw(tracked.report(), tick, opened !== undefined || cursor.held !== undefined)
    else view.draw(tab, frame())
    collisions?.paint()
  }

  function shown(open: boolean) {
    collisions?.show(open)
    if (open) render()
    else {
      leave()
      entries = []
      el("content").replaceChildren()
    }
  }

  /** Close the file, and show where the cursor is. */
  function shut() {
    opened = undefined
    error = ""
    view.reset()
  }

  function resume() {
    shut()
    cursor.resume()
  }

  function leave() {
    shut()
    cursor.release("panel")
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
    if (kind === "replay") return Replay.encode(need(session.recording(), "This session does not record"))
    refresh()
    return Inspect.save(session, need(opened ? undefined : entryAt(tick)?.commits.get(where), "No commit for this tick"))
  }

  function need<A>(value: A | undefined | null, why: string): A {
    if (value === undefined || value === null) throw new Error(why)
    return value
  }

  /** Open a checkpoint or a recording and browse it beside the game. The selected session says which game it is of. */
  function read(text: string) {
    const session = need(sessionAt(at), "Select a session to read the file against")
    const { _tag, first, last, state } = Effect.runSync(Inspect.open(session, text))
    const found: Opened = {
      label: _tag === "Checkpoint"
        ? "Checkpoint of tick " + first
        : "Replay of " + session.program.name + " · " + (last - first) + " ticks",
      first, last, tick: last, state: tick => Effect.runSync(state(tick))
    }
    // What cannot be shown is not opened, and the panel stays where it was.
    found.state(last)
    shut()
    opened = found
  }

  /** Show one tick of the opened file, or hold the game on one of its window. */
  function goto(target: number) {
    error = ""
    if (opened === undefined) {
      cursor.hold("panel", target)
      return
    }
    const wanted = Math.min(opened.last, Math.max(opened.first, target))
    try {
      opened.state(wanted)
      opened.tick = wanted
    } catch (cause) {
      error = cause instanceof Error ? cause.message : "Cannot replay this tick"
    }
  }

  function step(by: 1 | -1) {
    if (opened) goto(opened.tick + by)
    else cursor.step("panel", by)
    render()
  }

  for (const name of tabs) {
    on(name, "click", () => {
      tab = name
      view.reset()
      render()
    })
  }
  function filter() {
    view.reset()
    render()
  }
  on("query", "input", filter)
  on("kind", "change", filter)
  on("pause", "click", () => {
    if (opened || cursor.paused) resume()
    else cursor.hold("panel")
    render()
  })
  on("previous", "click", () => step(-1))
  on("next", "click", () => step(1))
  on("latest", "click", () => {
    resume()
    render()
  })
  on("cursor", "input", () => {
    goto(slider.valueAsNumber)
    render()
  })
  // Clearing drops the window and the selection. A paused game stays paused, so the next tick is still the user's.
  on("clear", "click", () => {
    shut()
    kept.clear()
    rendered = undefined
    render()
  })
  on("load", "click", () => file.click())
  on("file", "change", () => {
    const chosen = file.files?.[0]
    file.value = ""
    if (!chosen) return
    chosen.text().then(text => {
      // The window shows another game by now.
      if (signal.aborted) return
      try {
        read(text)
      } catch (cause) {
        error = cause instanceof Error ? cause.message : "Could not open this file"
      }
      render()
    }).catch(() => {
      if (signal.aborted) return
      error = "Could not read this file"
      render()
    })
  })
  on("checkpoint", "click", () => download("checkpoint"))
  on("replay", "click", () => download("replay"))
  on("report", "click", () => download("profile"))

  // A live panel refreshes on its own, slower than the game, and never under a press on the rows a refresh replaces.
  // The profile keeps its controls.
  const timer = win.setInterval(() => {
    // An agent can stop the game while the panel is minimized, and then the launcher says why it stands still.
    el("launch").textContent = cursor.paused ? "Paused" : "Inspect"
    if (main.hidden || (tab !== "profile" && view.active)) return
    if (!opened && (cursor.held === undefined || cursor.moves !== moves)) render()
    else {
      tell()
      collisions?.paint()
    }
  }, 100)

  function dispose() {
    gone.abort()
    win.clearInterval(timer)
    collisions?.show(false)
    el("launch").textContent = "Inspect"
    leave()
    el("content").replaceChildren()
  }

  try {
    main.classList.remove("bare")
    dock.start(shown)
  } catch (cause) {
    dispose()
    throw cause
  }
  return {
    report: () => tracked.report(),
    checkpoint: () => export_("checkpoint"),
    recording: () => need(chosen().session.recording(), "This session does not record"),
    get at() { return at },
    look(part: string) {
      at = part
      opened = undefined
      view.reset()
      render()
    },
    get settings(): Options {
      return {
        ...options, tab,
        ...(options.collisions && { collisions: { ...options.collisions, visible: collisions!.enabled } })
      }
    },
    dispose
  }
}
