import * as Arbitrary from "effect/Arbitrary"
import * as Data from "effect/Data"
import * as Effect from "effect/Effect"
import * as Equal from "effect/Equal"
import * as Schema from "effect/Schema"
import * as Input from "../Input.js"
import type * as Scene from "../Scene.js"
import * as Snapshot from "../replay/Snapshot.js"

export interface BatchOptions<D extends Scene.Spec> {
  readonly message?: Arbitrary.Arbitrary<Scene.Intent<D>>
  readonly maxMessages?: number
  readonly input?: Arbitrary.Arbitrary<Partial<Scene.Controls<D>>>
}

const axis = Arbitrary.map(Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: -100, maximum: 100 }))),
  n => n / 100)
const button = Arbitrary.schema(Schema.Boolean)
const seeds = Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 0xffff_ffff })))

/** Generate controls and ordered messages from the scene protocol, including same-tick collisions. */
export function batch<D extends Scene.Spec>(
  scene: Scene.Scene<D>, options: BatchOptions<NoInfer<D>> = {}
): Arbitrary.Arbitrary<Scene.Batch<D>> {
  const { input = Input.empty } = scene.spec
  const messages = scene.spec.messages?.filter(m => m.source !== "engine")
  const max = options.maxMessages ?? 2
  if (!Number.isSafeInteger(max) || max < 0) throw new RangeError("Expected a nonnegative message limit")
  const controls = options.input ?? Arbitrary.all(Object.fromEntries(Object.entries(input.controls as Input.Controls).map(([name, control]) =>
    [name, control._tag === "Axis" ? axis : control._tag === "Vector" ? Arbitrary.all({ x: axis, y: axis }) : button]))) as Arbitrary.Arbitrary<Scene.Controls<D>>
  if (!max || !messages?.length) return Arbitrary.map(controls, input => ({ input }))
  const message = options.message ?? Arbitrary.schema(Schema.Union(messages)) as Arbitrary.Arbitrary<Scene.Intent<D>>
  return Arbitrary.all({ input: controls, messages: Arbitrary.array(Arbitrary.map(message, scene.local), { maxLength: max }) })
}

export interface Scenario<D extends Scene.Spec> {
  readonly gameSeed: number
  readonly batches: readonly Scene.Batch<D>[]
}

export interface Generation<D extends Scene.Spec> {
  /** Fixed scene seed. Omit to generate and shrink seeds independently of the test runner seed. */
  readonly gameSeed?: number
  readonly minTicks?: number
  readonly maxTicks?: number
  readonly batch?: Arbitrary.Arbitrary<Scene.Batch<D>>
}

/** Use with Arbitrary.checkEffect for properties that need their own Effect services or fixtures. */
export function scenarios<D extends Scene.Spec>(
  scene: Scene.Scene<D>, options: Generation<NoInfer<D>> = {}
): Arbitrary.Arbitrary<Scenario<D>> {
  const { gameSeed, minTicks = 1, maxTicks = 60 } = options
  if (gameSeed !== undefined && (gameSeed >>> 0) !== gameSeed) throw new RangeError("Expected a uint32 game seed")
  if (!Number.isSafeInteger(minTicks) || !Number.isSafeInteger(maxTicks) || minTicks < 0 || minTicks > maxTicks) {
    throw new RangeError("Expected 0 <= minTicks <= maxTicks")
  }
  return Arbitrary.all({
    gameSeed: gameSeed === undefined ? seeds : Arbitrary.Constant(gameSeed),
    batches: Arbitrary.array(options.batch ?? batch(scene), { minLength: minTicks, maxLength: maxTicks })
  })
}

export interface Assertion<D extends Scene.Spec> {
  /** Return false or throw to falsify a case. All scene invariants run even when omitted. */
  readonly invariant?: (frame: Scene.Frame<D>, previous: Scene.State<D>) => boolean | void
  /** Compare uninterrupted play with a branch restored at this interval. */
  readonly checkpointEvery?: number
}

type Args<D extends Scene.Spec, A> = D extends { prepared: Schema.Constraint }
  ? [options: A & { readonly prepared: Scene.Prepared<D> }]
  : [options?: A & { readonly prepared?: never }]

export interface Options<D extends Scene.Spec> extends Arbitrary.CheckOptions, Generation<D>, Assertion<D> {}

export class Violation extends Data.TaggedError("PropertyViolation")<{
  readonly tick: number
  readonly phase: "initial" | "step" | "invariant" | "checkpoint"
  readonly cause: unknown
}> {
  override get message() { return `${this.phase} failed at tick ${this.tick} — ${String(this.cause)}` }
}

export class Failure<D extends Scene.Spec> extends Data.TaggedError("PropertyFailure")<{
  readonly scene: string
  readonly result: Exclude<Arbitrary.CheckResult<Scenario<D>, Violation>, Arbitrary.Passed>
}> {
  override get message() {
    const result = this.result
    const detail = result._tag === "Falsified" && result.failure._tag === "PropertyError"
      ? " " + result.failure.error.message : ""
    return `${this.scene}${detail}\n${Arbitrary.formatCheckFailure(result)}`
  }
}

function evaluate<D extends Scene.Spec>(scene: Scene.Scene<D>, props: Scene.Props<D>,
  options: Assertion<D> & { readonly prepared?: Scene.Prepared<D> }) {
  const { checkpointEvery: interval, invariant } = options
  if (interval !== undefined && (!Number.isSafeInteger(interval) || interval < 1)) {
    throw new RangeError("Expected a positive checkpoint interval")
  }
  return (scenario: Scenario<D>) => Effect.gen(function*() {
    let tick = 0, phase: Violation["phase"] = "initial"
    const failed = (cause: unknown) => new Violation({ tick, phase, cause })
    const init = [{ seed: scenario.gameSeed, prepared: options.prepared }] as Scene.InitialArgs<D>
    let state = yield* Effect.try({ try: () => scene.initial(props, ...init), catch: failed })
    let branch: Scene.State<D> | undefined
    for (const input of scenario.batches) {
      tick++
      const save = yield* Effect.try({
        try() {
          phase = "step"
          const frame = scene.step(state, input)
          phase = "invariant"
          const result = invariant?.(frame, state)
          if (result === false) throw new Error("Invariant returned false")
          if (result !== undefined && result !== true) throw new TypeError("Expected a synchronous invariant")
          state = frame.state
          if (!interval) return
          phase = "checkpoint"
          if (branch) {
            const copy = scene.step(branch, input)
            branch = copy.state
            const diff = Snapshot.diff(scene.checkpoint(state), scene.checkpoint(branch))
            if (diff) throw new Error(`Restored state diverged at ${JSON.stringify(diff.path)}`)
            if (!Equal.equals(frame.events, copy.events) || !Equal.equals(frame.receipts, copy.receipts) ||
                !Equal.equals(frame.scheduled, copy.scheduled)) throw new Error("Restored outcomes diverged")
          }
          if (tick % interval === 0) return scene.checkpoint(state)
        },
        catch: failed
      })
      if (save !== undefined) {
        branch = yield* Effect.mapError(scene.restore(save), failed)
        const restored = branch
        yield* Effect.try({
          try() {
            const diff = Snapshot.diff(save, scene.checkpoint(restored))
            if (diff) throw new Error(`Checkpoint changed at ${JSON.stringify(diff.path)}`)
          },
          catch: failed
        })
      }
    }
    return state
  })
}

/** Run a concrete case, including a previously shrunk counterexample, without generating more cases. */
export function run<D extends Scene.Spec>(
  scene: Scene.Scene<D>, props: Scene.Props<NoInfer<D>>, scenario: Scenario<NoInfer<D>>,
  ...args: Args<NoInfer<D>, Assertion<NoInfer<D>>>
): Effect.Effect<Scene.State<D>, Violation> {
  return evaluate(scene, props, args[0] ?? {})(scenario)
}

/** Fail the test with the minimized schedule, failure tick and Effect replay token. */
export function check<D extends Scene.Spec>(
  scene: Scene.Scene<D>, props: Scene.Props<NoInfer<D>>, ...args: Args<NoInfer<D>, Options<NoInfer<D>>>
): Effect.Effect<Arbitrary.Passed, Failure<D>> {
  const options = args[0] ?? {}
  const cases = scenarios(scene, options)
  const execute = evaluate(scene, props, options)
  const check = Arbitrary.checkEffect(cases, scenario => Effect.as(execute(scenario), true), {
    ...options, size: options.size ?? options.maxTicks ?? 60
  })
  return Effect.flatMap(check, result => result._tag === "Passed" ? Effect.succeed(result) :
    Effect.fail(new Failure<D>({ scene: scene.spec.name, result })))
}
