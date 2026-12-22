/**
 * The one command rule that is driven from the old runtime: `Scene.define`, `Session.open`,
 * `Scene.withPreparation`, `Scene.resources` and the old Rink fixture. Phase 6 deletes this file with them.
 *
 * The rule — a replaced node's command owner is retired even when its logic is the same — is kept on the kernel by
 * `test/scene-feeds.test.ts: stops the feed when the scene unmounts, and the next life starts without one` and
 * `: stops a pending ticket when the scene that started it unmounts`. The rest of `test/commands.test.ts` drives
 * `Command` and `Subscription` directly and stays.
 */
import { it } from "@effect/vitest"
import assert from "node:assert/strict"
import { Effect, Schema } from "effect"
import { Message, Scene, Session } from "arcadekit"
import { Command } from "arcadekit/commands"
import { Rink } from "./legacy-rink.ts"

function until(done: () => boolean) {
  return Effect.gen(function*() { while (!done()) yield* Effect.yieldNow })
}

it.live("scene replacement retires the previous owner even for the same scene type", () => Effect.gen(function*() {
  const owners: Command.Owner<number>[] = []
  class Reset extends Message.make("Reset") {}
  const Root = Scene.define({
    name: "Root", messages: [Reset], model: Schema.Int, clock: Rink.spec.clock,
    children: ({ model }) => ({ rink: Scene.child(Rink, { props: {}, key: String(model) }) })
  }).logic({ init: () => 0, update: { Reset: $ => $.set($.model + 1) } })
  const game = Root.pipe(Scene.withPreparation(Scene.resources(Rink, () => Effect.gen(function*() {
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
