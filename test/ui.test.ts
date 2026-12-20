import { strict as assert } from "node:assert"
import { it } from "@effect/vitest"
import { Effect } from "effect"
import { Session, Scene } from "arcadekit"
import { Select, Ui } from "arcadekit/ui"
import { Boost, Race } from "../examples/race/race.ts"
import { Continue, PauseRun, Start, WindRelay } from "../examples/relay/relay.ts"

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

it.effect("a HUD for base logic observes configured sessions and configured children", () =>
  Effect.gen(function*() {
    const Prepared = Race.pipe(Scene.withPreparation(Scene.resources(Race, () => Effect.void)))
    const Parent = Scene.define({
      name: "Parent", clock: Race.spec.clock,
      children: () => ({ race: Scene.child(Prepared, { props: { runId: "nested" } }) })
    }).logic({})
    const leaf = yield* Session.open(Prepared, { runId: "solo" })
    const tree = yield* Session.open(Parent, {})
    const { hud, log, buttons } = panel()
    yield* Ui.mount(leaf, hud, "Leaf")
    yield* Ui.mount(tree, hud, "Tree")
    yield* Effect.yieldNow
    assert.deepEqual(log, ["Leaf 0 opened with 2", "Tree 2 opened with 2"])
    buttons[1]!()
    yield* Effect.yieldNow
    yield* tree.step()
    yield* Effect.yieldNow
    assert.equal(log.at(-1), "remaining 1")
    assert.equal(yield* leaf.read(s => s.model.charges), 2)
  }))

it.effect("HUD selects props, preserves the mount while racing, sends intents and closes with the session", () =>
  Effect.gen(function*() {
    const session = yield* Session.open(Race, { runId: "local" })
    const { hud, log, buttons } = panel()
    const handle = yield* Ui.mount(session, hud, "HUD")
    yield* Effect.yieldNow
    for (let i = 0; i < 5; i++) yield* session.step()
    yield* Effect.yieldNow
    assert.deepEqual(log, ["HUD 0 opened with 2"])
    buttons[0]!()
    yield* Effect.yieldNow
    const frame = yield* session.step()
    assert.equal(frame.receipts[0]?.tick, frame.state.tick)
    yield* Effect.yieldNow
    assert.deepEqual(log, ["HUD 0 opened with 2", "remaining 1"])
    yield* session.stop
    yield* handle.awaitExit
    assert.equal(log.at(-1), "closed")
  }), 3000)

it.effect("HUD follows active instances and ignores old controls after pause and replacement", () =>
  Effect.gen(function*() {
    const match = yield* Session.open(WindRelay, {})
    const { hud, log, buttons } = panel()
    const handle = yield* Ui.mount(match, hud, "HUD")
    const move = (message: Scene.Intent<typeof WindRelay.spec>) => Effect.gen(function*() {
      yield* match.send(WindRelay, message)
      yield* match.step()
      yield* Effect.yieldNow
    })
    yield* Effect.yieldNow
    assert.deepEqual([...log], [])
    yield* move(new Start({ runId: "one" }))
    const id = yield* match.read(s => s.current.id)
    yield* move(new PauseRun())
    assert.equal(log.at(-1), "closed")
    yield* move(new Continue())
    yield* move(new Start({ runId: "two" }))
    assert.equal(buttons.length, 3)
    buttons[0]!()
    buttons[1]!()
    yield* Effect.yieldNow
    const stale = yield* Effect.flip(match.send(Race, new Boost(), { instance: id }))
    assert.ok(stale instanceof Session.Inactive)
    assert.equal((yield* match.step()).frames[0]?.frame.receipts.length, 0)
    buttons[2]!()
    yield* Effect.yieldNow
    assert.equal((yield* match.step()).frames[0]?.frame.receipts.length, 1)
    yield* handle.stop
    yield* handle.awaitExit
    assert.equal(log.filter(s => s === "closed").length, 3)
    yield* match.step()
  }), 3000)

it.effect("input overflow fails the overlay independently of the session", () =>
  Effect.gen(function*() {
    const session = yield* Session.open(Race, { runId: "local" }, { inputCapacity: 1 })
    const { hud, log, buttons } = panel()
    const handle = yield* Ui.mount(session, hud, "HUD")
    yield* Effect.yieldNow
    buttons[0]!()
    buttons[0]!()
    assert.ok((yield* Effect.flip(handle.awaitExit)) instanceof Session.InputFull)
    assert.equal(log.at(-1), "closed")
    assert.equal((yield* session.step()).receipts.length, 1)
  }), 3000)
