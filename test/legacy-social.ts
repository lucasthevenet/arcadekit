/**
 * The chat panel on the old runtime, for the tests of that runtime. The RPC group, the party and the socket stay
 * the example's; only the scene is copied here. It goes in phase 6 with `Scene.define`.
 */
import { Schema, Stream } from "effect"
import type { RpcClient, RpcClientError } from "effect/rpc"
import { Message, Scene } from "arcadekit"
import { Command, Subscription } from "arcadekit/commands"
import { Notice, Social } from "../examples/social/social.ts"

const Failure = Schema.Literals(["Muted", "Unavailable"])
const Text = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(280))

type SocialClient = RpcClient.FromGroup<typeof Social, RpcClientError.RpcClientError>

export class SubmitChat extends Message.make("SubmitChat", { input: { text: Text } }) {}
class Received extends Message.make("Received", { input: { notice: Notice } }) {}
class Offline extends Message.make("Offline") {}
class PostFailed extends Message.make("PostFailed", { input: { reason: Failure } }) {}

const ChatPanel = Scene.define({
  name: "ChatPanel",
  model: Schema.Struct({
    last: Schema.NullOr(Notice),
    failure: Schema.NullOr(Failure),
    online: Schema.Boolean
  }),
  messages: [SubmitChat, Received, Offline, PostFailed]
})

export const makePanel = (client: SocialClient) => ChatPanel.logic({
  init: () => ({ last: null, failure: null, online: true }),
  subscriptions: () => [
    Subscription.make("social", client.Inbox().pipe(
      Stream.map(notice => new Received({ notice })),
      Stream.catch(() => Stream.make(new Offline()))
    ))
  ],
  update: {
    SubmitChat: ($, { text }) => $.evolve({ failure: null }).run(
      Command.make("social.post", client.PostChat({ text })).pipe(
        Command.serial("social.post"),
        Command.match({
          onSuccess: () => undefined,
          onFailure: reason => new PostFailed({ reason: reason === "Muted" ? "Muted" : "Unavailable" })
        })
      )
    ),
    Received: ($, { notice }) => $.evolve({ last: notice }),
    Offline: $ => $.evolve({ online: false }),
    PostFailed: ($, { reason }) => $.evolve({ failure: reason })
  }
})
