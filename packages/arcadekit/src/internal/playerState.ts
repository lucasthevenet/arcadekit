import * as Schema from "effect/Schema"
import type * as Player from "../Player.js"
import { freeze, sync } from "./data.js"
import { registry, tagOf } from "./protocol.js"
import * as Timing from "./timing.js"

export type Tagged = { readonly _tag: string }
export type Roster = readonly Player.Status[]

// Erase the heterogeneous model only after Scene.logic has checked the binding.
export interface Binding {
  readonly logic: {
    readonly spec: Player.Spec
    readonly program: {
      readonly init: (ctx: unknown) => unknown
      readonly step?: (ctx: unknown) => unknown
      readonly update?: Record<string, (ctx: unknown, message: Tagged) => unknown>
    }
  }
  readonly options: {
    readonly props: (state: { props: unknown }, slot: number) => unknown
    readonly random?: boolean
    readonly onEmit?: Record<string, (fact: Tagged, source: Player.Active) => Tagged | undefined>
  }
}

export interface Member extends Timing.Timing<Tagged> {
  readonly member: string
  readonly props: unknown
  readonly model: unknown
  /** Number of active ticks. Reservations pause the timer queue, never the arena clock. */
  readonly tick: number
}
export type Members = readonly (Member | null)[]
export interface Snapshot {
  readonly roster: Roster
  readonly members: Members
}

const strict = { onExcessProperty: "error" } as const
const disabled = () => { throw new TypeError("Enable random on the player binding to draw randomness") }
const noRandom = Object.assign(disabled, { for: disabled })

export function lifecycle({ logic: { spec, program }, options }: Binding) {
  const { name, version = 1, messages = [] } = spec
  const random = options.random ?? false
  if (typeof random !== "boolean" || typeof options.props !== "function") throw new TypeError("Invalid player binding")
  const model = Schema.decodeUnknownSync(Schema.toType(spec.model), strict)
  const props = Schema.decodeUnknownSync(Schema.toType(spec.props ?? Schema.Record(Schema.String, Schema.Never)), strict)
  const types = registry("Message", messages)
  const submissions = new Set(messages.filter(m => m.source === "player").map(m => m.tag))
  const codecs = new Map(messages.map(m => [m.tag, {
    encode: Schema.encodeUnknownSync(m, strict), decode: Schema.decodeUnknownSync(m, strict)
  }]))
  const uint = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 0xffff_ffff }))
  const section = Schema.Struct({
    format: Schema.Literal(1), name: Schema.Literal(name), version: Schema.Literal(version), random: Schema.Literal(random),
    slots: Schema.Array(Schema.NullOr(Schema.Struct({
      member: Schema.String, model: spec.model, tick: Schema.Int, randomState: uint, ...Timing.fields
    })))
  })
  const encode = Schema.encodeUnknownSync(section, strict), decode = Schema.decodeUnknownSync(section, strict)

  function verify(message: Tagged) {
    const tag = tagOf(message)
    if (submissions.has(tag) || !types.get(tag)?.check(message)) throw new TypeError("Invalid player game message " + tag)
  }
  function derive(arena: unknown, slot: number) {
    const value = options.props({ props: arena }, slot)
    sync(value)
    return freeze(props(value))
  }
  function validate(value: unknown) {
    sync(value)
    model(value)
    return freeze(value)
  }
  function begin(tick: number, previous: number | Member) {
    const timing = Timing.begin(tick, previous, verify)
    if (!random) timing.api.random = noRandom
    return timing
  }

  function admit(roster: Roster, arena: unknown, seed: number, tick: number, previous?: Members): Members {
    return Object.freeze(roster.map(({ slot, member }) => {
      if (member === null) return null
      const prior = previous?.[slot]
      if (prior?.member === member) return prior
      const initial = random ? Timing.split(seed, JSON.stringify([name, slot, member, tick])) : 0
      const timing = begin(0, initial)
      try {
        const self = Object.freeze({ slot, member })
        const props = derive(arena, slot)
        const model = validate(program.init({ self, props, ...timing.api }))
        return Object.freeze({ member, props, model, tick: 0, ...timing.finish() })
      } finally {
        timing.close()
      }
    }))
  }

  function checkpoint(members: Members) {
    return encode({
      format: 1, name, version, random,
      slots: members.map(m => m && ({
        member: m.member, model: m.model, tick: m.tick, randomState: m.randomState,
        ...(m.randomSeed !== m.randomState && { randomSeed: m.randomSeed }),
        ...(m.streams.length && { streams: m.streams }),
        ...(m.timers.length && { timers: m.timers.map(t => ({
          ...t, message: codecs.get(t.message._tag)!.encode(t.message)
        })) })
      }))
    })
  }

  function restore(raw: unknown, roster: Roster, arena: unknown, tick: number): Members {
    const { slots } = decode(raw)
    if (slots.length !== roster.length) throw new TypeError("Invalid player state count")
    return freeze(slots.map((m, slot) => {
      if ((m?.member ?? null) !== roster[slot]!.member) throw new TypeError("Invalid player state owner")
      if (!m) return null
      if (m.tick < 0 || m.tick > tick || (!random && (m.randomState || m.randomSeed || m.streams))) {
        throw new TypeError("Invalid player timing state")
      }
      const timing = Timing.restore(m, value => {
        const message = codecs.get(tagOf(value))?.decode(value)
        if (!message) throw new TypeError("Unknown player timer")
        verify(message)
        return message
      })
      return { member: m.member, props: derive(arena, slot), model: m.model, tick: m.tick, ...timing }
    }))
  }
  return { admit, submissions, begin, verify, validate, checkpoint, restore }
}

/** Expose immutable models while keeping timer queues, random streams and derived props out of handlers. */
export function view(roster: Roster, members?: Members) {
  if (!members) return roster
  return Object.freeze(roster.map(p => {
    const member = members[p.slot]
    return member ? Object.freeze({ ...p, model: member.model }) : p
  }))
}
