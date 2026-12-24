import assert from "node:assert/strict"
import { Effect } from "effect"
import { Session } from "arcadekit"
import { SessionAuth } from "arcadekit/rooms"
import * as Rooms from "../test/fixtures/rooms/directory.ts"
import { CourseLogic } from "../test/fixtures/rooms/rooms.ts"

await Effect.runPromise(Effect.scoped(Effect.gen(function*() {
  const guests = yield* SessionAuth.guests()
  const directory = yield* Rooms.open(at => Session.online(CourseLogic, at), {
    teams: ["Coral", "Azure"], authenticate: guests.authenticate, server: { signature: "bench", dt: 1 / 30 }
  })
  const host = yield* guests.issue("Host"), guest = yield* guests.issue("Guest")
  const samples = { matchmake: [] as number[], reconnect: [] as number[] }
  // Keep unrelated lobbies open to exercise pool and team selection.
  for (let i = 0; i < 64; i++) {
    const ticket = yield* guests.issue("Skipper " + i)
    yield* directory.create(ticket.credential, { pool: "other" })
  }
  for (let i = 0; i < 1100; i++) yield* Effect.scoped(Effect.gen(function*() {
    const before = performance.now()
    const a = yield* directory.matchmake(host.credential)
    const b = yield* directory.matchmake(guest.credential)
    const matched = performance.now()
    assert.equal(a.room, b.room)
    yield* b.disconnect
    const start = performance.now()
    const next = yield* directory.reconnect(guest.credential, b.resumeToken)
    const end = performance.now()
    assert.equal(next.id, b.id)
    if (i >= 100) {
      samples.matchmake.push(matched - before)
      samples.reconnect.push(end - start)
    }
    yield* directory.close(a.room)
  }))
  assert.equal((yield* directory.list).length, 64)
  for (const [operation, times] of Object.entries(samples)) {
    times.sort((a, b) => a - b)
    console.log({ operation, samples: times.length, medianMs: times[499], p95Ms: times[949] })
  }
})))
