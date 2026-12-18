import type * as Player from "../Player.js"
import * as Schema from "effect/Schema"
import type * as Simulation from "../Simulation.js"
import type * as Input from "../Input.js"
import type * as Scene from "../Scene.js"
import { hash } from "../replay/values.js"

interface Sampling<D extends Scene.Spec, P extends string, L extends Input.Layout> {
  /** The roster fixes both membership and the order on the wire. */
  readonly players: readonly P[]
  readonly input: L
  /** Bump when changing application rules, command codecs or content. */
  readonly build?: string
  /** Check the authoritative state every N ticks. Defaults to 30. */
  readonly hashInterval?: number
  /** Missing samples hold the previous controls by default. */
  readonly predict?: (context: {
    readonly tick: number
    readonly player: NoInfer<P>
    readonly previous: Input.State<NoInfer<L>>
  }) => Partial<Input.State<NoInfer<L>>>
  /** Map every player's sampled controls to the scene's controls. Pure. Runs again when a past prediction changes. */
  readonly controls?: (context: {
    readonly tick: number
    readonly state: Scene.State<D>
    readonly order: readonly NoInfer<P>[]
    readonly players: Readonly<Record<NoInfer<P>, Input.State<NoInfer<L>>>>
  }) => Partial<Scene.Controls<D>>
}

/** Public input metadata also used by projection-only clients. */
export interface Protocol<P extends string, L extends Input.Layout, A> {
  readonly players: readonly P[]
  readonly input: L
  readonly actions: Schema.ConstraintCodec<A, unknown> | undefined
  readonly signature: string
  readonly hashInterval: number
  readonly predict?: Sampling<Scene.Spec, P, L>["predict"]
}

export type Rules<D extends Scene.Spec, P extends string, L extends Input.Layout> = Sampling<D, P, L>

export type Definition<D extends Scene.Spec, P extends string, L extends Input.Layout, E, R> = Rules<D, P, L> &
  Protocol<P, L, Player.Intent<D>> & {
  readonly game: Simulation.Simulation<D, E, R>
  readonly signature: string
  readonly hashInterval: number
  readonly controls: NonNullable<Sampling<D, P, L>["controls"]>
}

const still = () => ({})

/** Bind a single deterministic scene to a fixed roster. Only the host acquires policy services. */
export function define<D extends Scene.Spec, E, R, const P extends string, const L extends Input.Layout>(
  game: Simulation.Simulation<D, E, R>, rules: Rules<D, P, L>
): Definition<D, P, L, E, R> {
  const { name, version = 1, clock } = game.scene.spec
  const players = Object.freeze([...rules.players])
  if (!players.length || players.some(p => !p.trim()) || new Set(players).size !== players.length) {
    throw new TypeError("Expected a nonempty roster of unique players")
  }
  const exposed = game.scene.spec.actions?.filter(a => a.source === "player") ?? []
  const actions = exposed.length
    ? Schema.Union(exposed) as Schema.ConstraintCodec<Player.Intent<D>, unknown>
    : undefined
  const hashInterval = rules.hashInterval ?? 30
  if (!Number.isSafeInteger(hashInterval) || hashInterval < 1) throw new RangeError("Expected a positive hash interval")
  const input = Object.freeze({ ...rules.input })
  const signature = hash({
    name, version, hz: clock.hz, players, hashInterval, build: rules.build ?? "",
    actions: exposed.map(a => a.tag), input: Object.fromEntries(Object.entries(input).map(([key, value]) => [key, value._tag]))
  })
  return Object.freeze({ ...rules, actions, controls: rules.controls ?? still, game, input, players, signature, hashInterval })
}
