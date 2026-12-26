import { Effect } from "effect"
import { Message, Node } from "arcadekit"
import { Animation } from "arcadekit/animation"

const clips = {
  Idle: { frames: [0, 1], on: { Pet: "Purr" } },
  Purr: { frames: [2], next: "Idle", markers: [{ tick: 1, name: "Heart" }] }
} as const
const pet = Animation.define({ name: "Pet", initial: "Idle", clips })
class Petted extends Message.make("Petted", { how: pet.event }) {}
class Marker extends Message.make("Marker", { name: pet.marker }) {}
new Petted({ how: "Pet" })
new Marker({ name: "Heart" })
pet.send(pet.initial(), "Pet")
// @ts-expect-error clip names cannot be used as events
new Petted({ how: "Purr" })
// @ts-expect-error unknown marker
new Marker({ name: "Spark" })
// @ts-expect-error unknown clip
pet.play(pet.initial(), "Jump")
// @ts-expect-error transition must point at a declared clip
Animation.define({ name: "Pet", initial: "Idle", clips: { Idle: { frames: [0], on: { Pet: "Missing" } } } })

class Cat extends Node.Service<Cat>()("Cat", {
  make: Effect.gen(function*() {
    const body = yield* Animation.add("Body", pet)
    yield* body.play("Purr", { blend: 2 })
    yield* body.send("Pet")
    yield* Node.connect(body.marked, marker => Effect.succeed(marker satisfies "Heart"))
    yield* Node.connect(body.finished, clip => Effect.succeed(clip satisfies "Idle" | "Purr"))
    return { body }
  })
}) {}
Node.simulation(Cat)

export const mistakes = (body: Animation.Playback<"Pet", typeof clips>) => [
  // @ts-expect-error unknown clip
  body.play("Jump"),
  // @ts-expect-error an event is not a clip
  body.send("Purr"),
  // @ts-expect-error only the animation says what it passed
  body.marked.emit("Heart")
]

export const CatView = Effect.fnUntraced(function*({ body }: Node.Observed<typeof Cat>) {
  const { clip } = yield* body.state
  // @ts-expect-error a view does not tell the game what to play
  body.play
  return clip satisfies "Idle" | "Purr"
})
