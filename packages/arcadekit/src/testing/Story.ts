import * as Effect from "effect/Effect"
import * as Equal from "effect/Equal"
import * as Exit from "effect/Exit"
import type * as Scope from "effect/Scope"
import type * as Scene from "../Scene.js"
import type * as Player from "../Player.js"
import type { Action, Button, Value as ActionValue } from "../input/actions.js"
import type { Frame, Press } from "../input/frame.js"
import { compiledOf, recordOf } from "../internal/kernel/contract.js"
import { load, save } from "../internal/kernel/checkpoint.js"
import { program } from "../internal/kernel/program.js"
import type { Child, Fact, Input, Model, Note, Record_, State } from "../internal/kernel/records.js"
import { Id as PlayerId } from "../internal/roster.js"

export interface Cursor<D extends Scene.Spec> {
  readonly state: Scene.State<D>
  readonly model: Scene.Model<D>
  readonly tick: number
  send(message: Scene.Intent<D>): this
  step(count?: number, input?: Partial<Scene.Controls<D>>): this
  at(tick: number): this
  expect(model: Partial<Scene.Model<D>>): this
  emitted(event: Scene.Fact<D>): this
  requested(name: string): this
  expectNoEvents(): this
  done(): void
}

/**
 * Drive a scene with an explicit clock. Queue messages with `send` and advance with `step`. Finish with `done` to check for unprocessed messages and events.
 *
 * @example
 * ```ts
 * import { Scene, Tick } from "arcadekit"
 * import { Story } from "arcadekit/testing"
 * import { Schema } from "effect"
 *
 * const Clock = Scene.define({
 *   name: "Clock", clock: Tick.fixed(60),
 *   model: Schema.Struct({ count: Schema.Int })
 * }).logic({ init: () => ({ count: 0 }), step: $ => $.evolve({ count: n => n + 1 }) })
 *
 * Story.start(Clock, {}).step(3).at(3).expect({ count: 3 }).done()
 * ```
 *
 * @category Constructors
 * @since 1.0.0-alpha.0
 */
export function start<D extends Scene.Spec>(
  scene: Scene.Scene<D>,
  props: Scene.Props<D>,
  ...options: Scene.InitialArgs<D>
): Cursor<D> {
  let state = scene.initial(props, ...options)
  const pending: Scene.Intent<D>[] = []
  const events: Scene.Fact<D>[] = []
  const requests: string[] = []

  function fail(message: string): never {
    throw new Error(`${scene.spec.name} at tick ${state.tick} — ${message}`)
  }
  function compare(what: string, actual: unknown, expected: unknown) {
    if (!Equal.equals(actual, expected)) {
      fail(`expected ${what} ${JSON.stringify(expected)}, received ${JSON.stringify(actual)}`)
    }
  }

  return {
    get state() { return state },
    get model() { return state.model },
    get tick() { return state.tick },
    send(message) {
      pending.push(message)
      return this
    },
    step(count = 1, input = {}) {
      if (!Number.isSafeInteger(count) || count < 0) fail("expected a nonnegative number of ticks")
      for (let i = 0; i < count; i++) {
        const frame = scene.step(state, { messages: pending, input })
        pending.length = 0
        state = frame.state
        events.push(...frame.events)
        for (const request of frame.commands ?? []) requests.push("_tag" in request ? request._tag : request.name)
      }
      return this
    },
    at(tick) {
      compare("tick", state.tick, tick)
      return this
    },
    expect(model) {
      if (model === null || typeof model !== "object" || Array.isArray(model)) {
        compare("model", state.model, model)
        return this
      }
      for (const k of Object.keys(model) as (keyof Scene.Model<D>)[]) {
        compare(String(k), state.model[k], model[k])
      }
      return this
    },
    emitted(event) {
      compare("event", events[0], event)
      events.shift()
      return this
    },
    requested(name) {
      compare("command", requests[0], name)
      requests.shift()
      return this
    },
    expectNoEvents() {
      if (events.length) fail(`unexpected events ${JSON.stringify(events)}`)
      return this
    },
    done() {
      this.expectNoEvents()
      if (requests.length) fail("unacknowledged commands")
      if (pending.length) fail(`unprocessed messages ${JSON.stringify(pending)}`)
    }
  }
}

/** On a successful scope exit, require every message and event to be accounted for. */
export function make<D extends Scene.Spec>(
  scene: Scene.Scene<D>,
  props: Scene.Props<D>,
  ...options: Scene.InitialArgs<D>
): Effect.Effect<Cursor<D>, never, Scope.Scope> {
  return Effect.gen(function*() {
    const story = start(scene, props, ...options)
    yield* Effect.addFinalizer(exit => Exit.isSuccess(exit) ? Effect.sync(() => story.done()) : Effect.void)
    return story
  })
}

// ---------------------------------------------------------------------------------------------------------------------
// The scene kernel, headless. `scene` runs one simulation scene with stubs, `simulate` runs a whole tree.
// ---------------------------------------------------------------------------------------------------------------------

/** A scene in scope whose shared value is fixed: a map of members for a collection. Messages sent to it are recorded. */
export interface Stub<out Name extends string> {
  readonly name: Name
  readonly "~arcadekit/Stub": {
    readonly children: readonly Child[]
    readonly log: readonly Received[]
  }
}

interface Received {
  readonly at: number
  readonly to: string
  readonly tag: string
  readonly message: unknown
}

type Stubbed<T> = T extends Stub<infer Name> ? Scene.InScope<Name> : never
type ShapeIn<C> = C extends Scene.Contract<infer S> ? S : never
type Address<C> = ShapeIn<C>["key"] extends undefined ? [] : [key: ShapeIn<C>["key"]]

/** Virtual input plus a read-only look at any node. Time moves only through `tick`. */
export interface Story {
  /** The last commit. */
  readonly state: State
  readonly tick: (ticks?: number) => void
  /** Hold a control until it is set again. A button is pressed on the first tick and held after it. */
  readonly hold: <const A extends Action>(player: Player.Id, action: A, value: ActionValue<A>) => void
  /** Hold for one tick, release for one tick. */
  readonly press: (player: Player.Id, action: Action<string, Button>) => void
  /**
   * Submit a player message, which travels in that player's frame and is dropped unless the scene accepts it. A
   * `Message.authority` is accepted only from the member named as the authority.
   */
  readonly submit: <C extends Scene.AnyContract>(
    player: Player.Id, scene: C, message: ShapeIn<C>["submits"] | ShapeIn<C>["authorizes"], ...key: Address<C>
  ) => void
  /** The members of every later tick, in slot order. */
  readonly roster: (members: readonly Player.Id[]) => void
  /** The model of a node, or `undefined` when it does not exist. */
  readonly model: <C extends Scene.AnyContract>(scene: C, ...key: Address<C>) => ShapeIn<C>["model"] | undefined
  /** What the node's `$.input` held on the last tick. */
  readonly input: <C extends Scene.AnyContract>(scene: C, ...key: Address<C>) =>
    { readonly [K in keyof ShapeIn<C>["input"]]: ActionValue<ShapeIn<C>["input"][K]> } | undefined
  /** Every event of every tick so far, in tick order. */
  readonly events: readonly Fact[]
  /** The frames of every tick so far, which is what a replay needs. */
  readonly recording: readonly Input[]
  /** Messages the stubs received, in delivery order. */
  readonly sent: readonly { readonly to: string; readonly tag: string; readonly message: unknown }[]
  readonly checkpoint: () => string
  readonly restore: (checkpoint: string) => void
}

interface Settings {
  readonly seed?: number
  /** Members of the first tick, in slot order. Two players by default. */
  readonly roster?: readonly Player.Id[]
  /** The member whose frame may carry a `Message.authority`. */
  readonly authority?: Player.Id
}

let delivered = 0

/** A scene with no logic of its own: it answers reads with a fixed value and writes down what it is sent. */
function stubbed(contract: Scene.AnyContract, shares: () => unknown, log: Received[]): Record_ {
  const compiled = compiledOf(contract)
  const tags = Object.keys(compiled?.messages ?? {})
  const update = Object.fromEntries(tags.map(tag => [
    tag,
    ($: { readonly body: unknown }) => {
      log.push({ at: delivered++, to: contract.name, tag, message: $.body })
      return {}
    }
  ]))
  return Object.freeze({
    name: contract.name,
    ...(compiled?.owned && { owned: true as const }),
    ...(tags.length > 0 && { update }),
    shares
  })
}

/**
 * Fix what a scene in scope shares, so that one scene can be tested without its ancestors.
 *
 * @category Constructors
 * @since 1.0.0-alpha.3
 */
export function stub<S extends Scene.Shape>(
  contract: Scene.Contract<S>,
  shared: S["key"] extends undefined ? S["shares"] : ReadonlyMap<S["key"], S["shares"]>
): Stub<S["name"]> {
  const log: Received[] = []
  const children = shared instanceof Map
    ? [...shared].map(([key, value]): Child => ({ scene: stubbed(contract, () => value, log), key: String(key) }))
    : [{ scene: stubbed(contract, () => shared, log) } satisfies Child]
  return { name: contract.name, "~arcadekit/Stub": { children, log } }
}

const nodeAt = (state: State, name: string, key: string | undefined) => {
  const suffix = key === undefined ? `/${name}` : `/${name}:${key}`
  return state.nodes.find(node => node.path === name || node.path.endsWith(suffix))
}

function open(logic: unknown, settings: Settings, stubs: readonly Stub<string>[]): Story {
  const record = recordOf(logic)
  if (record === undefined) throw new TypeError("Expected the logic of a Scene.simulation")
  const placement = settings as { readonly key?: unknown; readonly props?: Model }
  const under = stubs.flatMap(entry => entry["~arcadekit/Stub"].children)
  const alone: Record_ = {
    name: "Story",
    children: () => [
      ...under,
      {
        scene: record,
        ...(placement.key !== undefined && { key: String(placement.key) }),
        ...(placement.props !== undefined && { props: placement.props })
      }
    ]
  }
  // With stubs the scene under test is a child of a nameless root; without them it is the root itself.
  const root = stubs.length > 0 || placement.key !== undefined || placement.props !== undefined ? alone : record
  const game = program(root)

  let members = settings.roster ?? [PlayerId.make("0"), PlayerId.make("1")]
  let state = game.start(members, settings.seed)
  let before = state
  let last: Input = { roster: members, frames: {} }
  const actions = new Map<string, Map<string, number | Press>>()
  const queued = new Map<string, Note[]>()
  const events: Fact[] = []
  const recording: Input[] = []

  const own = (player: string) => actions.get(player) ?? actions.set(player, new Map()).get(player)!
  const frameOf = (player: string): Frame => ({
    actions: Object.fromEntries(own(player)),
    groups: [],
    messages: (queued.get(player) ?? []) as unknown as Frame["messages"]
  })
  const pathOf = (scene: Scene.AnyContract, key: string | undefined) => nodeAt(state, scene.name, key)?.path

  return {
    get state() { return state },
    get events() { return events },
    get recording() { return recording },
    get sent() {
      return stubs.flatMap(entry => entry["~arcadekit/Stub"].log)
        .toSorted((a, b) => a.at - b.at)
        .map(({ at: _at, ...received }) => received)
    },
    tick(ticks = 1) {
      if (!Number.isSafeInteger(ticks) || ticks < 1) throw new RangeError("Expected a positive number of ticks")
      for (let i = 0; i < ticks; i++) {
        const input: Input = {
          roster: members,
          frames: Object.fromEntries(members.map(player => [player, frameOf(player)])),
          ...(settings.authority !== undefined && { authority: settings.authority })
        }
        before = state
        last = input
        recording.push(input)
        state = game.tick(state, input, { emitted: fact => events.push(fact) })
        for (const values of actions.values()) {
          for (const [action, value] of values) {
            if (typeof value === "object" && value.pressed) values.set(action, { held: value.held, pressed: false })
            if (typeof value === "object" && !value.held) values.delete(action)
          }
        }
        queued.clear()
      }
    },
    hold(player, action, value) {
      const values = own(player)
      if (action.control._tag === "Axis") {
        if (value === 0) values.delete(action.id)
        else values.set(action.id, value as number)
        return
      }
      if (value === false) values.set(action.id, { held: false, pressed: false })
      else values.set(action.id, { held: true, pressed: true })
    },
    press(player, action) {
      this.hold(player, action, true as never)
      this.tick()
      this.hold(player, action, false as never)
      this.tick()
    },
    submit(player, scene, message, ...key) {
      const to = pathOf(scene, key[0] === undefined ? undefined : String(key[0]))
      if (to === undefined) return
      const notes = queued.get(player) ?? []
      notes.push({ to, tag: (message as { readonly _tag: string })._tag, body: message })
      queued.set(player, notes)
    },
    roster(next) {
      members = next
    },
    model(scene, ...key) {
      return nodeAt(state, scene.name, key[0] === undefined ? undefined : String(key[0]))?.model as never
    },
    input(scene, ...key) {
      const path = pathOf(scene, key[0] === undefined ? undefined : String(key[0]))
      if (path === undefined) return undefined
      const read = game.reading(before, last, path)
      const ids = compiledOf(scene)?.ids ?? {}
      return Object.fromEntries(Object.entries(ids).map(([name, action]) =>
        [name, action.control._tag === "Axis" ? read[action.id] ?? 0 : (read[action.id] ?? 0) !== 0])) as never
    },
    checkpoint: () => save(game, state),
    restore(checkpoint) {
      state = load(game, checkpoint)
      before = state
    }
  }
}

/**
 * Run one simulation scene alone, with stubs for what its ancestors would provide.
 *
 * @example
 * ```ts
 * import { Story } from "arcadekit/testing"
 *
 * declare const BoatLogic: never
 * // Story.scene(BoatLogic, { key, props: { lane: 0 }, stubs: [Story.stub(Course, course)] })
 * ```
 *
 * @category Constructors
 * @since 1.0.0-alpha.3
 */
export function scene<S extends Scene.Shape, U, B, R, const T extends readonly Stub<string>[]>(
  logic: Scene.Logic<S, U, B, R>,
  options: Scene.Placement<S> & { readonly stubs: T } & Settings
    & Scene.Closed<Exclude<R, Stubbed<T[number]>>>
): Story {
  return open(logic, options as Settings, (options as { readonly stubs: T }).stubs)
}

/**
 * Run a whole simulation tree headless. Nothing may be left in scope.
 *
 * @category Constructors
 * @since 1.0.0-alpha.3
 */
export function simulate<S extends Scene.Shape, U, B, R>(
  logic: Scene.Logic<S, U, B, R> & Scene.Closed<R>,
  options?: Scene.Placement<S> & Settings
): Story {
  return open(logic, (options ?? {}) as Settings, [])
}
