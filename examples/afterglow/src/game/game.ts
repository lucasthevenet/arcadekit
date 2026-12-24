/**
 * The game around the race.
 *
 * It decides which race runs, whether it may move and which page lies over it. The race itself is a session, a world
 * of its own that is nothing but data. That is why the title can fly a demo behind it, a pause can hold the race and
 * a rewind can put it back to how it was a few seconds ago.
 */
import { Effect, Schema, Stream } from "effect"
import { Message, Scene, Session } from "arcadekit"
import { Menu } from "../controls.ts"
import { player, Race, RaceLogic } from "../race/race.ts"
import { Rewound, Sound, SoundLogic } from "../sound/sound.ts"
import { CourseId } from "../track/index.ts"
import { PauseLogic, ResultsLogic, TitleLogic } from "./pages.ts"
import { Best, keep, load, merge, noRecords, Records } from "./records.ts"

export const laps = 3

/** Rewinds in a race, ticks between two checkpoints, checkpoints kept, and ticks a rewound race holds still. */
export const rewind = { times: 3, every: 30, moments: 8, hold: 45 } as const

const Phase = Schema.Union([
  Schema.TaggedStruct("Title", {}),
  Schema.TaggedStruct("Racing", {
    paused: Schema.Boolean,
    /** Ticks until a rewound race moves again. */
    hold: Schema.Int,
    rewinds: Schema.Int,
    /** The whole race as it was at moments of the last seconds, oldest first. */
    past: Schema.Array(Schema.String)
  }),
  Schema.TaggedStruct("Results", {
    rank: Schema.Int,
    flown: Best,
    rewound: Schema.Boolean,
    /** Which of the two times are new records. */
    beaten: Schema.Struct({ race: Schema.Boolean, lap: Schema.Boolean })
  })
])

class Loaded extends Message.make("Loaded", { records: Records }) {}

const Model = Schema.Struct({
  course: CourseId,
  /** Which session is on. A new `id` ends the one before, and `resume` holds the moment to pick up from. */
  run: Schema.Struct({ id: Schema.Int, seed: Schema.Int, resume: Schema.NullOr(Schema.String) }),
  phase: Phase,
  records: Records,
  muted: Schema.Boolean
})
type Model = typeof Model.Type

export const Game = Scene.local({ name: "Game", model: Model, input: Menu, accepts: [Loaded] })

export const GameLogic = Game.logic({
  uses: [Scene.optional(Race), Sound],
  init: $ => ({
    course: "halcyon" as const,
    run: { id: 0, seed: seedFrom($.random), resume: null },
    phase: { _tag: "Title" as const },
    records: noRecords,
    muted: false
  }),

  children: ({ model: { course, muted, phase, records, run } }) => ({
    race: Session.local(RaceLogic, {
      key: run.id,
      seed: run.seed,
      frozen: isHeld(phase),
      props: { course, laps, demo: phase._tag === "Title" },
      ...(run.resume !== null && { resume: run.resume })
    }),
    sound: Scene.child(SoundLogic, { props: { muted, held: isHeld(phase), distant: phase._tag !== "Racing" } }),
    title: phase._tag === "Title" && Scene.child(TitleLogic, { props: { course, records } }),
    pause: phase._tag === "Racing" && phase.paused && Scene.child(PauseLogic),
    results: phase._tag === "Results" && Scene.child(ResultsLogic, {
      props: { course, rank: phase.rank, flown: phase.flown, rewound: phase.rewound, beaten: phase.beaten }
    })
  }),

  on: {
    Loaded: ($, { records }) => $.evolve({ records: merge($.model.records, records) }),
    Mute: $ => $.evolve({ muted: muted => !muted }),

    Next: $ => $.evolve(turnTo($.model, 1, $.random)),
    Previous: $ => $.evolve(turnTo($.model, -1, $.random)),
    Pick: ($, { course }) => $.model.phase._tag === "Title" ? $.evolve(open($.model, { course }, $.random)) : $,

    Go: $ => $.evolve($.model.phase._tag === "Racing" ? togglePause($.model) : race($.model, $.random)),
    Back: $ => $.evolve($.model.phase._tag === "Racing" ? togglePause($.model) : title($.model, $.random)),
    Restart: $ => isPaused($.model) ? $.evolve(race($.model, $.random)) : $,
    Quit: $ => isPaused($.model) ? $.evolve(title($.model, $.random)) : $,
    Rewind($) {
      const back = takeBack($.model)
      return back === undefined ? $ : $.evolve(back).send(Sound, new Rewound())
    },

    Race: {
      Finished($, { craft, rank, time }) {
        const { course, phase, records } = $.model
        if (craft !== player || phase._tag !== "Racing") return $
        const flown: Best = { race: time, lap: $.get(Race)?.board[player]?.best ?? null }
        // A rewound race sets no record.
        const rewound = phase.rewinds < rewind.times
        const next = rewound ? records : merge(records, { ...noRecords, [course]: flown })
        const beaten = {
          race: next[course].race !== records[course].race, lap: next[course].lap !== records[course].lap
        }
        const now = $.evolve({ records: next, phase: { _tag: "Results", rank, flown, rewound, beaten } })
        return rewound ? now : now.run(Effect.catch(keep(next), Effect.logWarning))
      }
    }
  },

  step($) {
    // A feed that already ran stays closed, so this reads the records once.
    const now = $.watch("records", Stream.fromEffect(Effect.match(load, {
      onSuccess: records => new Loaded({ records }), onFailure: () => new Loaded({ records: noRecords })
    })))
    const { phase } = $.model
    if (phase._tag !== "Racing" || phase.paused) return now
    if (phase.hold > 0) return now.evolve({ phase: { ...phase, hold: phase.hold - 1 } })
    const moving = ($.get(Race)?.board[player]?.speed ?? 0) > 0
    const moment = moving && $.tick % rewind.every === 0 ? $.checkpoint("race") : undefined
    if (moment === undefined) return now
    return now.evolve({ phase: { ...phase, past: [...phase.past, moment].slice(-rewind.moments) } })
  }
})

type Change = Partial<Model>

const seedFrom = (random: () => number) => Math.floor(random() * 2 ** 31)

/** Put another race on. */
const open = ({ run }: Model, change: Change, random: () => number): Change => ({
  run: { id: run.id + 1, seed: seedFrom(random), resume: null }, ...change
})
const title = (model: Model, random: () => number) =>
  model.phase._tag === "Title" ? {} : open(model, { phase: { _tag: "Title" } }, random)
const race = (model: Model, random: () => number) =>
  open(model, { phase: { _tag: "Racing", paused: false, hold: 0, rewinds: rewind.times, past: [] } }, random)

/** Leaf through the courses while the title is up. */
function turnTo(model: Model, by: 1 | -1, random: () => number): Change {
  if (model.phase._tag !== "Title") return {}
  const ids = CourseId.literals
  return open(model, { course: ids[(ids.indexOf(model.course) + by + ids.length) % ids.length]! }, random)
}

const isHeld = (phase: Model["phase"]) => phase._tag === "Racing" && (phase.paused || phase.hold > 0)
const isPaused = ({ phase }: Model) => phase._tag === "Racing" && phase.paused

const togglePause = ({ phase }: Model): Change =>
  phase._tag === "Racing" ? { phase: { ...phase, paused: !phase.paused } } : {}

/** The race as it was a few seconds ago, if there is a way back. */
function takeBack({ phase, run }: Model): Change | undefined {
  if (phase._tag !== "Racing" || phase.paused || phase.hold > 0 || phase.rewinds === 0) return undefined
  const [resume] = phase.past
  if (resume === undefined) return undefined
  return {
    run: { ...run, id: run.id + 1, resume },
    // The moment stays, so whoever rewinds again at once lands in the same place.
    phase: { ...phase, hold: rewind.hold, rewinds: phase.rewinds - 1, past: [resume] }
  }
}
