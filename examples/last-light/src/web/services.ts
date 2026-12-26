import type { Renderer } from "arcadekit/browser"
import { Effect, Option, Schema, Stream } from "effect"
import { Records, type Services, type Trouble } from "../game/platform.ts"
import { mph } from "../game/run.ts"
import { courseIds, courses } from "../road/courses.ts"
import { Missing } from "../world/riders.ts"
import type { World } from "../world/world.ts"
import type { Sound } from "./sound.ts"

const key = "last-light:v1"
const Saved = Schema.fromJsonString(Schema.Struct({ road: Schema.Literals(courseIds), records: Records }))
const encode = Schema.encodeSync(Saved)

/** What was saved the last time. Nothing is, in a private window or after the rules of the game changed. */
function saved() {
  try {
    return Option.getOrNull(Schema.decodeUnknownOption(Saved)(localStorage.getItem(key)))
  } catch {
    return null
  }
}

/** What to tell somebody who gets no picture. Browsers hide WebGPU from a page whose address is not secure. */
function trouble({ cause }: Renderer.Unavailable): Trouble {
  if (cause instanceof Missing) return "connection"
  return navigator.gpu ? "device" : isSecureContext ? "browser" : "address"
}

export function services(world: World, sound: Sound): Services {
  const { road, records } = saved() ?? { road: courseIds[0], records: {} }
  return {
    road,
    records,
    save: (road, records) =>
      Effect.sync(() => {
        try {
          localStorage.setItem(key, encode({ road, records }))
        } catch {
          // The times still count until the page closes.
        }
      }),
    load: road => {
      const progress = Stream.tick("100 millis").pipe(Stream.map(world.progress))
      const end = Stream.fromEffectDrain(world.load(courses[road]).pipe(Effect.tapError(Effect.logError)))
      return Stream.merge(progress, end, { haltStrategy: "right" }).pipe(Stream.mapError(trouble))
    },
    away: Stream.fromEventListener(document, "visibilitychange").pipe(
      Stream.filter(() => document.hidden),
      Stream.map(() => undefined)
    ),
    body: Stream.tick("100 millis").pipe(
      Stream.map(() => world.fallen().player),
      Stream.filter(body => body !== null),
      Stream.map(({ speed: [x, , z] }) => mph(Math.hypot(x, z)))
    ),
    mute: sound.mute,
    rest: sound.pause,
    play: sound.play
  }
}
