import { Input, Message, Scene, Session } from "arcadekit"
import { Effect, Schema, type Stream } from "effect"
import { force } from "../ride/contact.ts"
import { Ride, type Cause, type Crashed, type Face, type RideState } from "../ride/contract.ts"
import { Skater } from "../ride/controls.ts"
import { planOf } from "../ride/plans.ts"
import { RideLogic } from "../ride/ride.ts"
import { bonus, early } from "../ride/score.ts"
import { courseIds, courses, type CourseId } from "../road/courses.ts"
import { goal } from "./rival.ts"

const Road = Schema.Literals(courseIds)

export const Menu = Input.actions("Menu", {
  Go: Input.button([Input.key("Enter"), Input.key("Space"), Input.pad("South")]),
  Again: Input.button([Input.key("KeyR"), Input.pad("North")]),
  Onward: Input.button([Input.key("KeyN"), Input.pad("East")]),
  Pause: Input.button([Input.key("Escape"), Input.key("KeyP"), Input.pad("Start")]),
  Leave: Input.button([Input.pad("Select")]),
  Previous: Input.button([Input.key("ArrowLeft"), Input.key("KeyA"), Input.pad("Left")]),
  Next: Input.button([Input.key("ArrowRight"), Input.key("KeyD"), Input.pad("Right")]),
  Browse: Input.axis([Input.padAxis("LeftX", { deadZone: 0.5 })]),
  Choose: Input.choice({ road: Road }),
  Touch: Input.button([Input.press({ device: "touch" })]),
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
  "wide", "cut", "edge", "front", "back", "side", "rock", "rider"
])
export type Kind = typeof Kind.Type

/**
 * Why there is no picture: the browser has no WebGPU, it hides it from this address, it could not start the graphics
 * card, or a file of the game did not arrive.
 */
const Trouble = Schema.Literals(["browser", "address", "device", "connection"])
export type Trouble = typeof Trouble.Type
/** Another try helps only where the browser has WebGPU to offer. */
export const hopeless = (trouble: Trouble | null) => trouble === "browser" || trouble === "address"

const state = Schema.Struct({
  screen: Schema.Literals(["start", "ride", "pause", "end"]),
  /** The road that is picked, and the one that can be ridden now. They differ while a road is on its way. */
  road: Road,
  ready: Schema.NullOr(Road),
  /** How much of the picked road is ready, 0 to 1. */
  share: Schema.Finite,
  /** Ticks until the picked road is asked for. */
  wait: Schema.Int,
  /** Start was pressed before the road was ready, so the ride begins as soon as it is. */
  eager: Schema.Boolean,
  trouble: Schema.NullOr(Trouble),
  muted: Schema.Boolean,
  /** The last ride was steered by thumbs, or a finger has touched the menus since. */
  glass: Schema.Boolean,
  /** The side the stick of a gamepad leans to. */
  lean: Schema.Int,
  records: Records,
  /** The ride in the picture. What it was opened with holds until the next one, whatever the records do. */
  ride: Schema.NullOr(
    Schema.Struct({
      id: Schema.Int,
      road: Road,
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
export class Failed extends Message.make("Failed", { trouble: Trouble }) {}
/** The page went out of sight. */
export class Away extends Message.make("Away") {}
/** How fast a player who fell slides in the picture. The rules only know where he will lie. */
export class Slid extends Message.make("Slid", { mph: Schema.Int }) {}

export const Game = Scene.local({
  name: "LastLight",
  model: state,
  input: Menu,
  accepts: [Loading, Ready, Failed, Away, Slid],
  shares: ({ model }) => model
})

/** A sound with a moment of its own. What goes on during a ride, a fall too, is heard from the state of the ride. */
export type Cue =
  | "move" | "choose" | "back"
  | "start" | "warning" | "bump" | "dent" | "finish" | "lost"
  | "pass" | "horn" | "points" | "overtake"

/** Each cue uses what makes sense for it. */
export interface CueOptions {
  /** Where it happened: -1 left, 0 middle, 1 right. */
  readonly side?: number
  /** How hard it was, 0 to 1. */
  readonly force?: number
  /** The place in a row of points, from 1. Every step sounds higher. */
  readonly chain?: number
}

export interface Services {
  readonly road: CourseId
  readonly records: Records
  readonly save: (road: CourseId, records: Records) => Effect.Effect<void>
  /** Make a road ready for the picture, and tell how far it is. */
  readonly load: (road: CourseId) => Stream.Stream<Loading | Ready | Failed>
  readonly away: Stream.Stream<Away>
  /** Tells again and again how fast the player who fell slides. */
  readonly body: Stream.Stream<Slid>
  readonly mute: (muted: boolean) => Effect.Effect<void>
  readonly rest: (resting: boolean) => Effect.Effect<void>
  readonly play: (cue: Cue, options?: CueOptions) => Effect.Effect<void>
}

/** Ticks it takes to fade to white. */
export const fade = 10
/** Somebody who leafs through the roads should not set off a load with every step, so a road is asked for this late. */
export const patience = 20
/** Ticks a fall and a finished demo stay in the picture before it fades. */
const shown = { fall: 160, demo: 240 }
/** A press this soon after a fall or the line was still meant for the ride. */
const reflex = 24
/** These lines matter more than points, so no other line takes their place. */
const firm: ReadonlySet<Kind> = new Set([
  "bend", "tuck", "slide", "wide", "cut", "edge", "front", "back", "side", "rock", "rider"
])
const still = { mph: 0, points: 0, gap: 0 }

export const mph = (v: number) => Math.round(v * 2.237)

function read(ride: RideState, dial: GameState["dial"]) {
  const metres = ride.rival.s - ride.player.s
  const behind = metres > 0 ? ride.player : ride.rival
  return {
    mph: ride.player.fallen ? dial.mph : mph(ride.player.v),
    points: Math.round(ride.slides) + ride.points,
    gap: metres / Math.max(8, behind.v)
  }
}

/** The progress of one road. A feed keeps its key after its end, so stop it, or the road could not load again. */
const feed = (road: CourseId) => "road:" + road

/** The road `step` places further in the list, which starts again after its end. */
const beside = (road: CourseId, step: number) =>
  courseIds[(courseIds.indexOf(road) + step + courseIds.length) % courseIds.length]!

/** Fade to white, then open the next ride of this screen. */
const turn = (model: GameState, screen: "start" | "ride"): GameState => ({ ...model, screen, next: fade })

/** A ride that was finished gives way to the next one, with other traffic. */
function onward(model: GameState): GameState {
  const best = model.records[model.road]
  const records = best ? { ...model.records, [model.road]: { ...best, number: best.number + 1 } } : model.records
  return turn({ ...model, records }, "ride")
}

/** Put the next ride in the picture. */
function open(model: GameState, road: CourseId): GameState {
  const best = model.records[road]
  const demo = model.screen === "start"
  return {
    ...model,
    next: 0,
    notice: null,
    result: null,
    dial: still,
    ride: {
      id: (model.ride?.id ?? 0) + 1,
      road,
      number: demo ? (model.ride?.number ?? 0) + 1 : (best?.number ?? 1),
      goal: goal(road, best?.time ?? null),
      demo,
      beginner: best === undefined
    }
  }
}

function say(model: GameState, id: number, kind: Kind, points = 0): GameState {
  if (model.ride?.demo || (model.notice && firm.has(model.notice.kind) && !firm.has(kind))) return model
  return { ...model, notice: { id, kind, points, left: firm.has(kind) ? 120 : 80 } }
}

/** What threw a rider: a part of a car, or something else. */
export type Reason = Face | Exclude<Cause, "car">
export const reasonOf = ({ cause, met }: { readonly cause: Cause; readonly met?: { readonly face: Face } }): Reason =>
  cause === "car" ? (met?.face ?? "front") : cause

/** What to call a fall. At the edge of the road the rules also know why the wheels got there. */
function fall(crash: Crashed): Kind {
  const reason = reasonOf(crash)
  if (reason !== "edge") return reason
  return crash.advice === "fast" ? "wide" : crash.advice === "cut" ? "cut" : "edge"
}

// Local effects see confirmed commits. The picture, the sound and the saved times stay outside the rules of the ride.
export function gameLogic(services: Services) {
  /** A ride that only shows itself says nothing. */
  const cue = ({ ride }: GameState, ...sound: Parameters<Services["play"]>) =>
    ride?.demo ? Effect.void : services.play(...sound)

  return Game.logic({
    uses: [Scene.optional(Ride)],
    init: () => ({
      screen: "start",
      road: services.road,
      ready: null,
      share: 0,
      wait: 0,
      eager: false,
      trouble: null,
      muted: false,
      glass: false,
      lean: 0,
      records: services.records,
      ride: null,
      next: 0,
      notice: null,
      dial: still,
      result: null
    }),
    children: ({ model: { ride, screen } }) => ({
      ride:
        ride !== null &&
        Session.local(RideLogic, {
          key: String(ride.id),
          props: { course: ride.road, number: ride.number, goal: ride.goal, demo: ride.demo, beginner: ride.beginner },
          frozen: screen === "pause"
        })
    }),
    on: {
      Loading: ($, { share }) => $.evolve({ share }),
      Ready: $ => {
        const { model } = $
        return $.set(turn({ ...model, ready: model.road, share: 1, eager: false }, model.eager ? "ride" : "start"))
          .unwatch(feed(model.road))
          .watch("away", services.away)
      },
      Failed: ($, { trouble }) => $.evolve({ trouble, eager: false }).unwatch(feed($.model.road)),
      Go: $ => {
        const { screen, road, ready, trouble, next, result } = $.model
        switch (screen) {
          case "start":
            if (hopeless(trouble)) return $
            if (road !== ready) return $.evolve({ eager: true, trouble: null }).run(services.play("choose"))
            return $.set(turn($.model, "ride")).run(services.play("choose"))
          case "ride":
            return next > fade && next < fade + shown.fall - reflex ? $.set(turn($.model, "ride")) : $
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
        const stops = screen === "ride" && (next === 0 || next > fade)
        return stops ? $.evolve({ screen: "pause" }).run(services.rest(true)).run(services.play("back")) : $
      },
      Slid: ($, { mph }) => $.evolve({ dial: dial => ({ ...dial, mph }) }),
      Away: $ => ($.model.screen === "ride" ? $.evolve({ screen: "pause" }).run(services.rest(true)) : $),
      Leave: $ => {
        const { screen } = $.model
        if (screen === "start") return $
        const left = $.set(turn($.model, "start")).run(services.play("back"))
        return screen === "pause" ? left.run(services.rest(false)) : left
      },
      Previous: $ => $.press(Menu.Choose({ road: beside($.model.road, -1) })),
      Next: $ => $.press(Menu.Choose({ road: beside($.model.road, 1) })),
      Choose: ($, { road }) => {
        const { model } = $
        if (model.screen !== "start" || road === model.road) return $
        return $.evolve({ road, share: 0, wait: patience, eager: false, trouble: null })
          .unwatch(feed(model.road))
          .run(services.save(road, model.records))
          .run(services.play("move"))
      },
      Touch: $ => $.evolve({ glass: true }),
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
        Bumped: ($, { force: hard, by }) => {
          // He is pushed away from whoever gave it.
          const side = -0.6 * ($.get(Ride)?.player.pushed ?? 0)
          return $.run(cue($.model, by ? "dent" : "bump", { side, force: Math.min(1, hard / force.fall) }))
        },
        Crashed: ($, crash) =>
          // A new ride may be on its way already.
          $.set({ ...say($.model, $.tick, fall(crash)), next: $.model.next || fade + shown.fall })
            .watch("body", services.body),
        Finished: ($, { time, points, won, margin, topSpeed, closest }) => {
          const { model } = $
          if (model.next > 0) return $
          if (model.screen !== "ride") return $.evolve({ next: shown.demo })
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
      const { screen, road, ready, trouble, next } = $.model
      if (screen === "pause") return $
      const ride = $.get(Ride)
      if (next === 1 && ready !== null) {
        const opened = $.set(open($.model, ready))
          .unwatch("body")
          .run(screen === "ride" ? services.play("start") : Effect.void)
        // Nobody holds a thumb on the glass while the first straight opens, and that is what a tuck is.
        return $.model.glass ? opened.press(Skater.Touch) : opened
      }
      const lean = Math.sign($.input.Browse)
      const moved = $.evolve({
        next: Math.max(0, next - 1),
        wait: wait => Math.max(0, wait - 1),
        lean,
        glass: glass => (ride && $.model.ride?.demo === false && ride.ticks > 1 ? ride.glass : glass),
        notice: notice => (notice && notice.left > 1 ? { ...notice, left: notice.left - 1 } : null),
        result: result => result && { ...result, age: result.age + 1 },
        ...(ride && ride.ticks % 6 === 0 && { dial: dial => read(ride, dial) })
      })
      const leafs = screen === "start" && lean !== 0 && lean !== $.model.lean
      const leant = leafs ? moved.press(Menu.Choose({ road: beside(road, lean) })) : moved
      const missing = road !== ready && trouble === null && $.model.wait === 0
      return missing ? leant.watch(feed(road), services.load(road)) : leant
    }
  })
}
