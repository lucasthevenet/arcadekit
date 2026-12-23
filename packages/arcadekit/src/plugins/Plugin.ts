import type * as Context from "effect/Context"
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import * as Schema from "effect/Schema"
import type { Any as Component } from "../ecs/Component.js"
import type { Any as Resource } from "../ecs/Resource.js"
import type { Any as Relation } from "../ecs/Relation.js"
import type { System } from "../ecs/System.js"
import * as World from "../ecs/World.js"
import { hash } from "../replay/values.js"
import { freeze } from "../internal/data.js"
import { InvalidCheckpoint } from "../internal/errors.js"
import type { Needs } from "../internal/world.js"

export type Capability = "headless" | "replay" | "rollback"
export interface Definition {
  readonly id: string
  readonly version: number
  readonly config?: Schema.Json
  /** Exact dependency versions. */
  readonly requires?: Readonly<Record<string, number>>
  readonly capabilities?: readonly Capability[]
  /** Host features required at startup, such as webgl2 or audio. */
  readonly needs?: readonly string[]
  /** Exclusive responsibilities. Two plugins cannot own the same name. */
  readonly owns?: readonly string[]
  readonly layer?: Layer.Layer<never, unknown, unknown>
  readonly components?: readonly Component[]
  readonly resources?: readonly Resource[]
  readonly relations?: readonly Relation[]
  readonly systems?: readonly System[]
}
export interface Options {
  readonly host?: readonly string[]
  readonly require?: readonly Capability[]
  readonly build?: string
}
function names(values: readonly string[]) {
  if (values.some(s => !s.trim()) || new Set(values).size !== values.length) throw new TypeError("Invalid or repeated plugin entry")
  return Object.freeze([...values])
}
function version(n: number) {
  if (!Number.isSafeInteger(n) || n < 1) throw new RangeError("Invalid plugin version")
}
export function define<const P extends Definition>(input: P): P {
  if (!input.id.trim()) throw new TypeError("Empty plugin id")
  version(input.version)
  for (const [name, v] of Object.entries(input.requires ?? {})) {
    if (!name.trim()) throw new TypeError("Empty dependency id")
    version(v)
  }
  const caps = input.capabilities ?? []
  if (caps.includes("rollback") && !caps.includes("replay") || caps.includes("replay") && !caps.includes("headless")) {
    throw new TypeError("Rollback requires replay and replay requires headless support")
  }
  if (input.config !== undefined) Schema.asserts(Schema.Json, input.config)
  return Object.freeze({
    ...input,
    ...(input.requires && { requires: Object.freeze({ ...input.requires }) }),
    ...(input.needs && { needs: names(input.needs) }),
    ...(input.owns && { owns: names(input.owns) }),
    ...(input.capabilities && { capabilities: names(caps) }),
    ...(input.config !== undefined && { config: freeze(structuredClone(input.config)) }),
    ...(input.components && { components: Object.freeze([...input.components]) }),
    ...(input.resources && { resources: Object.freeze([...input.resources]) }),
    ...(input.relations && { relations: Object.freeze([...input.relations]) }),
    ...(input.systems && { systems: Object.freeze([...input.systems]) })
  }) as P
}

type Entries<P, K extends string> = P extends Record<K, readonly (infer A)[]> ? A : never
type Layers<P> = P extends { layer: infer L extends Layer.Any } ? L : never
type Merged<L extends Layer.Any> = Layer.Layer<Layer.Success<L>, Layer.Error<L>, Exclude<Layer.Services<L>, Layer.Success<L>>>

/** Assemble declarations before acquiring any host services. Independent plugins use lexical ID order. */
export function assemble<const P extends Definition>(plugins: readonly P[], options: Options = {}) {
  const byId = new Map<string, Definition>()
  const owners = new Map<string, string>()
  for (const plugin of plugins) {
    const item = define(plugin)
    if (byId.has(item.id)) throw new TypeError("Duplicate plugin " + item.id)
    byId.set(item.id, item)
    for (const name of item.owns ?? []) {
      if (owners.has(name)) throw new TypeError("Conflicting owners of " + name + ": " + owners.get(name) + " and " + item.id)
      owners.set(name, item.id)
    }
    for (const cap of options.require ?? []) {
      if (!item.capabilities?.includes(cap)) throw new TypeError(item.id + " lacks " + cap)
    }
    for (const need of item.needs ?? []) {
      if (!options.host?.includes(need)) throw new TypeError(item.id + " requires host feature " + need)
    }
  }
  const sorted: Definition[] = []
  const done = new Set<string>(), visiting = new Set<string>()
  function visit(id: string) {
    if (done.has(id)) return
    if (visiting.has(id)) throw new TypeError("Plugin dependency cycle at " + id)
    visiting.add(id)
    const item = byId.get(id)!
    for (const [key, wanted] of Object.entries(item.requires ?? {}).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)) {
      const found = byId.get(key)
      if (!found || found.version !== wanted) throw new TypeError(id + " requires " + key + "@" + wanted)
      visit(key)
    }
    visiting.delete(id)
    sorted.push(item)
    done.add(id)
  }
  for (const key of [...byId.keys()].sort()) visit(key)
  const manifest = freeze(sorted.map(p => ({
    id: p.id, version: p.version, config: p.config ?? null,
    requires: p.requires ?? {}, capabilities: [...p.capabilities ?? []].sort(),
    owns: [...p.owns ?? []].sort(), needs: [...p.needs ?? []].sort(),
    components: p.components?.map(c => c.name) ?? [], resources: p.resources?.map(r => r.name) ?? [],
    relations: p.relations?.map(r => r.name) ?? [], systems: p.systems?.map(s => [s.name, s.spec.phase, s.spec.every ?? 1]) ?? []
  })))
  const build = hash({ application: options.build ?? "", plugins: manifest })
  type C = Entries<P, "components"> & Component
  type R = Entries<P, "resources"> & Resource
  type L = Entries<P, "relations"> & Relation
  const world = World.define({
    version: parseInt(build.slice(0, 12), 16) + 1,
    components: sorted.flatMap(p => p.components ?? []),
    relations: sorted.flatMap(p => p.relations ?? []),
    resources: sorted.flatMap(p => p.resources ?? []),
    systems: sorted.flatMap(p => p.systems ?? [])
  }) as unknown as World.World<C, R, L>
  let layer: Layer.Layer<never, unknown, unknown> = Layer.empty
  for (const item of sorted) if (item.layer) layer = Layer.provideMerge(item.layer, layer)
  const codec = world["~arcadekit/World"]
  type State = World.View<C, R, L>
  const capture = (state: State) => JSON.stringify({ build, world: codec.encode(state) })
  /** The program that restores a world with physics provides the solver that checks it. */
  const restore = (json: string) => Effect.contextWith((services: Context.Context<Needs<R>>) => Effect.try({
    try: () => {
      const data = JSON.parse(json)
      if (data?.build !== build) throw new TypeError("Incompatible plugin manifest")
      return codec.decode(data.world, services)
    },
    catch: cause => new InvalidCheckpoint({ cause })
  }))
  const digest = (state: State) => hash(JSON.parse(capture(state)))
  return Object.freeze({ manifest, build, world, capture, restore, digest, layer: layer as Merged<Layers<P>> })
}

/** Round trip real world data and compare canonical fingerprints. */
export function contract<A, E, R>(plan: {
  readonly capture: (state: A) => string
  readonly restore: (checkpoint: string) => Effect.Effect<A, E, R>
  readonly digest: (state: A) => string
}, state: A): Effect.Effect<string, E, R> {
  return Effect.map(plan.restore(plan.capture(state)), restored => {
    const original = plan.digest(state)
    if (original !== plan.digest(restored)) throw new TypeError("Plugin checkpoint diverged")
    return original
  })
}
