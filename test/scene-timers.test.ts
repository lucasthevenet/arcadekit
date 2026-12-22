/**
 * Timers a scene sets in `init`.
 *
 * A scene whose rules must run from the moment it exists has no handler of its own to start them from, so `init`
 * schedules. The delay counts from the commit that mounted the node, which is not the start of the session: a node
 * mounted at tick 500 waits as long as one mounted at tick 0.
 */
import { strict as assert } from "node:assert"
import { it } from "vitest"
import { Schema } from "effect"
import { Message, Scene } from "arcadekit"
import { Story } from "arcadekit/testing"

class Ping extends Message.make("Ping") {}

const Late = Scene.simulation({
  name: "Late",
  model: Schema.Struct({ pings: Schema.Int }),
  messages: [Ping],
  shares: ({ model }) => model
})
const LateLogic = Late.logic({
  init: $ => {
    $.after("ping", 3, new Ping())
    return { pings: 0 }
  },
  update: { Ping: $ => $.after("ping", 3, new Ping()).evolve({ pings: count => count + 1 }) }
})

const Host = Scene.simulation({ name: "Host", model: Schema.Struct({ open: Schema.Boolean }) })
const HostLogic = Host.logic({
  init: () => ({ open: false }),
  children: ({ model }) => ({ late: model.open && Scene.child(LateLogic) }),
  step: $ => $.tick === 10 ? $.evolve({ open: true }) : $
})

it("a node mounted long after the start waits from its own mount", () => {
  const story = Story.simulate(HostLogic)
  story.tick(10)
  assert.equal(story.model(Late)?.pings, 0)
  story.tick(2)
  assert.equal(story.model(Late)!.pings, 0)
  story.tick(1)
  assert.equal(story.model(Late)!.pings, 1)
  story.tick(3)
  assert.equal(story.model(Late)!.pings, 2)
})

it("a timer set in init is saved and restored once, not set again", () => {
  const story = Story.simulate(LateLogic)
  const saved = JSON.parse(story.checkpoint())
  assert.deepEqual(saved.nodes[0].timers, [{ key: "ping", due: 3, tag: "Ping", body: { _tag: "Ping" } }])
  story.tick(2)
  const waiting = story.checkpoint()
  story.restore(waiting)
  assert.equal(story.model(Late)!.pings, 0)
  story.tick(1)
  assert.equal(story.model(Late)!.pings, 1)
  const after = story.checkpoint()
  // Restoring does not run `init`, so the queue is the saved one: the same commit comes out the same way twice.
  story.restore(waiting)
  story.tick(1)
  assert.equal(story.model(Late)!.pings, 1)
  assert.equal(story.checkpoint(), after)
})
