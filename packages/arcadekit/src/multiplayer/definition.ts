import type * as Player from "../Player.js"
import * as Schema from "effect/Schema"
import { settings } from "../internal/settings.js"
import * as Input from "../Input.js"
import * as Scene from "../Scene.js"
import { hash } from "../replay/values.js"

export interface Rules<L extends Input.Layout> {
  /** The roster is selected for each match, up to this capacity. */
  readonly maxPlayers: number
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
}

/** Public input metadata also used by projection-only clients. */
export interface Protocol<P extends string, L extends Input.Layout, A> {
  readonly players: readonly P[]
  readonly input: L
  readonly messages: Schema.ConstraintCodec<A, unknown> | undefined
  readonly signature: string
  readonly hashInterval: number
  readonly predict?: Rules<L>["predict"]
}

export type Definition<D extends Scene.Spec, L extends Input.Layout, E = never, R = never> = Rules<L> & {
  readonly scene: Scene.Scene<D>
  readonly "~arcadekit/Authority"?: { readonly error: E; readonly services: R }
  readonly messages: Schema.ConstraintCodec<Player.Intent<D>, unknown> | undefined
  readonly signature: string
  readonly hashInterval: number
  readonly input: L
}

/** One concrete seat order. Its wire fingerprint also covers the ordered roster. */
export type Bound<D extends Scene.Spec, P extends string, L extends Input.Layout, E = never, R = never> =
  Definition<D, L, E, R> & Protocol<P, L, Player.Intent<D>> & {
    readonly definition: Definition<D, L, E, R>
  }

/** Describe a reusable single-scene ruleset. Only the authority acquires policy services. */
export function define<S extends Scene.Any>(
  scene: S & Scene.Replicable<S>, rules: Rules<Scene.InputLayout<NoInfer<S>["spec"]>>
): Definition<S["spec"], Scene.InputLayout<S["spec"]>, Scene.Failure<S>, Scene.Requirements<S>>
export function define<D extends Scene.Spec, const L extends Input.Layout>(
  scene: Scene.Scene<D>, rules: Rules<L>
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
  const input: Input.Layout = scene.spec.input ?? Input.empty
  // Tags alone cannot distinguish a payload change. Custom transforms and game behavior still require a build bump.
  const player = scene.spec.players?.spec
  const asJson = Schema.decodeUnknownSync(Schema.Json)
  const codecs = exposed.map(m => asJson(Schema.toJsonSchemaDocument(Schema.toEncoded(m))))
  const signature = hash({
    ...(player && { player: {
      name: player.name, version: player.version ?? 1,
      messages: player.messages?.map(m => [m.tag, m.source ?? "game"]) ?? [],
      events: player.events?.map(e => e.tag) ?? []
    } }),
    name, version, hz: clock.hz, maxPlayers, hashInterval, build: rules.build ?? "",
    messages: codecs, input: Object.fromEntries(Object.entries(input.controls).map(([name, c]) => [name, { ...c }]))
  })
  return Object.freeze({
    maxPlayers, messages, scene, input, signature, hashInterval,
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
