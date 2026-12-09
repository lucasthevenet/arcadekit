/**
 * The `@arcadekit/net` entry point: a game played on several machines.
 *
 *   import { Room, Session } from "@arcadekit/net"
 *
 *   const room = yield* Room.join({ relay, room: "blue", me })
 *   const session = yield* Session.make(Duel, { me, others, hz: 60 }).pipe(Seed.withSeed(seed))
 *   yield* Driver.frames(yield* Session.connect(session, room, { channel: "duel" }))
 *
 * Each module is also an entry of its own, such as `@arcadekit/net/Session`,
 * for a program that wants only that module. A relay server imports
 * `@arcadekit/net/Relay`, and loads no session.
 *
 * - `Room`: where a program meets other peers, with a channel for each
 *   thing that speaks there.
 * - `Hub`: a room in memory, for tests, with no socket.
 * - `Lobby`: the plugin of a game a host orders where its players gather
 *   between matches.
 * - `Session`: one peer of a game, with the app it makes and steps.
 * - `Relay`: the rules of a server that passes messages on between peers.
 * - `Message`: what peers send each other, and its form in bytes.
 * - `Drift`: peers that are no longer playing the same game.
 */
export * as Drift from "./Drift.ts";
export * as Hub from "./Hub.ts";
export * as Lobby from "./Lobby.ts";
export * as Message from "./Message.ts";
export * as Relay from "./Relay.ts";
export * as Room from "./Room.ts";
export * as Session from "./Session.ts";
