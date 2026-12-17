import type * as Scene from "../Scene.js"
import { freeze } from "./data.js"

type Tag = { readonly _tag: string }
const marker = Symbol("Scene.Update")

/** A returned plan has no side effects until its enclosing handler succeeds. */
export function result<M>(model: M, events: readonly Tag[] = [], writes: readonly ((world: never) => void)[] = [], commands: readonly Scene.Command[] = []): Plan<M> {
  return {
    [marker]: true,
    model,
    events,
    writes,
    commands,
    run(...moves: Scene.Command[]): Plan<M> { return result(model, events, writes, [...commands, ...moves]) },
    set(next: M): Plan<M> { return result(next, events, writes, commands) },
    evolve(patch: Record<string, unknown>): Plan<M> {
      const entries = Object.entries(patch).map(([key, change]) => {
        const previous = (model as Record<string, unknown>)[key]
        return [key, typeof change === "function" ? change(previous) : change]
      })
      return result({ ...model, ...Object.fromEntries(entries) }, events, writes, commands)
    },
    emit(...facts: Tag[]): Plan<M> { return result(model, [...events, ...facts], writes, commands) },
    write(change: (world: never) => void): Plan<M> { return result(model, events, [...writes, change], commands) }
  }
}

interface Plan<M> {
  readonly [marker]: true
  readonly model: M
  readonly events: readonly Tag[]
  readonly commands: readonly Scene.Command[]
  run(...moves: Scene.Command[]): Plan<M>
  readonly writes: readonly ((world: never) => void)[]
  set(next: M): Plan<M>
  evolve(patch: Record<string, unknown>): Plan<M>
  emit(...facts: Tag[]): Plan<M>
  write(change: (world: never) => void): Plan<M>
}
export function unpack<M>(value: unknown): Plan<M> {
  return value && typeof value === "object" && marker in value ? value as Plan<M> : result(value as M)
}

const rejected = Symbol("Scene.Rejected")
export function reject(reason: Tag) {
  return { [rejected]: true, _tag: "Refused", reason } as const
}
export function refused(value: unknown): value is ReturnType<typeof reject> {
  return !!value && typeof value === "object" && rejected in value
}

export function apply<D extends Scene.Spec>(plan: Plan<Scene.Model<D>>, writer: unknown) {
  for (const write of plan.writes) {
    if (write(writer as never) !== undefined) throw new TypeError("World edits must be synchronous and return undefined")
  }
  return freeze(plan.model)
}
