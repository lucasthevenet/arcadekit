import { Trace, type Probe, type Sample, type Source } from "../internal/trace.js"
import type { Frame, Memory, Network, Options, Report, Step, System, Tick } from "./Profiler.js"
import { counters } from "./traffic.js"

function ring<A>(limit: number) {
  const values: A[] = []
  let cursor = 0
  return {
    add(value: A) {
      values[cursor] = Object.freeze(value)
      cursor = (cursor + 1) % limit
    },
    read: () => Object.freeze(values.slice(cursor).concat(values.slice(0, cursor))),
    clear() { values.length = cursor = 0 }
  }
}

export function metrics(instance: Sample["scenes"][number]) {
  return instance.scene.spec.world?.["~arcadekit/World"].metrics?.((instance.state as { world?: unknown }).world)
}

function memory(sample: Sample, heapUsed: number | undefined): Memory {
  let entities = 0, slots = 0, columnBytes = 0, physicsBytes = 0, bodies = 0, contacts = 0
  for (const instance of sample.scenes) {
    const world = metrics(instance)
    if (!world) continue
    entities += world.entities
    slots += world.slots
    columnBytes += world.columnBytes
    for (const solver of world.physics) {
      physicsBytes += solver.bytes
      bodies += solver.bodies
      contacts += solver.contacts
    }
  }
  return Object.freeze({
    entities, slots, columnBytes, physicsBytes, bodies, contacts,
    ...(heapUsed !== undefined && { heapUsed })
  })
}

const heap = () => (globalThis.performance as Performance & { memory?: { usedJSHeapSize: number } })?.memory?.usedJSHeapSize
const fields = [
  "sentPackets", "receivedPackets", "sentBytes", "receivedBytes", "backpressure",
  "lead", "rollbacks", "connections", "queued", "lostPackets", "rttMs"
] as const

export function recorder(source: Source, options: Options) {
  const limit = options.maxTicks ?? 300
  if (!Number.isSafeInteger(limit) || limit < 1) throw new RangeError("Expected a positive profile size")
  const live = source[Trace]
  const initial = live.sample()
  const budgetMs = 1000 / initial.scenes[0]!.scene.spec.clock.hz
  let latest = initial.tick
  let closed = false
  let sampleErrors = 0
  const ticks = ring<Tick>(limit)
  const frames = ring<Frame>(limit)
  const traffic = counters()
  const clock = options.now ?? (() => performance.now())
  const heapUsed = options.heapUsed ?? heap
  let previous: number | undefined
  let last = 0

  // External samplers are optional diagnostics. Bad data must never abort publication.
  function read<A>(fn: () => A): A | undefined {
    try { return fn() } catch { sampleErrors++ }
  }
  function valid(value: number | undefined, lower = 0) {
    if (value === undefined || (Number.isFinite(value) && value >= lower)) return value
    sampleErrors++
    return undefined
  }
  const now = () => last = valid(read(clock), last) ?? last

  function network(): Network | undefined {
    const { prediction, transport } = live.network
    if (!prediction && !transport && !options.network) return
    const output: Partial<Record<keyof Network, number>> = { ...prediction?.() }
    if (transport) Object.assign(output, traffic.read(), transport())
    const custom = options.network && read(options.network)
    if (custom) for (const key of fields) {
      const value = valid(read(() => custom[key]))
      if (value !== undefined) output[key] = value
    }
    return Object.keys(output).length ? Object.freeze(output) : undefined
  }

  // Predictions may be replaced, failed or published much later. Only a committed
  // frame can promote its measurements into the retained window.
  let pending = new WeakMap<object, Pick<Step, "ms" | "systems">>()
  const probe: Probe = {
    now, packet: traffic.packet, pressure: traffic.pressure,
    idle() { previous = undefined },
    begin() {
      const systems: System[] = []
      const origin = now()
      return {
        now,
        system(name, phase, start, end) {
          systems.push(Object.freeze({ name, phase, offsetMs: start - origin, ms: end - start }))
        },
        end(frame) {
          pending.set(frame, { ms: now() - origin, systems: Object.freeze(systems) })
        }
      }
    },
    draw(time, drawMs, { steps, dropped, backlog }) {
      const intervalMs = previous === undefined || time === undefined ? null : time - previous
      previous = time
      frames.add({ tick: latest, intervalMs, drawMs, steps, dropped, backlog })
    }
  }
  const release = live.instrument(probe)
  const detach = live.subscribe(commit => {
    latest = commit.tick
    const scenes: Step[] = []
    let total = 0
    for (const { slot, frame } of commit.frames) {
      const step = pending.get(frame) ?? pending.get(frame.events)
      if (!step) continue
      total += step.ms
      scenes.push(Object.freeze({ scene: slot.scene.spec.name, instance: slot.id, ...(slot.parentId !== undefined && { parent: slot.parentId }), ...step }))
      pending.delete(frame)
      pending.delete(frame.events)
    }
    const sample = live.sample()
    ticks.add({
      tick: latest, scenes: Object.freeze(scenes), ms: scenes.length === commit.frames.length ? total : null,
      memory: memory(sample, valid(read(heapUsed))), network: network()
    })
  })

  function report(): Report {
    const history = ticks.read()
    const display = frames.read()
    const durations = history.flatMap(tick => tick.ms === null ? [] : [tick.ms]).sort((a, b) => a - b)
    const current = closed ? undefined : network()
    return Object.freeze({
      format: 1, ticks: history, frames: display, network: current,
      summary: Object.freeze({
        budgetMs, meanMs: durations.reduce((sum, t) => sum + t, 0) / (durations.length || 1),
        p95Ms: durations[Math.ceil(durations.length * .95) - 1] ?? 0,
        peakMs: durations.at(-1) ?? 0,
        overBudget: durations.filter(t => t > budgetMs).length,
        dropped: display.reduce((sum, f) => sum + f.dropped, 0), sampleErrors
      })
    })
  }
  function clear() {
    ticks.clear()
    frames.clear()
    previous = undefined
    pending = new WeakMap()
    sampleErrors = 0
    traffic.reset()
  }
  return {
    report, clear,
    close() {
      if (closed) return
      closed = true
      detach()
      release()
      clear()
    }
  }
}
