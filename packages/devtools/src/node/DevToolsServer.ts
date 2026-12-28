/**
 * A local server through which an agent reads and pauses running games over MCP.
 *
 * A page with `DevTools.layer` and a server with `DevToolsHeadless.layer` make a link to it. It hands each question of an
 * agent on to the program that runs the game, and keeps what the games logged, so that this outlives a reload.
 *
 * | Tool | What it does |
 * | --- | --- |
 * | `list_games` | the games that run and those that ended, with their matches, players and links |
 * | `read_logs` | what the nodes logged, why a game stopped, and errors of a page that nobody caught |
 * | `list_activity` | input, messages of the game, and nodes that came or went |
 * | `get_profile` | what the ticks, the nodes and the systems cost |
 * | `get_tick` | everything about one tick |
 * | `list_nodes`, `get_node` | the nodes of a page or a match, now or at an earlier tick |
 * | `diff_nodes` | what changed between two ticks |
 * | `query_world` | the entities of an ECS world |
 * | `pause`, `step`, `resume` | stop the clock of a page, run some ticks, and let it run on |
 * | `wait` | let a game run until a tick, a log or an event |
 * | `save_file` | write a checkpoint, a recording or a profile to a file |
 * | `list_actions`, `play` | with `input: true`, what a person can do, and doing it for exact ticks |
 */
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer"
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import * as McpProtocol from "effect/ai/McpProtocol"
import * as McpServer from "effect/ai/McpServer"
import * as HttpRouter from "effect/http/HttpRouter"
import type * as HttpServerError from "effect/http/HttpServerError"
import * as HttpServerRequest from "effect/http/HttpServerRequest"
import * as HttpServerResponse from "effect/http/HttpServerResponse"
import * as Socket from "effect/socket/Socket"
import { createServer } from "node:http"
import type { File } from "../agent/answers.js"
import { handlers, instructions, serverTools } from "../agent/tools.js"
import { decodeToServer, defaultPort as port, encodeCall, urlOf } from "../agent/wire.js"
import { save } from "./files.js"
import { type Programs, programs } from "./programs.js"

/**
 * The port of a server that is given none. It is always the same, so a project can commit the entry that points an agent
 * at it.
 *
 * @category DevToolsServer
 * @since 1.0.0-alpha.3
 */
export const defaultPort: number = port

export interface Options {
  /** Defaults to 4784. */
  readonly port?: number
  /** How many programs to keep the logs of after they closed. Defaults to 5. A page that is loaded anew is another one. */
  readonly keep?: number
  /** Let an agent play: hold actions and send messages as a person does. Defaults to false. */
  readonly input?: boolean
}

/**
 * The address of a server with these options, for `DevTools.layer` and `DevToolsHeadless.layer`. An agent connects to
 * `/mcp` below it.
 *
 * @category DevToolsServer
 * @since 1.0.0-alpha.3
 */
export const url = (options: Pick<Options, "port"> = {}): string => urlOf(options.port)

const local = new Set(["localhost", "127.0.0.1", "[::1]"])

/** Whether a page may make a link. A program that is no browser sends no origin. */
function allowed(origin: string | undefined): boolean {
  if (origin === undefined) return true
  if (!URL.canParse(origin)) return false
  const { hostname } = new URL(origin)
  return local.has(hostname) || hostname.endsWith(".localhost")
}

const links = (all: Programs) => HttpRouter.add("GET", "/link", Effect.gen(function*() {
  const request = yield* HttpServerRequest.HttpServerRequest
  if (!allowed(request.headers.origin)) return HttpServerResponse.empty({ status: 403 })
  const socket = yield* request.upgrade
  yield* Effect.ignore(Effect.gen(function*() {
    const writer = yield* socket.writer, pull = yield* Socket.readerString(socket)
    const { closed, hear } = all.link(call => writer.write(encodeCall(call)))
    yield* Effect.addFinalizer(() => closed)
    yield* Effect.forever(Effect.flatMap(pull, chunks => Effect.forEach(chunks, chunk => {
      const message = decodeToServer(chunk)
      return message._tag === "Some" ? hear(message.value) : Effect.void
    }, { discard: true })))
  }))
  return HttpServerResponse.empty()
}).pipe(Effect.scoped))

const mcp = (all: Programs, input: boolean, tools = serverTools(input)) => McpServer.layerHttp({
  name: "arcadekit-devtools", version: "1.0.0", instructions: instructions(input), path: "/mcp",
  protocols: [McpProtocol.v2025_11_25, McpProtocol.v2025_06_18, McpProtocol.v2025_03_26],
  registrations: McpServer.toolkit(tools).pipe(Layer.provide(handlers(tools, (tool, params) =>
    tool === "save_file" ? Effect.flatMap(all.ask("file", params), file => save(file as unknown as File)) : all.ask(tool, params))))
}).pipe(Layer.orDie)

/**
 * Serve `/mcp` for agents and `/link` for games on `127.0.0.1`.
 *
 * It listens on this machine only, and nothing changes that. A web page cannot use the tools, because `/mcp` refuses a
 * request that has an `Origin`, and only a page of this machine can make a link. There is no password: any program that
 * runs here can connect, as it can to a development server.
 *
 * @example
 * ```ts
 * import { NodeRuntime } from "@effect/platform-node"
 * import { Layer } from "effect"
 * import { DevToolsServer } from "@arcadekit/devtools/node"
 *
 * NodeRuntime.runMain(Layer.launch(DevToolsServer.layer()))
 * ```
 *
 * @category DevToolsServer
 * @since 1.0.0-alpha.3
 */
export const layer = (options: Options = {}): Layer.Layer<never, HttpServerError.ServeError> => Layer.suspend(() => {
  const all = programs(options.keep ?? 5)
  return HttpRouter.serve(Layer.mergeAll(links(all), mcp(all, options.input ?? false)), { disableLogger: true, disableListenLog: true }).pipe(
    Layer.provide(NodeHttpServer.layer(createServer, { port: options.port ?? defaultPort, host: "127.0.0.1" }))
  )
})
