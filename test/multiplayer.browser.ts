import { Effect, Queue } from "effect"
import { SessionHost } from "arcadekit/server"
import { Replay } from "arcadekit/replay"
import type { Transport } from "arcadekit/transport"
import { Car, Dash, Pad, TrackLogic } from "../examples/multiplayer/multiplayer.ts"

export const wire = { match: "browser", signature: "race/1", maxPlayers: 2 }

export function play(player: string) {
  return Effect.runPromise(Effect.scoped(Effect.gen(function*() {
    const inbox = yield* Queue.unbounded<string>()
    let packets: string[] = []
    const link: Transport.Connection = {
      receive: Queue.take(inbox) as Effect.Effect<string>,
      send: packet => Effect.sync(() => { packets.push(packet) }),
      close: Effect.void
    }
    yield* Queue.offer(inbox, yield* Effect.promise(() =>
      fetch("/join/" + player, { signal: AbortSignal.timeout(10_000) }).then(r => r.text())))
    const client = yield* SessionHost.join(TrackLogic, link, { ...wire, player, record: true })

    for (let round = 0; round < 15; round++) {
      packets = []
      client.session.send(player, Car, new Dash(), player)
      for (let i = 0; i < 4; i++) {
        yield* client.tick({ actions: { [Pad.move.id]: (round + i) % 2 === 0 ? 1 : -1 }, groups: [], messages: [] })
      }
      const commits = yield* Effect.promise(async () => {
        const response = await fetch("/" + player, {
          method: "POST", body: JSON.stringify(packets), signal: AbortSignal.timeout(10_000)
        })
        if (!response.ok) throw new Error("Network exchange failed")
        return await response.json() as string[]
      })
      yield* Queue.offerAll(inbox, commits)
      // The link's reader takes them in its own fiber.
      while (client.session.confirmed.tick < (round + 1) * 4) {
        yield* Effect.sleep(1)
        yield* client.settle
      }
    }
    return {
      checkpoint: client.session.checkpoint(),
      replay: Replay.encodeSession(client.session.recording()!),
      rollbacks: client.session.progress().rollbacks
    }
  })))
}
