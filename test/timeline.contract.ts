import { Effect } from "effect"
import { Node, Session } from "arcadekit"
import { Vec2 } from "arcadekit/math"
import { Timeline, Tween } from "arcadekit/timeline"

class Referee extends Node.Service<Referee>()("Referee", { make: Effect.succeed({ score: Effect.void }) }) {}

export const film = Effect.gen(function*() {
  const gate = yield* Timeline.make({ from: { x: 0, y: 1 }, play: Timeline.parallel(Timeline.to("x", 1, "1 second"), Timeline.wait("2 seconds")) })
  const x: Effect.Effect<number> = gate.values.x
  // @ts-expect-error the value was never declared
  void gate.values.wind
  // @ts-expect-error the value was never declared
  yield* Timeline.make({ from: { x: 0 }, play: Timeline.to("y", 1, "1 second") })
  // @ts-expect-error nothing was declared to move
  yield* Timeline.make({ play: Timeline.sequence(Timeline.to("y", 1, "1 second")) })
  // @ts-expect-error a call cannot fail
  Timeline.call(Effect.fail("late"))
  // @ts-expect-error unknown easing
  Timeline.to("x", 5, "1 second", "cubicc")
  const spot = yield* Tween.make(Vec2.make(0, 0), Vec2.lerp)
  // @ts-expect-error a plane has no such place
  void spot.to({ x: 1 }, "1 second")
  // @ts-expect-error only a number can be mixed without help
  yield* Tween.make("red")
  return x
})

// What a call asks for is asked of the node that plays it.
export class Show extends Node.Service<Show>()("Show", {
  make: Effect.asVoid(Timeline.make({ play: Timeline.call(Effect.flatMap(Referee, referee => referee.score)) }))
}) {}
// @ts-expect-error nothing above the show is a referee
Session.local(Node.simulation(Show))
