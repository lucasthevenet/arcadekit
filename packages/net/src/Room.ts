/**
 * A room is where a program meets other peers. It joins one while its game
 * runs, stays in it across matches, and may be in several at once, such as a
 * party and a match:
 *
 *   const room = yield* Room.join({
 *     relay: "wss://relay.example.com/rooms",
 *     room: "blue",
 *     me: "ada",
 *   })
 *   room.members                                // ["ada", "grace"]
 *   const channel = yield* room.channel("duel")
 *   yield* channel.send(bytes)                  // to everyone with "duel" open
 *   yield* channel.send(bytes, { to: "grace" }) // to grace alone
 *   yield* channel.receive()                    // what they said, and who came and went
 *
 * A room is a value, which lasts as long as the scope it is joined in. It
 * goes over one socket, or whatever else carries bytes, and so does every
 * channel of it. A channel is a conversation of its own: a session plays
 * over one, with `Session.connect`, the next match over another, and what is
 * said on one never reaches another. A room outlives the sessions played in
 * it.
 *
 * - `Room.join` joins a room of a relay, `@arcadekit/net/Relay`, over a
 *   WebSocket.
 * - `Room.joinBroadcastChannel` joins the tabs, windows and workers of one
 *   browser.
 * - `Room.fromWire` joins over anything else that carries bytes and text.
 * - `Hub.make`, of `@arcadekit/net/Hub`, is an in-memory network for tests,
 *   which delays and reorders what is sent through it as it is told.
 *
 * A room says who is in it, as its relay says. A channel says who has it
 * open: opening one is said to the room, and each peer with that channel
 * open answers, so the two see each other come to it, whichever opened it
 * first. A session that hears a peer came sends again what that peer missed,
 * so a peer that opens a channel late loses nothing. What arrives for a
 * channel this peer doesn't have open is dropped.
 */
import {
  Cause,
  Data,
  Deferred,
  Effect,
  Exit,
  Option,
  Queue,
  Schedule,
  Scope,
  Stream,
} from "effect";
import { Socket } from "effect/socket";

import * as Message from "./Message.ts";
import * as Relay from "./Relay.ts";

/**
 * A room this peer is in, from `Room.join`, `Room.joinBroadcastChannel`,
 * `Room.fromWire` or a hub's `join`.
 *
 * @category Models
 */
export interface Room {
  /** This peer's name, as the others know it. */
  readonly me: string;
  /**
   * Who is in the room, this peer too, in order of name, as the relay, or
   * whatever carries the room, has said.
   */
  readonly members: readonly string[];
  /**
   * Who is in the room now, then each time that changes, until the room is
   * let go, when the Stream ends. It fails with `Room.Closed` once the
   * room's socket has closed for good. A reader that is behind gets who is
   * in it last.
   *
   *   Stream.runForEach(room.changes, (members) => show(members))
   */
  readonly changes: Stream.Stream<readonly string[], Closed>;
  /**
   * Opens a channel of the room in the current scope, and closes it when that
   * scope closes. The others with that channel open are told this peer came
   * to it, and then that it went. A channel closed may be opened again under
   * its name, for a peer that comes back to it: a name is one conversation,
   * and two of them in one room have two names. What a peer still in the
   * earlier conversation says under that name is heard in the new one, so a
   * new match takes a new name. It dies only when this room has a channel of
   * that name open.
   */
  readonly channel: (
    name: string
  ) => Effect.Effect<Channel, never, Scope.Scope>;
}

/**
 * A channel of a room: what a session or anything else that speaks in the
 * room says to the others with the same channel open. Its two calls
 * don't wait, so a tick that uses them stays one synchronous step.
 *
 * Both fail with `Room.Closed` once the room's socket has closed for good,
 * and die once the channel or its room has been let go.
 *
 * @category Models
 */
export interface Channel {
  /**
   * Sends bytes to every other peer in the room that has this channel open,
   * or, with `to`, to that peer alone. The room reads nothing of them. A
   * relay and a hub carry them to that peer alone, and a room that every
   * frame reaches, such as the tabs' `BroadcastChannel`, drops them on
   * arrival at every other.
   */
  readonly send: (
    bytes: Uint8Array,
    options?: { readonly to?: string }
  ) => Effect.Effect<void, Closed>;
  /**
   * Returns what arrived on this channel since the last call, in arrival
   * order, and removes it: what another peer said, and a notice of each peer
   * that came to the channel, `joined`, and of each that went from it or
   * from the room, `left`.
   */
  readonly receive: () => Effect.Effect<
    readonly (Said | Message.Notice)[],
    Closed
  >;
}

/**
 * What another peer said on a channel: its name, which a relay vouches for,
 * and its bytes, as it sent them.
 *
 * @category Models
 */
export interface Said {
  readonly from: string;
  readonly bytes: Uint8Array;
}

/**
 * Anything that carries bytes and text to the other peers: a WebSocket to a
 * relay that forwards each frame to the others in a room, a data channel, or
 * a port. A room sends its envelopes as bytes, and a relay's notices come as
 * text.
 *
 * @category Models
 */
export interface Wire {
  /** Sends bytes to every other peer. */
  readonly send: (bytes: Uint8Array<ArrayBuffer>) => void;
  /**
   * Calls `onData` with each frame that arrives from another peer: bytes as
   * a `Uint8Array` and text as a string, as they were sent. Returns a
   * function that stops listening.
   */
  readonly listen: (onData: (data: string | Uint8Array) => void) => () => void;
}

/**
 * A room's socket is closed for good: it never opened, the relay refused it,
 * or the network was gone for longer than `reconnectFor`. `Room.join` fails
 * with it when the relay doesn't let this peer in, and the `send` and
 * `receive` of each channel fail with it from then on. The tick that uses
 * a channel fails with it too, and so does `Driver.run`, instead of the game
 * waiting for messages that can never arrive. The relay tells the other peers
 * that this one left.
 *
 * @category Errors
 */
export class Closed extends Data.TaggedError("RoomClosed")<{
  /** The address the socket was opened to. */
  readonly url: string;
  /** The WebSocket close code: 1006 when the connection was lost or never established. */
  readonly code: number;
  /** The reason given by whoever closed the socket, if any: a relay explains why it refused. */
  readonly reason: string;
}> {
  override get message(): string {
    return `The room's socket to ${this.url} is closed (code ${this.code}${this.reason === "" ? "" : `: ${this.reason}`}). Every message has to arrive, so nothing can go on over it.`;
  }
}

/** A channel this peer has open: what arrived on it, and who is on it. */
interface Open {
  /** How many times this peer has opened or closed it: odd, while it is open. */
  readonly toggles: number;
  readonly inbox: (Said | Message.Notice)[];
  /** Per other peer, the greatest count of toggles heard from it. */
  readonly heard: Map<string, number>;
}

/** A room as a carrier makes it: the room, and what the carrier tells it. */
interface Made {
  readonly room: Room;
  /** Takes a frame that arrived: an envelope in bytes, or a notice in text. */
  readonly hear: (data: string | Uint8Array) => void;
  /**
   * Ends the room for good, once what carries it closed: its channels fail
   * with the cause from then on. Ending it again does nothing.
   */
  readonly end: (cause: Cause.Cause<Closed>) => void;
}

const byName = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/**
 * Makes a room that sends with `send`, and that a carrier hands each frame
 * it hears. It is let go when the current scope closes. `heldBy` says what
 * carries it, for what a use after that dies with. `letIn` is called each
 * time the relay says it let this peer in.
 */
const make = (
  me: string,
  send: (bytes: Uint8Array<ArrayBuffer>) => void,
  heldBy: string,
  letIn: () => void = () => {}
): Effect.Effect<Made, never, Scope.Scope> =>
  Effect.gen(function* () {
    // Undefined while the room may be used: then let go, or closed for good.
    let ended: Exit.Exit<void, Closed> | undefined;
    const over = Deferred.makeUnsafe<void, Closed>();
    const members = new Set([me]);
    const channels = new Map<string, Open>();
    // Per channel's name, how many times this peer has opened or closed it.
    const toggled = new Map<string, number>();
    // Who hears that the members changed.
    const listeners = new Set<() => void>();

    const finish = (exit: Exit.Exit<void, Closed>): void => {
      if (ended === undefined) {
        ended = exit;
        Deferred.doneUnsafe(over, exit);
      }
    };
    yield* Effect.addFinalizer(() => Effect.sync(() => finish(Exit.void)));

    const say = (
      channel: string,
      toggles: number,
      bytes?: Uint8Array,
      to?: string
    ) => {
      if (ended === undefined) {
        const envelope = Message.encodeEnvelope({
          from: me,
          ...(to === undefined ? {} : { to }),
          channel,
          toggles,
          ...(bytes === undefined ? {} : { bytes }),
        });
        // The room counts in whole numbers, so an envelope it can't write is
        // a defect of its own.
        if (Exit.isSuccess(envelope)) {
          send(envelope.value);
        } else {
          finish(Exit.die(Cause.squash(envelope.cause)));
        }
      }
    };

    /** Forgets where a peer is on every channel: one it had open hears it left. */
    const forget = (peer: string): void => {
      for (const open of channels.values()) {
        const was = open.heard.get(peer);
        open.heard.delete(peer);
        if (was !== undefined && was % 2 === 1) {
          open.inbox.push({ left: peer });
        }
      }
    };

    const hearNotice = (notice: Message.Notice): void => {
      if ("left" in notice) {
        members.delete(notice.left);
        forget(notice.left);
      } else if (notice.joined === me) {
        // Let in, again or for the first time: the relay says next who is
        // here, and each of them where it is.
        for (const peer of members) {
          if (peer !== me) {
            forget(peer);
          }
        }
        members.clear();
        members.add(me);
        letIn();
      } else {
        // A peer new to the room, or back after its socket dropped, hears
        // where this one is on each channel, and says where it is. What it
        // said before it went was forgotten when the room heard it left.
        members.add(notice.joined);
        for (const [name, open] of channels) {
          say(name, open.toggles, undefined, notice.joined);
        }
      }
      for (const listener of Array.from(listeners)) {
        listener();
      }
    };

    const hear = (data: string | Uint8Array): void => {
      if (ended !== undefined) {
        return;
      }
      if (typeof data === "string") {
        const notice = Message.decodeNotice(data);
        if (Exit.isSuccess(notice)) {
          hearNotice(notice.value);
        }
        return;
      }
      // Nothing that comes off a wire is trusted: what isn't an envelope is
      // dropped.
      const envelope = Message.decodeEnvelope(data);
      if (Exit.isFailure(envelope)) {
        return;
      }
      const { from, to, channel, toggles, bytes } = envelope.value;
      const open = channels.get(channel);
      // For another member: a carrier that reaches everyone brought it.
      if (
        from === me ||
        open === undefined ||
        (to !== undefined && to !== me)
      ) {
        return;
      }
      const known = open.heard.get(from) ?? 0;
      // Said before the peer closed the channel and opened it again: that
      // conversation is over.
      if (toggles < known) {
        return;
      }
      if (toggles > known) {
        open.heard.set(from, toggles);
        if (toggles % 2 === 1) {
          // Came to the channel: it alone hears that this peer is on it too.
          open.inbox.push({ joined: from });
          say(channel, open.toggles, undefined, from);
        } else if (known % 2 === 1) {
          open.inbox.push({ left: from });
        }
      }
      if (bytes !== undefined) {
        open.inbox.push({ from, bytes });
      }
    };

    /** What a channel's calls run first: it dies once let go, and fails once closed. */
    const use = (name: string, open: Open): Effect.Effect<void, Closed> =>
      Effect.suspend(() => {
        if (channels.get(name) !== open) {
          return Effect.die(
            new Error(
              `The channel "${name}" was used after the scope it was opened in had ended. Open it again with room.channel, in a scope that lasts as long as it is used.`
            )
          );
        }
        if (ended === undefined) {
          return Effect.void;
        }
        return Exit.isFailure(ended)
          ? ended
          : Effect.die(
              new Error(
                `The channel "${name}" was used after its room, ${heldBy}, was let go. It would hear nothing for ever: join the room in a scope that lasts as long as its channels are used.`
              )
            );
      });

    const sorted = (): string[] => Array.from(members).toSorted(byName);

    const room: Room = {
      me,
      get members() {
        return sorted();
      },
      changes: Stream.callback<readonly string[], Closed>(
        (queue) => {
          // Who was in the room when it was last handed.
          let told: string | undefined;
          const tell = (): void => {
            const now = sorted();
            if (now.join("\n") !== told) {
              told = now.join("\n");
              Queue.offerUnsafe(queue, now);
            }
          };
          return Effect.acquireRelease(
            Effect.sync(() => {
              tell();
              listeners.add(tell);
            }),
            () =>
              Effect.sync(() => {
                listeners.delete(tell);
              })
          ).pipe(
            Effect.andThen(Effect.exit(Deferred.await(over))),
            Effect.flatMap((exit) =>
              Exit.isSuccess(exit)
                ? Queue.end(queue)
                : Queue.failCause(queue, exit.cause)
            )
          );
        },
        { bufferSize: 1, strategy: "sliding" }
      ),
      channel: (name) =>
        Effect.suspend(() =>
          channels.has(name)
            ? Effect.die(
                new Error(
                  `The room has a channel named "${name}" open already. A name is one conversation: open the channel once, and give another conversation a name of its own.`
                )
              )
            : Effect.map(
                Effect.acquireRelease(
                  Effect.sync(() => {
                    const toggles = (toggled.get(name) ?? 0) + 1;
                    toggled.set(name, toggles);
                    const open: Open = { toggles, inbox: [], heard: new Map() };
                    channels.set(name, open);
                    // The others with it open answer, and say where they are.
                    say(name, toggles);
                    return open;
                  }),
                  (open) =>
                    Effect.sync(() => {
                      channels.delete(name);
                      toggled.set(name, open.toggles + 1);
                      say(name, open.toggles + 1);
                    })
                ),
                (open): Channel => ({
                  send: (bytes, options) =>
                    Effect.andThen(
                      use(name, open),
                      Effect.sync(() =>
                        say(name, open.toggles, bytes, options?.to)
                      )
                    ),
                  receive: () =>
                    Effect.andThen(
                      use(name, open),
                      Effect.sync(() => open.inbox.splice(0))
                    ),
                })
              )
        ),
    };
    return {
      room,
      hear,
      end: (cause) => finish(Exit.failCause(cause)),
    };
  });

/**
 * Joins a room over anything that carries bytes and text, in the current
 * scope, and stops listening when the scope closes. It sends what its
 * channels say as the bytes `Message.encodeEnvelope` writes. It reads
 * arriving bytes with `Message.decodeEnvelope`, and arriving text as a
 * relay's notice with `Message.decodeNotice`, and drops what is neither,
 * since nothing that comes off a wire is trusted.
 *
 *   const room = yield* Room.fromWire(wire, { me: "ada" })
 *
 * The wire must deliver every frame, in any order. A WebSocket does, and a
 * data channel must be configured to.
 *
 * Its channels die when they are used after its scope closed. It
 * authenticates no sender, and doesn't report that its wire closed. It
 * knows who is in the room only from the notices the wire carries, and
 * doesn't tell the other peers that this one joined or left, unless your
 * code sends them a `Message.Notice`.
 *
 * @category Constructors
 */
export const fromWire = (
  wire: Wire,
  options: { readonly me: string }
): Effect.Effect<Room, never, Scope.Scope> =>
  Effect.gen(function* () {
    const made = yield* make(options.me, wire.send, "a room over a wire");
    yield* Effect.acquireRelease(
      Effect.sync(() => wire.listen(made.hear)),
      (stop) => Effect.sync(stop)
    );
    return made.room;
  });

/**
 * Joins the room of the tabs, windows and workers of one browser, or the
 * threads of one process, over a `BroadcastChannel` of that name. Every peer
 * that joins the same name hears every other. It needs no server, and
 * doesn't reach other machines. `me` is this peer's name, as its sessions
 * have it.
 *
 * The channel opens in the current scope, and closes with it. A channel of
 * the room used after that dies and says so.
 *
 * As a relay does, it tells the other peers that this one joined when the
 * room opens, and that it left when it closes, and each peer that hears a
 * new one tells it that it is there. `Browser.runMain` closes it when the
 * page is closed for good. A tab that is killed, or a worker that is
 * terminated, says nothing.
 *
 * Unlike a relay, nothing authenticates the sender here. A peer can send a
 * message in another peer's name, and the peers then stop as drifted.
 *
 * @category Constructors
 */
export const joinBroadcastChannel = (
  name: string,
  options: { readonly me: string }
): Effect.Effect<Room, never, Scope.Scope> =>
  Effect.gen(function* () {
    const { me } = options;
    const channel = yield* Effect.acquireRelease(
      Effect.sync(() => new BroadcastChannel(name)),
      (made) =>
        Effect.sync(() => {
          made.postMessage(Message.encodeNotice({ left: me }));
          made.close();
        })
    );
    // Who has said it is here. A peer says it again for each one new to it,
    // which the others knew of.
    const here = new Set<string>();
    // Closed before the channel, which says this peer left as it closes.
    const room = yield* fromWire(
      {
        send: (bytes) => channel.postMessage(bytes),
        listen(onData) {
          channel.onmessage = ({ data }: MessageEvent<unknown>) => {
            if (typeof data === "string") {
              const notice = Message.decodeNotice(data);
              const told = Exit.isSuccess(notice) ? notice.value : undefined;
              if (told !== undefined && "joined" in told) {
                if (here.has(told.joined)) {
                  return;
                }
                here.add(told.joined);
                channel.postMessage(Message.encodeNotice({ joined: me }));
              } else if (told !== undefined) {
                here.delete(told.left);
              }
              onData(data);
            } else if (data instanceof Uint8Array) {
              onData(data);
            }
          };
          return () => {
            channel.onmessage = null;
          };
        },
      },
      { me }
    );
    channel.postMessage(Message.encodeNotice({ joined: me }));
    return room;
  });

/**
 * Options for a room of a relay, over a WebSocket.
 *
 * @category Options
 */
export interface JoinOptions {
  /**
   * The relay's address, to which the room and this peer's name are added
   * as `Relay.address` adds them: `"wss://relay.example.com/rooms"`.
   */
  readonly relay: string;
  /** The room's name. */
  readonly room: string;
  /** This peer's name, which the relay holds it to. */
  readonly me: string;
  /**
   * How long it keeps trying to connect again once its socket has dropped, in
   * milliseconds. Defaults to 30,000. With 0 it never does, and a socket that
   * drops closes the room for this peer. A name taken as it first comes in is
   * tried again for a second whatever it says, as `Room.join` tells.
   */
  readonly reconnectFor?: number;
}

/** How long it waits before it connects again to a relay it has heard from. */
const FIRST_WAIT = "50 millis";

/**
 * How long a peer coming in tries again a name the relay says is taken: the
 * name may be its own, held by a socket of a room let go just before, whose
 * close the relay hasn't seen yet. On one machine that takes a few
 * milliseconds, and across the internet about a round trip: a second covers
 * both with room to spare, and refuses a name another peer holds while its
 * player still waits on it. It tries again after 10 ms, then twice as long
 * each time, up to 200 ms apart.
 */
const TAKEN_FOR = "1 second";

/**
 * Whether a relay refused a socket for a reason a new one would meet too. A
 * name that is taken is not, for a socket that connects again: the relay may
 * not have seen the old one close yet.
 */
const refused = (code: number, reason: string, again: boolean): boolean =>
  code === 1007 ||
  code === 1009 ||
  (code === 1008 && !(again && reason === "name taken"));

/** Whether a relay refused a socket because its name is taken. */
const taken = (code: number, reason: string): boolean =>
  code === 1008 && reason === "name taken";

/** The close code and reason a socket ended with: 1006 when it was lost. */
const endOf = (
  error: Socket.SocketError
): { readonly code: number; readonly reason: string } =>
  error.reason._tag === "SocketCloseError"
    ? { code: error.reason.code, reason: error.reason.closeReason ?? "" }
    : { code: 1006, reason: "" };

/**
 * Joins a room of a relay, over a WebSocket to it, in the current scope. It
 * succeeds once the relay has let this peer in, and fails with `Room.Closed`
 * otherwise, with the relay's reason, such as `"name taken"` or
 * `"room full"`. The relay says who else is there right after, and `members`
 * and `changes` give them as it does:
 *
 *   const room = yield* Room.join({
 *     relay: "wss://relay.example.com/rooms",
 *     room: "blue",
 *     me: "ada",
 *   })
 *
 * - The socket closes when the scope closes. A channel of the room used after
 *   that dies and says so.
 * - What its channels say goes into the socket as they say it, while the
 *   socket is open, and the socket sends all it was handed, in order, before
 *   it closes. So a scope closed right after something was said, as a host
 *   that has just left its game closes it, loses none of it: each of its
 *   peers gets every turn the host sent, and its farewell after them.
 *   Closing waits for nothing, and so takes no timeout: the room holds back
 *   nothing the socket could take, and what the socket was handed is its to
 *   send.
 * - When a socket that was open drops, it connects again, waiting longer each
 *   time, up to two seconds, for as long as `reconnectFor` says. What is sent
 *   meanwhile is buffered, and what was on its way as it dropped may be
 *   lost. The relay tells the room it joined again, each channel hears the
 *   peers on it come back, and the sessions send each other again what was
 *   lost. Once it hears from the relay again, a later drop is given the whole
 *   of `reconnectFor` again. A scope that closes while no socket is open
 *   closes at once, and what was buffered is dropped.
 * - A page that is closed promises nothing: the browser may end its socket
 *   before the socket sends what it holds. `pagehide` is the last a page
 *   hears, and what is said then may be lost too.
 * - A name that is taken is tried again, since the relay may not have seen
 *   the socket that held it close yet: for as long as `reconnectFor` says
 *   when it connects again, and for a second as it first comes in, as when a
 *   room is let go and joined again at once under its name, whatever
 *   `reconnectFor` says. That is when the relay closes the socket with 1008
 *   and the reason `"name taken"`, as a host that closes it with the
 *   `Relay.Refused`'s code and reason does. The relay can't tell that from a
 *   name another peer holds, so `Room.join` refuses one of those a second or
 *   so after it is asked, not at once. A host that turns the peer away at
 *   the door, with an HTTP status, as the kit's Cloudflare room does, tells
 *   the room nothing: it fails at once with 1006, and a name taken as it
 *   comes in is not tried again there.
 * - The `send` and `receive` of its channels fail with `Room.Closed`, with
 *   the close code and the relay's reason, once the socket closes for good:
 *   when the relay closed it for any other reason, or when it could not
 *   connect again in time. `changes` fails with it too.
 * - A relay of an earlier `@arcadekit/net` never says it let this peer in,
 *   so `Room.join` to one waits for ever. A game deploys its relay again
 *   with its pages.
 *
 * It opens its sockets with the `Socket.WebSocketConstructor` of
 * `effect/socket` where one is provided, and otherwise with the standard
 * `WebSocket`, available in pages, workers and Node 22.
 *
 * @category Constructors
 */
export const join = (
  options: JoinOptions
): Effect.Effect<Room, Closed, Scope.Scope> =>
  Effect.gen(function* () {
    const url = Relay.address(options.relay, {
      room: options.room,
      peer: options.me,
    });
    const reconnectFor = options.reconnectFor ?? 30_000;
    const backoff = Schedule.min([
      Schedule.exponential("100 millis"),
      Schedule.spaced("2 seconds"),
    ]).pipe(Schedule.upTo({ duration: reconnectFor }));
    // What it opens is let go at once when the relay doesn't let it in.
    const scope = yield* Scope.fork(yield* Effect.scope, "sequential");
    const opening = Effect.gen(function* () {
      const construct = yield* Option.match(
        yield* Effect.serviceOption(Socket.WebSocketConstructor),
        {
          onNone: () =>
            Effect.provide(
              Effect.service(Socket.WebSocketConstructor),
              Socket.layerWebSocketConstructorGlobal
            ),
          onSome: Effect.succeed,
        }
      );
      // The socket it dialed last, and the last one that opened. What the
      // room says goes into that one as it says it, while it is open, and
      // waits in `unsent`, in order, until one opens: the room holds nothing
      // back from a socket that could take it, so closing the room's scope
      // leaves nothing behind that the socket was not handed.
      let dialed: Socket.WebSocketLike | undefined;
      let open: Socket.WebSocketLike | undefined;
      const unsent: Uint8Array<ArrayBuffer>[] = [];
      const write = (bytes: Uint8Array<ArrayBuffer>): void => {
        if (open?.readyState === 1) {
          open.send(bytes);
        } else {
          unsent.push(bytes);
        }
      };
      const socket = yield* Effect.provideService(
        Socket.makeWebSocket(url),
        Socket.WebSocketConstructor,
        (address, protocols) => {
          dialed = construct(address, protocols);
          return dialed;
        }
      );
      const admitted = Deferred.makeUnsafe<void, Closed>();
      // Whether the relay has let this peer in, on any socket.
      let inside = false;
      const room = yield* make(
        options.me,
        write,
        `the room "${options.room}" of ${options.relay}`,
        () => {
          inside = true;
          Deferred.doneUnsafe(admitted, Exit.void);
        }
      );

      let opened = false;
      // Whether this socket connects again after one dropped, and whether
      // the relay has said anything to it.
      let again = false;
      let heard = false;
      const reconnects = (error: Socket.SocketError): boolean => {
        const { code, reason } = endOf(error);
        return opened && reconnectFor > 0 && !refused(code, reason, again);
      };
      const dial = Effect.scoped(
        Effect.gen(function* () {
          again = opened;
          heard = false;
          const { pull } = yield* socket.reader;
          opened = true;
          open = dialed;
          for (const bytes of unsent.splice(0)) {
            write(bytes);
          }
          return yield* Effect.forever(
            Effect.map(pull, (frames) => {
              heard = true;
              for (const frame of frames) {
                room.hear(frame);
              }
            })
          );
        })
      );
      // A name taken as it first comes in, before the relay let it in: a
      // socket the relay refused so counts as never open, and the name is
      // tried again for `TAKEN_FOR`, soon and then less often.
      const firstTaken = (error: Socket.SocketError): boolean => {
        const { code, reason } = endOf(error);
        return !inside && taken(code, reason);
      };
      yield* dial.pipe(
        Effect.retry({
          schedule: backoff,
          while: (error) => !heard && reconnects(error),
        }),
        Effect.retry({
          schedule: Schedule.spaced(FIRST_WAIT),
          while: (error) => heard && reconnects(error),
        }),
        Effect.tapError((error) =>
          Effect.sync(() => {
            if (firstTaken(error)) {
              opened = false;
            }
          })
        ),
        Effect.retry({
          schedule: Schedule.min([
            Schedule.exponential("10 millis"),
            Schedule.spaced("200 millis"),
          ]).pipe(Schedule.upTo({ duration: TAKEN_FOR })),
          while: firstTaken,
        }),
        Effect.catchCause((cause) =>
          Effect.sync(() => {
            // Stopped because the room is let go: nothing closed.
            if (Cause.hasInterruptsOnly(cause)) {
              return;
            }
            const squashed = Cause.squash(cause);
            const ending = Socket.isSocketError(squashed)
              ? Cause.fail(new Closed({ url, ...endOf(squashed) }))
              : Cause.die(squashed);
            room.end(ending);
            Deferred.doneUnsafe(admitted, Exit.failCause(ending));
          })
        ),
        Effect.forkScoped
      );
      yield* Deferred.await(admitted);
      return room.room;
    });
    return yield* Scope.provide(opening, scope).pipe(
      Effect.onError((cause) => Scope.close(scope, Exit.failCause(cause)))
    );
  });
