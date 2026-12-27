// What must not compile.
import { Effect } from "effect"
import { Node, Session } from "arcadekit"
import { Asset } from "arcadekit/assets"
import { Browser } from "arcadekit/browser"
import { Story } from "arcadekit/testing"
import * as Audio from "../Audio.ts"

const clip = Asset.sound("/bang.ogg")
const Music = Audio.bus("Music")

class Loud extends Node.Service<Loud>()("Loud", {
  make: Effect.gen(function*() {
    const bang = yield* Audio.Player.add("Bang", { stream: clip })
    yield* Node.every("1 second", bang.play())
  })
}) {}
// @ts-expect-error A game makes no sound. Its page does.
export const game = Session.run(Node.simulation(Loud))

const page = Story.run(Browser.node(Loud, h => h.main()))
export const heard = Effect.runPromise(Effect.scoped(page).pipe(Effect.provide(Audio.silent())))
// @ts-expect-error A page with sounds needs a device.
export const deaf = Effect.runPromise(Effect.scoped(page))

// @ts-expect-error A player needs something to play.
export const empty = Audio.Player.add("Empty", {})
// @ts-expect-error A bus is a value that `Audio.bus` gives, so its name cannot be misspelt.
export const named = Audio.Player.add("Named", { stream: clip, bus: "Music" })
// @ts-expect-error An address is no stream. `Audio.media` and `Asset.sound` say how it is loaded.
export const address = Audio.Player.add("Address", { stream: "/music.ogg" })
// @ts-expect-error A sound that is somewhere is not panned by hand.
export const panned = Audio.Player3D.add("Panned", { stream: clip, pan: 1 })
// @ts-expect-error A sound that is nowhere has no distance.
export const distant = Audio.Player.add("Distant", { stream: clip, far: 100 })
// @ts-expect-error Media has no exact start, so it cannot be in step with a clip.
export const loose = Audio.layers([{ clip }, { clip: Audio.media("/long.ogg") }])
// @ts-expect-error A random choice is made for each play, so there is nothing to start over.
export const again = Audio.loop(Audio.random([clip]))
// @ts-expect-error Everything goes to the master already.
export const circle = Audio.Mix.add("Circle", { bus: Music, sends: [{ to: Audio.master, gain: 1 }] })
