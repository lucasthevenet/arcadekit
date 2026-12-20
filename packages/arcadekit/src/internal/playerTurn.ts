import type * as Player from "../Player.js"
import { freeze, sync } from "./data.js"
import type { Emission } from "./emission.js"
import { handler, registry, tagOf } from "./protocol.js"
import { lifecycle, type Binding, type Snapshot, type Tagged } from "./playerState.js"
import * as Update from "./update.js"

export function compile(binding: Binding) {
  const state = lifecycle(binding)
  const { logic: { spec, program }, options: { onEmit = {} } } = binding
  const facts = registry("Event", spec.events ?? [])
  for (const [tag, fn] of Object.entries(onEmit)) {
    if (!facts.has(tag) || typeof fn !== "function") throw new TypeError("Unknown player event mapping " + tag)
  }
  const updates = program.update ?? {}

  function begin(
    { roster, members }: Snapshot, samples: readonly { readonly input: unknown }[], tick: number, dt: number,
    react: (message: Tagged, index: number) => void
  ) {
    const events: Tagged[][] = roster.map(() => [])
    const emissions: Emission[][] = roster.map(() => [])
    const active = roster.map(self => {
      const member = members[self.slot]
      if (!self.present || !member) return
      const timing = state.begin(member.tick + 1, member)
      return { self, member, timing, model: member.model }
    })
    let sent = 0, mapped = 0, depth = 0
    let readers: readonly Player.Status[] | undefined
    function read() {
      return readers ??= Object.freeze(roster.map(p => {
        const { slot } = p
        const current = active[slot] ?? members[slot]
        return Object.freeze({ ...p, input: samples[slot]!.input, ...(current && { model: current.model }) })
      }))
    }

    function invoke(slot: number, source: Emission["source"], index: number, message?: Tagged) {
      const actor = active[slot]
      if (!actor) throw new TypeError("Expected a present player")
      if (++depth > 32) throw new TypeError("Player message nesting limit exceeded")
      try {
        const { self, member, timing, model } = actor
        const ctx = Object.assign(Update.result(model), timing.api, {
          self, props: member.props, input: samples[slot]!.input, tick, dt
        })
        const result = message
          ? handler(updates, message._tag)(ctx, freeze(message))
          : program.step!(ctx)
        sync(result)
        const plan = Update.unpack(result)
        if (plan.commands.length || plan.writes.length || plan.sends.length) throw new TypeError("Invalid player operation")
        actor.model = state.validate(plan.model)
        if (actor.model !== model) readers = undefined
        if (!plan.events.length) return
        const start = events[slot]!.length
        for (const fact of plan.events) {
          if (!facts.get(tagOf(fact))?.check(fact)) throw new TypeError("Invalid player event " + tagOf(fact))
          events[slot]!.push(freeze(fact))
        }
        emissions[slot]!.push({ source, index, start, count: plan.events.length })
        for (const fact of plan.events) {
          if (!Object.hasOwn(onEmit, fact._tag)) continue
          const mappedMessage = onEmit[fact._tag]!(fact, self)
          sync(mappedMessage)
          if (mappedMessage !== undefined) react(mappedMessage, mapped++)
        }
      } finally {
        depth--
      }
    }

    return {
      read,
      submit(slot: number, message: Tagged, index: number) { invoke(slot, "Submission", index, message) },
      send(slot: number, message: Tagged) {
        if (!Number.isSafeInteger(slot) || !roster[slot]) throw new RangeError("Invalid player slot")
        state.verify(message)
        if (active[slot]) invoke(slot, "Send", sent++, message)
      },
      timers() {
        for (const actor of active) if (actor) {
          for (const [index, timer] of actor.timing.due.entries()) invoke(actor.self.slot, "Timer", index, timer.message)
        }
      },
      step() {
        if (program.step) for (const actor of active) if (actor) invoke(actor.self.slot, "Step", 0)
      },
      finish() {
        return Object.freeze(members.map((m, slot) => {
          const actor = active[slot]
          return actor && m ? Object.freeze({
            ...m, model: actor.model, tick: m.tick + 1, ...actor.timing.finish()
          }) : m
        }))
      },
      output() { return { playerEvents: freeze(events), playerEmissions: freeze(emissions) } },
      close() { for (const actor of active) actor?.timing.close() }
    }
  }
  return { ...state, begin }
}
