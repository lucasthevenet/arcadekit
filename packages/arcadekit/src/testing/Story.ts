import * as Effect from "effect/Effect"
import * as Equal from "effect/Equal"
import * as Exit from "effect/Exit"
import type * as Scope from "effect/Scope"
import type * as Scene from "../Scene.js"

export interface Cursor<D extends Scene.Spec> {
  readonly state: Scene.State<D>
  readonly model: Scene.Model<D>
  readonly tick: number
  send(action: Scene.Intent<D>): this
  step(count?: number, input?: Partial<Scene.Controls<D>>): this
  at(tick: number): this
  expect(model: Partial<Scene.Model<D>>): this
  emitted(event: Scene.Fact<D>): this
  requested(name: string): this
  rejected(reason: Scene.Refusal<D>): this
  expectNoEvents(): this
  done(): void
}

/**
 * Drive a scene with an explicit clock. Queue actions with `send` and advance with `step`. Finish with `done` to check for unprocessed actions, events and rejections.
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
  const refusals: Scene.Refusal<D>[] = []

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
    send(action) {
      pending.push(action)
      return this
    },
    step(count = 1, input = {}) {
      if (!Number.isSafeInteger(count) || count < 0) fail("expected a nonnegative number of ticks")
      for (let i = 0; i < count; i++) {
        const frame = scene.step(state, { actions: pending, input })
        pending.length = 0
        state = frame.state
        events.push(...frame.events)
        for (const request of frame.commands ?? []) requests.push("_tag" in request ? request._tag : request.name)
        for (const receipt of frame.receipts) {
          if (receipt._tag === "Rejected") refusals.push(receipt.reason)
        }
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
    rejected(reason) {
      compare("rejection", refusals[0], reason)
      refusals.shift()
      return this
    },
    expectNoEvents() {
      if (events.length) fail(`unexpected events ${JSON.stringify(events)}`)
      return this
    },
    done() {
      this.expectNoEvents()
      if (refusals.length) fail(`unacknowledged rejections ${JSON.stringify(refusals)}`)
      if (requests.length) fail("unacknowledged commands")
      if (pending.length) fail(`unprocessed actions ${JSON.stringify(pending)}`)
    }
  }
}

/** On a successful scope exit, require every action, event and rejection to be accounted for. */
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
