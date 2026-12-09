/**
 * A player: it picks a server from a list, and joins the game it hosts.
 */
import { Room, Session } from "@arcadekit/net";
import { Effect } from "effect";

import { Meadow } from "./game.ts";
import { CHANNEL, HZ, SERVER } from "./server.ts";

/** Where a server's game is: the relay, the room, and the server's name and channel there. */
export interface Address {
  readonly relay: string;
  readonly room: string;
  readonly host: string;
  readonly channel: string;
}

/**
 * The list of servers a player picks from, each by the room it runs in. A
 * real one is a service each server tells where it is every few seconds,
 * which forgets one it stops hearing and says how full each is; this one
 * hands back the rooms it is told of, on one relay.
 */
export const servers = (
  relay: string,
  rooms: readonly string[]
): readonly Address[] =>
  rooms.map((room) => ({ relay, room, host: SERVER, channel: CHANNEL }));

/**
 * Joins the game of the server at `address` as `me`, in the current scope,
 * once the server lets it in.
 */
export const play = Effect.fnUntraced(function* (address: Address, me: string) {
  const room = yield* Room.join({
    relay: address.relay,
    room: address.room,
    me,
  });
  return yield* Session.join(Meadow, room, {
    channel: address.channel,
    host: address.host,
    hz: HZ,
    // It runs the server's turns alone, ahead of none. A stone shows a trip
    // to the server and back after it is placed, which a builder does not
    // feel, and a player never runs a tick again: ahead, with dozens placing
    // stones, it would go back for another's stone on most ticks.
    ahead: 0,
  });
});
