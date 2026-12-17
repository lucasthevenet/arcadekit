import type * as Scene from "../Scene.js"
import { freeze } from "./data.js"

type Tag = { readonly _tag: string }
const empty = Object.freeze([])

/** A returned plan has no side effects until its enclosing handler succeeds. */
class Plan<M> {
  constructor(
    readonly model: M,
    readonly events: readonly Tag[] = empty,
    readonly writes: readonly ((world: never) => void)[] = empty,
    readonly commands: readonly Scene.Command[] = empty
  ) {}

  // Allocate only the methods a handler uses. A destructured method keeps its plan.
  get set() {
    return (model: M) => new Plan(model, this.events, this.writes, this.commands)
  }

  get evolve() {
    return (patch: Record<string, unknown>) => {
      const entries = Object.entries(patch).map(([key, change]) => {
        const previous = (this.model as Record<string, unknown>)[key]
        return [key, typeof change === "function" ? change(previous) : change]
      })
      return new Plan({ ...this.model, ...Object.fromEntries(entries) }, this.events, this.writes, this.commands)
    }
  }

  get emit() {
    return (...facts: Tag[]) =>
      new Plan(this.model, this.events.length ? [...this.events, ...facts] : facts, this.writes, this.commands)
  }

  get run() {
    return (...moves: Scene.Command[]) =>
      new Plan(this.model, this.events, this.writes, this.commands.length ? [...this.commands, ...moves] : moves)
  }

  get write() {
    return (change: (world: never) => void) => new Plan(this.model, this.events, [...this.writes, change], this.commands)
  }
}

export function result<M>(model: M) {
  return new Plan(model)
}

export function unpack<M>(value: unknown): Plan<M> {
  return value instanceof Plan ? value : new Plan(value as M)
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
