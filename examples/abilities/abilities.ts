/**
 * Skybloom: three saplings, three spells and one pool of light.
 *
 * The simulation owns the ability state and the garden. Which island the keeper is aiming at is this machine's,
 * so it lives in the local scene around the session, which moves the aim on when a sunbeam finishes a tree.
 */
import { Result, Schema } from "effect"
import { Actions, Event, Message, Scene, Session } from "arcadekit"
import { Ability } from "arcadekit/abilities"

export const islands = [0, 1, 2] as const
export type Island = typeof islands[number]
const target = Schema.Literals(islands)
export const Spells = Ability.define({
  name: "Skykeeper",
  resources: { light: 9 },
  groups: { weather: 36 },
  abilities: {
    Rain: { target, group: "weather", cooldown: 18, charges: { max: 2, recharge: 156 } },
    Sunbeam: { target, group: "weather", windup: 30, channel: { pulses: 3, every: 27 }, recovery: 8 },
    Bloom: { cost: { light: 9 }, windup: 72, interruptible: false }
  }
})

const tree = Schema.Struct({
  wateredAt: Schema.NullOr(Schema.Int), growth: Schema.Literals([0, 1, 2, 3]), grewAt: Schema.NullOr(Schema.Int)
})
const model = Schema.Struct({
  spells: Spells.schema, trees: Schema.Tuple([tree, tree, tree]), bloomedAt: Schema.NullOr(Schema.Int)
})
export type Model = typeof model.Type
const seedling = () => ({ wateredAt: null, growth: 0 as const, grewAt: null })
const initial = (): Model => ({
  spells: Spells.initial({ light: 0 }), trees: [seedling(), seedling(), seedling()], bloomedAt: null
})
const request = { request: Spells.request }
class Started extends Event.make("Started", request) {}
class Interrupted extends Event.make("Interrupted") {}
class Pulsed extends Event.make("Pulsed", { pulse: Spells.pulse }) {}
class Blocked extends Event.make("Blocked", { reason: Spells.failure }) {}
class InvalidTarget extends Event.make("InvalidTarget") {}
export class Cast extends Message.player("Cast", { input: request }) {}
export class Cancel extends Message.player("Cancel") {}

// Target selection belongs to the view. The exact island is part of the recorded intent.
export function validTarget(m: Model, r: typeof Spells.request.Type) {
  if (m.bloomedAt !== null) return false
  if (r._tag === "Bloom") return true
  const tree = m.trees[r.target]
  return r._tag === "Rain" ? tree.wateredAt === null : tree.wateredAt !== null && tree.growth < 3
}

export const Skybloom = Scene.simulation({
  name: "Skybloom",
  model,
  messages: [Cast, Cancel],
  events: [Started, Blocked, InvalidTarget, Interrupted, Pulsed],
  shares: ({ model }) => model,
  invariants: {
    "Light tracks growth until Bloom spends it": ({ model: m }) => {
      const spent = m.bloomedAt !== null || m.spells.active?.request._tag === "Bloom"
      return m.trees.reduce((total, tree) => total + tree.growth, 0) === m.spells.resources.light + (spent ? 9 : 0)
    }
  }
})
export const SkybloomLogic = Skybloom.logic({
  init: initial,
  update: {
    Cast($, { request }) {
      const { failure } = Spells.status($.model.spells, request._tag)
      if (failure) return $.emit(new Blocked({ reason: failure }))
      if (!validTarget($.model, request)) return $.emit(new InvalidTarget())
      const spells = Result.getOrThrow(Spells.cast($.model.spells, request))
      return $.evolve({ spells }).emit(new Started({ request }))
    },
    Cancel($) {
      const result = Spells.cancel($.model.spells)
      return Result.isFailure(result) ? $.emit(new Blocked({ reason: result.failure }))
        : $.evolve({ spells: result.success }).emit(new Interrupted())
    }
  },
  step($) {
    const { state, pulse } = Spells.step($.model.spells)
    if (!pulse) return state === $.model.spells ? $.model : $.evolve({ spells: state })
    const output = $.emit(new Pulsed({ pulse }))
    const { request } = pulse
    if (request._tag === "Bloom") return output.evolve({ spells: state, bloomedAt: $.tick })
    if (!validTarget($.model, request)) return output.evolve({ spells: state })
    const trees: [...Model["trees"]] = [...$.model.trees]
    const current = trees[request.target]
    const growth = ([1, 2, 3, 3] as const)[current.growth]
    trees[request.target] = request._tag === "Rain" ? { ...current, wateredAt: $.tick }
      : { ...current, growth, grewAt: $.tick }
    // A restarted beam only earns light for new growth.
    const earned = trees[request.target].growth > current.growth
    return output.evolve({ trees, spells: earned ? Spells.gain(state, "light", 1) : state })
  }
})

export const spells = ["Rain", "Sunbeam", "Bloom"] as const
export type Spell = typeof spells[number]
export const asked = (id: Spell, at: Island): typeof Spells.request.Type =>
  id === "Bloom" ? { _tag: "Bloom" } : { _tag: id, target: at }

export const Keys = Actions.actions("skybloom", {
  left: Actions.button([Actions.key("ArrowLeft")]),
  right: Actions.button([Actions.key("ArrowRight")]),
  rain: Actions.button([Actions.key("Digit1")]),
  sunbeam: Actions.button([Actions.key("Digit2")]),
  bloom: Actions.button([Actions.key("Digit3")]),
  stop: Actions.button([Actions.key("Escape")]),
  restart: Actions.button([Actions.key("KeyR")])
})

export class Aim extends Message.make("Aim", { input: { at: target } }) {}
export class Throw extends Message.make("Throw", { input: { id: Schema.Literals(spells) } }) {}
export class Stop extends Message.make("Stop") {}
export class Again extends Message.make("Again") {}

const shell = Schema.Struct({ run: Schema.Int, opened: Schema.Int, selected: target })
export type Shell = typeof shell.Type

/** The garden around the keeper: which run is on, when it started and where the keeper is aiming. */
export const Garden = Scene.local({
  name: "Garden", model: shell, messages: [Aim, Throw, Stop, Again], input: Keys
})

/** Aiming and restarting are refused while Bloom is opening the garden, as they were in the old view. */
const locked = (m: Model | undefined) =>
  m === undefined || m.bloomedAt !== null || m.spells.active?.request._tag === "Bloom"

export const GardenLogic = Garden.logic({
  uses: [Scene.optional(Skybloom)],
  children: ({ model }) => ({ sky: Session.local(SkybloomLogic, { key: String(model.run) }) }),
  init: () => ({ run: 0, opened: 0, selected: 0 }),
  on: {
    Skybloom: {
      // A sunbeam that finished its tree moves the aim to the next sapling that still needs one.
      Pulsed: ($, { pulse }) => {
        const sky = $.get(Skybloom)
        const { request } = pulse
        if (sky === undefined || request._tag !== "Sunbeam") return $
        if (sky.trees[request.target].growth < 3 || $.model.selected !== request.target) return $
        const next = islands.find(at => sky.trees[at].growth < 3)
        return next === undefined ? $ : $.evolve({ selected: next })
      }
    }
  },
  update: {
    Aim: ($, { at }) => locked($.get(Skybloom)) ? $ : $.evolve({ selected: at }),
    Throw: ($, { id }) => $.send(Skybloom, new Cast({ request: asked(id, $.model.selected) })),
    Stop: $ => $.send(Skybloom, new Cancel()),
    // Starting over is a new garden, which is a new session of the same logic.
    Again: $ => $.set({ run: $.model.run + 1, opened: $.tick, selected: 0 })
  },
  press: {
    left: $ => locked($.get(Skybloom)) ? $ : $.evolve({ selected: islands[($.model.selected + 2) % 3]! }),
    right: $ => locked($.get(Skybloom)) ? $ : $.evolve({ selected: islands[($.model.selected + 1) % 3]! }),
    rain: $ => $.send(Skybloom, new Cast({ request: asked("Rain", $.model.selected) })),
    sunbeam: $ => $.send(Skybloom, new Cast({ request: asked("Sunbeam", $.model.selected) })),
    bloom: $ => $.send(Skybloom, new Cast({ request: asked("Bloom", $.model.selected) })),
    stop: $ => $.get(Skybloom)?.spells.active?.request._tag === "Sunbeam" ? $.send(Skybloom, new Cancel()) : $,
    restart: $ => $.set({ run: $.model.run + 1, opened: $.tick, selected: 0 })
  }
})

/** What the whole garden looks like before its session has answered, so a view never reads a hole. */
export const nothing: Model = initial()
