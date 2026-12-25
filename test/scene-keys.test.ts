/** The keys of a collection are what its contract declares, wherever a scene or a view reads them. */
import { Effect, Schema } from "effect"
import { expect, it } from "vitest"
import { Message, Scene } from "arcadekit"
import { Browser, Canvas } from "arcadekit/browser"
import { Story } from "arcadekit/testing"

class Cry extends Message.make("Cry") {}
class Poke extends Message.make("Poke") {}

const Mob = Scene.simulation({
  name: "Mob", key: Schema.Int, model: Schema.Struct({ own: Schema.Int, poked: Schema.Boolean }), emits: [Cry],
  accepts: [Poke], shares: ({ model }) => ({ own: model.own })
})
const MobLogic = Mob.logic({
  init: $ => ({ own: $.key + 1, poked: false }),
  on: { Poke: $ => $.set({ ...$.model, poked: true }) },
  step: $ => $.tick === 2 ? $.emit(new Cry()) : $
})
const Cave = Scene.simulation({
  name: "Cave", model: Schema.Struct({ from: Schema.Array(Schema.Int), keys: Schema.Array(Schema.Int), third: Schema.Int })
})
const CaveLogic = Cave.logic({
  uses: [Mob],
  init: () => ({ from: [], keys: [], third: 0 }),
  children: () => ({ mobs: [Scene.child(MobLogic, { key: 3 }), Scene.child(MobLogic, { key: 10 })] }),
  on: { Mob: { Cry: $ => $.evolve({ from: all => [...all, $.from] }) } },
  step: $ => $.send(Mob, new Poke(), 10).evolve({
    keys: () => [...$.all(Mob).keys()], third: () => $.get(Mob, 3)?.own ?? 0
  })
})

it("gives numbers for a key declared as a number", () => Effect.runPromise(Effect.gen(function*() {
  const story = yield* Story.simulate(CaveLogic)
  story.tick(4)
  expect(story.model(Cave)).toEqual({ from: [3, 10], keys: [3, 10], third: 4 })
  expect(story.model(Mob, 10)).toEqual({ own: 11, poked: true })
  expect(story.model(Mob, 3)).toEqual({ own: 4, poked: false })
})))

it("gives a view the same keys", () => Effect.runPromise(Effect.scoped(Effect.gen(function*() {
  const seen = new Set<unknown>()
  const MobPanel = Canvas.scene(MobLogic).make({
    view: h => {
      seen.add(h.key)
      return null
    }
  })
  const CavePanel = Canvas.scene(CaveLogic).make({
    size: [10, 10],
    view: h => {
      for (const key of h.all(Mob).keys()) seen.add(key)
      return [...h.children.mobs.each(MobPanel)]
    }
  })
  const story = yield* Story.run(Browser.game(CavePanel))
  yield* story.tick(2)
  expect(seen.size).toBeGreaterThan(0)
  expect([...seen].every(key => typeof key === "number")).toBe(true)
}))))
