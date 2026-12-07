/**
 * A game's relay on Cloudflare, deployed with Alchemy (https://alchemy.run):
 * the Worker of src/worker.ts, and a Durable Object per room.
 *
 *   cd examples/relay-cloudflare
 *   bun run start             # on this machine, in workerd
 *   bun run alchemy deploy    # to a Cloudflare account
 *
 * It prints the Worker's address. A peer then joins a room of it with
 *
 *   Room.join({ relay: `${url.replace(/^http/, "ws")}/rooms`, room, me })
 */
import * as Cloudflare from "@alchemy.run/cloudflare";
import * as Alchemy from "alchemy";
import { Effect } from "effect";

import Relay from "./src/worker.ts";

export default Alchemy.Stack(
  "arcadekit-relay",
  {
    providers: Cloudflare.providers(),
    // Kept in `.alchemy/` beside this file, which is all `alchemy dev`
    // needs, and no account. A stack that several people or a CI deploy
    // keeps its state in the account instead: `Cloudflare.state()`.
    state: Alchemy.localState(),
  },
  Effect.gen(function* () {
    const relay = yield* Relay;
    return { url: relay.url };
  })
);
