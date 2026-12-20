import type * as Player from "../Player.js"
import * as Schema from "effect/Schema"
import { settings } from "../internal/settings.js"
import type * as Input from "../Input.js"
import * as Scene from "../Scene.js"
import { hash } from "../replay/values.js"

export interface Rules<D extends Scene.Spec, L extends Input.Layout> {
  /** The roster is selected for each match, up to this capacity. */
  readonly maxPlayers: number
  readonly input: L
  /** Bump when changing application rules, player message codecs or content. */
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
    /** Membership for this tick, including changes since the previous state. */
    readonly players: readonly Player.Status[]
    readonly order: readonly string[]
    readonly seats: readonly Input.State<NoInfer<L>>[]
  }) => Partial<Scene.Controls<D>>
}

/** Public input metadata also used by projection-only clients. */
export interface Protocol<P extends string, L extends Input.Layout, A> {
  readonly players: readonly P[]
  readonly input: L
  readonly messages: Schema.ConstraintCodec<A, unknown> | undefined
  readonly signature: string
  readonly hashInterval: number
  readonly predict?: Rules<Scene.Spec, L>["predict"]
}

export type Definition<D extends Scene.Spec, L extends Input.Layout, E = never, R = never> = Rules<D, L> & {
  readonly scene: Scene.Scene<D>
  readonly "~arcadekit/Authority"?: { readonly error: E; readonly services: R }
  readonly messages: Schema.ConstraintCodec<Player.Intent<D>, unknown> | undefined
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
export function define<S extends Scene.Any, const L extends Input.Layout>(
  scene: S & Scene.Replicable<S>, rules: Rules<NoInfer<S>["spec"], L>
): Definition<S["spec"], L, Scene.Failure<S>, Scene.Requirements<S>>
export function define<D extends Scene.Spec, const L extends Input.Layout>(
  scene: Scene.Scene<D>, rules: Rules<D, L>
) {
  const config = settings(scene)
  if (Scene.isTree(scene) || config.preparations.length || (scene.spec.prepared && !("prepared" in config))) {
    throw new TypeError("Replication requires a single scene with synchronous initialization")
  }
  const { name, version = 1, clock } = scene.spec
  const { maxPlayers, build, predict } = rules
  if (!Number.isSafeInteger(maxPlayers) || maxPlayers < 1) throw new RangeError("Expected a positive player capacity")
  const exposed = scene.spec.messages?.filter(a => a.source === "player") ?? []
  const messages = exposed.length
    ? Schema.Union(exposed) as Schema.ConstraintCodec<Player.Intent<D>, unknown>
    : undefined
  const hashInterval = rules.hashInterval ?? 30
  if (!Number.isSafeInteger(hashInterval) || hashInterval < 1) throw new RangeError("Expected a positive hash interval")
  const input = Object.freeze({ ...rules.input })
  const signature = hash({
    name, version, hz: clock.hz, maxPlayers, hashInterval, build: rules.build ?? "",
    messages: exposed.map(a => a.tag), input: Object.fromEntries(Object.entries(input).map(([key, value]) => [key, value._tag]))
  })
  return Object.freeze({
    maxPlayers, messages, controls: rules.controls ?? still, scene, input, signature, hashInterval,
    ...(build === undefined ? {} : { build }), ...(predict === undefined ? {} : { predict })
  })
}

/** Bind stable slot labels. With no labels, allocate every slot up to maxPlayers as "0", "1", ... */
export function bind<D extends Scene.Spec, L extends Input.Layout, E, R>(
  source: Definition<D, L, E, R>
): Bound<D, string, L, E, R>
export function bind<D extends Scene.Spec, const P extends string, L extends Input.Layout, E, R>(
  source: Definition<D, L, E, R> | Bound<D, string, L, E, R>, roster: readonly P[]
): Bound<D, P, L, E, R>
export function bind<D extends Scene.Spec, L extends Input.Layout, E, R>(
  source: Definition<D, L, E, R> | Bound<D, string, L, E, R>, roster?: readonly string[]
): Bound<D, string, L, E, R> {
  const definition = "definition" in source ? source.definition : source
  const players = Object.freeze(roster ? [...roster] : Array.from({ length: definition.maxPlayers }, (_, slot) => String(slot)))
  if (players.length > definition.maxPlayers || !players.length || players.some(p => typeof p !== "string" || !p.trim()) ||
      new Set(players).size !== players.length) {
    throw new TypeError("Expected a nonempty roster of unique players within capacity")
  }
  const signature = hash({ definition: definition.signature, players })
  return Object.freeze({ ...definition, definition, players, signature })
}
