/**
 * The rooms of a relay on Cloudflare: a Durable Object per room, declared
 * with Alchemy (https://alchemy.run). A game extends `Room` with a class of
 * its own, and writes the Worker that sends each peer on to its room:
 *
 *   // src/worker.ts
 *   import * as Cloudflare from "@alchemy.run/cloudflare";
 *   import { Room } from "@arcadekit/net/Relay/Cloudflare";
 *   import { Effect } from "effect";
 *   import { HttpServerRequest } from "effect/http/HttpServerRequest";
 *
 *   export class GameRoom extends Room("GameRoom", { maxPeers: 16 }) {}
 *
 *   export default Cloudflare.Worker(
 *     "Relay",
 *     { main: import.meta.url },
 *     Effect.gen(function* () {
 *       const rooms = yield* GameRoom;
 *       return {
 *         fetch: Effect.gen(function* () {
 *           const request = yield* HttpServerRequest;
 *           // One room per name, the last part of the path: /rooms/<room>?peer=<name>.
 *           const { pathname } = new URL(request.url, "https://relay");
 *           const room = pathname.split("/").findLast((part) => part !== "") ?? "";
 *           return yield* rooms.getByName(room).fetch(request);
 *         }),
 *       };
 *     })
 *   );
 *
 * A room keeps nothing in memory. Cloudflare puts it to sleep between two
 * messages while it keeps the room's sockets open, and every socket carries
 * its member, which the room reads back each time: that is all
 * `Relay.join`, `Relay.forward`, `Relay.joined` and `Relay.left` ask to be
 * told.
 *
 * This entry imports Alchemy, which a game that hosts no relay doesn't
 * install: `alchemy` and `@alchemy.run/cloudflare` are optional peers of
 * `@arcadekit/net`, and no other entry of it imports them.
 */
import * as Cloudflare from "@alchemy.run/cloudflare";
import type { RuntimeContext } from "alchemy";
import { Effect } from "effect";
import { HttpServerRequest } from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";

import { Member, anyone, forward, join, joined, left } from "../Relay.ts";
import type { Delivery, Options, Proven, Refused } from "../Relay.ts";

/**
 * The options of `Room`: the caps of `Relay.Options`, which every room of
 * the class takes, and how a room proves who connects.
 *
 * @category Options
 */
export interface RoomOptions<R = never> extends Options {
  /**
   * Proves who a peer is from the request the game's Worker hands the room,
   * such as from a token or a session: the one name it may use, or
   * `Relay.anyone`. A peer whose address asks for another name is refused
   * with `"not your name"`. A proof that fails with a `Relay.Refused` turns
   * the peer away with its status.
   *
   * It is made once for each room, when Cloudflare makes the room, so it
   * can take the game's bindings, such as a KV namespace of sessions, and
   * returns the check the room runs on each request. Defaults to
   * `Relay.anyone`, which lets anyone take any free name.
   */
  readonly prove?: Effect.Effect<
    (
      request: HttpServerRequest
    ) => Effect.Effect<Proven, Refused, RuntimeContext>,
    never,
    R
  >;
}

/**
 * A room, as Cloudflare runs it: what it answers the request that opens a
 * socket with, and what it does with each socket's events. A Worker reaches
 * it through its `fetch` alone.
 */
type Handlers = {
  readonly fetch: Effect.Effect<
    HttpServerResponse.HttpServerResponse,
    never,
    HttpServerRequest | Cloudflare.DurableObjectState | RuntimeContext
  >;
  readonly webSocketMessage: (
    socket: Cloudflare.WebSocket,
    data: string | ArrayBuffer
  ) => Effect.Effect<void, never, RuntimeContext>;
  readonly webSocketClose: (
    socket: Cloudflare.WebSocket,
    code: number,
    reason: string
  ) => Effect.Effect<void, never, RuntimeContext>;
  readonly webSocketError: (
    socket: Cloudflare.WebSocket
  ) => Effect.Effect<void, never, RuntimeContext>;
};

/** A member of the room, with the socket to reach it by. */
interface Present {
  readonly member: Member;
  readonly socket: Cloudflare.WebSocket;
}

const membersOf = (present: readonly Present[]): Member[] =>
  present.map(({ member }) => member);

/**
 * Sends each delivery to the socket of the member it is for. A socket that
 * has sent its close, as one whose message the room refused, stays listed
 * until it ends, and a send to it throws. The others still get theirs, and
 * the room tells them that its peer left when the socket ends.
 */
const deliver = (
  deliveries: readonly Delivery[],
  present: readonly Present[]
): Effect.Effect<void> =>
  Effect.forEach(
    deliveries,
    ({ data, to }) => {
      const socket = present.find(
        ({ member }) => member.peer === to.peer
      )?.socket;
      return socket === undefined
        ? Effect.void
        : Effect.catchDefect(socket.send(data), (defect) =>
            // workerd throws a TypeError for a send after close(), and for
            // nothing else on a socket the room accepted.
            defect instanceof TypeError ? Effect.void : Effect.die(defect)
          );
    },
    { discard: true }
  );

/** Makes a room, once for the class, and its handlers, each time Cloudflare wakes it. */
const handlers = <R>(
  options: RoomOptions<R>
): Effect.Effect<
  Effect.Effect<Handlers, never, RuntimeContext>,
  never,
  R | Cloudflare.DurableObjectState
> =>
  Effect.gen(function* () {
    const state = yield* Cloudflare.DurableObjectState;
    const prove =
      options.prove === undefined
        ? () => Effect.succeed<Proven>(anyone)
        : yield* options.prove;
    return Effect.gen(function* () {
      /** Everyone connected to this room. A socket that was refused, and is closing, has no member. */
      const present = Effect.gen(function* () {
        const members: Present[] = [];
        for (const socket of yield* state.getWebSockets()) {
          const member = yield* socket
            .getAttachment(Member)
            .pipe(Effect.option);
          if (member._tag === "Some") {
            members.push({ member: member.value, socket });
          }
        }
        return members;
      });

      /** Tells the others in the room that the member of a socket that ended left. */
      const leave = Effect.fn(function* (socket: Cloudflare.WebSocket) {
        const gone = yield* socket.getAttachment(Member).pipe(Effect.option);
        if (gone._tag === "Some") {
          // The others, by name: the socket that ended may still be listed.
          const others = (yield* present).filter(
            ({ member }) => member.peer !== gone.value.peer
          );
          yield* deliver(left(gone.value, membersOf(others)), others);
        }
      });

      return {
        fetch: Effect.gen(function* () {
          const request = yield* HttpServerRequest;
          // A request that opens no socket, as a link preview or a crawler
          // sends, is no peer: workerd would refuse the socket the room
          // answers it with, and leave its member in the room.
          if (request.headers.upgrade?.toLowerCase() !== "websocket") {
            return HttpServerResponse.text(
              "A room of a relay for arcadekit games: connect with a WebSocket.",
              { status: 426 }
            );
          }
          const everyone = yield* present;
          const member = yield* join(
            request.url,
            yield* prove(request),
            membersOf(everyone),
            options
          );
          const [response, socket] = yield* Cloudflare.upgrade();
          yield* socket.setAttachment(Member, member);
          // The room is told who came in, and the newcomer who is there.
          const now = [...everyone, { member, socket }];
          yield* deliver(joined(member, membersOf(now)), now);
          return response;
        }).pipe(
          // Turned away at the door, with the status and the reason. A page
          // learns only that it did not connect: a host that closes an
          // accepted socket instead can tell it why, but a socket closed in
          // the same breath as it is accepted was left half-closed by
          // workerd when this was tried. So a room turned away here is not
          // tried again for a taken name, since it never hears the reason.
          Effect.catchTag("RelayRefused", (refused) =>
            Effect.succeed(
              HttpServerResponse.text(refused.message, {
                status: refused.status,
              })
            )
          ),
          Effect.orDie
        ),

        webSocketMessage: Effect.fn(function* (
          socket: Cloudflare.WebSocket,
          data: string | ArrayBuffer
        ) {
          const from = yield* socket.getAttachment(Member).pipe(Effect.option);
          if (from._tag === "None") {
            return;
          }
          const everyone = yield* present;
          yield* forward(from.value, data, membersOf(everyone), options).pipe(
            Effect.flatMap((deliveries) => deliver(deliveries, everyone)),
            Effect.catchTag("RelayRefused", (refused) =>
              socket.close(refused.code, refused.reason)
            )
          );
        }),

        webSocketClose: Effect.fn(function* (
          socket: Cloudflare.WebSocket,
          code: number,
          reason: string
        ) {
          // The others hear first, so that nothing of the close keeps them
          // from hearing. Nothing to forget: the socket was all there was of
          // the peer.
          yield* leave(socket);
          // 1005 says the peer's close frame had no code, and 1006 that the
          // peer dropped with no close frame. A close frame may carry
          // neither, and workerd throws for them.
          yield* socket.close(
            code === 1005 || code === 1006 ? 1000 : code,
            reason
          );
        }),

        // A socket whose peer broke the WebSocket protocol, or sent a frame
        // larger than workerd reads, ends here, and not in webSocketClose.
        webSocketError: leave,
      };
    });
  });

/**
 * Makes the class of a relay's rooms, each a Durable Object that admits
 * peers and passes on their messages as `Relay.join` and `Relay.forward` do,
 * with the caps of `options`. A game extends it with a class of its own,
 * and binds that class in the Worker it writes:
 *
 *   export class GameRoom extends Room("GameRoom", { maxPeers: 16 }) {}
 *
 *   // in the Worker's Effect
 *   const rooms = yield* GameRoom;
 *   // in its fetch, for /rooms/<room>?peer=<name>
 *   return yield* rooms.getByName(room).fetch(request);
 *
 * `name` names the rooms' binding and the class Cloudflare makes each room
 * of, as `Cloudflare.DurableObject` takes it. Renaming it later makes a new
 * namespace of rooms. The Worker hands a room each peer's request whole, and
 * the room proves who is asking with `prove`, never from a name the peer
 * chose. A request that opens no socket, as a link preview or a crawler
 * sends, is answered with 426 Upgrade Required and takes no seat.
 *
 * @category Constructors
 */
export const Room = <R extends Cloudflare.DurableObjectServices = never>(
  name: string,
  options: RoomOptions<R> = {}
) => Cloudflare.DurableObject<Handlers>()(name, handlers(options));
