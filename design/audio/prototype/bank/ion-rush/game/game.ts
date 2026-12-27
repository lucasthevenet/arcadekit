import { Mode, Node, Seat } from "arcadekit"
import { Effect } from "effect"
import { Help, Menu } from "./menu.ts"
import { Platform } from "./platform.ts"
import { Run } from "./run.ts"
import { Clips } from "./sounds.ts"
import { Audio } from "../../audio.ts"

// The page. It shows the title or a run, and a restart is a new run.
export class IonRush extends Node.Service<IonRush>()("IonRush", {
  make: Effect.gen(function* () {
    const { best: saved } = yield* Platform
    const muted = yield* Node.state(false)
    const best = yield* Node.state(saved)
    const record = yield* Node.state(false)

    yield* Mode.make<{ title: void; run: void }>()("Stage", "title", stage => ({
      title: Effect.gen(function* () {
        yield* Help.add("Help")
        yield* Node.connect(Seat.anyone.pressed(Menu.Confirm), () => stage.go("run"))
      }),
      run: Effect.gen(function* () {
        yield* Mode.enter(record.set(false))
        const { finished, closed } = yield* Run.add("Run")
        yield* Node.connect(closed, how => stage.go(how === "again" ? "run" : "title"))
        yield* Node.connect(Seat.anyone.pressed(Menu.Restart), () => stage.go("run"))
        yield* Node.connect(Seat.anyone.pressed(Menu.Leave), () => stage.go("title"))
        yield* Node.connect(
          finished,
          Effect.fn(function* (ticks) {
            const before = yield* best.get
            if (before !== null && ticks >= before) return
            yield* record.set(true)
            yield* best.set(ticks)
            yield* Node.fork(Platform.use(platform => platform.save(ticks)))
          })
        )
      })
    }))
    yield* Node.connect(Seat.anyone.pressed(Menu.Sound), () => muted.update(now => !now))
    yield* Audio.mix(Audio.master, { mute: muted.get })
    yield* Audio.load(...Object.values(Clips))

    const run = Effect.map(Node.all(Run), ([run]) => run)
    const screen = Effect.flatMap(run, run => run?.phase ?? Effect.succeed("title" as const))
    const controls = Effect.flatMap(Node.all(Help), ([help]) => help?.open ?? Effect.succeed(false))
    return { screen, run, controls, muted: muted.get, best: best.get, record: record.get }
  })
}) {}
