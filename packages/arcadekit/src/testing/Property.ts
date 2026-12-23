/**
 * Generate play for a simulation tree and check that a rule holds across many runs.
 *
 * A case is plain data: a seed, a roster, and per tick what each member holds and submits. A message names a scene and
 * not a path, because a generated case is written before anyone knows which nodes will exist when it is sent.
 */
import * as Arbitrary from "effect/Arbitrary"
import type * as Context from "effect/Context"
import * as Data from "effect/Data"
import * as Effect from "effect/Effect"
import * as Equal from "effect/Equal"
import * as Schema from "effect/Schema"
import type { Action } from "../input/actions.js"
import type { Press } from "../input/frame.js"
import { load, save } from "../internal/kernel/checkpoint.js"
import { type Compiled, compiledOf, recordOf } from "../internal/kernel/contract.js"
import { program } from "../internal/kernel/program.js"
import type { Fact, Input, Model, Note, State } from "../internal/kernel/records.js"
import type * as Message from "../Message.js"
import * as Snapshot from "../replay/Snapshot.js"
import type * as Scene from "../Scene.js"

type Root = Scene.Shape & { readonly tier: "simulation" }
type ShapeIn<C> = C extends Scene.Contract<infer S> ? S : never
type Address<C> = ShapeIn<C>["key"] extends undefined ? [] : [key: ShapeIn<C>["key"]]

/** A player message on its way to a scene, before the node that takes it is known. */
export interface Post {
  /** The scene's name. */
  readonly scene: string
  readonly message: { readonly _tag: string }
  /**
   * Which node of a collection takes it, counted in tree order over the ones this member may address, and wrapped at
   * their number. A scene that is not there at that tick gets nothing.
   */
  readonly nth?: number
}

/** What one member does in one tick. `held` lists the controls in hand by action id: `true`, or where an axis is. */
export interface Turn {
  readonly held?: Readonly<Record<string, number | true>>
  readonly messages?: readonly Post[]
}

export interface Scenario {
  readonly seed: number
  /** Members in slot order. */
  readonly roster: readonly string[]
  /** One entry per tick, by member. A member left out holds nothing. */
  readonly ticks: readonly Readonly<Record<string, Turn>>[]
}

export interface TurnOptions {
  /** The scenes whose controls and player messages are generated. The root alone by default. */
  readonly scenes?: readonly Scene.AnyContract[]
  /** Replace the generated messages. */
  readonly post?: Arbitrary.Arbitrary<Post>
  /** The most messages one member submits in a tick. Two by default. */
  readonly maxMessages?: number
}

export interface Generation extends TurnOptions {
  /** Fix the simulation seed. Omit to generate and shrink it with the case. */
  readonly simulationSeed?: number
  /** Two members by default. */
  readonly roster?: readonly string[]
  readonly minTicks?: number
  readonly maxTicks?: number
  /** Replace what one member does in a tick, such as when controls and messages depend on each other. */
  readonly turn?: Arbitrary.Arbitrary<Turn>
}

const seeds = Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 0xffff_ffff })))
const upTo = (maximum: number, minimum = 0) =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })))

/** An axis on its own grid, so a generated value is one a device can produce. */
const axis = (steps = 100) => Arbitrary.map(upTo(steps, -steps), n => n / steps)

const holding = (action: Action) => action.control._tag === "Axis"
  ? axis(action.control.steps)
  : Arbitrary.map(Arbitrary.schema(Schema.Boolean), down => down ? true as const : 0)

const declared = (scene: Scene.AnyContract): Compiled => {
  const compiled = compiledOf(scene)
  if (compiled?.tier !== "simulation") throw new TypeError(`${scene.name} is not a Scene.simulation`)
  return compiled
}

/** The simulation under a logic, which is what every entry of this module runs. */
function rootOf(logic: Scene.AnyLogic) {
  const record = recordOf(logic)
  if (record === undefined) throw new TypeError("Expected the logic of a Scene.simulation")
  return { record, contract: logic.contract as Scene.AnyContract }
}

/**
 * Generate what one member does in a tick: any control of the scenes held at any value it can take, and any of their
 * player messages. A message that only the authority or a timer may send is never generated.
 *
 * @category Property tests
 * @since 1.0.0-alpha.3
 */
export function turns(logic: Scene.AnyLogic, options: TurnOptions = {}): Arbitrary.Arbitrary<Turn> {
  const { maxMessages = 2 } = options
  if (!Number.isSafeInteger(maxMessages) || maxMessages < 0) throw new RangeError("Expected a nonnegative message limit")
  const scenes = (options.scenes ?? [rootOf(logic).contract]).map(declared)
  const actions = new Map(scenes.flatMap(scene => Object.values(scene.ids).map(action => [action.id, action] as const)))
  const held = Arbitrary.map(
    Arbitrary.all(Object.fromEntries([...actions].map(([id, action]) => [id, holding(action)]))),
    values => Object.fromEntries(Object.entries(values).filter(([, value]) => value !== 0)) as Record<string, number | true>
  )
  const posts = options.post ? [options.post] : scenes.flatMap(scene =>
    Object.values(scene.messages)
      .filter((message: Message.Any & { readonly source?: string }) => message.source === "player")
      .map(message => Arbitrary.map(
        Arbitrary.all({ message: Arbitrary.schema(message), nth: scene.options.key ? upTo(15) : Arbitrary.Constant(0) }),
        ({ message, nth }): Post => ({
          scene: scene.options.name, message: message as Post["message"], ...(nth > 0 && { nth })
        })
      )))
  if (maxMessages === 0 || posts.length === 0) return Arbitrary.map(held, held => ({ held }))
  const messages = Arbitrary.flatMap(upTo(posts.length - 1), which => posts[which]!)
  return Arbitrary.all({ held, messages: Arbitrary.array(messages, { maxLength: maxMessages }) })
}

/**
 * Generate whole cases. Use it with `Arbitrary.checkEffect` when a property needs Effect services or fixtures.
 *
 * @category Property tests
 * @since 1.0.0-alpha.3
 */
export function scenarios(logic: Scene.AnyLogic, options: Generation = {}): Arbitrary.Arbitrary<Scenario> {
  const { simulationSeed: seed, roster = ["0", "1"], minTicks = 1, maxTicks = 60 } = options
  if (seed !== undefined && (seed >>> 0) !== seed) throw new RangeError("Expected a uint32 simulation seed")
  if (!Number.isSafeInteger(minTicks) || !Number.isSafeInteger(maxTicks) || minTicks < 0 || minTicks > maxTicks) {
    throw new RangeError("Expected 0 <= minTicks <= maxTicks")
  }
  const turn = options.turn ?? turns(logic, options)
  return Arbitrary.all({
    seed: seed === undefined ? seeds : Arbitrary.Constant(seed),
    roster: Arbitrary.Constant(roster),
    ticks: Arbitrary.array(
      Arbitrary.all(Object.fromEntries(roster.map(member => [member, turn]))), { minLength: minTicks, maxLength: maxTicks }
    )
  })
}

/** One commit, read by contract. */
export interface Look {
  readonly state: State
  readonly tick: number
  /** What the scenes emitted in this tick, in order. */
  readonly events: readonly Fact[]
  /** The model of a node, or `undefined` when it does not exist. */
  readonly model: <C extends Scene.AnyContract>(scene: C, ...key: Address<C>) => ShapeIn<C>["model"] | undefined
  /** The ECS world of a node, or `undefined` when it does not exist or declared none. */
  readonly world: <C extends Scene.AnyContract>(scene: C, ...key: Address<C>) => ShapeIn<C>["world"] | undefined
}

export interface Assertion {
  /** Return false or throw to falsify a case. The scenes' own `invariants` hold whether or not this is given. */
  readonly invariant?: (now: Look, before: Look) => boolean | void
  /** Compare uninterrupted play with a copy restored from a checkpoint every this many ticks. */
  readonly checkpointEvery?: number
}

type Placed<S extends Scene.Shape> = {} extends S["props"] ? { readonly props?: S["props"] } : { readonly props: S["props"] }

export type RunOptions<S extends Scene.Shape> = Assertion & Placed<S>
export type CheckOptions<S extends Scene.Shape> = Arbitrary.CheckOptions & Generation & Assertion & Placed<S>
type Args<S extends Scene.Shape, A> = {} extends S["props"] ? [options?: A] : [options: A]

export class Violation extends Data.TaggedError("PropertyViolation")<{
  readonly tick: number
  readonly phase: "initial" | "step" | "invariant" | "checkpoint"
  readonly cause: unknown
}> {
  override get message() { return `${this.phase} failed at tick ${this.tick} — ${String(this.cause)}` }
}

export class Failure extends Data.TaggedError("PropertyFailure")<{
  readonly scene: string
  readonly result: Exclude<Arbitrary.CheckResult<Scenario, Violation>, Arbitrary.Passed>
}> {
  override get message() {
    const result = this.result
    const detail = result._tag === "Falsified" && result.failure._tag === "PropertyError"
      ? " " + result.failure.error.message : ""
    return `${this.scene}${detail}\n${Arbitrary.formatCheckFailure(result)}`
  }
}

/** The last segment of a node's path without its key, which is the scene's name. */
const nameOf = (path: string) => path.slice(path.lastIndexOf("/") + 1).split(":", 1)[0]!

function look(state: State, events: readonly Fact[]): Look {
  const node = (scene: Scene.AnyContract, key: unknown) =>
    state.nodes.find(node => nameOf(node.path) === scene.name && (key === undefined || node.key === String(key)))
  return {
    state, events, tick: state.tick,
    model: (scene, ...[key]) => node(scene, key)?.model as never,
    world: (scene, ...[key]) => node(scene, key)?.world as never
  }
}

function evaluate<L extends Scene.AnyLogic>(logic: L, options: Assertion & { readonly props?: unknown }) {
  const { checkpointEvery: interval, invariant } = options
  if (interval !== undefined && (!Number.isSafeInteger(interval) || interval < 1)) {
    throw new RangeError("Expected a positive checkpoint interval")
  }
  const { record } = rootOf(logic)
  return (scenario: Scenario) => Effect.contextWith((services: Context.Context<Scene.ServicesOf<L>>) => {
    const game = program(record, { services, props: (options.props ?? {}) as Model })
    let tick = 0, phase: Violation["phase"] = "initial"

    /** Everything one tick receives: a press on the tick a control goes down, and each message at a node of its scene. */
    const inputOf = (state: State, now: Scenario["ticks"][number], last: Scenario["ticks"][number]): Input => {
      const nodes = game.nodes(state)
      const send = (player: string, { scene, message, nth = 0 }: Post): Note[] => {
        const open = nodes.filter(({ node, owner }) => nameOf(node.path) === scene && (owner === null || owner === player))
        const at = open[nth % open.length]
        return at === undefined ? [] : [{ to: at.node.path, tag: message._tag, body: message }]
      }
      return {
        roster: scenario.roster,
        frames: Object.fromEntries(scenario.roster.map(player => {
          const { held = {}, messages = [] } = now[player] ?? {}
          const actions = Object.fromEntries(Object.entries(held).map(([action, value]): [string, number | Press] =>
            [action, value === true ? { held: true, pressed: last[player]?.held?.[action] !== true } : value]))
          return [player, {
            actions, groups: [], messages: messages.flatMap(post => send(player, post)) as unknown as Input["frames"][string]["messages"]
          }]
        }))
      }
    }
    const step = (state: State, input: Input) => {
      const events: Fact[] = []
      return look(game.tick(state, input, { emitted: fact => events.push(fact) }), events)
    }

    return Effect.try({
      try() {
        let now = look(game.start(scenario.roster, scenario.seed), [])
        let copy: State | undefined
        let last: Scenario["ticks"][number] = {}
        for (const turn of scenario.ticks) {
          tick++
          phase = "step"
          const before = now, input = inputOf(before.state, turn, last)
          last = turn
          now = step(before.state, input)
          phase = "invariant"
          const held = invariant?.(now, before)
          if (held === false) throw new Error("Invariant returned false")
          if (held !== undefined && held !== true) throw new TypeError("Expected a synchronous invariant")
          if (!interval) continue
          phase = "checkpoint"
          if (copy) {
            const branch = step(copy, input)
            copy = branch.state
            const diff = Snapshot.diff(save(game, now.state), save(game, copy))
            if (diff) throw new Error(`Restored state diverged at ${JSON.stringify(diff.path)}`)
            if (!Equal.equals(now.events, branch.events)) throw new Error("Restored events diverged")
          }
          if (tick % interval === 0) {
            const saved = save(game, now.state)
            copy = load(game, saved)
            const diff = Snapshot.diff(saved, save(game, copy))
            if (diff) throw new Error(`Checkpoint changed at ${JSON.stringify(diff.path)}`)
          }
        }
        return now
      },
      catch: cause => new Violation({ tick, phase, cause })
    })
  })
}

/**
 * Play one case, such as a counterexample an earlier check shrank, and answer with its last commit.
 *
 * @category Property tests
 * @since 1.0.0-alpha.3
 */
export function run<S extends Root, U, B, R>(
  logic: Scene.Logic<S, U, B, R> & Scene.Closed<R>, scenario: Scenario, ...args: Args<S, RunOptions<S>>
): Effect.Effect<Look, Violation, Scene.ServicesOf<Scene.Logic<S, U, B, R>>> {
  return evaluate<Scene.Logic<S, U, B, R>>(logic, args[0] ?? {})(scenario)
}

/**
 * Play many generated cases. The first that fails is shrunk, and the failure carries the smallest case found, the
 * tick it fails at and a token that repeats the search.
 *
 * @example
 * ```ts
 * import { Scene } from "arcadekit"
 * import { Property } from "arcadekit/testing"
 * import { Schema } from "effect"
 *
 * const Counter = Scene.simulation({ name: "Counter", model: Schema.Struct({ ticks: Schema.Int }) })
 * const CounterLogic = Counter.logic({ init: () => ({ ticks: 0 }), step: $ => $.evolve({ ticks: n => n + 1 }) })
 *
 * export const counts = Property.check(CounterLogic, {
 *   checkpointEvery: 10, invariant: now => now.model(Counter)?.ticks === now.tick
 * })
 * ```
 *
 * @category Property tests
 * @since 1.0.0-alpha.3
 */
export function check<S extends Root, U, B, R>(
  logic: Scene.Logic<S, U, B, R> & Scene.Closed<R>, ...args: Args<S, CheckOptions<S>>
): Effect.Effect<Arbitrary.Passed, Failure, Scene.ServicesOf<Scene.Logic<S, U, B, R>>> {
  const options: Arbitrary.CheckOptions & Generation & Assertion & { readonly props?: unknown } = args[0] ?? {}
  const root: Scene.AnyLogic = logic
  const play = evaluate<Scene.Logic<S, U, B, R>>(logic, options)
  const checked = Arbitrary.checkEffect(scenarios(root, options), scenario => Effect.as(play(scenario), true), {
    ...options, size: options.size ?? options.maxTicks ?? 60
  })
  return Effect.flatMap(checked, result => result._tag === "Passed" ? Effect.succeed(result) :
    Effect.fail(new Failure({ scene: rootOf(root).contract.name, result })))
}
