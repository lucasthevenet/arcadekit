import { it } from "@effect/vitest"
import assert from "node:assert/strict"
import { Effect, Latch, Schema, Stream } from "effect"
import { Action, Simulation, Session, Scene } from "arcadekit"
import { Command, Subscription } from "arcadekit/commands"
import { Rink } from "../examples/rink.ts"
import { forecast, Forecast, type Route } from "../examples/commands.ts"

function until(done: () => boolean) {
  return Effect.gen(function*() { while (!done()) yield* Effect.yieldNow })
}

it.live("a latest reply replaces uninterruptible work and maps typed errors", () => {
  const gate = Latch.makeUnsafe(), entered = Latch.makeUnsafe()
  return Effect.gen(function*() {
    const replies: string[] = []
    const owner = yield* Command.open<{ route: Route; weather: string }>(m => replies.push(m.weather))
    yield* owner.run(forecast("Marsh"))
    yield* entered.await
    yield* owner.run(forecast("Gorge"))
    yield* until(() => replies.length > 0)
    yield* gate.open
    yield* owner.stop
    assert.deepEqual(replies, ["Offline"])
    assert.equal((yield* Effect.flip(owner.run(forecast("Marsh"))))._tag, "CommandsClosed")
  }).pipe(Effect.provide(Forecast.toLayer(({ route }) => route === "Gorge" ? Effect.fail("Offline" as const) :
    Effect.uninterruptible(Effect.gen(function*() {
      yield* entered.open
      yield* gate.await
      return "obsolete"
    })))))
}, 3000)

it.live("serial starts the next job after release, and overflow is explicit", () => Effect.gen(function*() {
  const trace: string[] = []
  const gate = Latch.makeUnsafe()
  const owner = yield* Command.open<string>(s => trace.push(s), { capacity: 2 })
  const request = (id: string) => Command.make("job", Effect.gen(function*() {
    yield* Effect.acquireRelease(Effect.sync(() => trace.push("start " + id)), () => Effect.sync(() => trace.push("end " + id)))
    yield* gate.await
    return id
  })).pipe(Command.serial("jobs"))
  yield* owner.run(request("a"))
  yield* owner.run(request("b"))
  assert.equal((yield* Effect.flip(owner.run(request("c"))))._tag, "CommandsFull")
  yield* until(() => trace.length === 1)
  yield* gate.open
  yield* until(() => trace.length === 6)
  assert.deepEqual(trace, ["start a", "a", "end a", "start b", "b", "end b"])
}), 3000)

it.live("bounded parallel execution, drop and keyed cancellation", () => Effect.gen(function*() {
  let active = 0, high = 0, total = 0
  const owner = yield* Command.open<number>(() => { total++ })
  const gate = Latch.makeUnsafe()
  const slow = Command.make("slow", Effect.gen(function*() {
    yield* Effect.acquireRelease(Effect.sync(() => { high = Math.max(high, ++active) }), () => Effect.sync(() => active--))
    yield* gate.await
    return 1
  }))
  const single = slow.pipe(Command.dropWhileBusy("single"))
  yield* owner.run(single)
  assert.equal(yield* owner.run(single), "dropped")
  yield* owner.cancel("single")
  yield* until(() => !active)
  for (let i = 0; i < 8; i++) yield* owner.run(slow.pipe(Command.parallel("work", { limit: 2 })))
  yield* until(() => active === 2)
  assert.equal(yield* owner.pending, 8)
  yield* gate.open
  yield* until(() => total === 8 && active === 0)
  assert.equal(high, 2)
}), 3000)

it.live("stable subscription keys retain one stream and release on removal", () => Effect.gen(function*() {
  let release = 0
  const received: number[] = []
  const owner = yield* Command.open<number>(n => received.push(n))
  const watch = (id: number) => Subscription.make("feed", Stream.fromEffect(Effect.gen(function*() {
    yield* Effect.addFinalizer(() => Effect.sync(() => { release++ }))
    return id
  })).pipe(Stream.concat(Stream.never)))
  yield* owner.subscriptions([watch(1)])
  yield* until(() => received.length === 1)
  yield* owner.subscriptions([watch(2)])
  yield* owner.subscriptions([])
  yield* until(() => release === 1)
  yield* owner.subscriptions([watch(3)])
  yield* until(() => received.length === 2)
  yield* owner.stop
  assert.deepEqual(received, [1, 3])
  assert.equal(release, 2)
}), 3000)

it.live("scene replacement retires the previous owner even for the same scene type", () => Effect.gen(function*() {
  const owners: Command.Owner<number>[] = []
  class Reset extends Action.make("Reset") {}
  const Root = Scene.define({
    name: "Root", actions: [Reset], model: Schema.Int, clock: Rink.spec.clock,
    children: ({ model }) => ({ rink: Scene.child(Rink, { props: {}, key: String(model) }) })
  }).logic({ init: () => 0, update: { Reset: $ => $.set($.model + 1) } })
  const game = Simulation.fromScene(Root).pipe(Simulation.withPreparation(Scene.resources(Rink, () => Effect.gen(function*() {
    const owner = yield* Command.open<number>(() => {})
    owners.push(owner)
    yield* owner.run(Command.make("wait", Effect.never))
  }))))
  const session = yield* Session.open(game, {})
  yield* session.send(Root, new Reset())
  yield* session.step()
  yield* until(() => owners.length === 2)
  yield* session.step()
  for (let i = 0; i < 5 && (yield* owners[0]!.pending); i++) {
    yield* Effect.yieldNow
    yield* session.step()
  }
  assert.equal(yield* owners[0]!.pending, 0)
  assert.equal(yield* owners[1]!.pending, 1)
}), 3000)
