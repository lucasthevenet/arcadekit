import { replay as replayFormat } from "../internal/formats.js"
import type * as Message from "../Message.js"
import type * as Scene from "../Scene.js"
import { freeze } from "../internal/data.js"
import { Trace, type Commit, type Sample, type Source } from "../internal/trace.js"
import { RecordingError, type Recording } from "../replay/format.js"
import { encodeTick } from "../replay/record.js"
import { hash } from "../replay/Snapshot.js"

export interface Entry {
  readonly sample: Sample
  readonly commit?: Commit
}

export type Instance = Sample["scenes"][number]

export interface Item {
  readonly tick: number
  readonly kind: "Message" | "Event" | "Transition" | "Failed"
  readonly name: string
  readonly scene: string
  readonly id?: number
  readonly value: unknown
}

const activity = new WeakMap<Entry, { readonly rows: readonly Item[]; readonly marker: Item["kind"] | undefined }>()

/** Only expand activity once per visible tick, outside the simulation loop. */
export function items(entry: Entry) {
  const cached = activity.get(entry)
  if (cached) return cached
  const rows = collect(entry)
  const marker = rows.find(a => a.kind === "Failed") ?? rows.at(-1)
  const result = { rows, marker: marker?.kind }
  activity.set(entry, result)
  return result
}

function collect(entry: Entry): Item[] {
  const { commit } = entry
  if (!commit) return []
  const { tick } = commit
  const result: Item[] = []
  for (const { slot, frame } of commit.frames) {
    const source = { tick, id: slot.id, scene: slot.scene.spec.name }
    for (const scheduled of frame.scheduled) {
      const r = scheduled.receipt as Scene.Receipt<Message.Any>
      result.push({
        ...source, kind: "Message",
        name: scheduled.key + " → " + r.message._tag, value: scheduled
      })
    }
    for (const receipt of frame.receipts as readonly Scene.Receipt<Message.Any>[]) {
      result.push({
        ...source, kind: "Message",
        name: receipt.message._tag, value: receipt
      })
    }
    function events(facts: readonly { readonly _tag?: unknown }[], origins: typeof frame.emissions, path?: readonly unknown[]) {
      let range = 0
      for (const [index, event] of facts.entries()) {
        const origin = origins?.[range]
        if (origin && index + 1 === origin.start + origin.count) range++
        result.push({
          ...source, kind: "Event", name: String(event._tag),
          value: { event, origin, ...(path && { path }) }
        })
      }
    }
    if (slot.id === 0) frame.childEvents?.forEach(group => events(group.events, group.emissions, group.path))
    events(frame.events, frame.emissions)
  }
  const move = commit.frames.flatMap(f => f.frame.commands ?? []).find(c => "_tag" in c)
  if (move || commit.failed || commit.edited) {
    const scene = move && "target" in move ? move.target.scene.spec.name : entry.sample.name
    result.push({
      tick, scene, kind: commit.failed ? "Failed" : "Transition",
      name: move?._tag ?? (commit.failed ? "Load failed" : "Children"),
      value: {
        status: commit.failed ? "Failed" : !commit.pending ? "Applied" : "Pending",
        ...(commit.edited && { scenes: entry.sample.scenes.map(({ id, name, status }) => ({ id, name, status })) }),
        ...(move && "target" in move && { key: move.target.keys[0] })
      }
    })
  }
  return result
}

/** Retain the starting checkpoint plus at most size completed ticks. Never retain a live slot. */
export function history(source: Source, size: number) {
  if (!Number.isSafeInteger(size) || size < 1) throw new RangeError("Expected a positive history size")
  const live = source[Trace]
  const entries = new Map<number, Entry>()
  let latest: number
  function clear() {
    const sample = live.sample()
    entries.clear()
    latest = sample.tick
    entries.set(sample.tick, { sample })
  }
  clear()
  const detach = live.subscribe(commit => {
    const frames = commit.frames.map(({ slot: { id, scene }, frame }) => ({ slot: { id, scene, state: frame.state }, frame }))
    const sample = live.sample()
    entries.set(commit.tick, { sample, commit: { ...commit, frames } })
    latest = sample.tick
    if (entries.size > size + 1) {
      const anchor = latest - size
      entries.delete(anchor - 1)
      entries.set(anchor, { sample: entries.get(anchor)!.sample })
    }
  })
  return {
    clear,
    get latest() { return latest },
    current: () => entries.get(latest)!.sample,
    entries: () => Array.from(entries.values()),
    close() {
      detach()
      entries.clear()
    }
  }
}

export function recording(entries: readonly Entry[], build?: string): Recording {
  let tick = entries[0]!.sample.tick
  try {
    const start = entries[0]!.sample
    const checkpoint = start.checkpoint()
    const match = start.current.id !== 0
    const ticks = entries.slice(1).map(({ sample, commit }, index) => {
      tick = sample.tick
      return encodeTick(commit!, sample.checkpoint(), match, "hash", (index + 1) % 60 === 0)
    })
    return freeze({
      format: replayFormat, random: "lcg32/1", worlds: "hash", ...(build === undefined ? {} : { build }),
      initial: {
        tick: start.tick, checkpoint, hash: hash(checkpoint),
        ...(start.pending === undefined ? {} : { pending: start.pending })
      },
      ticks, endTick: tick
    })
  } catch (cause) {
    throw new RecordingError({ tick, cause })
  }
}
