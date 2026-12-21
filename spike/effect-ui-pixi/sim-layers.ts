// Throwaway spike, round 4: the onEmit premise with no renderer. Menu scenes take their own messages,
// and WindRelay maps their events to its own messages. Run: node spike/effect-ui-pixi/sim-layers.ts
import { Effect } from "effect"
import { Session } from "arcadekit"
import { Race } from "../../examples/race/race.ts"
import { Back, Begin, Leave, Lobby, Pause, PauseRun, Results, Resume, WindRelay } from "./relay-scenes.ts"

// No node types in this tsconfig, so two small asserts.
function check(ok: unknown, message: string): asserts ok {
  if (!ok) throw new Error(message)
}
const same = (actual: unknown, expected: unknown) =>
  check(JSON.stringify(actual) === JSON.stringify(expected), `expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`)

const program = Effect.gen(function*() {
  const match = yield* Session.open(WindRelay, {})
  const look = () => match.read(s => ({
    relay: s.model,
    scenes: s.scenes.map(i => `${i.scene.spec.name}:${i.status}`).join(" "),
    id: (name: string) => s.scenes.find(i => i.scene.spec.name === name)?.id
  }))
  const log = (label: string, seen: { relay: unknown; scenes: string }) =>
    console.log(label.padEnd(30), JSON.stringify(seen.relay).padEnd(52), seen.scenes)
  // A UI sends to the instance that rendered it, as the browser loop does.
  const toChild = (name: string, scene: typeof Lobby | typeof Pause | typeof Results, message: Begin | Resume | Leave | Back) =>
    Effect.gen(function*() {
      const id = (yield* look()).id(name)
      check(id !== undefined, name + " is not mounted")
      yield* match.send(scene as never, message as never, { instance: id })
    })

  let seen = yield* look()
  log("open", seen)
  same(seen.relay, { _tag: "Lobby", paused: false })
  same(seen.scenes, "WindRelay:active Lobby:active")

  // Lobby.Begin -> Began -> WindRelay.Start
  yield* toChild("Lobby", Lobby, new Begin())
  log("Lobby.Begin sent", yield* look())
  yield* match.step()
  seen = yield* look()
  log("step", seen)
  same(seen.relay, { _tag: "Racing", runId: "practice", paused: false })
  same(seen.scenes, "WindRelay:active Race:active")

  // WindRelay's own PauseRun opens the Pause child.
  yield* match.send(WindRelay, new PauseRun())
  yield* match.step()
  seen = yield* look()
  log("PauseRun + step", seen)
  same(seen.relay, { _tag: "Racing", runId: "practice", paused: true })
  same(seen.scenes, "WindRelay:active Race:paused Pause:active")

  // Pause.Resume -> Resumed -> WindRelay.Continue
  yield* toChild("Pause", Pause, new Resume())
  log("Pause.Resume sent", yield* look())
  yield* match.step()
  seen = yield* look()
  log("step", seen)
  same(seen.relay, { _tag: "Racing", runId: "practice", paused: false })
  same(seen.scenes, "WindRelay:active Race:active")

  // Pause.Leave -> Left -> WindRelay.ReturnHome
  yield* match.send(WindRelay, new PauseRun())
  yield* match.step()
  yield* toChild("Pause", Pause, new Leave())
  yield* match.step()
  seen = yield* look()
  log("PauseRun, Pause.Leave + step", seen)
  same(seen.relay, { _tag: "Lobby", paused: false })
  same(seen.scenes, "WindRelay:active Lobby:active")

  // Race to the line. Race.Finished -> WindRelay.ShowResults, as in examples/relay.
  yield* toChild("Lobby", Lobby, new Begin())
  let steps = 0
  while ((yield* look()).relay._tag !== "Results" && steps < 200) {
    yield* match.step()
    steps++
  }
  seen = yield* look()
  log(`raced ${steps} steps`, seen)
  same(seen.relay._tag, "Results")
  same(seen.scenes, "WindRelay:active Results:active")

  // Results.Back -> WentBack -> WindRelay.ReturnHome
  yield* toChild("Results", Results, new Back())
  log("Results.Back sent", yield* look())
  yield* match.step()
  seen = yield* look()
  log("step", seen)
  same(seen.relay, { _tag: "Lobby", paused: false })
  same(seen.scenes, "WindRelay:active Lobby:active")

  // A message for a child that is gone is refused, not delivered to its replacement.
  const stale = yield* Effect.flip(match.send(Race, new Resume() as never, { instance: 999 }))
  check(stale instanceof Session.Inactive, "a stale instance accepted a message")
  console.log("sim ok: Lobby.Begin -> Start, Pause.Resume -> Continue, Pause.Leave -> ReturnHome, Results.Back -> ReturnHome")
})

await Effect.runPromise(Effect.scoped(program))
