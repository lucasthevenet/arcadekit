/** Turns a race into sound. It hears what the race announces and reads what the race shares, and tells it nothing. */
import { Effect, Schema } from "effect"
import { Message, Scene } from "arcadekit"
import { Audio } from "arcadekit/audio"
import { Scalar } from "arcadekit/math"
import type { Standing } from "../race/board.ts"
import { handling } from "../race/handling.ts"
import { player, Race } from "../race/race.ts"
import { gap, trackOf } from "../track/index.ts"
import type { CourseId } from "../track/index.ts"
import { Engine, type Hum } from "./engine.ts"
import * as Score from "./score.ts"

/** The race went back a few seconds. The game announces it, because a resumed race cannot tell. */
export class Rewound extends Message.make("Rewound", {}) {}

export const Sound = Scene.local({
  name: "Sound",
  accepts: [Rewound],
  props: Schema.Struct({
    muted: Schema.Boolean,
    /** The race stands still. */
    held: Schema.Boolean,
    /** The race is only the picture behind a page. */
    distant: Schema.Boolean
  })
})

const cue = (clip: Audio.Clip, gain = 1, priority = 5) => Audio.cue(clip, { bus: "effects", gain, priority })

export const SoundLogic = Sound.logic({
  uses: [Scene.optional(Race)],
  on: {
    Rewound: $ => $.run(cue(Score.rewound, 0.9, 9)),
    Race: {
      Counted: ($, { left }) => $.props.distant ? $ : $.run(cue(left > 0 ? Score.ready : Score.go)),
      Kicked: ($, { craft }) => heard($, craft) ? $.run(cue(Score.boost, 0.8)) : $,
      Struck: ($, { craft, force }) => heard($, craft) ? $.run(cue(Score.clang, Scalar.clamp(force / 30, 0.15, 0.9))) : $,
      Bumped: ($, { craft, other, force }) =>
        heard($, craft) || heard($, other) ? $.run(cue(Score.thud, Scalar.clamp(force / 25, 0.3, 1))) : $,
      Flamedout: ($, { craft }) => heard($, craft) ? $.run(cue(Score.flameout)) : $,
      Lapped: ($, { craft, best, lap }) => heard($, craft) && lap < ($.get(Race)?.laps ?? 0) ? $.run(cue(best && lap > 1 ? Score.record : Score.lap, 0.8)) : $,
      Finished: ($, { craft }) => heard($, craft) ? $.run(cue(Score.flag, 1, 9)) : $
    }
  },
  step($) {
    if ($.tick % 6 !== 0) return $
    const { distant, held, muted } = $.props
    const race = $.get(Race)
    const levels = { master: muted ? 0 : 1, music: held ? 0.25 : distant ? 0.75 : 0.55, engine: held ? 0 : distant ? 0.3 : 1 }
    return $.run(Audio.snapshot(levels, 150)).run(
      race === undefined ? Effect.void : Engine.use(engine => engine.hum(humOf(race.course, race.board)))
    )
  }
})

const heard = ({ props }: { readonly props: { readonly distant: boolean } }, craft: number) => craft === player && !props.distant

function humOf(course: CourseId, board: readonly Standing[]): Hum {
  const track = trackOf(course)
  const mine = board[player]!
  const nearest = board
    .filter((_, craft) => craft !== player)
    .map(other => ({ lead: Math.abs(gap(track, mine.distance, other.distance)), aside: other.offset - mine.offset }))
    .reduce((a, b) => a.lead < b.lead ? a : b)
  return {
    volume: 0.35 + 0.65 * Math.min(1, mine.speed / handling.cruise),
    speed: mine.speed / handling.cruise,
    burn: mine.heat,
    near: Math.max(0, 1 - nearest.lead / 45),
    pan: Scalar.clamp(nearest.aside / 12, -1, 1)
  }
}
