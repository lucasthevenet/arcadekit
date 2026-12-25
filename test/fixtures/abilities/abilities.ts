/**
 * Skybloom: three saplings, three spells and one pool of light.
 *
 * The game owns the keeper's spells and the trees. Which island the keeper is aiming at is this machine's, so a node of
 * the page keeps it beside the session, and moves the aim on when a sunbeam finishes a tree.
 */
import { Effect, Option, Result, Schema } from "effect"
import { Input, Message, Node, Session } from "arcadekit"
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

export interface Tree {
  readonly wateredAt: number | null
  readonly growth: 0 | 1 | 2 | 3
  readonly grewAt: number | null
}
/** All there is to see of the garden. */
export interface Garden {
  /** How long the garden has been there, in ticks. */
  readonly clock: number
  readonly spells: typeof Spells.schema.Type
  readonly trees: readonly Tree[]
  readonly bloomedAt: number | null
}

const request = { request: Spells.request }
class Started extends Message.make("Started", request) {}
class Interrupted extends Message.make("Interrupted") {}
class Pulsed extends Message.make("Pulsed", { pulse: Spells.pulse }) {}
class Blocked extends Message.make("Blocked", { reason: Spells.failure }) {}
class InvalidTarget extends Message.make("InvalidTarget") {}

/**
 * What the keeper does in the garden. Aiming belongs to this machine, so a recorded cast names its island. What is
 * pressed in one tick is heard in that order, so a cast right after a cancel finds the old spell gone.
 */
export const Keeper = Input.actions("Keeper", { Cancel: Input.button(), Cast: Input.choice(request) })

export function validTarget({ trees, bloomedAt }: Pick<Garden, "trees" | "bloomedAt">, r: typeof Spells.request.Type) {
  if (bloomedAt !== null) return false
  if (r._tag === "Bloom") return true
  const { wateredAt, growth } = trees[r.target]!
  return r._tag === "Rain" ? wateredAt === null : wateredAt !== null && growth < 3
}

class Sapling extends Node.Service<Sapling>()("Sapling", {
  make: Effect.fnUntraced(function*() {
    const tree = yield* Node.state<Tree>({ wateredAt: null, growth: 0, grewAt: null })
    return {
      tree: tree.get,
      water: (at: number) => tree.update(now => ({ ...now, wateredAt: at })),
      grow: (at: number) => tree.update(now => ({ ...now, growth: ([1, 2, 3, 3] as const)[now.growth], grewAt: at }))
    }
  })
}) {}

/** The garden and its keeper. A restarted beam only earns light for new growth, because a grown tree takes no more. */
export class Skybloom extends Node.Service<Skybloom>()("Skybloom", {
  make: Effect.fnUntraced(function*() {
    const saplings = yield* Node.group("Saplings", Sapling)
    for (const _ of islands) yield* saplings.spawn()
    const clock = yield* Node.state(0)
    const spells = yield* Node.state(Spells.initial({ light: 0 }))
    const bloomedAt = yield* Node.state<number | null>(null)
    const garden = Effect.all({
      clock: clock.get, spells: spells.get, bloomedAt: bloomedAt.get,
      trees: Effect.flatMap(saplings.all, Effect.forEach(({ tree }) => tree))
    })

    yield* Node.connect(Node.pressed(Keeper.Cancel), Effect.fnUntraced(function*() {
      const result = Spells.cancel(yield* spells.get)
      if (Result.isFailure(result)) return yield* Node.announce(new Blocked({ reason: result.failure }))
      yield* spells.set(result.success)
      yield* Node.announce(new Interrupted())
    }))
    yield* Node.connect(Node.pressed(Keeper.Cast), Effect.fnUntraced(function*({ data: { request } }) {
      const now = yield* garden, { failure } = Spells.status(now.spells, request._tag)
      if (failure) return yield* Node.announce(new Blocked({ reason: failure }))
      if (!validTarget(now, request)) return yield* Node.announce(new InvalidTarget())
      yield* spells.set(Result.getOrThrow(Spells.cast(now.spells, request)))
      yield* Node.announce(new Started({ request }))
    }))
    yield* Node.process(Effect.gen(function*() {
      yield* clock.update(n => n + 1)
      const { state, pulse } = Spells.step(yield* spells.get)
      yield* spells.set(state)
      if (!pulse) return
      yield* Node.announce(new Pulsed({ pulse }))
      const now = yield* garden, { request } = pulse
      if (request._tag === "Bloom") return yield* bloomedAt.set(now.clock)
      if (!validTarget(now, request)) return
      const sapling = (yield* saplings.all)[request.target]!
      if (request._tag === "Rain") return yield* sapling.water(now.clock)
      yield* sapling.grow(now.clock)
      yield* spells.set(Spells.gain(state, "light", 1))
    }))
    return { garden }
  })
}) {}

export const SkybloomGame = Node.simulation(Skybloom, {
  input: [Keeper], emits: [Started, Blocked, InvalidTarget, Interrupted, Pulsed]
})

export const spells = ["Rain", "Sunbeam", "Bloom"] as const
export type Spell = typeof spells[number]
export const asked = (id: Spell, at: Island): typeof Spells.request.Type =>
  id === "Bloom" ? { _tag: "Bloom" } : { _tag: id, target: at }

/** What the keeper does on this machine. A spell is cast at the island the keeper aims at. */
export const Controls = Input.actions("Skybloom", {
  Aim: Input.choice({ at: target }),
  Left: Input.button([Input.key("ArrowLeft")]),
  Right: Input.button([Input.key("ArrowRight")]),
  Rain: Input.button([Input.key("Digit1")]),
  Sunbeam: Input.button([Input.key("Digit2")]),
  Bloom: Input.button([Input.key("Digit3")]),
  Stop: Input.button([Input.key("Escape")]),
  Restart: Input.button([Input.key("KeyR")])
})

/** One visit to the garden: the session, and where the keeper of this machine is aiming. */
export class Visit extends Node.Service<Visit>()("Visit", {
  make: Effect.fnUntraced(function*() {
    const match = yield* Session.add("Skybloom", Session.local(SkybloomGame))
    const selected = yield* Node.state<Island>(0)
    const garden = match.read(sky => sky.garden)
    /** Aiming is refused while Bloom is opening the garden. */
    const aim = Effect.fnUntraced(function*(at: Island) {
      const now = Option.getOrUndefined(yield* garden)
      if (now && now.bloomedAt === null && now.spells.active?.request._tag !== "Bloom") yield* selected.set(at)
    })
    yield* Node.connect(Node.pressed(Controls.Aim), ({ data: { at } }) => aim(at))
    yield* Node.connect(Node.pressed(Controls.Left), () =>
      Effect.flatMap(selected.get, at => aim(islands[(at + 2) % 3]!)))
    yield* Node.connect(Node.pressed(Controls.Right), () =>
      Effect.flatMap(selected.get, at => aim(islands[(at + 1) % 3]!)))
    for (const id of spells) {
      yield* Node.connect(Node.pressed(Controls[id]), () =>
        Effect.flatMap(selected.get, at => Node.press(Keeper.Cast({ request: asked(id, at) }))))
    }
    yield* Node.connect(Node.pressed(Controls.Stop), Effect.fnUntraced(function*() {
      const active = Option.map(yield* garden, now => now.spells.active?.request._tag)
      if (Option.contains(active, "Sunbeam")) yield* Node.press(Keeper.Cancel)
    }))
    // A sunbeam that finished its tree moves the aim to the next sapling that still needs one.
    yield* Node.connect(match.heard(Pulsed), Effect.fnUntraced(function*({ pulse: { request } }) {
      if (request._tag !== "Sunbeam" || (yield* selected.get) !== request.target) return
      const { trees } = Option.getOrThrow(yield* garden)
      if (trees[request.target]!.growth < 3) return
      const next = islands.find(at => trees[at]!.growth < 3)
      if (next !== undefined) yield* selected.set(next)
    }))
    return { match, selected: selected.get }
  })
}) {}

/** Starting over is a new visit, with a garden of its own. */
export class Skykeeper extends Node.Service<Skykeeper>()("Skykeeper", {
  make: Effect.fnUntraced(function*() {
    const visits = yield* Node.group("Visits", Visit)
    yield* visits.spawn()
    yield* Node.connect(Node.pressed(Controls.Restart), () => Effect.andThen(visits.free(() => true), visits.spawn()))
  })
}) {}
