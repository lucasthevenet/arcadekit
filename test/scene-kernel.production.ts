/**
 * The second `KernelDriver`: the production kernel behind the same conformance suite that runs against the model in
 * `scene-kernel-model`. It adapts three vocabularies and nothing else, so a check that passes here passes
 * against the code the package ships.
 *
 * - Scene records. The model's `Scene` and the kernel's compiled record are the same shape, so the adapter is a cast.
 * - Frames. The model calls a message from outside the tick a `note`; the shipped frame calls it a `message`.
 * - Devices. The model samples two snapshots; the package samples an ordered stream, so the snapshots are replayed
 *   into a real `Input.sampler`, which is what makes the press and press-group checks test production code.
 */
import * as Context from "effect/Context"
import { Input as Pads } from "arcadekit"
import type { KernelDriver, Machine, Peer } from "./scene-kernel-model/driver.ts"
import type { Bindings, Choices, Devices } from "./scene-kernel-model/host.ts"
import type { Fact, Frame, Input, Note, Probe, Program, State } from "./scene-kernel-model/kernel.ts"
import { program } from "../packages/arcadekit/src/internal/kernel/program.js"
import type { Frame as Shipped, Input as Carried, Record_, State as Committed } from "../packages/arcadekit/src/internal/kernel/records.js"
import { machine, peer } from "./scene-peers.ts"

const idle: Devices = { down: [] }

const carry = (frame: Frame): Shipped =>
  ({ actions: frame.actions, groups: frame.groups, messages: frame.notes as unknown as Shipped["messages"] })
const report = (frame: Shipped): Frame => ({
  actions: frame.actions as Frame["actions"],
  groups: frame.groups,
  notes: frame.messages as unknown as readonly Note[]
})
const given = (input: Input): Carried => ({
  roster: input.roster,
  frames: Object.fromEntries(Object.entries(input.frames).map(([player, frame]) => [player, carry(frame)])),
  ...(input.confirmed && { confirmed: input.confirmed }),
  ...(input.authority !== undefined && { authority: input.authority })
})
const taken = (input: Carried): Input => ({
  roster: input.roster,
  frames: Object.fromEntries(Object.entries(input.frames).map(([player, frame]) => [player, report(frame)]))
})
/** The kernel's facts and models are opaque; the checks read them as JSON. */
const watched = (probe: Probe | undefined) => ({
  ...(probe?.reverse !== undefined && { reverse: probe.reverse }),
  ...(probe?.mail && { mail: probe.mail }),
  ...(probe?.emitted && { emitted: (fact: { readonly tag: string }) => probe.emitted!(fact as Fact) })
})

/**
 * Replay two device snapshots into a sampler. The sources that were already down are settled with one discarded
 * sample, so only this tick's edges remain, and a tap goes down and up before the sample that reports it. A choice
 * comes from no device, so it joins the sampled frame as a click does.
 */
function sample(bindings: Bindings, before: Devices, now: Devices, choices: Choices = {}): Frame {
  const actions = Object.entries(bindings).map(([id, sources]) =>
    ({ id, control: Pads.button(sources.map(source => Pads.key(source))) }))
  const seat = Pads.sampler({ actions })
  for (const source of before.down) seat.key(source, true)
  seat.sample()
  for (const source of now.down) if (!before.down.includes(source)) seat.key(source, true)
  for (const source of before.down) if (!now.down.includes(source)) seat.key(source, false)
  for (const source of now.tapped ?? []) {
    seat.key(source, true)
    seat.key(source, false)
  }
  const { actions: sampled, groups } = seat.sample()
  const made = Object.entries(choices).flatMap(([id, all]) => all.map(data => ({ id, data })))
  return report(Pads.raise({ ...Pads.neutral, actions: { ...now.axes, ...sampled }, groups }, ...made))
}

/** `machine` and `peer` drive the kernel directly, so they need the program behind an adapter, not the adapter. */
const compiled = new WeakMap<Program, ReturnType<typeof program>>()
const behind = (adapter: unknown) => compiled.get(adapter as Program)!

export const productionDriver: KernelDriver = {
  program(root, options = {}) {
    const kernel = program(root as unknown as Record_, { services: Context.empty(), ...options })
    const made: Program = {
      start: (roster, seed) => kernel.start(roster, seed) as unknown as State,
      tick: (state, input, probe) =>
        kernel.tick(state as unknown as Committed, given(input), watched(probe)) as unknown as State,
      pass: (state, input, path, player) =>
        report(kernel.pass(state as unknown as Committed, given(input), path, player))
    }
    compiled.set(made, kernel)
    return made
  },
  sample,
  predict: frame => report(Pads.predict(carry(frame))),
  machine(local, simulation, path, bindings, seats) {
    const inner = machine(behind(local), behind(simulation), path, seats)
    let before: Readonly<Record<string, Devices>> = {}
    const made: Machine = {
      get shell() { return inner.shell as unknown as State },
      get state() { return inner.state as unknown as State },
      get recording() { return inner.recording.map(taken) },
      tick(devices, choices = {}) {
        const raw = Object.fromEntries(seats.map(seat =>
          [seat, carry(sample(bindings, before[seat] ?? idle, devices[seat] ?? idle, choices[seat]))]))
        before = devices
        inner.tick(raw)
      }
    }
    return made
  },
  peer(simulation, start, truth, own, delay) {
    const run = peer(behind(simulation), start as unknown as Committed, truth.map(given), own, delay)
    const made: Peer = {
      state: run.state as unknown as State,
      mispredicted: run.mispredicted,
      heard: run.heard as readonly Fact[]
    }
    return made
  },
  neutral: report(Pads.neutral),
  idle
}
