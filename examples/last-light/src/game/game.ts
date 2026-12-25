import { Input, Message, Scene, Session } from "arcadekit"
import { Effect, Schema, type Stream } from "effect"
import { force } from "../ride/contact.ts"
import { Ride, type Cause, type Crashed, type RideState } from "../ride/contract.ts"
import { planOf } from "../ride/plans.ts"
import { RideLogic } from "../ride/ride.ts"
import { bonus, early } from "../ride/score.ts"
import { courses, type CourseId } from "../road/courses.ts"
import { goal } from "./rival.ts"

export const roads = Object.keys(courses) as readonly CourseId[]
const Road = Schema.Literals(roads)

export const Menu = Input.actions("Menu", {
  Go: Input.button([Input.key("Enter"), Input.key("Space"), Input.pad("South")]),
  Again: Input.button([Input.key("KeyR"), Input.pad("North")]),
  Onward: Input.button([Input.key("KeyN"), Input.pad("East")]),
  Pause: Input.button([Input.key("Escape"), Input.key("KeyP"), Input.pad("Start")]),
  Leave: Input.button([Input.pad("Select")]),
  Previous: Input.button([Input.key("ArrowLeft"), Input.key("KeyA"), Input.pad("Left")]),
  Next: Input.button([Input.key("ArrowRight"), Input.key("KeyD"), Input.pad("Right")]),
  Choose: Input.choice({ road: Road }),
  Sound: Input.button([Input.key("KeyM")]),
  Fullscreen: Input.button()
})

/** What stays on this machine for one road: the best time, the most points, and the number of the ride to come. */
export const Records = Schema.Record(
  Schema.String,
  Schema.Struct({ time: Schema.Finite, points: Schema.Int, number: Schema.Int })
)
export type Records = typeof Records.Type

const Kind = Schema.Literals([
  "close", "between", "overtook", "rocks", "works",
  "bend", "tuck", "slide",
  "wide", "cut", "edge", "car", "rock", "rider"
])
export type Kind = typeof Kind.Type

const state = Schema.Struct({
  screen: Schema.Literals(["loading", "start", "ride", "pause", "end", "failed"]),
  road: Road,
  /** How much of the road is ready, 0 to 1. */
  share: Schema.Finite,
  muted: Schema.Boolean,
  records: Records,
  /** The ride in the picture. What it was opened with holds until the next one, whatever the records do. */
  ride: Schema.NullOr(
    Schema.Struct({
      id: Schema.Int,
      number: Schema.Int,
      goal: Schema.Finite,
      demo: Schema.Boolean,
      beginner: Schema.Boolean
    })
  ),
  /** Ticks until the next ride opens, or 0 while none is on its way. The last few of them fade to white. */
  next: Schema.Int,
  /** One line over the ride, and the ticks it still has. */
  notice: Schema.NullOr(Schema.Struct({ id: Schema.Int, kind: Kind, points: Schema.Int, left: Schema.Int })),
  /** Numbers nobody could read if they changed with every tick. `gap` is how many seconds the rival is ahead. */
  dial: Schema.Struct({ mph: Schema.Int, points: Schema.Int, gap: Schema.Finite }),
  /** How the last ride ended, and the ticks since then. */
  result: Schema.NullOr(
    Schema.Struct({
      time: Schema.Finite,
      points: Schema.Int,
      /** Where the points came from: sliding, passes and cleared roads, the clock, and the rival. */
      parts: Schema.Struct({ slides: Schema.Int, passes: Schema.Int, clock: Schema.Int, rival: Schema.Int }),
      won: Schema.Boolean,
      margin: Schema.Finite,
      topSpeed: Schema.Finite,
      closest: Schema.NullOr(Schema.Finite),
      record: Schema.Boolean,
      age: Schema.Int
    })
  )
})
export type GameState = typeof state.Type

export class Loading extends Message.make("Loading", { share: Schema.Finite }) {}
export class Ready extends Message.make("Ready") {}
export class Failed extends Message.make("Failed") {}
/** The page went out of sight. */
export class Away extends Message.make("Away") {}

export const Game = Scene.local({
  name: "LastLight",
  model: state,
  input: Menu,
  accepts: [Loading, Ready, Failed, Away],
  shares: ({ model }) => model
})

export type Cue =
  | "move" | "choose" | "back"
  | "start" | "warning" | "bump" | "crash" | "finish" | "lost"
  | "pass" | "horn" | "points" | "overtake"

export interface Services {
  readonly road: CourseId
  readonly records: Records
  readonly save: (road: CourseId, records: Records) => Effect.Effect<void>
  /** Make a road ready for the picture, and tell how far it is. */
  readonly load: (road: CourseId) => Stream.Stream<Loading | Ready | Failed>
  readonly away: Stream.Stream<Away>
  readonly mute: (muted: boolean) => Effect.Effect<void>
  readonly rest: (resting: boolean) => Effect.Effect<void>
  readonly play: (
    cue: Cue,
    options?: { readonly side?: number; readonly force?: number; readonly chain?: number }
  ) => Effect.Effect<void>
}

/** Ticks it takes to fade to white, and ticks a fall and a finished demo stay in the picture before that. */
export const fade = 10
const watched = { fall: 160, demo: 240 }
/** A press this soon after a fall or the line was still meant for the ride. */
const reflex = 24
/** These lines matter more than points, so no other line takes their place. */
const firm: ReadonlySet<Kind> = new Set(["bend", "tuck", "slide", "wide", "cut", "edge", "car", "rock", "rider"])
const still = { mph: 0, points: 0, gap: 0 }

function read(ride: RideState) {
  const metres = ride.rival.s - ride.player.s
  const behind = metres > 0 ? ride.player : ride.rival
  return {
    mph: Math.round(ride.player.v * 2.237),
    points: Math.round(ride.slides) + ride.points,
    gap: metres / Math.max(8, behind.v)
  }
}

/** The progress of one road. A feed keeps its key after its end, so stop it, or the road could not load again. */
const feed = (road: CourseId) => "road:" + road

/** Fade to white, then open the next ride of this screen. */
const turn = (model: GameState, screen: "start" | "ride"): GameState => ({ ...model, screen, next: fade })

/** A ride that was finished gives way to the next one, with other traffic. */
function onward(model: GameState): GameState {
  const best = model.records[model.road]
  const records = best ? { ...model.records, [model.road]: { ...best, number: best.number + 1 } } : model.records
  return turn({ ...model, records }, "ride")
}

/** Put the next ride in the picture. */
function open(model: GameState): GameState {
  const best = model.records[model.road]
  const demo = model.screen === "start"
  return {
    ...model,
    next: 0,
    notice: null,
    result: null,
    dial: still,
    ride: {
      id: (model.ride?.id ?? 0) + 1,
      number: demo ? (model.ride?.number ?? 0) + 1 : (best?.number ?? 1),
      goal: goal(model.road, best?.time ?? null),
      demo,
      beginner: best === undefined
    }
  }
}

function say(model: GameState, id: number, kind: Kind, points = 0): GameState {
  if (model.ride?.demo || (model.notice && firm.has(model.notice.kind) && !firm.has(kind))) return model
  return { ...model, notice: { id, kind, points, left: firm.has(kind) ? 120 : 80 } }
}

/** What to call a fall. The rules know why the wheels let go, and the player should hear it. */
function fall(cause: Cause, advice: Crashed["advice"]): Kind {
  if (cause !== "edge") return cause
  return advice === "fast" ? "wide" : advice === "cut" ? "cut" : "edge"
}

// Local effects see confirmed commits. The picture, the sound and the saved times stay outside the rules of the ride.
export function gameLogic(services: Services) {
  /** A ride that only shows itself says nothing. */
  const cue = ({ ride }: GameState, ...sound: Parameters<Services["play"]>) =>
    ride?.demo ? Effect.void : services.play(...sound)

  return Game.logic({
    uses: [Scene.optional(Ride)],
    init: () => ({
      screen: "loading",
      road: services.road,
      share: 0,
      muted: false,
      records: services.records,
      ride: null,
      next: 0,
      notice: null,
      dial: still,
      result: null
    }),
    children: ({ model: { ride, road, screen } }) => ({
      ride:
        ride !== null &&
        Session.local(RideLogic, {
          key: String(ride.id),
          props: { course: road, number: ride.number, goal: ride.goal, demo: ride.demo, beginner: ride.beginner },
          frozen: screen === "pause"
        })
    }),
    on: {
      Loading: ($, { share }) => $.evolve({ share }),
      Ready: $ =>
        $.set(turn({ ...$.model, share: 1 }, "start"))
          .unwatch(feed($.model.road))
          .watch("away", services.away),
      Failed: $ => $.evolve({ screen: "failed" }).unwatch(feed($.model.road)),
      Go: $ => {
        const { screen, next, result } = $.model
        switch (screen) {
          case "loading":
          case "failed":
            return $
          case "start":
            return $.set(turn($.model, "ride")).run(services.play("choose"))
          case "ride":
            return next > fade && next < fade + watched.fall - reflex ? $.set(turn($.model, "ride")) : $
          case "pause":
            return $.evolve({ screen: "ride" }).run(services.rest(false))
          case "end": {
            if (!result || result.age < reflex) return $
            const model = result.won ? onward($.model) : turn($.model, "ride")
            return $.set(model).run(services.save(model.road, model.records)).run(services.play("choose"))
          }
          default:
            return screen satisfies never
        }
      },
      Again: $ => {
        const { screen } = $.model
        if (screen === "pause") return $.set(turn($.model, "ride")).run(services.rest(false))
        return screen === "ride" || screen === "end" ? $.set(turn($.model, "ride")) : $
      },
      Onward: $ => {
        if ($.model.screen !== "end") return $
        const model = onward($.model)
        return $.set(model).run(services.save(model.road, model.records)).run(services.play("choose"))
      },
      Pause: $ => {
        const { screen, next } = $.model
        if (screen === "pause") return $.evolve({ screen: "ride" }).run(services.rest(false))
        if (screen === "end") return $.set(turn($.model, "start")).run(services.play("back"))
        // The white between two rides is too short to stop in.
        const open = screen === "ride" && (next === 0 || next > fade)
        return open ? $.evolve({ screen: "pause" }).run(services.rest(true)).run(services.play("back")) : $
      },
      Away: $ => ($.model.screen === "ride" ? $.evolve({ screen: "pause" }).run(services.rest(true)) : $),
      Leave: $ => {
        const { screen } = $.model
        if (screen !== "ride" && screen !== "pause" && screen !== "end") return $
        const left = $.set(turn($.model, "start")).run(services.play("back"))
        return screen === "pause" ? left.run(services.rest(false)) : left
      },
      Previous: $ => {
        const road = roads[roads.indexOf($.model.road) - 1]
        return road ? $.press(Menu.Choose({ road })) : $
      },
      Next: $ => {
        const road = roads[roads.indexOf($.model.road) + 1]
        return road ? $.press(Menu.Choose({ road })) : $
      },
      Choose: ($, { road }) => {
        if ($.model.screen !== "start" || road === $.model.road) return $
        return $.evolve({ screen: "loading", road, share: 0, ride: null, next: 0 })
          .run(services.save(road, $.model.records))
          .run(services.play("move"))
      },
      Sound: $ => $.evolve({ muted: !$.model.muted }).run(services.mute(!$.model.muted)),
      Fullscreen: $ => $,
      Ride: {
        Passed: ($, { points, side, between }) => {
          const worth = Math.min(1, points / 400)
          const heard = $.set(say($.model, $.tick, between ? "between" : "close", points))
            .run(cue($.model, "pass", { side, force: worth }))
            .run(cue($.model, "points", { chain: $.get(Ride)?.chain ?? 1 }))
          return worth > 0.6 ? heard.run(cue($.model, "horn", { side })) : heard
        },
        Overtook: ($, { points }) => $.set(say($.model, $.tick, "overtook", points)).run(cue($.model, "overtake")),
        Cleared: ($, { points, what }) =>
          $.set(say($.model, $.tick, what, points)).run(cue($.model, "points", { chain: $.get(Ride)?.chain ?? 1 })),
        Warned: $ => $.set(say($.model, $.tick, "bend")).run(cue($.model, "warning")),
        Advised: ($, { what }) => $.set(say($.model, $.tick, what)),
        Bumped: ($, { force: hard }) => $.run(cue($.model, "bump", { force: Math.min(1, hard / force.fall) })),
        Crashed: ($, { cause, advice }) =>
          // A new ride may be on its way already.
          $.set({ ...say($.model, $.tick, fall(cause, advice)), next: $.model.next || fade + watched.fall }).run(
            cue($.model, "crash")
          ),
        Finished: ($, { time, points, won, margin, topSpeed, closest }) => {
          const { model } = $
          if (model.next > 0) return $
          if (model.screen !== "ride") return $.evolve({ next: watched.demo })
          const best = model.records[model.road]
          const record = best === undefined || time < best.time
          const records = {
            ...model.records,
            [model.road]: {
              time: record ? time : best.time,
              points: Math.max(points, best?.points ?? 0),
              number: best?.number ?? 1
            }
          }
          const ride = $.get(Ride)
          const slides = Math.round(ride?.slides ?? 0)
          const clock = early(planOf(courses[model.road]).par, time)
          const rival = (ride?.overtook ? bonus.overtaking : 0) + (won ? bonus.winning : 0)
          const parts = { slides, passes: points - slides - clock - rival, clock, rival }
          return $.evolve({
            screen: "end",
            records,
            notice: null,
            result: { time, points, parts, won, margin, topSpeed, closest, record, age: 0 }
          })
            .run(services.save(model.road, records))
            .run(services.play(won ? "finish" : "lost"))
        }
      }
    },
    step: $ => {
      const { screen, road, next } = $.model
      if (screen === "loading") return $.watch(feed(road), services.load(road))
      if (screen === "pause" || screen === "failed") return $
      if (next === 1) return screen === "ride" ? $.set(open($.model)).run(services.play("start")) : $.set(open($.model))
      const ride = $.get(Ride)
      return $.evolve({
        next: Math.max(0, next - 1),
        notice: notice => (notice && notice.left > 1 ? { ...notice, left: notice.left - 1 } : null),
        result: result => result && { ...result, age: result.age + 1 },
        ...(ride && ride.ticks % 6 === 0 && { dial: read(ride) })
      })
    }
  })
}
