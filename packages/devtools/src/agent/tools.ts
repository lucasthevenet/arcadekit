/**
 * What an agent can ask of a running game. The same tools are in the page, for a browser with WebMCP, and in the
 * server, which hands each question on to the program that runs the game.
 */
import * as Effect from "effect/Effect"
import * as Schema from "effect/Schema"
import * as Tool from "effect/ai/Tool"
import * as Toolkit from "effect/ai/Toolkit"

/** Why a tool has no answer. The message is for the agent, so it says what to do instead. */
export class ToolError extends Schema.TaggedError<ToolError>()("ToolError", { message: Schema.String }) {}
export const fail = (message: string): Effect.Effect<never, ToolError> => Effect.fail(new ToolError({ message }))

/** An answer. MCP wants an object, whatever the tool says. */
const Answer = Schema.Struct({ result: Schema.Unknown })

const optional = <S extends Schema.Top>(schema: S, description: string) =>
  Schema.optionalKey(schema.annotate({ description }) as unknown as S)
const whole = (minimum: number, maximum: number) => Schema.Int.check(Schema.isBetween({ minimum, maximum }))

const game = optional(Schema.String, "A game from list_games. Needed only when more than one runs.")
const match = optional(Schema.String,
  "The path of a match from list_games. Without it, the page itself, or the session of a game that has no page.")
const only = optional(Schema.String, "The path of a match from list_games. Needed only when the page holds more than one.")
const tick = optional(Schema.Int, "A tick that is still kept. By default the one the game is paused on, or the newest.")
const path = optional(Schema.Array(Schema.Union([Schema.String, Schema.Int])),
  "Keys that lead to a part of the answer, such as [\"state\", \"items\", 0]. Use it when an answer is an outline.")
const limit = optional(whole(1, 500), "At most this many rows. 50 by default.")
const from = optional(Schema.Int, "Only from this tick on.")
const to = optional(Schema.Int, "Only up to this tick.")
const text = optional(Schema.String, "Only rows that contain this text, in any case.")

export const Levels = ["Trace", "Debug", "Info", "Warn", "Error", "Fatal"] as const
const level = optional(Schema.Literals(Levels), "Only this level and those above it.")
export const Kinds = ["Input", "Emitted", "Transition"] as const
const kind = optional(Schema.Literals(Kinds),
  "Input is what a player did, Emitted what the game announced, and Transition a node that came or went.")

/** A tool that changes nothing, or one that only moves the clock. */
const reads = <T extends Tool.Any>(tool: T) => hint(tool, true)
const moves = <T extends Tool.Any>(tool: T) => hint(tool, false)
const hint = <T extends Tool.Any>(tool: T, readonly: boolean): T => tool.annotate(Tool.Readonly, readonly)
  .annotate(Tool.Destructive, false).annotate(Tool.Idempotent, readonly).annotate(Tool.OpenWorld, false) as unknown as T

const make = <const Name extends string, Fields extends Schema.Struct.Fields>(name: Name, description: string, fields: Fields) =>
  Tool.make(name, { description, parameters: Schema.Struct(fields), success: Answer, failure: ToolError })

export const Tools = Toolkit.make(
  reads(Tool.make("list_games", { success: Answer, failure: ToolError, description:
    "Lists the games that run and the last ones that ended: the newest tick and the ticks that are kept, whether it is " +
    "paused, the matches on its page with their players and links, and what broke a game that ended. Start here." })),
  reads(make("read_logs",
    "Lists what the nodes logged with Effect.log, why a game stopped, and errors of the page that nobody caught. Without " +
    "`after` it gives the newest rows, else those that follow. console.log is not in it.", {
      game, level, text, from, to, limit,
      node: optional(Schema.String, "Only from nodes of this type, or at or below this path."),
      after: optional(Schema.Int, "Only rows with a higher id than this.")
    })),
  reads(make("list_activity",
    "Lists what happened in the ticks that are kept, newest ticks last: the input of players, the messages the game " +
    "announced, and nodes that came or went.", { game, match: only, kind, text, from, to, limit })),
  reads(make("get_profile",
    "Tells how long the kept ticks took against their budget, which ticks were slowest, what each class of nodes and each " +
    "ECS system cost, and the dropped frames, memory and network.", { game })),
  reads(make("get_tick",
    "Tells everything about one tick: its cost, input, messages, logs, memory and network.", { game, tick, path })),
  reads(make("list_nodes",
    "Lists the nodes of a page or of a match with their id, path and type. A page keeps no past, so `tick` is for a match.", {
      game, match, tick, limit,
      type: optional(Schema.String, "Only nodes of this class."),
      under: optional(Schema.String, "Only this path and what is below it.")
    })),
  reads(make("get_node",
    "Reads one node: its state, pose, props, player and seat. The root of a match also has the seed, the players and what " +
    "the game shows.", {
      game, match, tick, path,
      node: Schema.Union([Schema.String, Schema.Int]).annotate({ description: "The path or the id of a node from list_nodes." })
    })),
  reads(make("diff_nodes",
    "Tells what changed in a match between two ticks: the nodes that came or went, and each value that differs.", {
      game, match: only, limit,
      from: Schema.Int.annotate({ description: "The earlier tick." }),
      to: optional(Schema.Int, "The later tick. By default the one the game is paused on, or the newest.")
    })),
  reads(make("query_world",
    "Lists the entities of an ECS world with their components, and the resources and systems of that world.", {
      game, match, tick, limit,
      node: optional(Schema.String, "The path of the node that holds the world. Needed only when there is more than one."),
      with: optional(Schema.Array(Schema.String), "Only entities that have all of these components."),
      after: optional(Schema.Int, "Only entities with a higher index than this.")
    })),
  moves(make("pause",
    "Stops a page and shows it at a kept tick, or at the newest one. The panel shows the same pause. In an online match " +
    "only this machine stands still.", { game, tick: optional(Schema.Int, "A tick that is still kept. By default the newest.") })),
  moves(make("step",
    "Runs this many ticks after the newest one and pauses there. The game stays paused until resume.", {
      game, ticks: optional(whole(1, 600), "1 by default.")
    })),
  moves(make("resume", "Lets a paused page run on, whoever paused it.", { game })),
  reads(make("wait",
    "Waits until a game reaches a tick, or until something is logged or happens. Give one of `tick`, `log` and `activity`.", {
      game,
      tick: optional(Schema.Int, "Until this tick has run."),
      log: optional(Schema.Struct({ text, level }), "Until a row like this is logged."),
      activity: optional(Schema.Struct({ kind, text }), "Until something like this happens."),
      since: optional(Schema.Int, "Also take what happened after this tick already. By default only what happens from now on."),
      timeout: optional(whole(0, 60_000), "Milliseconds. 5000 by default.")
    }))
)

/** Where an action is held: a number for an axis, true for a button that is down, and both ends of a vector. */
const Level = Schema.Union([Schema.Boolean, Schema.Finite, Schema.Struct({ x: Schema.Finite, y: Schema.Finite })])

/** To play is to do what a person does, so an agent gets these two only when the options say `input: true`. */
export const PlayTools = Toolkit.make(
  reads(make("list_actions",
    "Lists what a person can do in a game: the actions of the page, such as an axis to steer or a button to jump, and the " +
    "messages that each match takes, with the JSON Schema of their data. Ask for it before play.", { game })),
  moves(make("play",
    "Plays a game: runs `steps` one after the other, each for an exact number of ticks. A step says everything that is held " +
    "during it, and what it leaves out is let go. The game hears it like a key, so a recording has it too. A paused game " +
    "runs these ticks and stands still again, which gives you time to look. A game that runs goes on running. To see what " +
    "came of it, ask list_activity `from` the tick in the answer.", {
      game,
      seat: optional(Schema.Int, "Which seat of this machine plays. 0 by default."),
      steps: Schema.Array(Schema.Struct({
        ticks: optional(whole(1, 600), "How many ticks this step takes. 1 by default, which is a tap of a button."),
        hold: optional(Schema.Record(Schema.String, Level),
          "By action id: true for a button, -1 to 1 for an axis, {\"x\", \"y\"} for a vector. A button that the step before held " +
          "too is one long press. To press it again, put a step without it between them."),
        send: optional(Schema.Array(Schema.Struct({ message: Schema.String, data: Schema.optionalKey(Schema.Json) })),
          "Messages to send in the first tick of this step, by name, with the data that list_actions describes.")
      })).annotate({ description: "At most 100 steps, and 600 ticks in all." })
    }))
)

/** The server can also write a file. A page cannot. */
const FileTools = Toolkit.make(moves(make("save_file",
  "Writes a checkpoint, a recording or a profile to a new file and returns its path. A checkpoint resumes a session, and a " +
  "recording replays in a test. A match has a recording only when it was started with `record: true`.", {
    game, match: only, tick,
    kind: Schema.Literals(["checkpoint", "recording", "profile"])
  })))

const inPage = Toolkit.merge(Tools, PlayTools), inServer = Toolkit.merge(inPage, FileTools)
export type Name = keyof typeof inPage.tools
export type Params<K extends keyof typeof inServer.tools> = Tool.Parameters<(typeof inServer.tools)[K]>

/** The tools of a page, and those of a server. The types always have the two that play, and only `input` adds them. */
export const pageTools = (input: boolean) => input ? inPage : Tools as unknown as typeof inPage
export const serverTools = (input: boolean) => input ? inServer : Toolkit.merge(Tools, FileTools) as unknown as typeof inServer

export const instructions = (input: boolean): string =>
  "Reads and pauses a running Arcadekit game in development. Start with list_games. read_logs, list_activity and " +
  "get_profile tell what happened; list_nodes, get_node, diff_nodes and query_world tell what the game holds, now or at a " +
  "tick that is still kept. pause and step stop the clock to look closer, and wait lets the game run until something " +
  "happens. " + (input ? "To play yourself, pause the game, ask list_actions what it takes, and give play some steps. " : "") +
  "Call resume when you are done, because a person may be playing."

/** Answer every tool of a kit in one way. */
export const handlers = <T extends Record<string, Tool.Any>>(
  kit: Toolkit.Toolkit<T>, answer: (tool: string, params: unknown) => Effect.Effect<unknown, ToolError>
) => kit.toLayer(Object.fromEntries(Object.keys(kit.tools).map(name => [name, (params: unknown) =>
  Effect.map(answer(name, params), result => ({ result }))])) as never)
