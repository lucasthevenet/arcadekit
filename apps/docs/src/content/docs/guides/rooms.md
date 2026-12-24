---
title: "Rooms and matchmaking"
topics: [rooms]
---

The [room directory in the tests](../../../../../../test/fixtures/rooms/directory.ts) hosts one session per room with `SessionHost.host`, holds every member of the match with `host.admit` for as long as the room lives, then attaches each page to its own member with `Seat.serve`. Open one directory for a scene in the server scope. Each room gets its own authority when the lobby starts. The directory owns the match clock, policy services and reservation deadlines. Each connection owns a scoped membership. The [room service](../../../../../../test/fixtures/rooms/rooms-service.ts) shows the lobby protocol and handoff to `SessionHost`. `rooms.ts` holds [the sailing course](../../../../../../test/fixtures/rooms/rooms.ts) that this snippet opens rooms for.

```ts
import { Effect } from "effect"
import { Session } from "arcadekit"
import { SessionAuth } from "arcadekit/rooms"
import * as Rooms from "./directory.ts"
import { CourseLogic } from "./rooms.ts"

const fleet = Effect.scoped(Effect.gen(function*() {
  const guests = yield* SessionAuth.guests()
  const rooms = yield* Rooms.open(at => Session.online(CourseLogic, at), {
    authenticate: guests.authenticate,
    // One entry per member of the match, in seat order. Seat zero sails Coral.
    teams: ["Coral", "Azure"],
    graceMs: 30_000, server: { signature: "windward-cup", dt: 1 / 30, confirmationDelay: 2 }
  })
  const a = yield* guests.issue("Jade")
  const b = yield* guests.issue("River")
  const captain = yield* rooms.create(a.credential, { visibility: "private" })
  const invitation = yield* captain.invite({ team: "Azure" })
  const friend = yield* rooms.accept(b.credential, invitation)
  yield* captain.setReady(true)
  yield* friend.setReady(true)
  yield* captain.start

  yield* friend.disconnect
  const back = yield* rooms.reconnect(b.credential, friend.resumeToken)
  return yield* back.read
}))
```

Pass `Rooms.open` a function that declares the session of one room. Give the scene its props there. The length of `teams` is the size of the match: the directory fills those ordered seats from authenticated members before starting it, and a seat is named to the page by its number, never by the page itself. Reconnecting rotates a seat's secret. To change the layout, pass a different `teams`.

## Admission and team selection

`SessionAuth.guests()` issues in-memory bearer credentials. They expire after one hour by default. `revoke(credential)` blocks future admissions and reconnects. Already admitted members keep their connection. For account-backed play supply `authenticate: (proof) => Effect.Effect<{ id: string, name: string }, E, R>`. Verify the proof on the server and use a stable account ID. The directory captures the required services at startup. Send credentials and reconnect tokens only to their owner over secure connections.

| Operation | Behavior |
| --- | --- |
| `rooms.matchmake(proof, { pool, team })` | Select the oldest public lobby in the pool with an eligible seat, or create one. Both filters are optional. |
| `rooms.list`, `rooms.join(proof, id, team?)` | List public capacity and occupancy and join an open lobby. Only members see names, teams and reservations. A private ID alone grants no access. |
| `captain.invite({ team })`, `captain.invite({ role: "spectator" })` | Create a single-use invitation valid for 60 seconds by default. `rooms.accept(proof, code)` consumes it on successful admission. The captain can `revoke(code)`. |
| `member.read`, `member.changes` | Read the current immutable view or subscribe to coalesced updates. Member IDs are room-local. Credentials, invitation codes and account keys stay out of the view. |
| `member.setTeam(team)`, `member.setReady(true)` | Move to a free slot and clear readiness, or signal readiness. The owner starts once all player slots are occupied, connected and ready. |
| `rooms.spectate(proof, id)` | Watch a public lobby or running game. Spectators take no player slots and cannot ready up or submit input. |

Name a team for every seat of the match. Repeat a team name for multiple players. Without a preference, the directory fills the least occupied team by proportion, using roster order to break ties. Each account holds at most one membership per directory. Defaults are 128 rooms, eight spectators and 32 outstanding invitations per room. Configure these with `maxRooms`, `maxSpectators` and `maxInvites`.

## Match handoff and recovery

1. When `view.phase` is `"playing"`, send the member's assigned role and seat to the client. Run `yield* member.serve(link)` for the lifetime of the connection. The first gameplay packet is the start, which carries the checkpoint this peer resumes from, so a page hands the same socket to `Session.Transport` and the tree joins the match from it. A spectator joins with no member of its own and submits nothing.
2. Connection failure, scope exit and `member.disconnect` reserve the seat for `graceMs`, defaulting to 30 seconds. Keep the directory scope alive. Reauthenticate with `rooms.reconnect(proof, resumeToken)`. If the prior connection is still active, `RoomFailure` with reason `"busy"` lets you retry the same token after disconnect. On success, save the new token. The prior handle is stale. The new connection starts from the current checkpoint, so nothing of the previous page carries over.
3. `member.leave` releases a lobby seat immediately. When the owner leaves, leadership passes to another player and outstanding invitations expire. A player leaving an active match or missing the reconnect deadline ends the fixed-roster match. Spectator departures have no effect on play. Use `rooms.close(id)` for server shutdown of a room and `member.awaitEnd` to observe the outcome, including policy failures.

The directory lives in one process. Route every participant in a room to the same host. A process restart discards its sessions and reservations. Run `pnpm run test:rooms` for the multi-browser flow and `pnpm run bench:rooms` to time matchmaking and seat recovery with 64 unrelated lobbies.
