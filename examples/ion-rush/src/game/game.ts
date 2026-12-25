import { Input, Node } from "arcadekit"
import { Effect } from "effect"
import { Platform } from "./platform.ts"
import { Run } from "./run.ts"

export const Menu = Input.actions("Menu", {
  Confirm: Input.button([Input.key("Enter"), Input.pad("South")]),
  Pause: Input.button([Input.key("Escape"), Input.key("KeyP"), Input.pad("Start")]),
  Controls: Input.button([Input.key("KeyC"), Input.pad("West")]),
  Restart: Input.button([Input.key("KeyR"), Input.pad("North")]),
  Leave: Input.button([Input.pad("Select")]),
  Sound: Input.button([Input.key("KeyM")]),
  Fullscreen: Input.button()
})

// The page. Without a run it shows the title.
export class IonRush extends Node.Service<IonRush>()("IonRush", {
  make: Effect.fnUntraced(function* () {
    const { best: saved } = yield* Platform
    const controls = yield* Node.state(false)
    const muted = yield* Node.state(false)
    const best = yield* Node.state(saved)
    const record = yield* Node.state(false)
    const audio = (action: "start" | "pause" | "resume" | "stop") =>
      Node.fork(Platform.use(platform => platform.raceAudio(action)))

    const runs = yield* Node.group("Runs", Run, ({ finished }) =>
      Node.connect(
        finished,
        Effect.fnUntraced(function* (ticks) {
          yield* audio("stop")
          const before = yield* best.get
          if (before !== null && ticks >= before) return
          yield* record.set(true)
          yield* best.set(ticks)
          yield* Node.fork(Platform.use(platform => platform.save(ticks)))
        })
      )
    )
    const run = Effect.map(runs.all, ([run]) => run)
    const screen = Effect.flatMap(run, run => run?.phase ?? Effect.succeed("title" as const))
    const start = Effect.gen(function* () {
      yield* runs.free(() => true)
      yield* record.set(false)
      yield* runs.spawn()
      yield* audio("start")
    })
    const leave = Effect.gen(function* () {
      yield* runs.free(() => true)
      yield* controls.set(false)
      yield* audio("stop")
    })
    const resume = Effect.gen(function* () {
      yield* (yield* run)?.resume ?? Effect.void
      yield* audio("resume")
    })
    // A panel in front of the menu takes the button that would close the menu.
    const unless = <E, R>(effect: Effect.Effect<void, E, R>) =>
      Effect.flatMap(controls.get, open => (open ? controls.set(false) : effect))

    yield* Node.connect(Node.pressed(Menu.Confirm), () =>
      unless(
        Effect.gen(function* () {
          const now = yield* screen
          if (now === "pause") yield* resume
          else if (now !== "race") yield* start
        })
      )
    )
    yield* Node.connect(Node.pressed(Menu.Pause), () =>
      unless(
        Effect.gen(function* () {
          const now = yield* screen
          switch (now) {
            case "title":
              return
            case "results":
              return yield* runs.free(() => true)
            case "pause":
              return yield* resume
            case "race":
              yield* (yield* run)!.pause
              return yield* audio("pause")
            default: {
              const never: never = now
              return never
            }
          }
        })
      )
    )
    yield* Node.connect(
      Node.pressed(Menu.Restart),
      Effect.fnUntraced(function* () {
        if ((yield* screen) !== "title" && !(yield* controls.get)) yield* start
      })
    )
    yield* Node.connect(Node.pressed(Menu.Leave), () => leave)
    yield* Node.connect(
      Node.pressed(Menu.Controls),
      Effect.fnUntraced(function* () {
        if ((yield* screen) !== "race") yield* controls.update(open => !open)
      })
    )
    yield* Node.connect(
      Node.pressed(Menu.Sound),
      Effect.fnUntraced(function* () {
        yield* muted.update(now => !now)
        const silent = yield* muted.get
        yield* Node.fork(Platform.use(platform => platform.mute(silent)))
      })
    )
    return { screen, run, controls: controls.get, muted: muted.get, best: best.get, record: record.get }
  })
}) {}
