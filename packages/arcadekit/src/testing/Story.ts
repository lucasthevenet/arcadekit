import type * as Context from "effect/Context"
import * as Effect from "effect/Effect"
import type * as Scope from "effect/Scope"
import * as Entity from "../ecs/Entity.js"
import type { Accepts, Holding } from "../ecs/internal/facts.js"
import type { Snapshot as Found } from "../ecs/Query.js"
import type * as System from "../ecs/System.js"
import type * as World from "../ecs/World.js"
import type { Needs as Services } from "../internal/world.js"
import type * as Scene from "../Scene.js"
import type * as Player from "../Player.js"
import type { Action, Axis, Button, ButtonSource, Pressable, Value, Values } from "../input/actions.js"
import { type Frame, type Press, raise } from "../input/frame.js"
import { isWheel, sampled } from "../internal/input.js"
import { compiledOf, kernelWorld, recordOf } from "../internal/kernel/contract.js"
import { load, save } from "../internal/kernel/checkpoint.js"
import { program } from "../internal/kernel/program.js"
import {
  type Child, type Fact, type Input, type Model, nodeAt, type Note, type Record_, type State
} from "../internal/kernel/records.js"
import { Id as PlayerId } from "../Player.js"
import type { GamepadState } from "../input/Devices.js"
import type { TickFailed } from "../internal/errors.js"
import { BindingsLogic } from "../input/rebinding.js"
import { type Options as LocalOptions, shell } from "../internal/kernel/local.js"
import type { InScope } from "../internal/kernel/contract.js"
import { type AnyScreen, reading, type RootLogic, type Screen, type Snapshot } from "../internal/kernel/screen.js"
import { type Address, type Reads, reads, type ShapeIn } from "../internal/kernel/reading.js"
import { type Options as StationOptions, stations } from "../internal/kernel/station.js"
import * as Policy from "../Policy.js"
import type { Recording } from "../replay/recording.js"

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

/** Virtual input plus a read-only look at any node. Time moves only through `tick`. */
export interface Story extends Reads {
  /** The last commit. */
  readonly state: State
  readonly tick: (ticks?: number) => void
  /** Hold a control until it is set again. A button is pressed on the first tick and held after it. */
  readonly hold: <const A extends Action<string, Axis | Button>>(player: Player.Id, action: A, value: Value<A>) => void
  /** Hold a button for one tick and release it for one, or make a choice and run the tick that hears it. */
  readonly press: (player: Player.Id, input: Pressable) => void
  /** Press a button or make a choice in the next tick, without running it, so that several players act at once. */
  readonly raise: (player: Player.Id, input: Pressable) => void
  /** Send a `Message.authority` in the next tick, as a policy does. */
  readonly submit: <S extends Scene.Shape>(
    scene: Scene.Contract<S>, message: S["authorizes"], ...key: S["key"] extends undefined ? [] : [key: S["key"]]
  ) => void
  /** The members of every later tick, in slot order. */
  readonly roster: (members: readonly Player.Id[]) => void
  /** What the node's `$.input` held on the last tick. */
  readonly input: <C extends Scene.AnyContract>(scene: C, ...key: Address<C>) => Values<ShapeIn<C>["input"]> | undefined
  /** What the scenes emitted in every tick so far, in tick order. */
  readonly emitted: readonly Fact[]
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
}

let delivered = 0

/** A scene with no logic of its own: it answers reads with a fixed value and writes down what it is sent. */
function stubbed(contract: Scene.AnyContract, shares: () => unknown, log: Received[]): Record_ {
  const compiled = compiledOf(contract)
  const tags = Object.keys(compiled?.accepts ?? {})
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

function open(logic: unknown, services: Context.Context<never>, settings: Settings, stubs: readonly Stub<string>[]) {
  const record = recordOf(logic)
  if (record === undefined) throw new TypeError("Expected the logic of a Scene.simulation")
  return started(record, services, settings, stubs).story
}

/** `say` puts a message of the authority in the next tick. */
function started(
  record: Record_, services: Context.Context<never>, settings: Settings, stubs: readonly Stub<string>[]
): { readonly story: Story; readonly say: (note: Note) => void } {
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
  const game = program(root, { services })

  let members = settings.roster ?? [PlayerId.make("0"), PlayerId.make("1")]
  let state = game.start(members, settings.seed)
  let before = state
  let last: Input = { roster: members, frames: {} }
  const actions = new Map<string, Map<string, number | Press>>()
  const pressed = new Map<string, Pressable[]>()
  let notes: readonly Note[] = []
  const emitted: Fact[] = []
  const recording: Input[] = []

  const own = (player: string) => actions.get(player) ?? actions.set(player, new Map()).get(player)!
  /** The first member plays the authority. A story without members has an authority that plays nobody. */
  const frameOf = (player: string, slot: number): Frame =>
    raise({
      actions: Object.fromEntries(own(player)),
      groups: [],
      messages: slot === 0 ? notes as unknown as Frame["messages"] : []
    }, ...pressed.get(player) ?? [])
  const pathOf = (scene: Scene.AnyContract, key: string | undefined) => nodeAt(state, scene.name, key)?.path
  const say = (note: Note) => { notes = [...notes, note] }

  const story: Story = {
    get state() { return state },
    get emitted() { return emitted },
    get recording() { return recording },
    get sent() {
      return stubs.flatMap(entry => entry["~arcadekit/Stub"].log)
        .toSorted((a, b) => a.at - b.at)
        .map(({ at: _at, ...received }) => received)
    },
    tick(ticks = 1) {
      if (!Number.isSafeInteger(ticks) || ticks < 1) throw new RangeError("Expected a positive number of ticks")
      for (let i = 0; i < ticks; i++) {
        const authority = members[0] ?? "0"
        // An authority that plays nobody has a frame only in a tick it says something in, as in a session.
        const speaking = members.length === 0 && notes.length > 0 ? [authority] : members
        const input: Input = {
          roster: members,
          frames: Object.fromEntries(speaking.map((player, slot) => [player, frameOf(player, slot)])),
          authority
        }
        before = state
        last = input
        recording.push(input)
        // Taken before the tick runs, so one that throws leaves nothing behind for the next, as in a session.
        pressed.clear()
        notes = []
        state = game.tick(state, input, { emitted: fact => emitted.push(fact) })
        for (const values of actions.values()) {
          for (const [action, value] of values) {
            if (typeof value === "object" && value.pressed) values.set(action, { held: value.held, pressed: false })
            if (typeof value === "object" && !value.held) values.delete(action)
          }
        }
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
    raise(player, input) {
      pressed.set(player, [...pressed.get(player) ?? [], input])
    },
    press(player, input) {
      if ("data" in input) {
        this.raise(player, input)
        return this.tick()
      }
      this.hold(player, input, true)
      this.tick()
      this.hold(player, input, false)
      this.tick()
    },
    submit(scene, message, ...key) {
      const { key: at, message: { _tag: tag }, body } = Policy.submit(scene, message, ...key)
      const to = pathOf(scene, at)
      if (to !== undefined) say({ to, tag, body })
    },
    roster(next) {
      members = next
    },
    ...reads(() => state),
    input(scene, ...key) {
      const path = pathOf(scene, key[0] === undefined ? undefined : String(key[0]))
      if (path === undefined) return undefined
      const values = game.reading(before, last, path)
      return { ...reading(compiledOf(scene)?.ids ?? {}, action => values[action]) } as never
    },
    checkpoint: () => save(game, state),
    restore(checkpoint) {
      state = load(game, checkpoint)
      before = state
    }
  }
  return { story, say }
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
): Effect.Effect<Story, never, Scene.ServicesOf<Scene.Logic<S, U, B, R>>> {
  return Effect.map(Effect.context<Scene.ServicesOf<Scene.Logic<S, U, B, R>>>(), services =>
    open(logic, services, options as Settings, (options as { readonly stubs: T }).stubs))
}

/**
 * Run a whole simulation tree headless. Nothing may be left in scope.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import { Component, Entity, Field, Scene } from "arcadekit"
 * import { Story } from "arcadekit/testing"
 *
 * const Position = Component.make("Position", { x: Field.f32(0) })
 * const Snail = Entity.make("Snail", { has: [Position], step: ({ position }) => { position.x += 2 } })
 * const Garden = Scene.simulation({ name: "Garden", entities: [Snail] })
 * const GardenLogic = Garden.logic({ init: ({ world }) => { world.spawn(Snail) } })
 *
 * export const test = Effect.gen(function*() {
 *   const story = yield* Story.simulate(GardenLogic)
 *   story.tick(60)
 *   return story.world(Garden)?.rows(Snail)[0]?.position.x === 120
 * })
 * ```
 *
 * @category Constructors
 * @since 1.0.0-alpha.3
 */
export function simulate<S extends Scene.Shape, U, B, R>(
  logic: Scene.Logic<S, U, B, R> & Scene.Closed<R>,
  options?: Scene.Placement<S> & Settings
): Effect.Effect<Story, never, Scene.ServicesOf<Scene.Logic<S, U, B, R>>> {
  return Effect.map(Effect.context<Scene.ServicesOf<Scene.Logic<S, U, B, R>>>(), services =>
    open(logic, services, (options ?? {}) as Settings, []))
}

/** One entity in a scene of its own, for a test of what it does. */
export interface Alone<D extends Entity.Any> extends Omit<Story, "submit" | "model" | "world"> {
  readonly id: Entity.Id
  /** What it has now, as a row of its definition. `undefined` once it is gone. */
  readonly now: () => Found<D> | undefined
  /** Tell it something in the next tick, without running that. */
  readonly send: (message: { readonly _tag: Extract<Holding<D>, Accepts>["tag"] }) => void
  /** The whole world, for what it spawned. */
  readonly world: () => World.View<WorldOf<D>>
}
type WorldOf<D> = Holding<D>
type AloneOptions<S> = Settings & { readonly systems?: S }

/** The name under which a story hands its entity a message. */
const Told = "Story.Told"

/**
 * Run one entity alone, with whatever its definition leads to. This is how a behavior is tested: in the smallest entity
 * that has it.
 *
 * What the entity tells its scene stands in `emitted`. Give the systems it cannot do without, such as the physics.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import { Behavior, Component, Entity, Field } from "arcadekit"
 * import { Story } from "arcadekit/testing"
 *
 * const Position = Component.make("Position", { x: Field.f32(0) })
 * const Run = Behavior.make("Run", {
 *   write: [Position],
 *   step: ({ position }) => { position.x += 2 }
 * })
 *
 * export const test = Effect.gen(function*() {
 *   const runner = yield* Story.entity(Entity.make("Runner", { has: [Position, Run] }))
 *   runner.tick(60)
 *   return runner.now()?.position.x === 120
 * })
 * ```
 *
 * @category Constructors
 * @since 1.0.0-alpha.4
 */
export function entity<D extends Entity.Any, const S extends readonly System.Any[] = readonly []>(
  kind: D, ...[props, options = {}]: {} extends Entity.Props<D>
    ? [props?: Entity.Props<D>, options?: AloneOptions<S>] : [props: Entity.Props<D>, options?: AloneOptions<S>]
): Effect.Effect<Alone<D>, never, Services<World.View<WorldOf<D> | Holding<S[number]>>>> {
  type Services_ = Services<World.View<WorldOf<D> | Holding<S[number]>>>
  return Effect.map(Effect.context<Services_>(), services => {
    const { systems = [], ...settings } = options as AloneOptions<readonly System.Any[]>
    const alone = kernelWorld({ entities: [kind], systems })
    let id: Entity.Id | undefined
    const { story, say } = started({
      name: "Alone", ...alone, authorized: [Told],
      update: { [Told]: $ => $.write((world: World.Writer<any>) => world.send(id!, $.body as never)) },
      init: ({ world }) => {
        id = (world as { readonly spawn: (kind: Entity.Any, props: unknown) => Entity.Id }).spawn(kind, props)
        return {}
      }
    }, services, settings, [])
    const world = () => nodeAt(story.state, "Alone", undefined)!.world as World.View<any>
    return Object.assign(story, {
      id: id!, world,
      now: () => world().rows(kind).find(({ entity }: { readonly entity: Entity.Id }) => Entity.same(entity, id!)),
      send: (message: { readonly _tag: string }) => say({ to: "Alone", tag: Told, body: message as never })
    }) as unknown as Alone<D>
  })
}

/** Virtual devices over a whole local tree. Every method is an Effect, because a local handler may start one. */
export interface Local<E = never, R = never> {
  /** The last local commit. */
  readonly state: State
  readonly tick: (ticks?: number) => Effect.Effect<void, TickFailed | E, Scope.Scope | R>
  /**
   * Hold a control on a seat until it is set again. A button is pressed on the first tick and held after it. An axis
   * that only a wheel drives is turned this far in every tick. It goes through the same routing as hardware.
   */
  readonly hold: <const A extends Action<string, Axis | Button>>(seat: number, action: A, value: Value<A>) => Effect.Effect<void>
  /** Hold a button for one tick and release it for one, or make a choice and run the tick that hears it. */
  readonly press: (seat: number, input: Pressable) => Effect.Effect<void, TickFailed | E, Scope.Scope | R>
  /**
   * Press a button or make a choice in the next tick, as a click in this node's view would: for the seat that view
   * speaks for, and not at all while a scene elsewhere captures everything. It throws when the node does not exist.
   */
  readonly click: <C extends Scene.AnyContract>(scene: C, input: Pressable, ...key: Address<C>) => Effect.Effect<void>
  /** Press a physical button through the seat's bindings, for rebinding screens and buttons bound to two actions. */
  readonly tap: (seat: number, source: ButtonSource) => Effect.Effect<void, TickFailed | E, Scope.Scope | R>
  /** Raise a message of a local scene as its own view would. It throws when the node does not exist. */
  readonly send: <C extends Scene.Contract<Scene.Shape & { readonly tier: "local" }>>(
    scene: C, message: ShapeIn<C>["accepts"], ...key: Address<C>
  ) => Effect.Effect<void>
  /** The model of a node of either tier as its view draws it, or `undefined` when it does not exist. */
  readonly model: <C extends Scene.AnyContract>(
    scene: C, ...key: Address<C>
  ) => Effect.Effect<ShapeIn<C>["model"] | undefined>
  /** The committed ECS world of a node, or `undefined` when it does not exist or declared none. */
  readonly world: <C extends Scene.AnyContract>(
    scene: C, ...key: Address<C>
  ) => Effect.Effect<ShapeIn<C>["world"] | undefined>
  /** What the node's `$.input` holds this tick, through the routing of its own tier. */
  readonly input: <C extends Scene.AnyContract>(scene: C, ...key: Address<C>) =>
    Effect.Effect<Values<ShapeIn<C>["input"]> | undefined>
  /**
   * One node as its view sees it, including the children the view places. In an online session `confirmed` holds what
   * the session has confirmed, beside the `model` it predicts.
   */
  readonly view: <C extends Scene.AnyContract>(scene: C, ...key: Address<C>) => Effect.Effect<Snapshot | undefined>
  /** The frames of one session so far, which is what a replay needs. */
  readonly recording: (session: Scene.AnyContract) => Effect.Effect<Recording | undefined>
  readonly checkpoint: (session: Scene.AnyContract) => Effect.Effect<string | undefined>
}

const padState = (button: number): GamepadState => ({
  connected: true,
  axes: [],
  buttons: Array.from({ length: button + 1 }, (_, at) => ({ pressed: at === button, value: at === button ? 1 : 0 }))
})

/**
 * Run a whole application headless. Views are evaluated for the children they place, and nothing is painted.
 *
 * @category Constructors
 * @since 1.0.0-alpha.3
 */
export function run<S extends Scene.Shape, U, B, R, R2, E = never, PR = never>(
  screen: Screen<RootLogic<S, U, B, R>, R2>, options: Settings & StationOptions & Pick<LocalOptions<E, PR>, "policies"> = {}
): Effect.Effect<Local<E, PR>, never, Exclude<R | R2, InScope<"Bindings"> | Scope.Scope> | Scope.Scope> {
  return Effect.gen(function*() {
    const tree = shell<E, PR>(screen as AnyScreen, yield* Effect.context<never>(), {
      ...options,
      record: true,
      above: [{ scene: recordOf(BindingsLogic)!, props: { actions: sampled(options.actions), saved: [] } }]
    })
    const seats = stations(tree, options)
    const held = new Map<number, Map<string, number | Press>>()
    const own = (seat: number) => held.get(seat) ?? held.set(seat, new Map()).get(seat)!
    /** The axes held that only a wheel drives. */
    const wheels = new Set<string>()
    /** What each seat chose, for one tick. */
    const chosen = new Map<number, Pressable>()
    /** Physical buttons a tap put down for one tick. */
    let down: readonly ButtonSource[] = []

    const node = (scene: Scene.AnyContract, key: string | undefined) =>
      [...tree.snapshots().values()].find(at => at.name === scene.name && (key === undefined || at.key === key))
    /** A test that reaches for a scene that is not there is wrong, and would otherwise pass for nothing. */
    const raised = (
      to: "to click in" | "to send to", scene: Scene.AnyContract, key: unknown, message: Pressable | { readonly _tag: string }
    ) =>
      Effect.sync(() => {
        const at = node(scene, key === undefined ? undefined : String(key))
        if (!at) throw new Error(`No ${scene.name}${key === undefined ? "" : `:${String(key)}`} ${to}`)
        tree.raise({ path: at.path, message })
      })
    const sessionAt = (scene: Scene.AnyContract) =>
      [...tree.sessions].find(([, running]) => running.program.name === scene.name)?.[1]

    const step = Effect.gen(function*() {
      for (const source of down) {
        if (source._tag === "Key") seats.seats.forEach(seat => seat.key(source.code, true))
        else seats.seats.forEach(seat => seat.poll([padState(source.button)]))
      }
      const frames = seats.frames(down.some(source => source._tag === "Pad") ? [] : undefined)
      for (const [seat, actions] of held) {
        const frame = frames[String(seat)]
        if (!frame) continue
        const turned = Object.fromEntries([...actions.keys()].filter(id => wheels.has(id)).map(id => [id, 0]))
        frames[String(seat)] = {
          ...frame, actions: { ...frame.actions, ...Object.fromEntries(actions) },
          ...(wheels.size > 0 && { turned: { ...frame.turned, ...turned } })
        }
        // A press is heard once. The button stays held, as a key does.
        for (const [action, value] of actions) {
          if (typeof value === "object" && value.pressed) actions.set(action, { held: value.held, pressed: false })
        }
      }
      for (const [seat, input] of chosen) frames[String(seat)] = raise(frames[String(seat)]!, input)
      chosen.clear()
      yield* tree.tick(frames)
      for (const source of down) {
        if (source._tag === "Key") seats.seats.forEach(seat => seat.key(source.code, false))
        else seats.seats.forEach(seat => seat.poll([]))
      }
      down = []
      seats.refresh()
    })

    return {
      get state() { return tree.state },
      tick: (ticks = 1) => {
        if (!Number.isSafeInteger(ticks) || ticks < 1) throw new RangeError("Expected a positive number of ticks")
        return Effect.forEach(Array.from({ length: ticks }), () => step, { discard: true })
      },
      hold: (seat, action, value) =>
        Effect.sync(() => {
          const was = own(seat).get(action.id)
          const holding = typeof value === "boolean" ? value : value !== 0
          if (isWheel(action)) wheels.add(action.id)
          own(seat).set(
            action.id,
            action.control._tag === "Axis"
              ? Number(value)
              : { held: holding, pressed: holding && !(typeof was === "object" && was.held && !was.pressed) }
          )
        }),
      press: (seat, input) =>
        Effect.gen(function*() {
          if ("data" in input) {
            chosen.set(seat, input)
            return yield* step
          }
          own(seat).set(input.id, { held: true, pressed: true })
          yield* step
          own(seat).delete(input.id)
          yield* step
        }),
      click: (scene, input, ...key) => raised("to click in", scene, key[0], input),
      tap: (seat, source) =>
        Effect.gen(function*() {
          if (!seats.tap(seat, source)) down = [...down, source]
          yield* step
          yield* step
        }),
      send: (scene, message, ...key) => raised("to send to", scene, key[0], message as { readonly _tag: string }),
      model: (scene, ...key) =>
        Effect.sync(() => node(scene, key[0] === undefined ? undefined : String(key[0]))?.model as never),
      world: (scene, ...key) =>
        Effect.sync(() => node(scene, key[0] === undefined ? undefined : String(key[0]))?.world as never),
      input: (scene, ...key) =>
        Effect.sync(() => {
          const at = node(scene, key[0] === undefined ? undefined : String(key[0]))
          if (!at) return undefined
          return { ...reading(compiledOf(scene)?.ids ?? {}, action => at.input[action]) } as never
        }),
      view: (scene, ...key) => Effect.sync(() => node(scene, key[0] === undefined ? undefined : String(key[0]))),
      recording: scene => Effect.sync(() => sessionAt(scene)?.recording()),
      checkpoint: scene => Effect.sync(() => sessionAt(scene)?.checkpoint())
    } satisfies Local<E, PR>
  }) as Effect.Effect<Local<E, PR>, never, Exclude<R | R2, InScope<"Bindings"> | Scope.Scope> | Scope.Scope>
}
