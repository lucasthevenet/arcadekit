import * as Context from "effect/Context"
import * as Effect from "effect/Effect"
import * as Schema from "effect/Schema"
import * as RpcMiddleware from "effect/rpc/RpcMiddleware"
import { Input, Player, type Roster } from "arcadekit"
import { Activation } from "./activation.ts"

/** The authenticated player whose request is being handled. */
export class Sender extends Context.Service<Sender, Player.Active>()("arcadekit/cluster/Sender") {}

export class NotPlaying extends Schema.TaggedError<NotPlaying>()("NotPlaying", {}) {}

/** Mark a request that only a present player may send. Replaces `Message.player`. */
export class Authenticated extends RpcMiddleware.Service<Authenticated, { provides: Sender }>()(
  "arcadekit/cluster/Authenticated", { error: NotPlaying }
) {}

export const Caller = Context.Reference<Player.Id | null>("arcadekit/cluster/Caller", { defaultValue: () => null })

/** Send requests as this player. A server host would set it from the connection instead. */
export const as = (id: Player.Id) => Effect.provideService(Caller, id)

/** This tick's membership. */
export const roster: Effect.Effect<Roster.Roster, never, Activation> =
  Effect.map(Activation, scene => scene.roster())

/** Declare the controls this scene samples. Hosts read it from the definition to bind devices. */
export const Controls = Context.Reference<Input.Layout>("arcadekit/cluster/Controls", { defaultValue: () => Input.empty })

/** Read one player's sample. Absent players give neutral controls. */
export const controls = <L extends Input.Layout>(layout: L): Effect.Effect<
  (id: Player.Id) => Effect.Effect<Input.State<L>>, never, Activation
> => Effect.map(Activation, scene => id =>
  Effect.sync(() => Input.sample(layout, scene.controls(id) as Partial<Input.State<L>> | undefined)))
