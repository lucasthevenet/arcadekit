import { Message, Event } from "arcadekit"
import { Animation } from "arcadekit/animation"

const pet = Animation.define({
  name: "Pet", initial: "Idle",
  clips: {
    Idle: { frames: [0, 1], on: { Pet: "Purr" } },
    Purr: { frames: [2], next: "Idle", markers: [{ tick: 1, name: "Heart" }] }
  }
})
class Signal extends Message.make("Signal", { input: { key: pet.signal } }) {}
class Marker extends Event.make("Marker", { name: pet.marker }) {}
new Signal({ key: "Pet" })
new Marker({ name: "Heart" })
pet.send(pet.initial(), "Pet")
// @ts-expect-error clip names cannot be used as signals
new Signal({ key: "Purr" })
// @ts-expect-error unknown marker
new Marker({ name: "Spark" })
// @ts-expect-error unknown clip
pet.play(pet.initial(), "Jump")
// @ts-expect-error transition must point at a declared clip
Animation.define({ name: "Pet", initial: "Idle", clips: { Idle: { frames: [0], on: { Pet: "Missing" } } } })
