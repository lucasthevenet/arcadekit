/**
 * The server between an agent and the programs that run games, over real sockets: `packages/devtools/src/node`. The Vite
 * plugin and a page are in `packages/devtools/test/agent.e2e.mjs`.
 */
import { readFile, rm } from "node:fs/promises"
import { createServer } from "node:net"
import { dirname } from "node:path"
import { Effect, Exit, Layer, Scope } from "effect"
import { expect, it } from "@effect/vitest"
import { Node } from "arcadekit"
import { Room } from "arcadekit/server"
import { DevToolsHeadless } from "@arcadekit/devtools"
import { DevToolsServer } from "@arcadekit/devtools/node"
import { agentOf } from "./agent.ts"

class Lamp extends Node.Service<Lamp>()("Lamp", {
  make: () => Effect.gen(function*() {
    const age = yield* Node.state(0)
    yield* Node.process(Effect.gen(function*() {
      yield* age.update(n => n + 1)
      const now = yield* age.get
      if (now === 5) return yield* Effect.die(new Error("burnt out"))
      yield* Effect.log("tick", now)
    }))
  })
}) {}
const LampGame = Node.simulation(Lamp)

const freePort = Effect.promise(() => new Promise<number>(resolve => {
  const probe = createServer().listen(0, "127.0.0.1", () => {
    const { port } = probe.address() as { port: number }
    probe.close(() => resolve(port))
  })
}))

/** A server of its own, an agent, and a way to start a program that runs one room. */
const setup = (input = false) => Effect.gen(function*() {
  const port = yield* freePort, url = DevToolsServer.url({ port })
  yield* Layer.build(DevToolsServer.layer({ port, keep: 1, input }))
  const agent = yield* Effect.promise(() => agentOf(url))
  const program = Effect.gen(function*() {
    const scope = yield* Scope.make()
    const tools = yield* Layer.buildWithScope(DevToolsHeadless.layer({ server: url }), scope)
    const room = yield* Room.open(LampGame, { name: "lobby" }).pipe(Effect.provide(tools), Scope.provide(scope))
    return { room, end: (exit: Exit.Exit<unknown, unknown> = Exit.void) => Scope.close(scope, exit) }
  })
  return { url, program, ...agent }
})

const until = <A>(ask: () => Promise<A>, check: (answer: A) => boolean) => Effect.promise(async () => {
  for (let i = 0; ; i++) {
    const answer = await ask()
    if (check(answer)) return answer
    if (i === 100) throw new Error("It never came: " + JSON.stringify(answer))
    await new Promise(resolve => setTimeout(resolve, 50))
  }
})

it.live("hands questions on to a room, and keeps its logs and its end", () => Effect.gen(function*() {
  const { call, program, refused, tools } = yield* setup()
  expect(yield* Effect.promise(tools)).toEqual(expect.arrayContaining(["list_games", "read_logs", "pause", "save_file"]))
  expect(yield* Effect.promise(() => refused("list_nodes"))).toContain("No game is here")
  const { end, room } = yield* program
  yield* until(() => call("list_games"), games => games.length === 1)
  yield* room.advance
  yield* room.advance
  expect(yield* Effect.promise(() => call("list_games"))).toMatchObject([{ game: "lobby@1", host: "server", tick: 2 }])
  expect(yield* Effect.promise(() => call("get_node", { node: "Lamp", tick: 1 }))).toMatchObject({ game: "lobby@1", tick: 1 })
  expect(yield* Effect.promise(() => call("list_nodes", { game: "lobby" }))).toMatchObject({ total: 1 })
  expect(yield* Effect.promise(() => refused("pause"))).toContain("no clock to stop")
  yield* until(() => call("read_logs"), ({ rows }) => rows.length === 2)

  // The node breaks, and the program goes with it.
  yield* room.advance
  yield* room.advance
  yield* end(yield* Effect.exit(room.advance))
  const [gone] = yield* until(() => call("list_games"), ([game]) => game.gone)
  expect(gone).toMatchObject({ game: "lobby@1", gone: true, ended: { cause: expect.stringContaining("burnt out") } })
  const { rows } = yield* Effect.promise(() => call("read_logs", { game: "lobby@1" }))
  expect(rows.map((row: { message: unknown }) => row.message)).toEqual([["tick", 1], ["tick", 2], ["tick", 3], ["tick", 4]])
  expect(yield* Effect.promise(() => refused("list_nodes", { game: "lobby@1" }))).toContain("read_logs still has")
}))

it.live("tells two programs with the same game apart, and forgets the oldest that closed", () => Effect.gen(function*() {
  const { call, program, refused } = yield* setup()
  const ids = async () => (await call("list_games")).map(({ game }: { game: string }) => game)
  const first = yield* program
  yield* until(ids, found => found.length === 1)
  const second = yield* program
  yield* until(ids, found => found.length === 2)
  expect(yield* Effect.promise(() => refused("list_nodes", { game: "lobby" }))).toContain("\"lobby@1\", \"lobby@2\"")
  yield* second.room.advance
  expect(yield* Effect.promise(() => call("list_nodes", { game: "lobby@2" }))).toMatchObject({ game: "lobby@2", tick: 1 })
  yield* first.end()
  yield* until(() => call("list_games"), games => games[0].gone)
  // The name means the one that still runs.
  expect(yield* Effect.promise(() => call("list_nodes", { game: "lobby" }))).toMatchObject({ game: "lobby@2" })
  yield* second.end()
  expect(yield* until(ids, found => found.length === 1)).toEqual(["lobby@2"])
}))

it.live("is found by a program that started first, and again after it was started anew", () => Effect.gen(function*() {
  const port = yield* freePort, url = DevToolsServer.url({ port })
  const tools = yield* Layer.build(DevToolsHeadless.layer({ server: url }))
  const room = yield* Room.open(LampGame, { name: "lobby" }).pipe(Effect.provide(tools))
  yield* room.advance
  for (const logged of [1, 2]) {
    yield* Effect.scoped(Effect.gen(function*() {
      yield* Layer.build(DevToolsServer.layer({ port }))
      const { call } = yield* Effect.promise(() => agentOf(url))
      expect(yield* until(() => call("list_games"), games => games.length === 1)).toMatchObject([{ game: "lobby@1", tick: logged }])
      expect(yield* until(() => call("read_logs"), ({ total }) => total > 0)).toMatchObject({ total: logged })
    }))
    // This one is logged while there is no server.
    yield* room.advance
  }
}))

it.live("offers to play only when it is told to, and not at a room", () => Effect.gen(function*() {
  const without = yield* setup(), { call, program, refused, tools } = yield* setup(true)
  const playing = (names: readonly string[]) => names.filter(name => name === "list_actions" || name === "play")
  expect(playing(yield* Effect.promise(without.tools))).toEqual([])
  expect(playing(yield* Effect.promise(tools))).toEqual(["list_actions", "play"])
  yield* program
  yield* until(() => call("list_games"), games => games.length === 1)
  expect(yield* Effect.promise(() => refused("play", { steps: [{}] }))).toContain("Nobody sits at this game")
}))

it.live("writes a file in a folder of its own", () => Effect.gen(function*() {
  const { call, program } = yield* setup()
  const { end, room } = yield* program
  yield* room.advance
  yield* until(() => call("list_games"), games => games.length === 1)
  const { bytes, path } = yield* Effect.promise(() => call("save_file", { kind: "checkpoint" }))
  yield* Effect.addFinalizer(() => Effect.promise(() => rm(dirname(path), { recursive: true })))
  expect(path).toMatch(/arcadekit-devtools[\\/]file-\w+[\\/]Lamp-1\.checkpoint$/)
  expect(yield* Effect.promise(async () => (await readFile(path)).length)).toBe(bytes)
  yield* end()
}))

it.live("is closed to a web page", () => Effect.gen(function*() {
  const { url } = yield* setup()
  const from = (origin: string, path: string, headers = {}) => Effect.promise(async () =>
    (await fetch(url + path, { method: path === "/mcp" ? "POST" : "GET", headers: { origin, ...headers } })).status)
  expect(yield* from("http://localhost:5173", "/mcp")).toBe(403)
  expect(yield* from("https://example.com", "/link")).toBe(403)
  expect(yield* from("null", "/link")).toBe(403)
}))
