/**
 * The relay of an arcadekit game on Cloudflare: a Worker, the front door
 * every peer connects to, and a Durable Object per room, which calls
 * `@arcadekit/net/Relay`.
 *
 * Its default export is the Worker of a relay that proves nothing of who
 * connects, `Relay.anyone`, and answers nothing else. `@arcadekit/relay-cloudflare/alchemy`
 * declares it with Alchemy, with this module as its main, so a game that
 * needs nothing more writes only its `alchemy.run.ts`. A game that proves
 * who connects, or answers more requests, writes a main module of its own:
 *
 *   export { RelayRoom } from "@arcadekit/relay-cloudflare";
 *   export default relay<Env>({ prove, routes });
 */
import { relay } from "./Worker.ts";

export { RelayRoom } from "./Room.ts";
export type { Handler, Options } from "./Worker.ts";
export { relay };

/** The relay with no proof and no routes: anyone may take any free name. */
export default relay();
