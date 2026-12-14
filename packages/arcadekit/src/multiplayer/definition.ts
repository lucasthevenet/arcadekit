import type * as Schema from "effect/Schema"
import type * as Game from "../Game.js"
import type * as Input from "../Input.js"
import type * as Scene from "../Scene.js"
import { hash } from "../replay/values.js"

export interface Submission<L extends Input.Layout, C> {
  readonly input?: Partial<Input.State<L>>
  readonly commands?: readonly C[]
}

export interface Sample<L extends Input.Layout, C> {
  readonly input: Input.State<L>
  readonly commands: readonly C[]
}

export interface Rules<D extends Scene.Spec, P extends string, L extends Input.Layout, C> {
  /** The roster fixes both membership and the order on the wire. */
  readonly players: readonly P[]
  readonly input: L
  /** A single player's one-shot intents. The batch function supplies the authenticated identity. */
  readonly command?: Schema.ConstraintCodec<C, unknown>
  /** Bump when changing application rules, command codecs or content. */
  readonly build?: string
  /** Check the authoritative state every N ticks. Defaults to 30. */
  readonly hashInterval?: number
  /** Missing samples hold the previous controls by default. Commands are never repeated. */
  readonly predict?: (context: {
    readonly tick: number
    readonly player: NoInfer<P>
    readonly previous: Input.State<NoInfer<L>>
  }) => Partial<Input.State<NoInfer<L>>>
  /** Pure and deterministic. Called again when a past prediction changes. */
  readonly batch: (context: {
    readonly tick: number
    readonly state: Scene.State<D>
    readonly order: readonly NoInfer<P>[]
    readonly players: Readonly<Record<NoInfer<P>, Sample<NoInfer<L>, NoInfer<C>>>>
  }) => Scene.Batch<D>
}

export interface Definition<D extends Scene.Spec, P extends string, L extends Input.Layout, C, E, R>
  extends Rules<D, P, L, C> {
  readonly game: Game.Game<D, E, R>
  readonly signature: string
  readonly hashInterval: number
}

/** Bind a single deterministic scene to a fixed roster. Only the host acquires policy services. */
export function define<D extends Scene.Spec, E, R, const P extends string, const L extends Input.Layout, C = never>(
  game: Game.Game<D, E, R>, rules: Rules<D, P, L, C>
): Definition<D, P, L, C, E, R> {
  const { name, version = 1, clock } = game.scene.spec
  const players = Object.freeze([...rules.players])
  if (!players.length || players.some(p => !p.trim()) || new Set(players).size !== players.length) {
    throw new TypeError("Expected a nonempty roster of unique players")
  }
  const hashInterval = rules.hashInterval ?? 30
  if (!Number.isSafeInteger(hashInterval) || hashInterval < 1) throw new RangeError("Expected a positive hash interval")
  const input = Object.freeze({ ...rules.input })
  const signature = hash({
    name, version, hz: clock.hz, players, hashInterval, build: rules.build ?? "",
    command: !!rules.command, input: Object.fromEntries(Object.entries(input).map(([key, value]) => [key, value._tag]))
  })
  return Object.freeze({ ...rules, game, input, players, signature, hashInterval })
}
