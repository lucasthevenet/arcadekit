/** The games of a program and the ways in which an agent reaches them. The panel is one more listener. */
import * as Effect from "effect/Effect"
import type * as Scope from "effect/Scope"
import { answers } from "./agent/answers.js"
import { link } from "./agent/link.js"
import { modelContext, offer } from "./agent/webmcp.js"
import { fromPage, linkOf } from "./agent/wire.js"
import { type Games, games, type Listener } from "./games.js"
import type { TrackOptions } from "./tracking.js"

export interface AgentOptions {
  /**
   * The address of a `DevToolsServer`, such as `http://127.0.0.1:4784`, through which an agent reaches the games. The Vite
   * plugin tells its pages where its server is. `false` is for a program that no server hears of.
   */
  readonly server?: string | false
  /**
   * Offer the tools of the server in the page too, when the browser supports WebMCP. Defaults to true. With `input`, an
   * agent there can also play. For one that comes through a server, the server decides that.
   */
  readonly webMcp?: boolean | { readonly input?: boolean }
}

/** Hear the errors of a page that nobody caught. */
function catching(win: Window, { uncaught }: Games) {
  const gone = new AbortController(), { signal } = gone
  const tell = (what: string, cause: unknown) => cause instanceof Error
    ? uncaught(`${what}: ${cause.message}`, cause.stack) : uncaught(`${what}: ${String(cause)}`, undefined)
  win.addEventListener("error", ({ error, message }) => tell("Uncaught error", error ?? message), { signal })
  win.addEventListener("unhandledrejection", ({ reason }) => tell("Unhandled rejection", reason), { signal })
  return () => gone.abort()
}

/** Follow the games until the scope closes. It throws for an option that cannot be. */
export function hub(
  { server, webMcp = true, ...options }: TrackOptions & AgentOptions, listener: Listener, doc: Document | undefined
): { readonly games: Games; readonly reach: Effect.Effect<void, never, Scope.Scope> } {
  const all = games(options, listener), from = answers(all, () => doc?.hidden ?? false)
  const address = server === false ? undefined : server ?? fromPage(doc), url = address === undefined ? undefined : linkOf(address)
  return {
    games: all,
    reach: Effect.gen(function*() {
      const win = doc?.defaultView, context = webMcp ? modelContext(doc) : undefined
      if (win) yield* Effect.acquireRelease(Effect.sync(() => catching(win, all)), leave => Effect.sync(leave))
      if (context) yield* offer(context, from, typeof webMcp === "object" && webMcp.input === true)
      if (url !== undefined) {
        yield* link(url, all, from, doc ? { host: "browser", title: doc.title || doc.URL } : { host: "server", title: "" })
      }
    })
  }
}
