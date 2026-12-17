import { local } from "./dispatch.js"
import * as Effect from "effect/Effect"
import * as Schema from "effect/Schema"
import * as Input from "../Input.js"
import type * as Scene from "../Scene.js"
import * as Update from "./update.js"
import * as Timing from "./timing.js"
import { freeze } from "./data.js"
import { InvalidAction, InvalidCheckpoint, InvariantViolation } from "./errors.js"
import type * as World from "./world.js"
import type { Timer } from "./trace.js"
import type { Named } from "./protocol.js"

export type Reaction = (context: unknown) => unknown
interface ReactionBatch { readonly reactions?: readonly Reaction[] }

const strict = { onExcessProperty: "error" } as const
const uint32 = (value: number) => Number.isInteger(value) && value >= 0 && value <= 0xffff_ffff

export function sync(value: unknown) {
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

// Erase handler keys only inside dispatch. The declaration and the tag are both checked
// before invoking a handler because JavaScript callers can bypass the TypeScript API.
type Message = { readonly _tag: string }
type Folds<D extends Scene.Spec> = Record<string, (m: Scene.Model<D>, e: Message, ctx: Scene.Write<D>) => Scene.Model<D>>
type Decisions<D extends Scene.Spec> = Record<string, (ctx: Scene.Read<D>, a: Message) => unknown>

export function propCodec(spec: Scene.Spec) {
  // An empty Struct accepts any non-nullish value. A scene without props requires an empty record.
  const schema = spec.props ?? Schema.Record(Schema.String, Schema.Never)
  return { schema, check: Schema.decodeUnknownSync(Schema.toType(schema), strict) }
}

export function compile<D extends Scene.Spec>(spec: D, rules: Scene.Rules<D>, program?: Scene.Program<D>): Scene.Scene<D> {
  const { name, version = 1, clock, actions = [], events = [], input = {} } = spec
  if (!name.trim() || !Number.isSafeInteger(version) || version < 1) throw new TypeError("Invalid scene name or version")
  const actionTypes = registry("Action", actions)
  if (actions.length !== actionTypes.size) throw new TypeError("Duplicate action")
  const allEvents = [...events, ...actions.flatMap(a => a.events)]
  const eventTypes = registry("Event", allEvents)
  const world = spec.world?.["~arcadekit/World"]
  world?.validate(input, allEvents)
  const { init, step } = rules
  const folds = { ...rules.evolve } as Folds<D>
  const decisions = (program?.update ?? rules.decide ?? {}) as Decisions<D>
  const checks = Object.entries(rules.invariants ?? {})
  if (!program) for (const tag of eventTypes.keys()) handler(folds, tag)
  else for (const tag of Object.keys(decisions)) {
    if (world && actionTypes.has(tag) && eventTypes.has(tag)) throw new TypeError("Ambiguous action and system event " + tag)
    if (!actionTypes.has(tag) && !(world && eventTypes.has(tag))) throw new TypeError("Unknown update " + tag)
  }

  const routes = new Map(actions.map(a => [a.tag, {
    player: a.source === "player",
    decide: handler(decisions, a.tag),
    decode: Schema.decodeUnknownSync(a, strict),
    encode: Schema.encodeUnknownSync(a, strict),
    events: registry("Event", a.events),
    rejects: registry("Rejection", a.rejects)
  }]))
  function verifyAction(action: unknown) {
    const tag = tagOf(action)
    if (routes.get(tag)?.player) throw new TypeError("A timer cannot impersonate a player")
    if (!actionTypes.get(tag)?.check(action)) throw new TypeError("Invalid action " + tag)
  }
  function decodeAction(value: unknown) {
    const tag = tagOf(value)
    const route = routes.get(tag)
    if (!route) throw new TypeError("Unknown action " + tag)
    return freeze(route.decode(value)) as Scene.Intent<D>
  }
  const { schema: propsSchema, check: checkProps } = propCodec(spec)
  const checkPrepared = spec.prepared && Schema.decodeUnknownSync(Schema.toType(spec.prepared), strict)
  const checkModel = Schema.decodeUnknownSync(Schema.toType(spec.model), strict)
  const envelope = Schema.Struct({
    scene: Schema.Literal(name), version: Schema.Literal(version), hz: Schema.Literal(clock.hz),
    props: propsSchema, model: spec.model, tick: Schema.Int, randomState: Schema.Int,
    ...Timing.fields,
    prepared: spec.prepared ?? Schema.optionalKey(Schema.Never),
    world: world ? Schema.Unknown : Schema.optionalKey(Schema.Never)
  })
  const encode = Schema.encodeUnknownSync(envelope, strict)
  const decode = Schema.decodeUnknownSync(envelope, strict)
  const owned = new WeakSet<object>()

  function commit(
    props: Scene.Props<D>, prepared: Scene.Prepared<D>, candidate: unknown, tick: number,
    timing: Timing.Timing<Scene.Intent<D>>, snapshot: unknown
  ): Scene.State<D> {
    if (tick < 0 || !Number.isSafeInteger(tick) || !uint32(timing.randomState)) throw new RangeError("Invalid tick or seed")
    sync(candidate)
    // Validate the type side, preserving reference identity for unchanged subtrees.
    checkModel(candidate)
    const model = freeze(candidate) as Scene.Model<D>
    const view = snapshot as World.Read<D>
    for (const [rule, check] of checks) {
      if (check(model, view) !== true) throw new InvariantViolation({ scene: name, tick, rule })
    }
    const state = Object.freeze({ props, prepared, model, tick, ...timing, world: view })
    owned.add(state)
    return state
  }

  function verify(state: Scene.State<D>) {
    if (!owned.has(state)) throw new TypeError("Expected state from this scene. Use restore for saved state.")
  }

  const bind = local({ spec })
  return {
    spec,
    local: action => bind(action),
    initial(rawProps, ...options) {
      const seed = options[0]?.seed ?? 0
      if (!uint32(seed)) throw new RangeError("Seed must be an unsigned 32-bit integer")
      const props = freeze(checkProps(rawProps)) as Scene.Props<D>
      const prepared = freeze(checkPrepared?.(options[0]?.prepared)) as Scene.Prepared<D>
      const timing = Timing.begin<Scene.Intent<D>>(0, seed, verifyAction)
      const tx = world?.begin()
      try {
        const model = init({ props, prepared, ...timing.api, world: tx?.writer as World.Write<D> })
        return commit(props, prepared, model, 0, timing.finish(), tx?.finish())
      } finally {
        timing.close()
        tx?.revoke()
      }
    },
    decodeAction(value) {
      return Effect.try({
        try: () => decodeAction(value),
        catch: cause => new InvalidAction({ cause })
      })
    },
    checkpoint(state) {
      verify(state)
      const { world: snapshot, prepared, timers, streams, randomSeed, ...rest } = state
      const data = encode({
        ...rest, scene: name, version, hz: clock.hz,
        ...(randomSeed !== rest.randomState && { randomSeed }),
        ...(streams.length && { streams }),
        ...(timers.length && { timers: timers.map(t => ({
          ...t, action: routes.get(tagOf(t.action))!.encode(t.action)
        })) }),
        ...(spec.prepared && { prepared }),
        ...(world && { world: world.encode(snapshot) })
      })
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
          return commit(
            freeze(data.props) as Scene.Props<D>, freeze(data.prepared) as Scene.Prepared<D>,
            data.model, data.tick, Timing.restore(data, value => {
              const action = decodeAction(value)
              verifyAction(action)
              return action
            }), world?.decode(data.world)
          )
        },
        catch: cause => new InvalidCheckpoint({ cause })
      })
    },
    step(previous, batch = {}, timer?: Timer) {
      verify(previous)
      const { props, prepared } = previous
      const tick = previous.tick + 1
      const sampled = Input.sample(input, batch.input) as Scene.Controls<D>
      const timing = Timing.begin<Scene.Intent<D>>(tick, previous, verifyAction)
      const commands: Scene.Command[] = []
      const facts: Scene.Fact<D>[] = []
      const receipts: Scene.Receipt<Scene.Actions<D>>[] = []
      const scheduled: Array<Scene.Frame<D>["scheduled"][number]> = []
      const tx = world?.begin(previous.world)
      const reader = tx?.reader as World.Read<D>
      const writer = tx?.writer as World.Write<D>
      let model = previous.model

      function context() {
        return { ...Update.result(model), ...timing.api, props, prepared, tick, input: sampled, dt: clock.dt, world: writer }
      }

      function accept(value: unknown, allowed = eventTypes) {
        sync(value)
        const plan = Update.unpack<Scene.Model<D>>(value)
        sync(plan.model)
        for (const fact of plan.events) {
          if (!allowed.get(tagOf(fact))?.check(fact)) throw new TypeError("Undeclared outcome or invalid event " + tagOf(fact))
          facts.push(freeze(fact) as Scene.Fact<D>)
        }
        commands.push(...plan.commands)
        model = Update.apply<D>(plan, writer)
        return plan.events
      }

      const record = (event: Message) => {
        const tag = tagOf(event)
        if (!eventTypes.get(tag)?.check(event)) throw new TypeError(`Invalid event ${tag}`)
        const fact = freeze(event) as Scene.Fact<D>
        if (program) {
          facts.push(fact)
          if (Object.hasOwn(decisions, tag)) accept(handler(decisions, tag)(context() as unknown as Scene.Read<D>, fact))
          return model as Scene.Next<D>
        }
        const next = handler(folds, tag)(model, fact, {
          ...timing.api, props, prepared, model, tick, input: sampled, dt: clock.dt, world: writer
        })
        sync(next)
        model = freeze(next)
        facts.push(fact)
        return model as Scene.Next<D>
      }

      function dispatch(action: Scene.Intent<D>, sender?: { readonly slot: number }) {
        const tag = tagOf(action)
        const route = routes.get(tag)
        if (!route || !actionTypes.get(tag)?.check(action)) throw new TypeError(`Invalid action ${tag}`)
        if (route.player !== (sender !== undefined) ||
            (sender !== undefined && (!Number.isSafeInteger(sender?.slot) || sender.slot < 0))) {
          throw new TypeError(`Invalid sender for ${tag}`)
        }
        const origin = sender ? { player: Object.freeze({ slot: sender.slot }) } : {}
        if (program) {
          const rollback = timing.savepoint()
          const ctx = { ...context(), world: reader, ...origin, reject: Update.reject }
          const value = route.decide(ctx, freeze(action))
          if (Update.refused(value)) {
            rollback()
            if (!route.rejects.get(tagOf(value.reason))?.check(value.reason)) throw new TypeError("Undeclared refusal for " + tag)
            return freeze({ _tag: "Rejected", tick, action, ...origin, reason: value.reason }) as Scene.Receipt<Scene.Actions<D>>
          }
          const events = accept(value, route.events)
          return freeze({ _tag: "Accepted", tick, action, ...origin, events }) as Scene.Receipt<Scene.Actions<D>>
        }
        const result = route.decide({ props, prepared, model, tick, input: sampled, dt: clock.dt, world: reader, ...origin }, freeze(action))
        sync(result)
        if (Array.isArray(result)) {
          for (const event of result) {
            if (!route.events.has(tagOf(event))) throw new TypeError(`Undeclared outcome for ${tag}`)
            record(event)
          }
          const accepted = { _tag: "Accepted", tick, action, ...origin, events: result.slice() }
          return freeze(accepted) as unknown as Scene.Receipt<Scene.Actions<D>>
        } else {
          if (!route.rejects.get(tagOf(result))?.check(result)) throw new TypeError(`Undeclared refusal for ${tag}`)
          return freeze({ _tag: "Rejected", tick, action, ...origin, reason: result }) as Scene.Receipt<Scene.Actions<D>>
        }
      }

      function decide() {
        for (const { key, action } of timing.due) scheduled.push(Object.freeze({ key, receipt: dispatch(action) }))
        for (const item of batch.actions ?? []) {
          receipts.push("_tag" in item ? dispatch(item) : dispatch(item.action, item.player))
        }
      }

      function gameplay() {
        if (program?.step) {
          accept(program.step(context() as unknown as Scene.FrameContext<D>))
        } else if (step) {
          model = step({
            get model() { return model },
            props, prepared, tick, dt: clock.dt, input: sampled, ...timing.api, world: writer,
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
          // Cleanup and commit systems may still emit facts that observe this model.
          if (tx) {
            sync(model)
            model = freeze(model)
          }
        }
      }

      try {
        if (tx) {
          tx.execute({ tick, dt: clock.dt, random: timing.api.random, input: sampled, record, timer }, decide, gameplay)
        } else {
          decide()
          gameplay()
        }
        for (const react of (batch as ReactionBatch).reactions ?? []) {
          const result = react(context())
          if (result && typeof result === "object" && "_tag" in result &&
            ["Push", "Pop", "Replace", "Parallel", "Stop", "Pause", "Resume", "Sleep", "CancelPending"].includes(String(result._tag))) {
            commands.push(result as Scene.Move)
          } else accept(result)
        }
        const state = commit(props, prepared, model, tick, timing.finish(), tx?.finish())
        return Object.freeze({ state, ...(commands.length && { commands: Object.freeze(commands) }), input: sampled, events: Object.freeze(facts), scheduled: Object.freeze(scheduled), receipts: Object.freeze(receipts) })
      } finally {
        timing.close()
        tx?.revoke()
      }
    }
  }
}
