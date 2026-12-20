import { strict as assert } from "node:assert"
import { it } from "@effect/vitest"
import { Schema } from "effect"
import { Event, Input, Message, Player, Tick } from "arcadekit"

class Jump extends Message.player("Jump") {}
class Land extends Message.make("Land") {}
class Jumped extends Event.make("Jumped") {}
const options = {
  name: "Pilot", model: Schema.Int, input: Input.layout({ move: Input.axis() }),
  messages: [Jump, Land], events: [Jumped]
} as const

it("binds deterministic player behavior separately from the contract", () => {
  const Pilot = Player.define(options)
  const logic = Pilot.logic({
    init: $ => $.self.slot,
    update: {
      Jump($) {
        $.after("ground", 3, new Land())
        return $.set(10).emit(new Jumped())
      },
      Land: () => 0
    },
    step: $ => $.model + $.input.move
  })
  assert.equal(logic.spec, Pilot.spec)
  assert.ok(Object.isFrozen(logic.program.update))
  assert.equal("clock" in Pilot.spec, false)
  assert.equal("init" in Pilot.spec, false)
})

it("checks unsupported fields and ambiguous handlers from JavaScript", () => {
  for (const extra of [
    { clock: Tick.fixed(60) }, { world: {} }, { children: {} }, { prepared: Schema.Int },
    { rejections: [] }, { messages: [Player.RosterChanged] }, { messages: [Jump, Jump] }, { events: [Jumped, Jumped] }
  ]) assert.throws(() => Player.define({ ...options, ...extra } as never), TypeError)
  const Pilot = Player.define(options)
  assert.throws(() => Pilot.logic({ init: () => 0, update: { Jump: () => 1 } } as never), TypeError)
  assert.throws(() => Pilot.logic({ init: () => 0, subscriptions: () => [] } as never), TypeError)
})

if (false) {
  // @ts-expect-error the arena owns time
  Player.define({ ...options, clock: Tick.fixed(30) })
  // @ts-expect-error roster notifications belong to the arena
  Player.define({ ...options, messages: [Player.RosterChanged] })
  const Pilot = Player.define(options)
  // @ts-expect-error every declared message has a handler
  Pilot.logic({ init: () => 0, update: { Jump: () => 1 } })
  Pilot.logic({
    init: () => 0,
    update: { Jump: $ => $.model, Land: () => 0 },
    step($) {
      // @ts-expect-error a timer cannot impersonate a player
      $.after("jump", 1, new Jump())
      // @ts-expect-error only declared facts
      $.emit(new Land())
      // @ts-expect-error no ECS access
      $.world
      // @ts-expect-error no requests, including on chained results
      $.set(1).run()
      return $.model
    }
  })
}
