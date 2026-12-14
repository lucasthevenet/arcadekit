import { strict as assert } from "node:assert"
import { test } from "node:test"
import { Effect, type Scope } from "effect"
import { Game, Scene } from "arcadekit"
import { Select, Ui } from "arcadekit/ui"
import { Boost, Race } from "../examples/race.ts"
import { Pause, Relay } from "../examples/relay.ts"

const run = <E>(program: Effect.Effect<void, E, Scope.Scope>) =>
  Effect.runPromise(Effect.scoped(program).pipe(Effect.timeout("3 seconds")))

const props = Select.struct({ charges: (m: Scene.Model<typeof Race.spec>) => m.charges })
function panel() {
  const log: string[] = []
  const buttons: Array<() => void> = []
  const hud = Ui.custom(Race, {
    props,
    mount: (name: string, initial, send, id) => Effect.gen(function*() {
      log.push(`${name} ${id} opened with ${initial.charges}`)
      buttons.push(() => send(new Boost()))
      yield* Effect.addFinalizer(() => Effect.sync(() => { log.push("closed") }))
      return (next: typeof initial) => { log.push("remaining " + next.charges) }
    })
  })
  return { log, buttons, hud }
}

test("HUD selects props, preserves the mount while racing, sends intents and closes with the session", () =>
  run(Effect.gen(function*() {
    const session = yield* Game.open(Game.fromScene(Race), { runId: "local" })
    const { hud, log, buttons } = panel()
    const handle = yield* Ui.mount(session, hud, "HUD")
    yield* Effect.yieldNow
    for (let i = 0; i < 5; i++) yield* session.step()
    yield* Effect.yieldNow
    assert.deepEqual(log, ["HUD 0 opened with 2"])
    buttons[0]!()
    yield* Effect.yieldNow
    const frame = yield* session.step()
    assert.equal(frame.receipts[0]?._tag, "Accepted")
    yield* Effect.yieldNow
    assert.deepEqual(log, ["HUD 0 opened with 2", "remaining 1"])
    yield* session.stop
    yield* handle.awaitExit
    assert.equal(log.at(-1), "closed")
  })))

test("HUD follows active instances and ignores old controls after pause and replacement", () =>
  run(Effect.gen(function*() {
    const match = yield* Game.open(Relay, {})
    const { hud, log, buttons } = panel()
    const handle = yield* Ui.mount(match, hud, "HUD")
    const move = (transition: Scene.Transition<(typeof Relay.definition.scenes)[number]>) => Effect.gen(function*() {
      const ticket = yield* match.transition(transition)
      yield* ticket.awaitReady
      yield* match.step()
      yield* ticket.awaitCommitted
      yield* Effect.yieldNow
    })
    yield* Effect.yieldNow
    assert.deepEqual([...log], [])
    yield* move(Scene.replace(Race, { runId: "one" }))
    const id = yield* match.read(s => s.current.id)
    yield* move(Scene.push(Pause, {}))
    assert.equal(log.at(-1), "closed")
    yield* move(Scene.pop())
    yield* move(Scene.replace(Race, { runId: "two" }))
    assert.equal(buttons.length, 3)
    buttons[0]!()
    buttons[1]!()
    yield* Effect.yieldNow
    const stale = yield* Effect.flip(match.send(Race, new Boost(), { instance: id }))
    assert.ok(stale instanceof Game.Inactive)
    assert.equal((yield* match.step()).frames[0]?.frame.receipts.length, 0)
    buttons[2]!()
    yield* Effect.yieldNow
    assert.equal((yield* match.step()).frames[0]?.frame.receipts.length, 1)
    yield* handle.stop
    yield* handle.awaitExit
    assert.equal(log.filter(s => s === "closed").length, 3)
    yield* match.step()
  })))

test("input overflow fails the overlay independently of the session", () =>
  run(Effect.gen(function*() {
    const session = yield* Game.open(Game.fromScene(Race), { runId: "local" }, { inputCapacity: 1 })
    const { hud, log, buttons } = panel()
    const handle = yield* Ui.mount(session, hud, "HUD")
    yield* Effect.yieldNow
    buttons[0]!()
    buttons[0]!()
    assert.ok((yield* Effect.flip(handle.awaitExit)) instanceof Game.InputFull)
    assert.equal(log.at(-1), "closed")
    assert.equal((yield* session.step()).receipts.length, 1)
  })))
