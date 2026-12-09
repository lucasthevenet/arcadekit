/**
 * A relay on this machine: `bun run --cwd examples/relay start`, then each
 * peer joins a room of it with
 * `Room.join({ relay: "ws://<this machine>:8787", room, me })`.
 *
 * It is `Relay.make()` behind a WebSocket server, `relay.ts`, and all there
 * is to hosting the relay where a process stays in memory. Where one does
 * not, a Durable Object or a function behind a gateway, the host keeps who
 * is connected and calls `Relay.join` and `Relay.forward` itself.
 *
 * It proves nothing of who connects, `Relay.anyone`, which suits a network
 * of machines that trust each other. A relay open to strangers proves each
 * peer's name from the request and passes that name instead.
 */
import { Relay } from "@arcadekit/net";
import { WebSocketServer } from "ws";

import { carry } from "./relay.ts";

const port = Number(process.env.PORT ?? 8787);
// A room holds 8 peers by default, enough for a party or a match. A
// dedicated server's room holds every player of its game, by the dozen, as
// `examples/server` has it: this one takes 64.
const relay = Relay.make({ maxPeers: 64 });
const server = new WebSocketServer({ port });

carry(server, relay, console.log);

server.on("listening", () => {
  console.log(`A relay is listening on ws://localhost:${port}`);
});
