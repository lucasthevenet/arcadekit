import type * as Player from "../Player.js"
import * as Schema from "effect/Schema"
import type * as Simulation from "../Simulation.js"
import type * as Input from "../Input.js"
import type * as Scene from "../Scene.js"
import { hash } from "../replay/values.js"

export interface Rules<D extends Scene.Spec, L extends Input.Layout> {
  /** The roster is selected for each match, up to this capacity. */
  readonly maxPlayers: number
  readonly input: L
  /** Bump when changing application rules, player action codecs or content. */
  readonly build?: string
  /** Check the authoritative state every N ticks. Defaults to 30. */
  readonly hashInterval?: number
  /** Missing samples hold the previous controls by default. */
  readonly predict?: (context: {
    readonly tick: number
    readonly player: string
    readonly previous: Input.State<NoInfer<L>>
  }) => Partial<Input.State<NoInfer<L>>>
  /** Map every player's sampled controls to the scene's controls. Pure. Runs again when a past prediction changes. */
  readonly controls?: (context: {
    readonly tick: number
    readonly state: Scene.State<D>
    readonly order: readonly string[]
    readonly seats: readonly Input.State<NoInfer<L>>[]
  }) => Partial<Scene.Controls<D>>
}

/** Public input metadata also used by projection-only clients. */
export interface Protocol<P extends string, L extends Input.Layout, A> {
  readonly players: readonly P[]
  readonly input: L
  readonly actions: Schema.ConstraintCodec<A, unknown> | undefined
  readonly signature: string
  readonly hashInterval: number
  readonly predict?: Rules<Scene.Spec, L>["predict"]
}

export type Definition<D extends Scene.Spec, L extends Input.Layout, E = never, R = never> = Rules<D, L> & {
  readonly simulation: Simulation.Simulation<D, E, R>
  readonly actions: Schema.ConstraintCodec<Player.Intent<D>, unknown> | undefined
  readonly signature: string
  readonly hashInterval: number
  readonly controls: NonNullable<Rules<D, L>["controls"]>
}

/** One concrete seat order. Its wire fingerprint also covers the ordered roster. */
export type Bound<D extends Scene.Spec, P extends string, L extends Input.Layout, E = never, R = never> =
  Definition<D, L, E, R> & Protocol<P, L, Player.Intent<D>> & {
    readonly definition: Definition<D, L, E, R>
  }

const still = () => ({})

/** Describe a reusable single-scene ruleset. Only the authority acquires policy services. */
export function define<D extends Scene.Spec, E, R, const L extends Input.Layout>(
  simulation: Simulation.Simulation<D, E, R>, rules: Rules<D, L>
): Definition<D, L, E, R> {
  const { name, version = 1, clock } = simulation.scene.spec
  const { maxPlayers, build, predict } = rules
  if (!Number.isSafeInteger(maxPlayers) || maxPlayers < 1) throw new RangeError("Expected a positive player capacity")
  const exposed = simulation.scene.spec.actions?.filter(a => a.source === "player") ?? []
  const actions = exposed.length
    ? Schema.Union(exposed) as Schema.ConstraintCodec<Player.Intent<D>, unknown>
    : undefined
  const hashInterval = rules.hashInterval ?? 30
  if (!Number.isSafeInteger(hashInterval) || hashInterval < 1) throw new RangeError("Expected a positive hash interval")
  const input = Object.freeze({ ...rules.input })
  const signature = hash({
    name, version, hz: clock.hz, maxPlayers, hashInterval, build: rules.build ?? "",
    actions: exposed.map(a => a.tag), input: Object.fromEntries(Object.entries(input).map(([key, value]) => [key, value._tag]))
  })
  return Object.freeze({
    maxPlayers, actions, controls: rules.controls ?? still, simulation, input, signature, hashInterval,
    ...(build === undefined ? {} : { build }), ...(predict === undefined ? {} : { predict })
  })
}

/** Freeze a roster for manual peers, rooms or projections. Seat indices are deterministic. */
export function bind<D extends Scene.Spec, const P extends string, L extends Input.Layout, E, R>(
  source: Definition<D, L, E, R> | Bound<D, string, L, E, R>, roster: readonly P[]
): Bound<D, P, L, E, R> {
  const definition = "definition" in source ? source.definition : source
  const players = Object.freeze([...roster])
  if (players.length > definition.maxPlayers || !players.length || players.some(p => typeof p !== "string" || !p.trim()) ||
      new Set(players).size !== players.length) {
    throw new TypeError("Expected a nonempty roster of unique players within capacity")
  }
  const signature = hash({ definition: definition.signature, players })
  return Object.freeze({ ...definition, definition, players, signature })
}
