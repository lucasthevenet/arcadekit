/** What a program that runs games and the server say to each other, and how a page knows where the server is. */
import * as Schema from "effect/Schema"
import { Row } from "./rows.js"

/** A question for the program that runs the games. */
export const Call = Schema.Struct({ id: Schema.Int, tool: Schema.String, params: Schema.Json })

export const ToServer = Schema.Union([
  /** The first word on a link. The name stays the same when the link breaks and is made again, and a page that loads anew has another. */
  Schema.TaggedStruct("Hello", { program: Schema.String, host: Schema.Literals(["browser", "server"]), title: Schema.String }),
  /** The games as `list_games` tells of them, after one came or went. */
  Schema.TaggedStruct("Games", { games: Schema.Array(Schema.Json) }),
  /** The entries that are new or know their game by now, and the ids of those that a rollback or a person took back. */
  Schema.TaggedStruct("Logs", { rows: Schema.Array(Row), gone: Schema.Array(Schema.Int) }),
  Schema.TaggedStruct("Reply", { id: Schema.Int, ok: Schema.Boolean, value: Schema.Json })
])
export type ToServer = typeof ToServer.Type

export const encodeCall = Schema.encodeSync(Schema.fromJsonString(Call))
export const decodeCall = Schema.decodeUnknownOption(Schema.fromJsonString(Call))
export const encodeToServer = Schema.encodeSync(Schema.fromJsonString(ToServer))
export const decodeToServer = Schema.decodeUnknownOption(Schema.fromJsonString(ToServer))

/** Fixed, so that a project can commit the entry that points an agent at it. */
export const defaultPort = 4784
export const urlOf = (port: number = defaultPort): string => "http://127.0.0.1:" + port

/** The address of the link. It throws for a text that is no address. */
export function linkOf(server: string): string {
  const url = new URL("/link", server)
  url.protocol = url.protocol === "https:" || url.protocol === "wss:" ? "wss:" : "ws:"
  return url.href
}

/** The tag in which the Vite plugin tells a page where the server is. */
export const metaName = "arcadekit-devtools"
export const fromPage = (doc: Document | undefined): string | undefined =>
  doc?.querySelector<HTMLMetaElement>(`meta[name="${metaName}"]`)?.content || undefined
