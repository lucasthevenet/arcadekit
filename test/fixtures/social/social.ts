import { Effect, Queue, Schema, Stream } from "effect"
import { Rpc, type RpcClient, type RpcClientError, RpcGroup } from "effect/rpc"
import { Node } from "arcadekit"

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

/** What one party says to this player. It listens for as long as it lives, so leaving the party ends the feed. */
class Inbox extends Node.Service<Inbox>()("Inbox", {
  make: Effect.fnUntraced(function*({ party, client }: { readonly party: string; readonly client: SocialClient }) {
    const last = yield* Node.state<typeof Notice.Type | null>(null)
    const online = yield* Node.state(true)
    yield* Node.fork(client.Inbox().pipe(Stream.runForEach(last.set), Effect.catch(() => online.set(false))))
    return { party, last: last.get, online: online.get }
  })
}) {}

export class ChatPanel extends Node.Service<ChatPanel>()("ChatPanel", {
  make: Effect.fnUntraced(function*({ client }: { readonly client: SocialClient }) {
    const inboxes = yield* Node.group("Inboxes", Inbox)
    const inbox = Effect.map(inboxes.all, ([inbox]) => inbox)
    const failure = yield* Node.state<typeof Failure.Type | null>(null)
    const posts = yield* Queue.make<string>()
    // One line at a time, so they arrive in the order they were said.
    yield* Node.fork(Effect.forever(Effect.flatMap(Queue.take(posts), text => client.PostChat({ text }).pipe(
      Effect.catch(reason => failure.set(reason === "Muted" ? "Muted" : "Unavailable"))
    ))))
    return {
      inbox, failure: failure.get,
      say: (text: string) => Effect.andThen(failure.set(null), Queue.offer(posts, text)),
      join: Effect.fnUntraced(function*(party: string) {
        if ((yield* inbox)?.party === party) return
        yield* inboxes.free()
        yield* inboxes.spawn({ party, client })
      }),
      leave: inboxes.free()
    }
  })
}) {}
