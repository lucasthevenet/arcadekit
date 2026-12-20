import { Schema, Stream } from "effect"
import { Rpc, type RpcClient, type RpcClientError, RpcGroup } from "effect/rpc"
import { Message, Scene } from "arcadekit"
import { Command, Subscription } from "arcadekit/commands"

const Failure = Schema.Literals(["Muted", "Unavailable"])
const Text = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(280))
export const Notice = Schema.Union([
  Schema.TaggedStruct("ChatLine", { id: Schema.String, author: Schema.String, text: Text }),
  Schema.TaggedStruct("PartyInvite", { partyId: Schema.String, invitedBy: Schema.String })
])

export const Social = RpcGroup.make(
  Rpc.make("PostChat", {
    payload: { text: Text },
    success: Schema.Struct({ id: Schema.String }),
    error: Failure
  }),
  Rpc.make("Inbox", { success: Notice, stream: true })
)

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
