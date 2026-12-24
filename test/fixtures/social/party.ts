import { Effect, Queue, Stream } from "effect"
import { Notice, Social } from "./social.ts"

interface Admission {
  readonly author: string
  /** Bound to this admission. Rejoining creates a new admission. */
  readonly active: () => boolean
  readonly muted: () => boolean
}

// One instance per party, independent of the match roster.
export function party() {
  const members = new Set<(notice: typeof Notice.Type) => void>()
  let next = 0
  return (member: Admission) => Effect.gen(function*() {
    const queue = yield* Queue.dropping<typeof Notice.Type>(64)
    function deliver(notice: typeof Notice.Type) {
      if (member.active() && !Queue.offerUnsafe(queue, notice)) Queue.shutdownUnsafe(queue)
    }
    members.add(deliver)
    yield* Effect.addFinalizer(() => Effect.sync(() => {
      members.delete(deliver)
      Queue.shutdownUnsafe(queue)
    }))
    const handlers = Social.toLayer({
      PostChat: ({ text }) => Effect.gen(function*() {
        if (!member.active()) return yield* Effect.fail("Unavailable" as const)
        if (member.muted()) return yield* Effect.fail("Muted" as const)
        const id = String(++next)
        for (const send of members) send({ _tag: "ChatLine", author: member.author, id, text })
        return { id }
      }),
      Inbox: () => Stream.fromQueue(queue).pipe(Stream.filter(() => member.active()))
    })
    return {
      handlers,
      invite: (partyId: string, invitedBy: string) => deliver({ _tag: "PartyInvite", partyId, invitedBy })
    }
  })
}
