import * as Data from "effect/Data"
import * as Effect from "effect/Effect"
import * as Schema from "effect/Schema"
import type * as Scope from "effect/Scope"
import * as Asset from "../assets/Asset.js"
import { freeze } from "../internal/data.js"
import type * as Partition from "./Partition.js"
import { text } from "./read.js"

export interface Chunk<A> {
  readonly id: string
  readonly value: A
}

export interface Change<A> {
  readonly tick: number
  readonly enter: readonly Chunk<A>[]
  readonly leave: readonly string[]
}

export interface State<A> {
  readonly tick: number
  readonly active: readonly Chunk<A>[]
  readonly pending: readonly Change<A>[]
}

export interface Frame<A> {
  readonly state: State<A>
  readonly entered: readonly Chunk<A>[]
  readonly exited: readonly Chunk<A>[]
}

export class UnknownRegion extends Data.TaggedError("UnknownRegion")<{ readonly id: string }> {}

const empty = Object.freeze([])
function sorted(ids: readonly string[]) {
  return ids.every((id, i) => id.trim() && (i === 0 || id > ids[i - 1]!))
}
function order<A>(values: readonly Chunk<A>[]) {
  const chunks = [...values].sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
  if (!sorted(chunks.map(c => c.id))) throw new RangeError("Expected unique nonempty region ids")
  return chunks
}
function apply<A>(ids: Set<string>, change: Change<A>) {
  for (const id of change.leave) if (!ids.has(id)) return false
  for (const { id } of change.enter) if (ids.has(id)) return false
  for (const id of change.leave) ids.delete(id)
  for (const { id } of change.enter) ids.add(id)
  return true
}
function projected<A>(state: State<A>) {
  const ids = new Set(state.active.map(c => c.id))
  for (const change of state.pending) apply(ids, change)
  return ids
}

function chunkSchema<A, E>(value: Schema.ConstraintCodec<A, E>) {
  return Schema.Struct({ id: text, value })
}

/** One authoritative announcement, with only the new payloads and the ids to retire. */
export function changeSchema<A, E>(value: Schema.ConstraintCodec<A, E>): Schema.Codec<Change<A>, Change<E>> {
  return Schema.Struct({
    tick: Schema.Int.check(Schema.isGreaterThan(0)),
    enter: Schema.Array(chunkSchema(value)), leave: Schema.Array(text)
  }).check(Schema.makeFilter(change => {
    const entering = change.enter.map(chunk => chunk.id)
    const leaving = new Set(change.leave)
    return sorted(entering) && sorted(change.leave) && !entering.some(id => leaving.has(id))
  }))
}

/** Checkpoints include both active data and every prepared future change. */
export function schema<A, E>(value: Schema.ConstraintCodec<A, E>): Schema.Codec<State<A>, State<E>> {
  return Schema.Struct({
    tick: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
    active: Schema.Array(chunkSchema(value)), pending: Schema.Array(changeSchema(value))
  }).check(Schema.makeFilter(state => {
    const active = state.active.map(c => c.id)
    if (!sorted(active)) return false
    const ids = new Set(active)
    let tick = state.tick
    for (const change of state.pending) {
      if (change.tick <= tick || !apply(ids, change)) return false
      tick = change.tick
    }
    return true
  }))
}

export function initial<A>(chunks: readonly Chunk<A>[] = []): State<A> {
  return freeze({ tick: 0, active: order(chunks), pending: empty })
}

/** Include pending announcements so consecutive requests do not load a region twice. */
export function diff<A>(state: State<A>, wanted: readonly string[]) {
  const future = projected(state)
  const desired = new Set(wanted)
  const enter = [...desired].filter(id => !future.has(id)).sort()
  const leave = [...future].filter(id => !desired.has(id)).sort()
  return freeze({ enter, leave })
}

/** Acquire all requested assets as one scoped batch. The simulation clock is untouched. */
export function load<A, B>(
  index: Partition.Index<Asset.Ref<A>, B>, ids: readonly string[], options?: Asset.Batch
): Effect.Effect<readonly Chunk<A>[], Asset.LoadError | UnknownRegion, Asset.Store | Scope.Scope> {
  return Effect.gen(function*() {
    const keys = [...new Set(ids)].sort()
    const refs: [string, Asset.Ref<A>][] = []
    for (const id of keys) {
      try { refs.push([id, index.get(id)]) }
      catch { return yield* Effect.fail(new UnknownRegion({ id })) }
    }
    const values = yield* Asset.load(Object.fromEntries(refs), options)
    return Object.freeze(keys.map(id => Object.freeze({ id, value: values[id]! })))
  })
}

/** Append a complete batch at a strictly later tick. Never change membership on download completion. */
export function schedule<A>(state: State<A>, change: Change<A>): State<A> {
  const tick = change.tick
  if (!Number.isSafeInteger(tick) || tick <= (state.pending.at(-1)?.tick ?? state.tick)) {
    throw new RangeError("Region changes must target increasing future ticks")
  }
  const next = { tick, enter: order(change.enter), leave: [...change.leave].sort() }
  if (!sorted(next.leave) || !apply(projected(state), next)) throw new RangeError("Conflicting region change")
  return freeze({ tick: state.tick, active: state.active, pending: [...state.pending, next] })
}

/** Advance to a simulation tick. Skipping an announced boundary is an error. */
export function activate<A>(state: State<A>, tick: number): Frame<A> {
  const next = state.pending[0]
  if (!Number.isSafeInteger(tick) || tick <= state.tick || (next && next.tick < tick)) {
    throw new RangeError("Expected a later tick without skipping a region change")
  }
  if (!next || next.tick !== tick) {
    return freeze({ state: { ...state, tick }, entered: empty, exited: empty })
  }
  const leaving = new Set(next.leave)
  const keep: Chunk<A>[] = [], exited: Chunk<A>[] = []
  for (const chunk of state.active) (leaving.has(chunk.id) ? exited : keep).push(chunk)
  const active = order([...keep, ...next.enter])
  return freeze({ state: { tick, active, pending: state.pending.slice(1) }, entered: next.enter, exited })
}
