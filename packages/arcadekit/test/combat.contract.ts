import { Effect, Option, Schema } from "effect"
import { Node, Session } from "arcadekit"
import { HitStop } from "arcadekit/combat"

export const stops = Effect.gen(function*() {
  const thrown = yield* HitStop.make({ release: (knock: { readonly x: number }) => Effect.sync(() => knock.x) })
  const plain = yield* HitStop.make()
  void thrown.hit({ for: "100 millis", by: plain, knock: { x: 1 } })
  void plain.hit({ for: "100 millis" })
  yield* HitStop.make({ release: (by: Option.Option<number>) => Effect.succeed(by), schema: Schema.Option(Schema.Finite) })
  // @ts-expect-error a node that is thrown has to be told how
  void thrown.hit({ for: "100 millis" })
  // @ts-expect-error of the right kind
  void thrown.hit({ for: "100 millis", knock: 3 })
  // @ts-expect-error nobody would ever hear of this knock
  void plain.hit({ for: "100 millis", knock: { x: 1 } })
  // @ts-expect-error only a hit stop can strike
  void plain.hit({ for: "100 millis", by: { hold: plain.hold } })
  // @ts-expect-error the schema is that of the knock
  yield* HitStop.make({ release: (by: number) => Effect.succeed(by), schema: Schema.String })
})

class Referee extends Node.Service<Referee>()("Referee", { make: Effect.succeed({ score: Effect.void }) }) {}
// What a release asks for is asked of the node that has the hit stop.
class Judged extends Node.Service<Judged>()("Judged", {
  make: Effect.asVoid(HitStop.make({ release: (_: number) => Effect.flatMap(Referee, referee => referee.score) }))
}) {}
// @ts-expect-error there is no referee above it
Session.run(Node.simulation(Judged))

// A page sees how long and how fast, and it stops nobody.
class Fighter extends Node.Service<Fighter>()("Fighter", { make: Effect.map(HitStop.make(), stop => ({ stop })) }) {}
export const seen = ({ stop }: Node.Observed<typeof Fighter>) => [stop.left, stop.pace]
// @ts-expect-error a page cannot change the game
export const held = ({ stop }: Node.Observed<typeof Fighter>) => stop.hold("1 second")
// @ts-expect-error nor can it hit
export const struck = ({ stop }: Node.Observed<typeof Fighter>) => stop.hit({ for: "1 second" })
