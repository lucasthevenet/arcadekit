#!/usr/bin/env node
import * as NodeRuntime from "@effect/platform-node/NodeRuntime"
import * as Effect from "effect/Effect"
import * as Layer from "effect/Layer"
import { parseArgs } from "node:util"
import * as DevToolsServer from "./DevToolsServer.js"

const usage = `Usage: arcadekit-devtools [--port <n>] [--keep <n>] [--input]

Runs the server through which an agent reads and pauses Arcadekit games.
An agent connects to <url>/mcp, a page with DevTools.layer({ server: "<url>" }),
and a server that runs rooms with DevToolsHeadless.layer({ server: "<url>" }).
With --input, an agent can play too.
`

function refuse(why: string): never {
  process.stderr.write(why + "\n\n" + usage)
  process.exit(2)
}

function parsed() {
  try {
    return parseArgs({ options: { port: { type: "string" }, keep: { type: "string" }, input: { type: "boolean" }, help: { type: "boolean", short: "h" } } }).values
  } catch (cause) {
    return refuse((cause as Error).message)
  }
}

function whole(name: "port" | "keep", text: string | undefined, most: number) {
  if (text === undefined) return {}
  const value = Number(text)
  return /^\d+$/.test(text) && value <= most ? { [name]: value } : refuse(`--${name} is a whole number up to ${most}, not ${text}.`)
}

const { help, input = false, keep, port } = parsed()
if (help) process.stdout.write(usage)
else {
  const options: DevToolsServer.Options = { ...whole("port", port, 65_535), ...whole("keep", keep, 1000), input }, url = DevToolsServer.url(options)
  Layer.build(DevToolsServer.layer(options)).pipe(
    Effect.andThen(Effect.sync(() => process.stdout.write(`Arcadekit DevTools for agents: ${url}/mcp\n`))),
    Effect.andThen(Effect.never), Effect.scoped, NodeRuntime.runMain
  )
}
