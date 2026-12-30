/** What the types refuse about `Draw2D.reach`. Checking the types is the test. */
import { Effect } from "effect"
import { Node, Session } from "arcadekit"
import { Canvas, Draw2D } from "arcadekit/browser"
import { Story } from "arcadekit/testing"

class InGame extends Node.Service<InGame>()("InGame", { make: () => Draw2D.reach(4) }) {}
// @ts-expect-error a game draws nothing
export const drawn = Session.run(Session.run(Node.simulation(InGame))).pipe(Effect.provide(Canvas.layer), Effect.runPromise)
// @ts-expect-error a game draws nothing
export const told = Story.simulate(Node.simulation(InGame)).pipe(Effect.scoped, Effect.provide(Canvas.layer), Effect.runPromise)
class Asks extends Node.Service<Asks>()("Asks", { make: () => Effect.flatMap(Draw2D.reach(4), inView => Node.process(inView)) }) {}
// @ts-expect-error nor does it hear what is in view, because only a reach says that
export const asked = Story.simulate(Node.simulation(Asks)).pipe(Effect.scoped, Effect.provide(Canvas.layer), Effect.runPromise)
class Sized extends Node.Service<Sized>()("Sized", {
  // @ts-expect-error it is one number, so that nothing has to be asked to find out what need not be asked
  make: () => Draw2D.reach(Effect.succeed(4))
}) {}
export const sized = Sized
