import { Schema, Stream } from "effect"
import { Rpc, type RpcClient, type RpcClientError, RpcGroup } from "effect/rpc"
import { Input, Message, Scene } from "arcadekit"
import { Command } from "arcadekit/commands"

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

/** What a player does in the panel. The rest it hears from the party service. */
export const Chat = Input.actions("Chat", {
  Say: Input.choice({ text: Text }),
  Join: Input.choice({ party: Schema.String }),
  Leave: Input.button()
})
class Received extends Message.make("Received", { notice: Notice }) {}
class Offline extends Message.make("Offline") {}
class PostFailed extends Message.make("PostFailed", { reason: Failure }) {}

/** One feed per party, so joining another one retires the first. */
const feed = (party: string) => "inbox:" + party

export const ChatPanel = Scene.local({
  name: "ChatPanel",
  model: Schema.Struct({
    party: Schema.NullOr(Schema.String),
    last: Schema.NullOr(Notice),
    failure: Schema.NullOr(Failure),
    online: Schema.Boolean
  }),
  input: Chat,
  accepts: [Received, Offline, PostFailed]
})

export const makePanel = (client: SocialClient) => {
  const inbox = client.Inbox().pipe(
    Stream.map(notice => new Received({ notice })),
    Stream.catch(() => Stream.make(new Offline()))
  )
  return ChatPanel.logic({
    init: () => ({ party: null, last: null, failure: null, online: true }),
    on: {
      Join: ($, { party }) =>
        $.model.party === party ? $ : $.evolve({ party, last: null, online: true })
          .unwatch(feed($.model.party ?? party)).watch(feed(party), inbox),
      Leave: $ =>
        $.model.party === null ? $ : $.evolve({ party: null }).unwatch(feed($.model.party)),
      Say: ($, { text }) => $.evolve({ failure: null }).run(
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
}
