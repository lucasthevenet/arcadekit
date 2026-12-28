import { Effect, Schema } from "effect"
import { Input, Message, Mode, Node, Player } from "arcadekit"

export const you = Player.Id.make("You")
export const Clouds = Input.actions("Clouds", { Clear: Input.button() })
export class Shower extends Message.player("Clouds.Shower", { heavy: Schema.Boolean }) {}

export class Sky extends Node.Service<Sky>()("Sky", {
  make: Effect.gen(function*() {
    const falling = yield* Node.state(0), pond = yield* Node.state(0)
    yield* Node.process(Effect.gen(function*() {
      const rain = (yield* falling.get) * (yield* Node.delta)
      yield* pond.update(pond => pond + rain)
    }))

    const sky = yield* Mode.make<{ Sunny: void; Wet: { readonly heavy: boolean } }>()("Sky", "Sunny", sky => ({
      Sunny: Effect.gen(function*() {
        yield* Mode.enter(falling.set(0))
        yield* Node.connect(Node.told(Shower), ({ heavy }) => sky.go("Wet", { heavy }))
      }),
      Wet: Effect.fn(function*({ heavy }) {
        yield* Node.connect(Input.pressed(Clouds.Clear), () => sky.go("Sunny"))
        yield* Mode.make<{ Rain: void; Drizzle: void }>()("Shower", heavy ? "Rain" : "Drizzle", shower => ({
          Rain: Effect.gen(function*() {
            yield* Mode.enter(falling.set(180))
            yield* Node.after("4 seconds", shower.go("Drizzle"))
          }),
          Drizzle: Effect.gen(function*() {
            yield* Mode.enter(falling.set(60))
            yield* Node.after("2 seconds", sky.go("Sunny"))
          })
        }))
      })
    }))
    return { mode: sky.now, falling: falling.get, pond: pond.get }
  })
}) {}

export const SkyGame = Node.simulation(Sky, { input: [Clouds], accepts: [Shower], players: 1 })
