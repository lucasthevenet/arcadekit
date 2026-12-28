/** The log as an agent reads it. The page answers from its own entries, and the server from those it was sent. */
import * as Schema from "effect/Schema"
import type { Log } from "../logs.js"
import { compact, plain, room } from "./json.js"
import { Levels, type Params } from "./tools.js"

/** One entry, as it goes to the server. */
export const Row = Schema.Struct({
  id: Schema.Int,
  time: Schema.String,
  level: Schema.String,
  message: Schema.Json,
  cause: Schema.optionalKey(Schema.String),
  annotations: Schema.optionalKey(Schema.Json),
  game: Schema.optionalKey(Schema.String),
  match: Schema.optionalKey(Schema.String),
  node: Schema.optionalKey(Schema.String),
  type: Schema.optionalKey(Schema.String),
  tick: Schema.optionalKey(Schema.Int)
})
export type Row = typeof Row.Type

export const rowOf = ({ annotations, at, cause, game, id, level, message, node, tick, time }: Log): Row => compact({
  id, time: new Date(time).toISOString(), level, message: plain(message), cause,
  annotations: Object.keys(annotations).length ? plain(annotations) : undefined,
  game, match: at || undefined, node: node?.path, type: node?.type, tick
}) as unknown as Row

const rank = (level: string) => (Levels as readonly string[]).indexOf(level)
export const says = (value: unknown, text: string | undefined) =>
  text === undefined || JSON.stringify(value).toLowerCase().includes(JSON.stringify(text).slice(1, -1).toLowerCase())

/** Whether a row is what was asked for. */
export const fits = (
  row: Row, { from, level, node, text, to }: Pick<Params<"read_logs">, "from" | "level" | "node" | "text" | "to">
) => (level === undefined || rank(row.level) >= rank(level)) && says([row.message, row.cause, row.annotations], text) &&
  (node === undefined || row.type === node || row.node === node || (row.node?.startsWith(node + "/") ?? false)) &&
  (from === undefined || (row.tick ?? -Infinity) >= from) && (to === undefined || (row.tick ?? Infinity) <= to)

/** The part of these rows that was asked for: the ones that follow `after`, or else the newest. */
export function read(rows: readonly Row[], params: Params<"read_logs">) {
  const { after, limit = 50 } = params
  const found = rows.filter(row => (after === undefined || row.id > after) && fits(row, params))
  return { total: found.length, rows: room(after === undefined ? found.slice(-limit) : found.slice(0, limit), after === undefined) }
}
