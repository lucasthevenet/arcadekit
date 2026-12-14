import * as Effect from "effect/Effect"
import * as Schema from "effect/Schema"
import * as Input from "../Input.js"
import type * as Scene from "../Scene.js"
import { freeze } from "./data.js"
import { InvalidAction, InvalidCheckpoint, InvariantViolation } from "./errors.js"
import type { Named } from "./protocol.js"

const strict = { onExcessProperty: "error" } as const
const uint32 = (value: number) => Number.isInteger(value) && value >= 0 && value <= 0xffff_ffff

function sync(value: unknown) {
  if (Effect.isEffect(value) || (value && typeof value === "object" && "then" in value)) {
    throw new TypeError("Simulation handlers must be synchronous")
  }
}

function tagOf(value: unknown): string {
  if (typeof value !== "object" || value === null || !Object.hasOwn(value, "_tag") ||
      !("_tag" in value) || typeof value._tag !== "string") {
    throw new TypeError("Expected a tagged message")
  }
  return value._tag
}

function handler<A extends (...args: never[]) => unknown>(handlers: Record<string, A>, tag: string): A {
  const fn = handlers[tag]
  if (!Object.hasOwn(handlers, tag) || typeof fn !== "function") throw new TypeError(`Missing handler for ${tag}`)
  return fn
}

function registry<K extends string>(kind: K, list: readonly Named<K>[]) {
  const table = new Map<string, { schema: Named<K>; check: (value: unknown) => boolean }>()
  for (const schema of list) {
    const prior = table.get(schema.tag)
    if (schema.kind !== kind || (prior && prior.schema !== schema)) {
      throw new TypeError(`Conflicting ${kind} declaration for ${schema.tag}`)
    }
    table.set(schema.tag, { schema, check: Schema.is(schema) })
  }
  return table
}

function randomSource(seed: number) {
  let current = seed
  return {
    random() {
      current = (Math.imul(current, 1664525) + 1013904223) >>> 0
      return current / 0x1_0000_0000
    },
    state: () => current
  }
}

// Erase handler keys only inside dispatch. The declaration and the tag are both checked
// before invoking a handler because JavaScript callers can bypass the TypeScript API.
type Message = { readonly _tag: string }
type Folds<D extends Scene.Spec> = Record<string, (m: Scene.Model<D>, e: Message) => Scene.Model<D>>
type Decisions<D extends Scene.Spec> = Record<string, (ctx: Scene.Read<D>, a: Message) => unknown>

export function compile<D extends Scene.Spec>(spec: D, rules: Scene.Rules<D>): Scene.Scene<D> {
  const { name, version = 1, clock, actions = [], events = [], input = {} } = spec
  if (!name.trim() || !Number.isSafeInteger(version) || version < 1) throw new TypeError("Invalid scene name or version")
  const actionTypes = registry("Action", actions)
  if (actions.length !== actionTypes.size) throw new TypeError("Duplicate action")
  const eventTypes = registry("Event", [...events, ...actions.flatMap(a => a.events)])
  const { init, step } = rules
  const folds = { ...rules.evolve } as Folds<D>
  const decisions = (rules.decide ?? {}) as Decisions<D>
  const checks = Object.entries(rules.invariants ?? {})
  for (const tag of eventTypes.keys()) handler(folds, tag)

  const routes = new Map(actions.map(a => [a.tag, {
    decide: handler(decisions, a.tag),
    decode: Schema.decodeUnknownSync(a, strict),
    events: registry("Event", a.events),
    rejects: registry("Rejection", a.rejects)
  }]))
  // An empty Struct accepts any non-nullish value. A scene without props requires an empty record.
  const propsSchema = spec.props ?? Schema.Record(Schema.String, Schema.Never)
  const checkProps = Schema.decodeUnknownSync(Schema.toType(propsSchema), strict)
  const checkModel = Schema.decodeUnknownSync(Schema.toType(spec.model), strict)
  const envelope = Schema.Struct({
    scene: Schema.Literal(name), version: Schema.Literal(version), hz: Schema.Literal(clock.hz),
    props: propsSchema, model: spec.model, tick: Schema.Int, randomState: Schema.Int
  })
  const encode = Schema.encodeUnknownSync(envelope, strict)
  const decode = Schema.decodeUnknownSync(envelope, strict)
  const owned = new WeakSet<object>()

  function commit(props: Scene.Props<D>, candidate: unknown, tick: number, randomState: number): Scene.State<D> {
    if (tick < 0 || !Number.isSafeInteger(tick) || !uint32(randomState)) throw new RangeError("Invalid tick or seed")
    sync(candidate)
    // Validate the type side, preserving reference identity for unchanged subtrees.
    checkModel(candidate)
    const model = freeze(candidate) as Scene.Model<D>
    for (const [rule, check] of checks) {
      if (check(model) !== true) throw new InvariantViolation({ scene: name, tick, rule })
    }
    const state = Object.freeze({ props, model, tick, randomState })
    owned.add(state)
    return state
  }

  function verify(state: Scene.State<D>) {
    if (!owned.has(state)) throw new TypeError("Expected state from this scene. Use restore for saved state.")
  }

  return {
    spec,
    initial(rawProps, { seed = 0 } = {}) {
      if (!uint32(seed)) throw new RangeError("Seed must be an unsigned 32-bit integer")
      const props = freeze(checkProps(rawProps)) as Scene.Props<D>
      const rng = randomSource(seed)
      return commit(props, init({ props, random: rng.random }), 0, rng.state())
    },
    decodeAction(value) {
      return Effect.try({
        try: () => {
          const tag = tagOf(value)
          const route = routes.get(tag)
          if (!route) throw new TypeError(`Unknown action ${tag}`)
          return freeze(route.decode(value)) as Scene.Intent<D>
        },
        catch: cause => new InvalidAction({ cause })
      })
    },
    checkpoint(state) {
      verify(state)
      const data = encode({ ...state, scene: name, version, hz: clock.hz })
      return JSON.stringify(data, (_, value: unknown) => {
        if (typeof value === "number" ? !Number.isFinite(value) :
            value === undefined || typeof value === "function" || typeof value === "symbol") {
          throw new TypeError("Checkpoints require JSON-compatible encoded data")
        }
        return value
      })
    },
    restore(json) {
      return Effect.try({
        try: () => {
          const data = decode(JSON.parse(json))
          return commit(freeze(data.props) as Scene.Props<D>, data.model, data.tick, data.randomState)
        },
        catch: cause => new InvalidCheckpoint({ cause })
      })
    },
    step(previous, batch = {}) {
      verify(previous)
      const { props } = previous
      const tick = previous.tick + 1
      const sampled = Input.sample(input, batch.input) as Scene.Controls<D>
      const rng = randomSource(previous.randomState)
      const facts: Scene.Fact<D>[] = []
      const receipts: Scene.Receipt<Scene.Actions<D>>[] = []
      let model = previous.model

      const record = (event: Message) => {
        const tag = tagOf(event)
        if (!eventTypes.get(tag)?.check(event)) throw new TypeError(`Invalid event ${tag}`)
        const fact = freeze(event) as Scene.Fact<D>
        const next = handler(folds, tag)(model, fact)
        sync(next)
        model = freeze(next)
        facts.push(fact)
        return model as Scene.Next<D>
      }

      for (const action of batch.actions ?? []) {
        const tag = tagOf(action)
        const route = routes.get(tag)
        if (!route || !actionTypes.get(tag)?.check(action)) throw new TypeError(`Invalid action ${tag}`)
        const result = route.decide({ props, model, tick, input: sampled, dt: clock.dt }, freeze(action))
        sync(result)
        if (Array.isArray(result)) {
          for (const event of result) {
            if (!route.events.has(tagOf(event))) throw new TypeError(`Undeclared outcome for ${tag}`)
            record(event)
          }
          const accepted = { _tag: "Accepted", tick, action, events: result.slice() }
          receipts.push(freeze(accepted) as unknown as Scene.Receipt<Scene.Actions<D>>)
        } else {
          if (!route.rejects.get(tagOf(result))?.check(result)) throw new TypeError(`Undeclared refusal for ${tag}`)
          receipts.push(freeze({ _tag: "Rejected", tick, action, reason: result }) as Scene.Receipt<Scene.Actions<D>>)
        }
      }

      if (step) {
        model = step({
          get model() { return model },
          props, tick, dt: clock.dt, input: sampled, random: rng.random,
          set: next => next as Scene.Next<D>,
          record,
          evolve(patch) {
            const updates = Object.entries(patch).map(([field, change]) => {
              const old = (model as Record<string, unknown>)[field]
              return [field, typeof change === "function" ? change(old) : change]
            })
            return { ...model as object, ...Object.fromEntries(updates) } as Scene.Next<D>
          }
        })
      }
      const state = commit(props, model, tick, rng.state())
      return Object.freeze({ state, events: Object.freeze(facts), receipts: Object.freeze(receipts) })
    }
  }
}
