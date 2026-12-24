import { Option, Schema } from "effect"
import { defaults, Settings } from "../game/game.ts"
import type { Bus } from "./sound.ts"

const steps = 10
/** A step of a slider to a gain. Ears judge ratios, so a straight line would do nothing until its last steps. */
export const volume = (step: number) => (Math.max(0, Math.min(steps, step)) / steps) ** 1.5
/** The level of each bus. Blows leave room for each other below full scale, because nothing limits the sum. */
export function levels({ music, sounds }: Settings): Readonly<Record<Bus | "music", number>> {
  const loud = volume(sounds)
  return {
    music: 0.7 * volume(music),
    strikes: 0.6 * loud,
    foley: 0.62 * loud,
    calls: 0.6 * loud,
    ambience: 0.72 * loud
  }
}

const Slider = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: steps }))
const Wins = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))
const fields = { ...Settings.fields, music: Slider, sounds: Slider }
const Kept = Schema.Struct({ settings: Schema.Record(Schema.String, Schema.Unknown), wins: Schema.Unknown })
const kept = Schema.decodeUnknownOption(Schema.fromJsonString(Kept))
export interface Profile {
  readonly settings: Settings
  readonly wins: number
}
export const write = (profile: Profile) => JSON.stringify(profile)
/** Read what `write` wrote. A value that is missing or makes no sense falls back alone and costs no other. */
export function read(text: string | null): Profile {
  const found = Option.getOrUndefined(kept(text))
  const settings = Object.fromEntries(
    Object.entries(fields).map(([name, schema]) => {
      const value = Schema.decodeUnknownOption(schema as Schema.Schema<unknown> & { DecodingServices: never })(
        found?.settings[name]
      )
      return [name, Option.getOrElse(value, () => defaults[name as keyof Settings])]
    })
  ) as unknown as Settings
  return { settings, wins: Option.getOrElse(Schema.decodeUnknownOption(Wins)(found?.wins), () => 0) }
}
