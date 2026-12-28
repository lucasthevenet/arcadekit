/** Development tools for every game that `vite dev` serves, without a change to the game. */
import * as Cause from "effect/Cause"
import * as Effect from "effect/Effect"
import * as Fiber from "effect/Fiber"
import * as Layer from "effect/Layer"
import type * as DevTools from "../DevTools.js"
import { metaName } from "../agent/wire.js"
import * as DevToolsServer from "./DevToolsServer.js"

export interface Options extends DevToolsServer.Options {
  /** Show the panel, with these options. Defaults to true. An agent reads the games without it too. */
  readonly panel?: boolean | Pick<DevTools.Options, "open" | "tab" | "position" | "maxTicks">
  /** Offer the tools in the page too, when the browser supports WebMCP. Defaults to true. `input` counts for them as well. */
  readonly webMcp?: boolean
}

/** What this plugin is to Vite. It is written out, so that a project without Vite does not need its types. */
export interface Plugin {
  readonly name: string
  readonly apply: (config: unknown, env: { readonly command: string; readonly isPreview?: boolean }) => boolean
  readonly configResolved: (config: { readonly base: string }) => void
  readonly resolveId: (id: string) => string | undefined
  readonly load: (id: string) => string | undefined
  readonly configureServer: (server: DevServer) => void
  readonly transformIndexHtml: () => Promise<Tag[]>
}

/** The part of a development server of Vite that the plugin uses. */
export interface DevServer {
  readonly config: { readonly logger: { readonly info: (text: string) => void; readonly warn: (text: string) => void } }
  readonly ws: { listen: () => void; close: () => Promise<void> }
}

/** A tag that the plugin adds to a page. */
export interface Tag {
  readonly tag: string
  readonly attrs: Record<string, string>
  readonly injectTo: "head" | "head-prepend"
}

const client = "/@arcadekit/devtools", resolved = "\0arcadekit-devtools"

/**
 * Run a `DevToolsServer` beside `vite dev`, and load the panel into each page before the game. A game that provides a
 * `DevTools.layer` of its own shows only that one, and uses the server too.
 *
 * It does nothing in a build, a preview or a test. When the port is taken, it says so and the pages make no link, because
 * the server there may belong to another project.
 *
 * @example
 * ```ts
 * import { DevToolsVite } from "@arcadekit/devtools/node"
 *
 * export default { plugins: [DevToolsVite.plugin()] }
 * ```
 *
 * @category DevToolsVite
 * @since 1.0.0-alpha.3
 */
export function plugin(options: Options = {}): Plugin {
  const { input = false, panel = true, webMcp = true } = options, url = DevToolsServer.url(options)
  let base = "/", listens = Promise.resolve(false)
  return {
    name: "arcadekit-devtools",
    apply: (_, { command, isPreview }) => command === "serve" && !isPreview && !("VITEST" in process.env),
    configResolved: config => { base = config.base },
    resolveId: id => id === client ? resolved : undefined,
    load(id) {
      if (id !== resolved) return undefined
      const tool = panel ? "DevTools" : "DevToolsHeadless"
      // Without the tag there is no server, and the headless tools must not look for the one of another project.
      const server = `document.querySelector('meta[name="${metaName}"]')?.content ?? false`
      return `import { ${tool} } from "@arcadekit/devtools"\n` +
        `${tool}.attach({ ...${JSON.stringify({ webMcp: webMcp && { input }, ...(typeof panel === "object" && panel) })}, server: ${server} })\n`
    },
    configureServer({ config: { logger }, ws }) {
      // Vite opens its socket again only after the server that it replaces is closed, so this server goes along with it.
      const { close, listen } = ws
      let fiber: Fiber.Fiber<void> | undefined
      ws.listen = () => {
        listen.call(ws)
        if (fiber) return
        let resolve = (_: boolean) => {}
        listens = new Promise(done => { resolve = done })
        fiber = Effect.runFork(Layer.build(DevToolsServer.layer(options)).pipe(
          Effect.andThen(Effect.sync(() => {
            resolve(true)
            logger.info("Arcadekit DevTools for agents: " + url + "/mcp")
          })),
          Effect.andThen(Effect.never), Effect.scoped,
          Effect.catchCause(cause => Effect.sync(() => {
            resolve(false)
            if (Cause.hasInterruptsOnly(cause)) return
            const error = Cause.squash(cause) as { readonly cause?: unknown }
            logger.warn(`Arcadekit DevTools could not start on ${url}: ${String(error.cause ?? error)}. ` +
              "Give DevToolsVite.plugin another `port`.")
          }))
        ))
      }
      ws.close = async () => {
        await Promise.all([close.call(ws), fiber && Effect.runPromise(Fiber.interrupt(fiber))])
      }
    },
    async transformIndexHtml() {
      return [
        ...(await listens ? [{ tag: "meta", attrs: { name: metaName, content: url }, injectTo: "head-prepend" as const }] : []),
        { tag: "script", attrs: { type: "module", src: base.replace(/\/$/, "") + client }, injectTo: "head-prepend" }
      ]
    }
  }
}
