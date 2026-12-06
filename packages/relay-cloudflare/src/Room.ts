/**
 * A room of the relay: a Durable Object, one per room, which Cloudflare puts
 * to sleep between two messages while it keeps the room's sockets open.
 *
 * It keeps nothing in memory. Who is in the room is read back from the
 * sockets themselves each time: every socket carries its member, which
 * Cloudflare holds with the socket while the object sleeps. That is all
 * `Relay.join`, `Relay.forward`, `Relay.joined` and `Relay.left` ask to be
 * told.
 */
import * as Relay from "@arcadekit/net/Relay";
import { DurableObject } from "cloudflare:workers";
import { Cause, Exit, Option, Schema } from "effect";

import { provenOf } from "./Worker.ts";

/** A member of the room, with the socket to reach it by. */
interface Present {
  readonly member: Relay.Member;
  readonly socket: WebSocket;
}

const isMember = Schema.is(Relay.Member);

/** Everyone connected to the room. A socket that was refused, and is closing, has no member. */
const present = (state: DurableObjectState): Present[] =>
  state.getWebSockets().flatMap((socket) => {
    const member: unknown = socket.deserializeAttachment();
    return isMember(member) ? [{ member, socket }] : [];
  });

const membersOf = (sockets: readonly Present[]): Relay.Member[] =>
  sockets.map(({ member }) => member);

/**
 * Sends each delivery to the socket of the member it is for. A socket that
 * has sent its close, as one whose message the room refused, stays listed
 * until it ends, and a send to it throws. The others still get theirs, and
 * the room tells them that the peer left when its socket ends.
 */
const deliver = (
  deliveries: readonly Relay.Delivery[],
  sockets: readonly Present[]
): void => {
  for (const { data, to } of deliveries) {
    try {
      sockets.find(({ member }) => member.peer === to.peer)?.socket.send(data);
    } catch (error) {
      // workerd throws a TypeError for a send after close(), and for nothing
      // else on a socket the room accepted.
      if (!(error instanceof TypeError)) {
        throw error;
      }
    }
  }
};

/** Tells the others in the room that the member of a socket that ended left. */
const leave = (state: DurableObjectState, socket: WebSocket): void => {
  const gone: unknown = socket.deserializeAttachment();
  if (isMember(gone)) {
    // The others, by name: the socket that ended may still be listed.
    const others = present(state).filter(
      ({ member }) => member.peer !== gone.peer
    );
    deliver(Relay.left(gone, membersOf(others)), others);
  }
};

/** What the relay refused. A defect, a bug of the relay, is thrown, and Cloudflare answers 500. */
const refusalOf = <A>(failed: Exit.Failure<A, Relay.Refused>): Relay.Refused =>
  Option.getOrThrowWith(Exit.findErrorOption(failed), () =>
    Cause.squash(failed.cause)
  );

/**
 * The class of a relay's rooms, each a Durable Object that admits peers and
 * passes on their messages as `Relay.join` and `Relay.forward` do with the
 * class's `options`: how many peers a room takes, which names it admits, and
 * the longest message. A game that sets other caps than `RelayRoom`'s
 * exports a class that extends `Room`, by the name `RelayRoom`, beside its
 * default:
 *
 *   export class RelayRoom extends Room {
 *     static override readonly options = { maxPeers: 16 };
 *   }
 *   export default relay<Env>({ prove });
 *
 * @category Models
 */
export class Room extends DurableObject {
  /**
   * The options of `Relay.join` and `Relay.forward` that the rooms of this
   * class take. A class that extends `Room` sets its own. Defaults to none,
   * which leaves each as `Relay.Options` says.
   */
  static readonly options: Relay.Options = {};

  /** The options of this room's class, read as Cloudflare makes the room. */
  private readonly options: Relay.Options;

  constructor(ctx: DurableObjectState, env: Cloudflare.Env) {
    super(ctx, env);
    this.options = new.target.options;
  }

  override fetch(request: Request): Response {
    const everyone = present(this.ctx);
    const joined = Relay.join(
      request.url,
      provenOf(request),
      membersOf(everyone),
      this.options
    );
    if (Exit.isFailure(joined)) {
      // Turned away at the door, with the status and the reason. A page
      // learns only that it did not connect: a host that closes an accepted
      // socket instead can tell it why, but a socket closed in the same
      // breath as it is accepted was left half-closed by workerd when this
      // was tried.
      const refused = refusalOf(joined);
      return new Response(refused.message, { status: refused.status });
    }
    const { 0: client, 1: server } = new WebSocketPair();
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment(joined.value);
    // The room is told who came in, and the newcomer who is there.
    const now = [...everyone, { member: joined.value, socket: server }];
    deliver(Relay.joined(joined.value, membersOf(now)), now);
    return new Response(null, { status: 101, webSocket: client });
  }

  override webSocketMessage(
    socket: WebSocket,
    data: string | ArrayBuffer
  ): void {
    const from: unknown = socket.deserializeAttachment();
    if (!isMember(from)) {
      return;
    }
    const everyone = present(this.ctx);
    const deliveries = Relay.forward(
      from,
      data,
      membersOf(everyone),
      this.options
    );
    if (Exit.isFailure(deliveries)) {
      const refused = refusalOf(deliveries);
      socket.close(refused.code, refused.reason);
      return;
    }
    deliver(deliveries.value, everyone);
  }

  override webSocketClose(
    socket: WebSocket,
    code: number,
    reason: string
  ): void {
    // The others hear first. A peer that dropped with no close frame comes
    // with 1006, a code `close` may not answer with, and a room that closed
    // first would never be told that the peer left.
    leave(this.ctx, socket);
    // Nothing to forget: the socket was all there was of the peer.
    socket.close(code, reason);
  }

  /**
   * A socket whose peer broke the WebSocket protocol, or sent a frame larger
   * than workerd reads, ends here and not in `webSocketClose`.
   */
  override webSocketError(socket: WebSocket): void {
    leave(this.ctx, socket);
  }
}

/**
 * A room of the relay, as a Durable Object, with the options of `Room`: it
 * admits 8 peers of any names, and messages of 65,536 bytes at most. The
 * Worker's main module exports it by this name, `RelayRoom`, beside its
 * default.
 *
 * @category Models
 */
export class RelayRoom extends Room {}
