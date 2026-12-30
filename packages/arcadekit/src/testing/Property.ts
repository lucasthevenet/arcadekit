/**
 * Generate play for a game and check that a rule holds across many runs.
 *
 * A case is plain data: a seed, a roster, and per tick what each member holds and tells. It is input and nothing
 * else, so a case never does something a player could not do.
 */
import * as Arbitrary from "effect/Arbitrary"
import type * as Context from "effect/Context"
import * as Data from "effect/Data"
import * as Effect from "effect/Effect"
import * as Equal from "effect/Equal"
import * as Schema from "effect/Schema"
import type { Unknown } from "../Known.js"
import type { Axis, Button } from "../input/actions.js"
import { type Press, raise } from "../input/frame.js"
import { partsOf } from "../internal/parts.js"
import { load, save } from "../internal/kernel/checkpoint.js"
import {
  type Args, type Closed, compiledOf, type Game, type ServicesOf, type Shape
} from "../internal/kernel/game.js"
import { present } from "../internal/kernel/players.js"
import { program } from "../internal/kernel/program.js"
import type { Fact, Input, State } from "../internal/kernel/records.js"
import type { Sent } from "../Message.js"
import * as Snapshot from "../replay/Snapshot.js"

/** What one member does in one tick. `held` lists the controls in hand by action id: `true`, or where an axis is. */
export interface Turn {
  readonly held?: Readonly<Record<string, number | true>>
  /** The messages sent in this tick, in order. */
  readonly told?: readonly Sent[]
}

export interface Scenario {
  readonly seed: number
  /** Members in slot order. */
  readonly roster: readonly string[]
  /** One entry per tick, by member. A member left out holds nothing. */
  readonly ticks: readonly Readonly<Record<string, Turn>>[]
}

export interface TurnOptions {
  /** Replace the generated messages, such as when only some data is worth trying. */
  readonly message?: Arbitrary.Arbitrary<Sent>
  /** The most messages one member sends in a tick. Two by default. */
  readonly maxMessages?: number
}

export interface Generation extends TurnOptions {
  /** Fix the simulation seed. Omit to generate and shrink it with the case. */
  readonly simulationSeed?: number
  /** Two members by default, or one in a game for one. */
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

const holding = ({ _tag, ...control }: Axis | Button) => _tag === "Axis"
  ? axis((control as Axis).steps)
  : Arbitrary.map(Arbitrary.schema(Schema.Boolean), down => down ? true as const : 0)

/**
 * Generate what one member does in a tick: any axis or button of the game at any value it can take, and any
 * `Message.player` that it accepts. A message of the authority is never generated, because no player sends one.
 *
 * @category Property tests
 * @since 1.0.0-alpha.3
 */
export function turns(game: Game<Shape, unknown>, options: TurnOptions = {}): Arbitrary.Arbitrary<Turn> {
  const { maxMessages = 2 } = options, { groups, plays } = compiledOf(game)
  if (!Number.isSafeInteger(maxMessages) || maxMessages < 0) throw new RangeError("Expected a nonnegative number of messages")
  const actions = groups.flatMap(group => Object.values(group)).flatMap(partsOf)
  const held = Arbitrary.map(
    Arbitrary.all(Object.fromEntries(actions.map(({ id, control }) => [id, holding(control)] as const))),
    values => Object.fromEntries(Object.entries(values).filter(([, value]) => value !== 0)) as Record<string, number | true>
  )
  const messages = options.message ? [options.message] : [...plays.values()].map(message => Arbitrary.schema(message))
  if (maxMessages === 0 || messages.length === 0) return Arbitrary.map(held, held => ({ held }))
  const told = Arbitrary.flatMap(upTo(messages.length - 1), which => messages[which]!)
  return Arbitrary.all({ held, told: Arbitrary.array(told, { maxLength: maxMessages }) })
}

/**
 * Generate whole cases. Use it with `Arbitrary.checkEffect` when a property needs Effect services or fixtures.
 *
 * @category Property tests
 * @since 1.0.0-alpha.3
 */
export function scenarios(game: Game<Shape, unknown>, options: Generation = {}): Arbitrary.Arbitrary<Scenario> {
  const { simulationSeed: seed, roster = ["0", "1"].slice(0, compiledOf(game).players), minTicks = 1, maxTicks = 60 } = options
  if (seed !== undefined && (seed >>> 0) !== seed) throw new RangeError("Expected a uint32 simulation seed")
  if (!Number.isSafeInteger(minTicks) || !Number.isSafeInteger(maxTicks) || minTicks < 0 || minTicks > maxTicks) {
    throw new RangeError("Expected 0 <= minTicks <= maxTicks")
  }
  const turn = options.turn ?? turns(game, options)
  return Arbitrary.all({
    seed: seed === undefined ? seeds : Arbitrary.Constant(seed),
    roster: Arbitrary.Constant(roster),
    ticks: Arbitrary.array(
      Arbitrary.all(Object.fromEntries(roster.map(member => [member, turn]))), { minLength: minTicks, maxLength: maxTicks }
    )
  })
}

/** One commit of a run. */
export interface Look<out S extends Shape = Shape> {
  readonly state: State<S["root"], S["model"]>
  readonly tick: number
  /** What the game announced in this tick, in order. */
  readonly emitted: readonly Fact[]
  /** Ask the root of the game something, as of this tick. */
  readonly read: <A>(what: (root: S["root"]) => A | Effect.Effect<A, Unknown, any>) => A
}

export interface Assertion<S extends Shape = Shape> {
  /** Return false or throw to falsify a case. */
  readonly invariant?: (now: Look<S>, before: Look<S>) => boolean | void
  /** Compare uninterrupted play with a copy restored from a checkpoint every this many ticks. */
  readonly checkpointEvery?: number
}

export type RunOptions<S extends Shape> = Assertion<S>
export type CheckOptions<S extends Shape> = Arbitrary.CheckOptions & Generation & Assertion<S>

export class Violation extends Data.TaggedError("PropertyViolation")<{
  readonly tick: number
  readonly phase: "initial" | "step" | "invariant" | "checkpoint"
  readonly cause: unknown
}> {
  override get message() { return `${this.phase} failed at tick ${this.tick} — ${String(this.cause)}` }
}

export class Failure extends Data.TaggedError("PropertyFailure")<{
  readonly game: string
  readonly result: Exclude<Arbitrary.CheckResult<Scenario, Violation>, Arbitrary.Passed>
}> {
  override get message() {
    const result = this.result
    const detail = result._tag === "Falsified" && result.failure._tag === "PropertyError"
      ? " " + result.failure.error.message : ""
    return `${this.game}${detail}\n${Arbitrary.formatCheckFailure(result)}`
  }
}

const look = (state: State, emitted: readonly Fact[]): Look =>
  ({ state, emitted, tick: state.tick, read: what => state.game.read(what as never) as never })

function evaluate(of: Game<Shape, unknown>, options: Assertion & { readonly props?: unknown }) {
  const { checkpointEvery: interval, invariant } = options
  if (interval !== undefined && (!Number.isSafeInteger(interval) || interval < 1)) {
    throw new RangeError("Expected a positive checkpoint interval")
  }
  return (scenario: Scenario) => Effect.contextWith((services: Context.Context<never>) => {
    const game = program(of, { services, props: options.props })
    let tick = 0, phase: Violation["phase"] = "initial"

    /** Everything one tick receives: a press on the tick a control goes down, and the messages. */
    const inputOf = (now: Scenario["ticks"][number], last: Scenario["ticks"][number]): Input => ({
      players: present(scenario.roster),
      frames: Object.fromEntries(scenario.roster.map(player => {
        const { held = {}, told = [] } = now[player] ?? {}
        const actions = Object.fromEntries(Object.entries(held).map(([action, value]): [string, number | Press] =>
          [action, value === true ? { held: true, pressed: last[player]?.held?.[action] !== true } : value]))
        return [player, raise({ actions, groups: [] }, ...told)]
      }))
    })
    const step = (state: State, input: Input) => {
      const emitted: Fact[] = []
      return look(game.tick(state, input, { emitted: fact => emitted.push(fact) }), emitted)
    }

    return Effect.try({
      try() {
        let now = look(game.start(present(scenario.roster), scenario.seed), [])
        let copy: State | undefined
        let last: Scenario["ticks"][number] = {}
        for (const turn of scenario.ticks) {
          tick++
          phase = "step"
          const before = now, input = inputOf(turn, last)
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
            if (!Equal.equals(now.emitted, branch.emitted)) throw new Error("Restored state emitted other messages")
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
export function run<S extends Shape, R>(
  game: Game<S, R> & Closed<R>, scenario: Scenario, ...args: Args<S, RunOptions<S>>
): Effect.Effect<Look<S>, Violation, ServicesOf<Game<S, R>>> {
  return evaluate(game as Game<Shape, R>, (args[0] ?? {}) as Assertion)(scenario) as never
}

/**
 * Play many generated cases. The first that fails is shrunk, and the failure carries the smallest case found, the
 * tick it fails at and a token that repeats the search.
 *
 * @example
 * ```ts
 * import { Effect } from "effect"
 * import { Node } from "arcadekit"
 * import { Property } from "arcadekit/testing"
 *
 * class Counter extends Node.Service<Counter>()("Counter", {
 *   make: Effect.gen(function*() {
 *     const ticks = yield* Node.state(0)
 *     yield* Node.process(ticks.update(n => n + 1))
 *     return { ticks: ticks.get }
 *   })
 * }) {}
 *
 * export const counts = Property.check(Node.simulation(Counter), {
 *   checkpointEvery: 10, invariant: now => now.read(counter => counter.ticks) === now.tick
 * })
 * ```
 *
 * @category Property tests
 * @since 1.0.0-alpha.3
 */
export function check<S extends Shape, R>(
  game: Game<S, R> & Closed<R>, ...args: Args<S, CheckOptions<S>>
): Effect.Effect<Arbitrary.Passed, Failure, ServicesOf<Game<S, R>>> {
  const options = (args[0] ?? {}) as Arbitrary.CheckOptions & Generation & Assertion & { readonly props?: unknown }
  const play = evaluate(game as Game<Shape, R>, options)
  const checked = Arbitrary.checkEffect(scenarios(game as Game<Shape, R>, options), scenario => Effect.as(play(scenario), true), {
    ...options, size: options.size ?? options.maxTicks ?? 60
  })
  return Effect.flatMap(checked, result => result._tag === "Passed" ? Effect.succeed(result) :
    Effect.fail(new Failure({ game: game.name, result }))) as never
}
