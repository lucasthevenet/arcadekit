import type * as Scene from "../Scene.js"
import { freeze } from "./data.js"

type Tag = { readonly _tag: string }
const empty = Object.freeze([])

export type Channels = Readonly<Record<string, {
  readonly many: boolean
  readonly keys: readonly string[]
  readonly get: (key: string) => unknown
}>>

/** A returned plan has no side effects until its enclosing handler succeeds. */
class Plan<M> {
  constructor(
    readonly model: M,
    readonly channels?: Channels,
    readonly events: readonly Tag[] = empty,
    readonly writes: readonly ((world: never) => void)[] = empty,
    readonly commands: readonly Scene.Command[] = empty,
    readonly sends: readonly { readonly name: string; readonly key: string; readonly message: Tag }[] = empty
  ) {}

  // Allocate only the methods a handler uses. A destructured method keeps its plan.
  get set() {
    return (model: M) => new Plan(model, this.channels, this.events, this.writes, this.commands, this.sends)
  }

  get evolve() {
    return (patch: Record<string, unknown>) => {
      const entries = Object.entries(patch).map(([key, change]) => {
        const previous = (this.model as Record<string, unknown>)[key]
        return [key, typeof change === "function" ? change(previous) : change]
      })
      return new Plan({ ...this.model, ...Object.fromEntries(entries) }, this.channels, this.events, this.writes, this.commands, this.sends)
    }
  }

  get emit() {
    return (...facts: Tag[]) =>
      new Plan(this.model, this.channels, this.events.length ? [...this.events, ...facts] : facts, this.writes, this.commands, this.sends)
  }

  get run() {
    return (...moves: Scene.Command[]) =>
      new Plan(this.model, this.channels, this.events, this.writes, this.commands.length ? [...this.commands, ...moves] : moves, this.sends)
  }

  get children() {
    return Object.fromEntries(Object.entries(this.channels ?? {}).map(([name, binding]) => {
      const send = (key: string, message: Tag) =>
        new Plan(this.model, this.channels, this.events, this.writes, this.commands, [...this.sends, { name, key, message }])
      return [name, binding.many
        ? { get: binding.get, send }
        : { get: () => binding.get(binding.keys[0]!), send: (message: Tag) => send(binding.keys[0]!, message) }]
    }))
  }

  get write() {
    return (change: (world: never) => void) => new Plan(this.model, this.channels, this.events, [...this.writes, change], this.commands, this.sends)
  }
}

export function result<M>(model: M, channels?: Channels) {
  return new Plan(model, channels)
}

export function unpack<M>(value: unknown): Plan<M> {
  return value instanceof Plan ? value : new Plan(value as M)
}

export function apply<D extends Scene.Spec>(plan: Plan<Scene.Model<D>>, writer: unknown) {
  for (const write of plan.writes) {
    if (write(writer as never) !== undefined) throw new TypeError("World edits must be synchronous and return undefined")
  }
  return freeze(plan.model)
}
