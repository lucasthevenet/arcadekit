import { createServer } from "node:http"
import { Cause, Effect, Fiber } from "effect"

const name = process.argv[2] ?? "server"
const game = name === "rooms" ? await import("../rooms/rooms-node.ts") :
  name === "replication" ? await import("../replication/replication-node.ts") : await import("../server/server-node.ts")
const html = await game.onlinePage()
const route = "/" + name + ".html"
const port = Number(process.env.PORT ?? 3000)
const program = Effect.scoped(Effect.gen(function*() {
  const http = createServer((request, response) => {
    if (request.url === "/favicon.ico") return response.writeHead(204).end()
    if (request.url !== "/" && request.url !== route) return response.writeHead(404).end()
    response.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" }).end(html)
  })
  yield* Effect.addFinalizer(() => Effect.sync(() => http.close()))
  const server = yield* game.listen(http)
  yield* Effect.callback<void, Error>(resume => {
    http.once("error", error => resume(Effect.fail(error)))
    http.listen(port, "127.0.0.1", () => resume(Effect.void))
  })
  console.log(`Open http://127.0.0.1:${port} in one or two tabs.`)
  yield* ("awaitExit" in server ? server.awaitExit : Effect.never)
}))
const fiber = Effect.runFork(program)
process.once("SIGINT", () => fiber.interruptUnsafe())
process.once("SIGTERM", () => fiber.interruptUnsafe())
await Effect.runPromise(Fiber.await(fiber)).then(exit => {
  if (exit._tag === "Failure" && !Cause.hasInterruptsOnly(exit.cause)) {
    console.error(exit.cause)
    process.exitCode = 1
  }
})
