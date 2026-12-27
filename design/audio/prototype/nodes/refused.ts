/** What does not compile. TypeScript fails this file as soon as one of them does. */
import { Effect } from "effect"
import { Node, Session } from "arcadekit"
import { Clips, Music } from "./cases.ts"
import { Audio, Audio3D } from "./audio.ts"

class Loud extends Node.Service<Loud>()("Loud", {
  make: Effect.gen(function*() {
    yield* Audio.Sound.add("Music", { sound: Clips.calm, playing: true })
  })
}) {}
// @ts-expect-error A game cannot have a sound, because a server runs it too.
export const server = Effect.runPromise(Effect.scoped(Session.run(Node.simulation(Loud, { players: 1 }))))

export const refused = Effect.gen(function*() {
  // @ts-expect-error A bus is a value and not a name, so a typing error cannot make another bus.
  yield* Audio.Sound.add("Music", { sound: Clips.calm, bus: "musik" })
  // @ts-expect-error The same for a mix.
  yield* Audio.mix("music", { gain: 0.5 })
  // @ts-expect-error What goes round is on, so that somebody can turn it off. It is not played.
  yield* (yield* Audio.Sound.add("Siren", { sound: Clips.siren })).play({ loop: true })
  // @ts-expect-error A sound without a place has no distance.
  yield* Audio.Sound.add("Siren", { sound: Clips.siren, distance: 8 })
  // @ts-expect-error A sound in space has a place, which says its side.
  yield* Audio3D.Sound.add("Siren", { sound: Clips.siren, pan: 1 })
  // @ts-expect-error A place in space has three numbers.
  yield* (yield* Audio3D.Sound.add("Siren", { sound: Clips.siren })).play({ at: { x: 1, y: 2 } })
  // @ts-expect-error What is on is a yes or a no, and not an order.
  yield* Audio.Sound.add("Music", { sound: Clips.calm, bus: Music, playing: "start" })
})

// @ts-expect-error A bus sends to one that exists, so two of them cannot send in a circle.
export const Echo = Audio.bus("echo", { sends: [{ to: Hall, gain: 0.5 }] })
export const Hall = Audio.bus("hall", { sends: [{ to: Echo, gain: 0.5 }] })
