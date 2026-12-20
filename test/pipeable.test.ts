import { it } from "@effect/vitest"
import { Deferred, Effect, Schema } from "effect"
import { strict as assert } from "node:assert"
import { Policy, Scene, Session } from "arcadekit"
import { Replay } from "arcadekit/replay"
import { Requests, RunRequested, Start } from "./requests.ts"

const Board = Scene.define({
  name: "Board", model: Schema.Int, props: Schema.Struct({ n: Schema.Int }), prepared: Schema.Int
}).logic({ init: $ => $.prepared })

it.effect("a prepared leaf keeps its handle and reacquires only resources on restore", () =>
  Effect.gen(function*() {
    const log: string[] = []
    const Ready = Board.pipe(
      Scene.withPreparation(Scene.prepare(Board, ({ props }) => Effect.sync(() => {
        log.push("data")
        return props.n * 2
      }))),
      Scene.withPreparation(Scene.resources(Board, ({ model }) => Effect.acquireRelease(
        Effect.sync(() => { log.push("open " + model) }),
        () => Effect.sync(() => { log.push("close") })
      )))
    )
    const session = yield* Session.open(Ready, { n: 4 })
    const rec = yield* Replay.record(session)
    const step = yield* session.step()
    assert.equal(step.state.model, 8)
    const saved = yield* session.checkpoint
    const tape = yield* rec.stop
    assert.equal((yield* Replay.verify(Ready, tape)).checkpoint, saved)
    const branch = yield* Replay.branch(Ready, tape, 0)
    yield* branch.step()
    assert.equal(yield* branch.checkpoint, saved)
    yield* session.stop
    const restored = yield* Session.restore(Ready, saved)
    assert.equal(yield* restored.checkpoint, saved)
    yield* restored.stop
    const fixture = yield* Session.open(Board.pipe(Scene.withPrepared(5)), { n: 1 })
    assert.equal(yield* fixture.read(s => s.model), 5)
    assert.deepEqual(log, ["data", "open 8", "close", "open 8", "close"])
  }))

it.effect("child policies and preparations follow the decorated subtree through cold restore", () =>
  Effect.gen(function*() {
    const result = yield* Deferred.make<string>()
    const events: string[] = []
    const loads: number[] = []
    const Ranked = Requests.pipe(
      Scene.withPolicy(Policy.on(Requests, RunRequested).make(({ event }) => Effect.gen(function*() {
        events.push(event.runId)
        yield* Deferred.succeed(result, event.runId)
      }))),
      Scene.withPreparation(Scene.resources(Requests, (_, id) => Effect.sync(() => { loads.push(id) })))
    )
    const Game = Scene.define({
      name: "Game", children: () => ({
        casual: Scene.child(Requests, { props: {} }), ranked: Scene.child(Ranked, { props: {} })
      })
    }).logic({})
    const first = yield* Session.open(Game, {})
    const saved = yield* first.checkpoint
    yield* first.stop
    const game = yield* Session.restore(Game, saved)
    const [casual, ranked] = yield* game.read(s => s.scenes.slice(1))
    yield* game.send(Requests, new Start({ runId: "practice" }), { instance: casual!.id })
    yield* game.send(Requests, new Start({ runId: "ranked" }), { instance: ranked!.id })
    yield* game.step()
    assert.equal(yield* Deferred.await(result), "ranked")
    assert.deepEqual(events, ["ranked"])
    assert.deepEqual(loads, [ranked!.id, ranked!.id])
  }))
