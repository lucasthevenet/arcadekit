import * as Pipeable from "effect/Pipeable"
import { local } from "./dispatch.js"
import * as Effect from "effect/Effect"
import * as Schema from "effect/Schema"
import { RosterChanged } from "../Player.js"
import * as Input from "../Input.js"
import type * as Scene from "../Scene.js"
import * as Children from "./keyed.js"
import { fromPlayers } from "../Roster.js"
import * as Update from "./update.js"
import * as Timing from "./timing.js"
import { freeze, sync } from "./data.js"
import { initialPlayers, Roster, updatePlayers } from "./roster.js"
import { InvalidMessage, InvalidCheckpoint, InvariantViolation } from "./errors.js"
import type * as World from "./world.js"
import type { Emission } from "./emission.js"
import type { Timer } from "./trace.js"
import { tagOf, handler, registry } from "./protocol.js"

export type Reaction = () => unknown
interface ReactionBatch { readonly reactions?: readonly Reaction[]; readonly [Children.Local]?: Children.Stage; readonly [Children.Capture]?: Children.Completed }

const encodedEvent = Schema.decodeUnknownSync(Schema.JsonObject)
const strict = { onExcessProperty: "error" } as const
const uint32 = (value: number) => Number.isInteger(value) && value >= 0 && value <= 0xffff_ffff

export { sync } from "./data.js"

// Erase handler keys only inside dispatch. The declaration and the tag are both checked
// before invoking a handler because JavaScript callers can bypass the TypeScript API.
type Message = { readonly _tag: string }
type Updates<D extends Scene.Spec> = Record<string, (ctx: Scene.Read<D>, a: Message) => unknown>

// The private brand belongs to the snapshot. It disappears on copy or serialization
// and needs no per-scene registry of every speculative state made during rollback.
class Snapshot<D extends Scene.Spec> implements Scene.State<D> {
  readonly #owner: symbol
  readonly randomState: number
  readonly randomSeed: number
  readonly streams: Scene.State<D>["streams"]
  readonly timers: Scene.State<D>["timers"]
  declare children: Scene.State<D>["children"]

  constructor(
    owner: symbol,
    readonly props: Scene.Props<D>,
    readonly prepared: Scene.Prepared<D>,
    readonly model: Scene.Model<D>,
    readonly tick: number,
    timing: Timing.Timing<Scene.Intent<D>>,
    readonly world: World.Read<D>,
    readonly players: Scene.State<D>["players"]
  ) {
    this.#owner = owner
    this.randomState = timing.randomState
    this.randomSeed = timing.randomSeed
    this.streams = timing.streams
    this.timers = timing.timers
  }

  static owns(value: object, owner: symbol) {
    return typeof value === "object" && value !== null && #owner in value && value.#owner === owner
  }
}

export function propCodec(spec: Scene.Spec) {
  // An empty Struct accepts any non-nullish value. A scene without props requires an empty record.
  const schema = spec.props ?? Schema.Record(Schema.String, Schema.Never)
  return { schema, check: Schema.decodeUnknownSync(Schema.toType(schema), strict) }
}

export function compile<D extends Scene.Spec>(spec: D, rules: Scene.Program<D> & { init: Scene.Initialize<D> }): Scene.Scene<D> {
  const { name, version = 1, clock, messages = [], events = [], input = Input.empty } = spec
  if (!name.trim() || !Number.isSafeInteger(version) || version < 1) throw new TypeError("Invalid scene name or version")
  const children = Children.compile(spec)
  const messageTypes = registry("Message", messages)
  if (messages.length !== messageTypes.size) throw new TypeError("Duplicate message")
  const eventTypes = registry("Event", events)
  if (events.length !== eventTypes.size) throw new TypeError("Duplicate event")
  const world = spec.world?.["~arcadekit/World"]
  world?.validate(input, events, messages)
  const { init, step } = rules
  const updates = (rules.update ?? {}) as Updates<D>
  const checks = Object.entries(rules.invariants ?? {})
  for (const tag of Object.keys(updates)) {
    if (!messageTypes.has(tag)) throw new TypeError("Unknown update " + tag)
  }

  for (const message of messages) {
    if (message.source !== "engine") continue
    if (message !== RosterChanged && !world?.produces(message)) throw new TypeError("Missing engine producer for " + message.tag)
    handler(updates, message.tag)
  }
  const changed = messages.includes(RosterChanged) ? handler(updates, RosterChanged.tag) : undefined
  const routes = new Map(messages.filter(a => a.source !== "engine").map(a => [a.tag, {
    player: a.source === "player",
    update: handler(updates, a.tag),
    decode: Schema.decodeUnknownSync(a, strict),
    encode: Schema.encodeUnknownSync(a, strict)
  }]))
  function verifyMessage(message: unknown) {
    const tag = tagOf(message)
    if (routes.get(tag)?.player) throw new TypeError("A timer cannot impersonate a player")
    if (!routes.has(tag) || !messageTypes.get(tag)?.check(message)) throw new TypeError("Invalid message " + tag)
  }
  function decodeMessage(value: unknown) {
    const tag = tagOf(value)
    const route = routes.get(tag)
    if (!route) throw new TypeError("Unknown message " + tag)
    return freeze(route.decode(value)) as Scene.Intent<D>
  }
  const { schema: propsSchema, check: checkProps } = propCodec(spec)
  const checkPrepared = spec.prepared && Schema.decodeUnknownSync(Schema.toType(spec.prepared), strict)
  const checkModel = Schema.decodeUnknownSync(Schema.toType(spec.model), strict)
  const envelope = Schema.Struct({
    scene: Schema.Literal(name), version: Schema.Literal(version), hz: Schema.Literal(clock.hz),
    props: propsSchema, model: spec.model, tick: Schema.Int, randomState: Schema.Int, players: Roster,
    ...Timing.fields,
    children: children ? Children.Checkpoint : Schema.optionalKey(Schema.Never),
    prepared: spec.prepared ?? Schema.optionalKey(Schema.Never),
    world: world ? Schema.Unknown : Schema.optionalKey(Schema.Never)
  })
  const encode = Schema.encodeUnknownSync(envelope, strict)
  const decode = Schema.decodeUnknownSync(envelope, strict)
  const owner = Symbol(name)

  function commit(
    props: Scene.Props<D>, prepared: Scene.Prepared<D>, candidate: unknown, tick: number,
    timing: Timing.Timing<Scene.Intent<D>>, snapshot: unknown, players: Scene.State<D>["players"],
    layout?: Children.Layout, saved?: typeof Children.Checkpoint.Type, local = false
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
    const state = new Snapshot<D>(owner, props, prepared, model, tick, timing, view, players)
    if (children && !local) state.children = children.reconcile(state, layout, saved) as Scene.State<D>["children"]
    return Object.freeze(state)
  }

  function verify(state: Scene.State<D>) {
    if (!Snapshot.owns(state, owner)) throw new TypeError("Expected state from this scene. Use restore for saved state.")
  }

  const bind = local({ spec })
  const scene: Scene.Scene<D> = {
    pipe: Pipeable.Prototype.pipe,
    spec,
    local: message => bind(message),
    initial(rawProps, ...options) {
      const seed = options[0]?.seed ?? 0
      if (!uint32(seed)) throw new RangeError("Seed must be an unsigned 32-bit integer")
      const props = freeze(checkProps(rawProps)) as Scene.Props<D>
      const players = initialPlayers(options[0]?.players)
      const prepared = freeze(checkPrepared?.(options[0]?.prepared)) as Scene.Prepared<D>
      const timing = Timing.begin<Scene.Intent<D>>(0, seed, verifyMessage)
      const tx = world?.begin()
      try {
        const model = init({ props, prepared, players, roster: fromPlayers(players), ...timing.api, world: tx?.writer as World.Write<D> })
        return commit(props, prepared, model, 0, timing.finish(), tx?.finish(), players, undefined, undefined, !!options[0] && Children.Local in options[0])
      } finally {
        timing.close()
        tx?.revoke()
      }
    },
    decodeMessage(value) {
      return Effect.try({
        try: () => decodeMessage(value),
        catch: cause => new InvalidMessage({ cause })
      })
    },
    checkpoint: state => save(state),
    restore: json => load(json),
    step(previous, batch = {}, timer?: Timer) {
      const turn = begin(previous, batch, clock.dt, undefined, timer)
      try {
        turn.run()
        return turn.frame()
      } finally {
        turn.close()
      }
    }
  }

  function save(state: Scene.State<D>, local = false) {
    return JSON.stringify(checkpoint(state, local), (_, value: unknown) => {
      if (typeof value === "number" ? !Number.isFinite(value) :
          value === undefined || typeof value === "function" || typeof value === "symbol") {
        throw new TypeError("Checkpoints require JSON-compatible encoded data")
      }
      return value
    })
  }
  function load(json: string, local = false) {
    return Effect.try({
      try: () => restore(JSON.parse(json), local),
      catch: cause => new InvalidCheckpoint({ cause })
    })
  }

  // Each instance runs its codecs once. Only the root serializes the resulting tree.
  function checkpoint(state: Scene.State<D>, local = false) {
    verify(state)
    const { world: snapshot, prepared, timers, streams, randomSeed, children: selected, ...rest } = state
    return encode({
      ...rest, scene: name, version, hz: clock.hz,
      ...(children && { children: local ? [] : children.checkpoint(selected!) }),
      ...(randomSeed !== rest.randomState && { randomSeed }),
      ...(streams.length && { streams }),
      ...(timers.length && { timers: timers.map(t => ({
        ...t, message: routes.get(tagOf(t.message))!.encode(t.message)
      })) }),
      ...(spec.prepared && { prepared }),
      ...(world && { world: world.encode(snapshot) })
    })
  }

  function restore(encoded: unknown, local = false) {
    const data = decode(encoded)
    if (local && data.children?.length) throw new TypeError("Nested children in a session entry")
    return commit(
      freeze(data.props) as Scene.Props<D>, freeze(data.prepared) as Scene.Prepared<D>,
      data.model, data.tick, Timing.restore(data, value => {
        const message = decodeMessage(value)
        verifyMessage(message)
        return message
      }), world?.decode(data.world), freeze(data.players),
      undefined, data.children, local
    )
  }

  function begin(previous: Scene.State<D>, batch: Scene.Batch<D>, dt: number, emit?: (event: Message) => void, timer?: Timer) {
    verify(previous)
    const { props, prepared } = previous
    const tick = previous.tick + 1
    const prior = previous.players
    const players = updatePlayers(prior, batch.roster)
    const roster = fromPlayers(players)
    if (batch.players !== undefined && batch.input !== undefined) throw new TypeError("Supply either input or players")
    if (batch.players !== undefined && (!Array.isArray(batch.players) || batch.players.length > players.length)) {
      throw new TypeError("Invalid player frame count")
    }
    const samples = players.map(({ slot, present }) => {
      const frame = batch.players?.[slot]
      if (frame !== undefined && (!frame || !Array.isArray(frame.commands) || !frame.input ||
          Object.keys(frame).some(k => k !== "input" && k !== "commands"))) throw new TypeError("Invalid player frame")
      const values = frame?.input ?? (slot === 0 ? batch.input : undefined)
      const controls = Input.sample(input, present ? values : undefined) as Scene.Controls<D>
      const commands: import("../Player.js").Intent<D>[] = []
      return { input: controls, commands }
    })
    const participants = Object.freeze(players.map(p => Object.freeze({ ...p, input: samples[p.slot]!.input })))
    const sampled = samples[0]!.input
    const stage = (batch as ReactionBatch)[Children.Local]
    const completed = (batch as ReactionBatch)[Children.Capture]
    const turn = children?.begin(previous, players, {
      input: sampled, inputOf: id => {
        const player = roster.get(id)
        return player ? samples[player.slot]!.input : Input.sample(input)
      }
    }, dt, (message, index) => derived(message, "Reaction", index), stage, completed)
    const timing = Timing.begin<Scene.Intent<D>>(tick, previous, verifyMessage)
    const commands: Scene.Command[] = []
    const emissions: Emission[] = []
    let systems = 0
    const facts: Scene.Fact<D>[] = []
    const receipts: Scene.Receipt<Scene.Messages<D>>[] = []
    const scheduled: Array<Scene.Frame<D>["scheduled"][number]> = []
    const tx = world?.begin(previous.world)
    const reader = tx?.reader as World.Read<D>
    const writer = tx?.writer as World.Write<D>
    let model = previous.model

    function context(world: World.Read<D> = writer as World.Read<D>) {
      return Object.assign(Update.result(model, turn?.channels), timing.api, { props, prepared, players: participants, roster, tick, input: sampled, dt, world })
    }

    function trace(source: Emission["source"], index: number, start: number) {
      const count = facts.length - start
      if (count) emissions.push(Object.freeze({ source, index, start, count }))
    }

    function accept(value: unknown, source: Emission["source"], index: number) {
      const start = facts.length
      sync(value)
      const plan = Update.unpack<Scene.Model<D>>(value)
      sync(plan.model)
      for (const fact of plan.events) {
        if (!eventTypes.get(tagOf(fact))?.check(fact)) throw new TypeError("Undeclared outcome or invalid event " + tagOf(fact))
        facts.push(freeze(fact) as Scene.Fact<D>)
      }
      if (completed && plan.commands.some(command => "_tag" in command)) {
        throw new TypeError("Join an independent session outside the rollback scene")
      }
      commands.push(...plan.commands)
      model = Update.apply<D>(plan, writer)
      trace(source, index, start)
      if (emit) for (const event of plan.events) emit(event)
      for (const send of plan.sends) turn?.send(send.name, send.key, send.message)
    }

    function derived(message: Message, source: "System" | "Send" | "Reaction", index: number) {
      const tag = tagOf(message)
      const route = routes.get(tag)
      if (!route?.update || route.player || !messageTypes.get(tag)?.check(message)) {
        throw new TypeError(source === "Reaction" ? `Invalid parent message from onEmit: ${tag}` : `Invalid ${source === "Send" ? "child" : "system"} message ${tag}`)
      }
      accept(route.update(context(reader), freeze(message)), source, index)
    }

    const record = (event: Message) => {
      const tag = tagOf(event)
      if (!eventTypes.get(tag)?.check(event)) throw new TypeError(`Invalid event ${tag}`)
      const fact = freeze(event) as Scene.Fact<D>
      const index = systems++
      facts.push(fact)
      trace("System", index, facts.length - 1)
      emit?.(event)
    }

    let notification = 1 // index zero belongs to RosterChanged
    const engine: World.Frame["engine"] = (type, read) => {
      if (messageTypes.get(type.tag)?.schema !== type) return
      const update = handler(updates, type.tag)
      for (const message of read()) {
        if (!messageTypes.get(type.tag)!.check(message)) throw new TypeError(`Invalid engine message ${type.tag}`)
        accept(update(context(reader), freeze(message)), "Engine", notification++)
      }
    }

    function dispatch(source: "Timer" | "Submission", message: Scene.Intent<D>, sender?: { readonly slot: number }) {
      const tag = tagOf(message)
      const route = routes.get(tag)
      if (!route || !messageTypes.get(tag)?.check(message)) throw new TypeError(`Invalid message ${tag}`)
      if (route.player !== (sender !== undefined) ||
          (sender !== undefined && (!Number.isSafeInteger(sender?.slot) || !players[sender.slot]?.present))) {
        throw new TypeError(`Invalid sender for ${tag}`)
      }
      const origin = sender ? { player: Object.freeze({ slot: sender.slot }) } : {}
      if (sender) samples[sender.slot]!.commands.push(message as import("../Player.js").Intent<D>)
      const index = source === "Timer" ? scheduled.length : receipts.length
      const ctx = Object.assign(context(reader), sender && { player: participants[sender.slot] })
      accept(route.update(ctx, freeze(message)), source, index)
      return freeze({ tick, message, ...origin }) as Scene.Receipt<Scene.Messages<D>>
    }

    let preparedTimers = false
    function timers() {
      if (preparedTimers) return
      preparedTimers = true
      for (const { key, message } of timing.due) scheduled.push(Object.freeze({ key, receipt: dispatch("Timer", message) }))
      turn?.timers()
    }

    function update() {
      timers()
      for (const item of batch.messages ?? []) {
        receipts.push("_tag" in item ? dispatch("Submission", item) : dispatch("Submission", item.message, item.player))
      }
      for (const [slot, frame] of batch.players?.entries() ?? []) {
        for (const message of frame?.commands ?? []) receipts.push(dispatch("Submission", message, { slot }))
      }
    }

    let span: ReturnType<import("./trace.js").Probe["begin"]> | undefined
    function gameplay() {
      turn?.step()
      if (stage?.probe && !span) span = stage.probe.begin()
      if (step) accept(step(context() as unknown as Scene.FrameContext<D>), "Step", 0)
    }

    function run() {
      if (stage?.probe && (tx || !turn)) span = stage.probe.begin()
      if (changed && players !== prior) {
        const changes = players.flatMap((current, slot) => {
          const before = prior[slot]!
          return current.member === before.member && current.present === before.present
            ? [] : [{ slot, previous: before, current }]
        })
        const [first, ...rest] = changes
        if (first) {
          const notification = freeze(new RosterChanged({ changes: [first, ...rest] }))
          accept(changed(context(reader) as unknown as Scene.Read<D>, notification), "Engine", 0)
        }
      }
      if (tx) {
        tx.execute({
          tick, dt, random: timing.api.random, input: sampled, players: participants,
          record, send: message => derived(message, "System", systems++), engine, timer: timer ?? span
        }, update, gameplay)
      } else {
        update()
        gameplay()
      }
      let reaction = systems
      for (const react of (batch as ReactionBatch).reactions ?? []) {
        const index = reaction++
        const message = react()
        if (message === undefined) continue
        sync(message)
        derived(message as Message, "Reaction", index)
      }
      span?.end(facts)
    }

    function finish() {
      const result = turn?.finish()
      const state = commit(props, prepared, model, tick, timing.finish(), tx?.finish(), players, result?.layout, undefined, !!stage)
      return {
        state, events: Object.freeze(facts),
        ...(commands.length && { commands: Object.freeze(commands) }),
        ...(result?.childEvents && { childEvents: result.childEvents }),
        ...(emissions.length && { emissions: Object.freeze(emissions) })
      }
    }

    // Keep receipts and samples for the root and every locally addressable child.
    function frame(): Scene.Frame<D> {
      // Input.sample freezes controls (including vectors) and dispatch freezes each command.
      for (const sample of samples) {
        Object.freeze(sample.commands)
        Object.freeze(sample)
      }
      return Object.freeze({
        ...finish(), ...(players !== prior && { roster: players }),
        input: sampled,
        players: Object.freeze(samples) as readonly Scene.PlayerFrame<D>[],
        scheduled: Object.freeze(scheduled), receipts: Object.freeze(receipts)
      })
    }

    function close() {
      turn?.close()
      timing.close()
      tx?.revoke()
    }
    // Use a function-valued property so speculative turns share an object shape in V8.
    return {
      readModel: () => model, timers, run, finish, frame, close,
      send: (message: Message, index: number) => derived(message, "Send", index)
    }
  }

  const encoders = new Map(events.map(e => [e.tag, Schema.encodeUnknownSync(e, strict)]))
  Children.register(scene.step, {
    begin, checkpoint, restore,
    save: state => save(state, true), load: json => load(json, true),
    attach(value: Scene.State<D>, selected, details) {
      verify(value)
      const state = new Snapshot(owner, value.props, value.prepared, value.model, value.tick, value, value.world, value.players)
      if (selected) state.children = selected as Scene.State<D>["children"]
      if (details) for (const [key, value] of Object.entries(details)) Object.defineProperty(state, key, { value })
      return Object.freeze(state)
    },
    encode: event => encodedEvent(encoders.get(tagOf(event))!(event))
  })
  return scene
}
