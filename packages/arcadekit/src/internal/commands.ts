import * as Exit from "effect/Exit"
import * as Context from "effect/Context"
import * as Effect from "effect/Effect"
import * as Scope from "effect/Scope"
import * as Command from "../commands/Command.js"
import type { Subscription } from "../commands/Subscription.js"
import type * as Scene from "../Scene.js"
import type { Frame, State } from "./nodes.js"

export const Offline = Context.Reference<boolean>("arcadekit/Offline", { defaultValue: () => false })

export const Fixtures = Context.Reference<Readonly<Record<string, ((props: never) => unknown) | undefined>>>(
  "arcadekit/Replay/Fixtures", { defaultValue: () => ({}) }
)

type Reply = { readonly _tag: string }
type Feeds = (state: never) => readonly (Subscription<Reply, unknown> | false | undefined)[]

/** Owned by one live generation. Capture dependencies at open, never in a
 * caller's step fiber. Pure simulation, playback and prediction have no owner. */
export function commands(scene: Scene.Any, receive: (message: unknown) => void) {
  return Effect.gen(function*() {
    const offline = yield* Offline
    const scope = yield* Scope.fork(yield* Effect.scope)
    const context = (yield* Effect.context<never>()) as Context.Context<unknown>
    const feeds = scene.subscriptions as Feeds | undefined
    let owner: Command.Owner<Reply | void> | undefined
    let failure: unknown
    let live = true
    let initialized = false
    function deliver(message: Reply | void) {
      if (!live || message === undefined) return
      const declaration = scene.spec.messages?.find(a => a.tag === message._tag)
      if (!declaration || declaration.source !== undefined) throw new TypeError("Expected a trusted command reply")
      receive(message)
    }
    function commit(state: State, frame?: Pick<Frame, "commands">) {
      if (offline || (!frame && initialized)) return Effect.void
      initialized = true
      const requests = frame?.commands?.filter(c => c instanceof Command.Request)
      if (!feeds && !requests?.length && !failure) return Effect.void
      return Effect.gen(function*() {
        if (!live) return
        if (failure) throw failure
        owner ??= yield* Command.open(deliver, { onDefect: cause => { failure = cause } })
        if (feeds) yield* owner.subscriptions(feeds(state as never).filter(feed => !!feed))
        for (const request of requests ?? []) yield* owner.run(request)
      }).pipe(Scope.provide(scope), Effect.provideContext(context), Effect.orDie)
    }
    function detach() { live = false }
    yield* Effect.addFinalizer(() => Effect.sync(detach))
    return { commit, detach, close: Effect.suspend(() => {
      detach()
      return Scope.close(scope, Exit.void)
    }) }
  })
}
export type Commands = Effect.Success<ReturnType<typeof commands>>
