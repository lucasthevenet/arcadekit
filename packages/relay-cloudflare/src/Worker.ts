/**
 * The relay's front door: the Worker every peer connects to, which sends
 * each one on to the Durable Object of the room its address names,
 * `/rooms/<room>?peer=<name>`.
 *
 * It proves who is asking before the room sees the request, and hands the
 * room the name it proved in a header it sets or removes on every request,
 * so a peer cannot set it. The room is reachable only through it.
 */
import * as Relay from "@arcadekit/net/Relay";

/** What the front door needs of the rooms' Durable Object namespace. */
interface Rooms {
  readonly getByName: (name: string) => {
    readonly fetch: (request: Request) => Promise<Response>;
  };
}

/** The rooms' binding, as the front door reads it from the Worker's `env`. */
interface Bound {
  readonly RELAY_ROOMS: Rooms;
}

/**
 * The name of the rooms' binding in the Worker's `env`.
 *
 * @internal
 */
export const ROOMS: keyof Bound = "RELAY_ROOMS";

/**
 * The class Cloudflare makes each room of. The Worker's main module exports
 * it by this name.
 *
 * @internal
 */
export const ROOM_CLASS = "RelayRoom";

/** The header the room reads the proven name from. */
const PROVEN = "x-arcadekit-relay-proven";

/**
 * How a game's relay proves who connects, and what else its Worker answers.
 *
 * @category Options
 */
export interface Options<Env> {
  /**
   * Proves who a peer is from its request, such as from a token or a
   * session: the one name it may use, or `Relay.anyone`. A peer whose
   * address asks for another name is refused with `"not your name"`.
   * Defaults to `Relay.anyone`, which lets anyone take any free name.
   */
  readonly prove?: (
    request: Request,
    env: Env
  ) => Relay.Proven | Promise<Relay.Proven>;
  /**
   * Answers a request before the relay does: a response, or `undefined` to
   * pass the request on. It sees every request, a peer's among them.
   */
  readonly routes?: (
    request: Request,
    env: Env
  ) => Response | undefined | Promise<Response | undefined>;
}

/**
 * A Worker's handler, which a module exports as its default.
 *
 * @category Models
 */
export interface Handler<Env> {
  readonly fetch: (request: Request, env: Env & Bound) => Promise<Response>;
}

/** The room an address names: the last segment of its path, as `Relay.join` reads it. */
const roomOf = (url: string): string => {
  const last =
    new URL(url).pathname.split("/").findLast((part) => part !== "") ?? "";
  try {
    return decodeURIComponent(last);
  } catch {
    // Not a name: the room refuses it as `Relay.join` does.
    return last;
  }
};

/**
 * Makes the relay's Worker, which a game's main module exports as its
 * default, beside `RelayRoom`:
 *
 *   import * as Relay from "@arcadekit/net/Relay";
 *   import { relay } from "@arcadekit/relay-cloudflare";
 *   export { RelayRoom } from "@arcadekit/relay-cloudflare";
 *
 *   export default relay<Env>({
 *     prove: async (request, env) => (await playerOf(request, env)) ?? Relay.anyone,
 *     routes: (request) =>
 *       new URL(request.url).pathname === "/health" ? new Response("ok") : undefined,
 *   });
 *
 * A request that `routes` does not answer and that is no WebSocket is
 * answered with 426.
 *
 * @category Constructors
 */
export const relay = <Env = unknown>(
  options: Options<Env> = {}
): Handler<Env> => ({
  fetch: async (request, env) => {
    const answered = await options.routes?.(request, env);
    if (answered !== undefined) {
      return answered;
    }
    if (request.headers.get("upgrade")?.toLowerCase() !== "websocket") {
      return new Response(
        "This is a relay for arcadekit games. Connect to /rooms/<room>?peer=<name> with a WebSocket.",
        { status: 426 }
      );
    }
    const proven =
      options.prove === undefined
        ? Relay.anyone
        : await options.prove(request, env);
    const headers = new Headers(request.headers);
    if (proven === Relay.anyone) {
      headers.delete(PROVEN);
    } else {
      headers.set(PROVEN, encodeURIComponent(proven));
    }
    return env[ROOMS]
      .getByName(roomOf(request.url))
      .fetch(new Request(request, { headers }));
  },
});

/**
 * The name the front door proved the peer asking holds, as a room reads it.
 *
 * @internal
 */
export const provenOf = (request: Request): Relay.Proven => {
  const proven = request.headers.get(PROVEN);
  return proven === null ? Relay.anyone : decodeURIComponent(proven);
};
