import { Effect } from "effect"
import { Multiplayer } from "arcadekit/multiplayer"
import { Inspector } from "arcadekit/inspector"
import { Replay } from "arcadekit/replay"
import { Dash, Race } from "../examples/multiplayer/multiplayer.ts"

export function play(player: "coral" | "mint") {
  return Effect.runPromise(Effect.scoped(Effect.gen(function*() {
    const snapshot = yield* Effect.promise(() => fetch("/join/" + player, { signal: AbortSignal.timeout(10_000) }).then(r => r.text()))
    const client = yield* Multiplayer.client(Race, player, snapshot)
    const recorder = yield* Replay.record(client)
    const inspector = yield* Inspector.mount(client, { open: true, maxTicks: 60 })

    for (let round = 0; round < 15; round++) {
      const packets: string[] = []
      for (let i = 0; i < 4; i++) {
        if (i === 0) yield* client.player.send(new Dash())
        const step = yield* client.step({ move: (round + i) % 2 === 0 ? 1 : -1 })
        packets.push(step.packet)
      }
      const frames = yield* Effect.promise(async () => {
        const response = await fetch("/" + player, {
          method: "POST", body: JSON.stringify(packets), signal: AbortSignal.timeout(10_000)
        })
        if (!response.ok) throw new Error("Network exchange failed")
        return await response.json() as string[]
      })
      for (const frame of frames) yield* client.receive(frame)
    }
    const recording = yield* recorder.stop
    const history = yield* inspector.recording
    return {
      checkpoint: yield* client.checkpoint,
      replay: Replay.encode(recording),
      rollbacks: yield* client.read(s => s.rollbacks),
      inspector: Replay.diff(recording, history) === undefined && history.endTick === 60
    }
  })))
}
