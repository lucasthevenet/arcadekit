import type * as Schema from "effect/Schema"
import type * as Game from "../Game.js"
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

interface Commands<D extends Scene.Spec, P extends string, C> {
  /** A player's discrete intent, delivered reliably and at most once. */
  readonly command: Schema.ConstraintCodec<C, unknown>
  /** The scene action one command stands for. The player is the authenticated sender. Pure. */
  readonly intent: (context: {
    readonly tick: number
    readonly state: Scene.State<D>
    readonly player: NoInfer<P>
    readonly command: NoInfer<C>
  }) => Scene.Intent<D>
}

/** Sampled controls on every tick, and optionally a command channel with the action each command stands for. */
export type Rules<D extends Scene.Spec, P extends string, L extends Input.Layout, C> = Sampling<D, P, L> &
  (Commands<D, P, C> | { readonly command?: undefined; readonly intent?: undefined })

export type Definition<D extends Scene.Spec, P extends string, L extends Input.Layout, C, E, R> = Rules<D, P, L, C> & {
  readonly game: Game.Game<D, E, R>
  readonly signature: string
  readonly hashInterval: number
  readonly controls: NonNullable<Sampling<D, P, L>["controls"]>
}

const still = () => ({})

/** Bind a single deterministic scene to a fixed roster. Only the host acquires policy services. */
export function define<D extends Scene.Spec, E, R, const P extends string, const L extends Input.Layout, C = never>(
  game: Game.Game<D, E, R>, rules: Rules<D, P, L, C>
): Definition<D, P, L, C, E, R> {
  const { name, version = 1, clock } = game.scene.spec
  const players = Object.freeze([...rules.players])
  if (!players.length || players.some(p => !p.trim()) || new Set(players).size !== players.length) {
    throw new TypeError("Expected a nonempty roster of unique players")
  }
  if (!rules.command !== !rules.intent) throw new TypeError("Expected a command schema together with its intent")
  const hashInterval = rules.hashInterval ?? 30
  if (!Number.isSafeInteger(hashInterval) || hashInterval < 1) throw new RangeError("Expected a positive hash interval")
  const input = Object.freeze({ ...rules.input })
  const signature = hash({
    name, version, hz: clock.hz, players, hashInterval, build: rules.build ?? "",
    command: !!rules.command, input: Object.fromEntries(Object.entries(input).map(([key, value]) => [key, value._tag]))
  })
  return Object.freeze({ ...rules, controls: rules.controls ?? still, game, input, players, signature, hashInterval })
}
