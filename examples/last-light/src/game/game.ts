import { Node } from "arcadekit"
import { Effect, Stream } from "effect"
import { Skater } from "../ride/controls.ts"
import type { CourseId } from "../road/courses.ts"
import { Menu } from "./menu.ts"
import { ask, hopeless, Platform } from "./platform.ts"
import { goal } from "./rival.ts"
import { Roads } from "./roads.ts"
import { Run, type Result } from "./run.ts"

export type Screen = "start" | "ride" | "pause" | "end"

/** Ticks it takes to fade to white. */
export const fade = 10
/** Ticks a fall and a finished demo stay in the picture before it fades. */
const shown = { fall: 160, demo: 240 }
/** A press this soon after a fall or the line was still meant for the ride. */
const reflex = 24

/** The page: the screens, the records, and one ride after the other. Behind the start screen a demo rides. */
export class LastLight extends Node.Service<LastLight>()("LastLight", {
  make: Effect.fnUntraced(function* () {
    const screen = yield* Node.state<Screen>("start")
    const records = yield* Node.state((yield* Platform).records)
    const muted = yield* Node.state(false)
    /** The last ride was steered by thumbs, or a finger has touched the menus since. */
    const glass = yield* Node.state(false)
    /** Start was pressed before the road was ready, so the ride begins as soon as it is. */
    const eager = yield* Node.state(false)
    /** Ticks until the next ride opens, or 0 while none is on its way. The last few of them fade to white. */
    const next = yield* Node.state(0)
    /** How the last ride ended, whether its time is a record, and the tick when it did. */
    const result = yield* Node.state<(Result & { readonly record: boolean; readonly at: number }) | null>(null)

    const on = (one: Screen) => Effect.map(screen.get, now => now === one)
    const roads = yield* Roads.add("Roads", { open: on("start") })
    const save = Effect.gen(function* () {
      const [road, saved] = [yield* roads.picked, yield* records.get]
      yield* ask(platform => platform.save(road, saved))
    })
    const play = (cue: "move" | "choose" | "back" | "start" | "finish" | "lost") => ask(platform => platform.play(cue))
    const rest = (resting: boolean) => ask(platform => platform.rest(resting))

    /** Fade to white, then open the next ride of this screen. */
    const turn = (to: "start" | "ride") => Effect.andThen(screen.set(to), next.set(fade))
    /** A ride that was finished gives way to the next one, with other traffic. */
    const onward = Effect.gen(function* () {
      const road = yield* roads.picked
      yield* records.update(all => {
        const best = all[road]
        return best ? { ...all, [road]: { ...best, number: best.number + 1 } } : all
      })
    })
    const pause = Effect.andThen(screen.set("pause"), rest(true))
    const resume = Effect.andThen(screen.set("ride"), rest(false))

    yield* Node.connect(roads.changed, () => Effect.andThen(eager.set(false), Effect.andThen(save, play("move"))))
    yield* Node.connect(roads.failed, () => eager.set(false))
    yield* Node.connect(
      roads.arrived,
      Effect.fnUntraced(function* () {
        yield* turn((yield* eager.get) ? "ride" : "start")
        yield* eager.set(false)
      })
    )

    const runs = yield* Node.group("Runs", Run, run =>
      Effect.gen(function* () {
        // A new ride may be on its way already.
        yield* Node.connect(run.crashed, () => next.update(left => left || fade + shown.fall))
        yield* Node.connect(
          run.finished,
          Effect.fnUntraced(function* (told) {
            if ((yield* next.get) > 0) return
            if (!(yield* on("ride"))) return yield* next.set(shown.demo)
            const { time, points, won } = told
            const best = (yield* records.get)[run.course]
            const record = best === undefined || time < best.time
            yield* records.update(all => ({
              ...all,
              [run.course]: {
                time: record ? time : best.time,
                points: Math.max(points, best?.points ?? 0),
                number: best?.number ?? 1
              }
            }))
            yield* screen.set("end")
            yield* run.hush
            yield* result.set({ ...told, record, at: yield* Node.tick })
            yield* save
            yield* play(won ? "finish" : "lost")
          })
        )
      })
    )
    const run = Effect.map(runs.all, ([run]) => run)

    /** Put the next ride in the picture. */
    const open = Effect.fnUntraced(function* (road: CourseId) {
      const demo = yield* on("start")
      const best = (yield* records.get)[road]
      const last = (yield* run)?.number ?? 0
      yield* runs.free()
      yield* result.set(null)
      yield* runs.spawn({
        course: road,
        number: demo ? last + 1 : (best?.number ?? 1),
        goal: goal(road, best?.time ?? null),
        demo,
        beginner: best === undefined,
        paused: on("pause")
      })
      if (!demo) yield* play("start")
      // Nobody holds a thumb on the glass while the first straight opens, and that is what a tuck is.
      if (yield* glass.get) yield* Node.press(Skater.Touch)
    })
    yield* Node.process(
      Effect.gen(function* () {
        if (yield* on("pause")) return
        const now = yield* run
        const [left, ready] = [yield* next.get, yield* roads.ready]
        yield* next.set(Math.max(0, left - 1))
        if (left === 1 && ready !== null) return yield* open(ready)
        if (!now || now.demo) return
        const ride = yield* now.ride
        if (ride.ticks > 1) yield* glass.set(ride.glass)
      })
    )

    yield* Node.connect(
      Node.pressed(Menu.Go),
      Effect.fnUntraced(function* () {
        const now = yield* screen.get
        switch (now) {
          case "start":
            if (hopeless(yield* roads.trouble)) return
            if ((yield* roads.picked) === (yield* roads.ready)) yield* turn("ride")
            else {
              yield* eager.set(true)
              yield* roads.retry
            }
            return yield* play("choose")
          case "ride": {
            const left = yield* next.get
            if (left > fade && left < fade + shown.fall - reflex) yield* turn("ride")
            return
          }
          case "pause":
            return yield* resume
          case "end": {
            const ended = yield* result.get
            if (!ended || (yield* Node.tick) - ended.at <= reflex) return
            if (ended.won) yield* onward
            yield* turn("ride")
            yield* save
            return yield* play("choose")
          }
          default:
            return now satisfies never
        }
      })
    )
    yield* Node.connect(
      Node.pressed(Menu.Again),
      Effect.fnUntraced(function* () {
        const now = yield* screen.get
        if (now === "start") return
        yield* turn("ride")
        if (now === "pause") yield* rest(false)
      })
    )
    yield* Node.connect(
      Node.pressed(Menu.Onward),
      Effect.fnUntraced(function* () {
        if (!(yield* on("end"))) return
        yield* onward
        yield* turn("ride")
        yield* save
        yield* play("choose")
      })
    )
    yield* Node.connect(
      Node.pressed(Menu.Pause),
      Effect.fnUntraced(function* () {
        const now = yield* screen.get
        switch (now) {
          case "start":
            return
          case "pause":
            return yield* resume
          case "end":
            yield* turn("start")
            return yield* play("back")
          case "ride": {
            const left = yield* next.get
            // The white between two rides is too short to stop in.
            if (left > 0 && left <= fade) return
            yield* pause
            return yield* play("back")
          }
          default:
            return now satisfies never
        }
      })
    )
    yield* Node.connect(
      Node.pressed(Menu.Leave),
      Effect.fnUntraced(function* () {
        const now = yield* screen.get
        if (now === "start") return
        yield* turn("start")
        yield* play("back")
        if (now === "pause") yield* rest(false)
      })
    )
    yield* Node.connect(Node.pressed(Menu.Touch), () => glass.set(true))
    yield* Node.connect(
      Node.pressed(Menu.Sound),
      Effect.fnUntraced(function* () {
        const silent = !(yield* muted.get)
        yield* muted.set(silent)
        yield* ask(platform => platform.mute(silent))
      })
    )
    yield* Node.fork(
      Effect.flatMap(Platform, ({ away }) =>
        Stream.runForEach(away, () => Effect.flatMap(on("ride"), riding => riding ? pause : Effect.void))
      )
    )
    return {
      screen: screen.get, records: records.get, muted: muted.get, eager: eager.get, next: next.get, result: result.get,
      roads, run
    }
  })
}) {}
