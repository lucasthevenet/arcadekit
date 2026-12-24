/**
 * The pages that lie over the race. Each is a scene, so that it is mounted while the game shows it, gets what it shows
 * as props and has a view of its own. None has rules, which is why the logic is empty: the buttons press the actions of
 * `Menu`, and the game decides what they do.
 */
import { Schema } from "effect"
import { Scene } from "arcadekit"
import { CourseId } from "../track/index.ts"
import { Best, Records } from "./records.ts"

export const Title = Scene.local({ name: "Title", props: Schema.Struct({ course: CourseId, records: Records }) })
export const TitleLogic = Title.logic({})

export const Pause = Scene.local({ name: "Pause" })
export const PauseLogic = Pause.logic({})

export const Results = Scene.local({
  name: "Results",
  props: Schema.Struct({
    course: CourseId,
    rank: Schema.Int,
    flown: Best,
    /** Whether the race was taken back on the way. Then it sets no record. */
    rewound: Schema.Boolean,
    beaten: Schema.Struct({ race: Schema.Boolean, lap: Schema.Boolean })
  })
})
export const ResultsLogic = Results.logic({})
