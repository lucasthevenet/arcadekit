/**
 * The tools in the page itself, for a browser that lets a page offer tools to an agent. No server is needed for it.
 * https://webmachinelearning.github.io/webmcp/
 */
import * as Cause from "effect/Cause"
import * as Context from "effect/Context"
import * as Effect from "effect/Effect"
import * as Exit from "effect/Exit"
import * as Option from "effect/Option"
import type * as Scope from "effect/Scope"
import * as Stream from "effect/Stream"
import * as Tool from "effect/ai/Tool"
import { type Answers, ask } from "./answers.js"
import type { Json } from "./json.js"
import { handlers, pageTools } from "./tools.js"

interface ModelContext {
  readonly registerTool: (tool: {
    readonly name: string
    readonly description: string
    readonly inputSchema: object
    readonly annotations: { readonly readOnlyHint: boolean; readonly debugging: boolean }
    readonly execute: (input: unknown, client?: { readonly signal?: AbortSignal }) => Promise<unknown>
  }, options: { readonly signal: AbortSignal }) => unknown
}

/** What the browser offers for it, if it does. */
export function modelContext(doc: Document | undefined): ModelContext | undefined {
  const { modelContext } = (doc ?? {}) as { readonly modelContext?: ModelContext }
  return typeof modelContext?.registerTool === "function" ? modelContext : undefined
}

/** Offer the tools until the scope closes, and with `input` those that play too. */
export const offer = (to: ModelContext, answers: Answers, input: boolean): Effect.Effect<void, never, Scope.Scope> => Effect.gen(function*() {
  const tools = pageTools(input)
  const kit = yield* tools.pipe(Effect.provide(handlers(tools, (tool, params) => ask(answers, tool, params))))
  const run = Effect.runPromiseExitWith(yield* Effect.context<never>()), closed = yield* Effect.abortSignal
  /** A browser may answer at once or later, and one that refuses a tool still has the others. */
  const register = async (tool: (typeof kit.tools)[keyof typeof kit.tools]) => to.registerTool({
    name: "arcadekit_" + tool.name,
    description: Tool.getDescription(tool) ?? "",
    inputSchema: Tool.getJsonSchema(tool),
    annotations: { debugging: true, readOnlyHint: Context.get(tool.annotations, Tool.Readonly) },
    async execute(input, client) {
      const exit = await run(
        Effect.flatMap(kit.handle(tool.name, (input ?? {}) as never), Stream.runLast),
        { signal: client?.signal ? AbortSignal.any([closed, client.signal]) : closed }
      )
      if (Exit.isSuccess(exit)) return Option.map(exit.value, ({ encodedResult }) => (encodedResult as { readonly result: Json }).result).pipe(Option.getOrNull)
      if (Cause.hasInterruptsOnly(exit.cause)) throw new DOMException("The game is gone.", "AbortError")
      // A browser hides why a tool rejects, so what went wrong is an answer too.
      const error = Cause.squash(exit.cause)
      return { isError: true, error: error instanceof Error ? error.message : String(error) }
    }
  }, { signal: closed })
  // Nothing here waits, because the tools of a page have to be there before its game is.
  for (const tool of Object.values(kit.tools)) register(tool).catch(() => {})
})
