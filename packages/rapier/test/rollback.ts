import { strict as assert } from "node:assert"
import { Effect } from "effect"
import { Input, Player } from "arcadekit"
import { present } from "../../arcadekit/src/internal/kernel/players.js"
import { many, shared } from "../../arcadekit/test/hosting.ts"

/** A button for a game of these tests, which throws something up. */
export const Hands = Input.actions("Hands", { Toss: Input.button() })
const thrower = Player.Id.make("thrower")
const empty: Input.Frame = { actions: {}, groups: [] }

/** Play a match that always rolls back beside one that never does, and compare their checkpoints. */
export const rollsBackAlike = Effect.fnUntraced(function*<S extends Parameters<typeof many>[0]>(game: S) {
  const open = shared(many(game, { room: "pile", seats: 1 }))
  const source = yield* open
  source.press(thrower, Hands.Toss)
  const toss = JSON.parse(JSON.stringify(source.outgoing(thrower, empty))) as Input.Frame
  // Every sixth tick has a toss that the late match could not guess.
  const frame = (tick: number) => tick % 6 === 1 ? toss : empty

  const clean = yield* open
  const late = yield* open
  for (let tick = 1; tick <= 120; tick++) {
    clean.line.enroll(tick, present([thrower]))
    clean.line.submit(tick, thrower, frame(tick))
    clean.line.advance()
    yield* clean.confirm(tick)

    late.line.enroll(tick, present([thrower]))
    late.line.advance()
    if (tick % 3) continue
    for (const at of [tick - 2, tick - 1, tick]) late.line.submit(at, thrower, frame(at))
    yield* late.confirm(tick)
    assert.equal(late.checkpoint(), clean.checkpoint(), `tick ${tick}`)
  }
  assert.ok(late.progress().rollbacks >= 20)
})
