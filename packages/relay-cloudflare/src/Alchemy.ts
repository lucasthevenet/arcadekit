/**
 * Declares the relay with Alchemy (https://alchemy.run): its Worker, and the
 * binding of its rooms' Durable Object namespace.
 *
 *   // alchemy.run.ts
 *   import * as Cloudflare from "@alchemy.run/cloudflare";
 *   import { Relay } from "@arcadekit/relay-cloudflare/alchemy";
 *   import * as Alchemy from "alchemy";
 *   import { Effect } from "effect";
 *
 *   export default Alchemy.Stack(
 *     "my-game",
 *     { providers: Cloudflare.providers(), state: Alchemy.localState() },
 *     Effect.gen(function* () {
 *       const relay = yield* Relay();
 *       return { url: relay.url };
 *     })
 *   );
 *
 * `alchemy dev` runs it on this machine, in workerd, with no Cloudflare
 * account, and `alchemy deploy` deploys it. A peer connects to the Worker's
 * address with `/rooms` after it.
 */
import { join } from "node:path";

import * as Cloudflare from "@alchemy.run/cloudflare";
import type { Effect } from "effect";

import { ROOMS, ROOM_CLASS } from "./Worker.ts";

/**
 * What a game changes of the relay's Worker.
 *
 * @category Options
 */
export interface Props<Env extends Cloudflare.WorkerBindingProps> {
  /**
   * The Worker's main module, for a game that proves who connects, answers
   * more requests or sets the caps of its rooms. It exports `relay(...)` as
   * its default and `RelayRoom` beside it: the package's, re-exported, or a
   * class of its own that extends `Room`. Defaults to the package's own,
   * which proves nothing.
   */
  readonly main?: string;
  /** More bindings, beside the rooms', for the game's own main module. */
  readonly env?: Env;
}

/** The rooms' binding, beside a game's own. */
interface Bound {
  readonly [ROOMS]: Cloudflare.DurableObjectLike;
}

/** The package's own main module, built: the Alchemy CLI strips no types in node_modules. */
const MAIN = join(import.meta.dirname, "..", "dist", "index.js");

/**
 * Declares the relay's Worker, named `name`, and the Durable Object namespace
 * of its rooms, bound in its `env`.
 *
 * @category Constructors
 */
export const Relay = <const Env extends Cloudflare.WorkerBindingProps = {}>(
  name = "Relay",
  props: Props<Env> = {}
): Effect.Effect<
  Cloudflare.Worker<Cloudflare.NormalizedBindings<Env & Bound>>,
  never,
  Cloudflare.Providers
> =>
  Cloudflare.Worker(name, {
    main: props.main ?? MAIN,
    env: Object.assign({}, props.env, {
      [ROOMS]: Cloudflare.DurableObject(ROOM_CLASS),
    }),
  });
