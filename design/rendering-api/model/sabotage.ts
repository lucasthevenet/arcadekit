/// <reference types="node" />
/**
 * Break one rule at a time and confirm that the matching check fails.
 * node --experimental-strip-types design/rendering-api/model/sabotage.ts
 */
import { spawnSync } from "node:child_process"
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

interface Sabotage {
  readonly rule: string
  /** The start of the check that must fail. */
  readonly breaks: string
  readonly file?: "kernel.ts" | "host.ts" | "harbor.ts"
  readonly edits: readonly (readonly [from: string, to: string])[]
}

const sabotages: readonly Sabotage[] = [
  // Rounds and reads
  { rule: "reads see live models", breaks: "in round 0 every scene reads",
    edits: [["return target && settled.get(target)", "return target && desk.get(target)!.model"], ["settled.get(it)!]", "desk.get(it)!.model]"]] },
  { rule: "reads stay at the last commit in later rounds", breaks: "a listener that handles LapCompleted",
    edits: [["      settled = new Map(order.map(live => [live, desk.get(live)!.model]))\n", ""]] },
  { rule: "inboxes are not sorted", breaks: "an inbox is sorted",
    edits: [["sent.toSorted((a, b) => order.indexOf(a.sender) - order.indexOf(b.sender))", "sent"]] },
  { rule: "no round limit", breaks: "64 rounds settle", edits: [["const MaxRounds = 64", "const MaxRounds = Infinity"]] },
  { rule: "a round limit of 63", breaks: "64 rounds settle", edits: [["const MaxRounds = 64", "const MaxRounds = 63"]] },
  { rule: "nothing sent is delivered within the tick", breaks: "a photo finish",
    edits: [["for (let round = 1, inbox = turn(); inbox", "for (let round = 1, inbox = turn().slice(0, 0); inbox"]] },
  // Scope
  { rule: "a lookup may answer the reader itself", breaks: "scope: a boat sees its rivals",
    edits: [["live => live !== reader && live.scene.name === name", "live => live.scene.name === name"]] },
  { rule: "a lookup skips the reader's children", breaks: "scope: own children come first",
    edits: [["let at: Live | undefined = reader; at;", "let at: Live | undefined = reader.parent; at;"]] },
  // Captures
  { rule: "a capture blocks only what is declared before it", breaks: "the countdown, declared first",
    edits: [["return winner === undefined || inside(live, winner)", "return winner === undefined || inside(live, winner) || order.indexOf(live) > order.indexOf(winner)"]] },
  { rule: "only the captor hears, not its subtree", breaks: "an owned modal: two seats confirm on the same tick",
    edits: [["return winner === undefined || inside(live, winner)", "return winner === undefined || live === winner"]] },
  { rule: "unowned does not beat player-owned", breaks: "a race-wide modal beats",
    edits: [["      if ((best.owner === null) !== (next.owner === null)) return best.owner === null ? best : next\n", ""]] },
  { rule: "an unowned captor beats player-owned captors inside its subtree too", breaks: "a player's panel inside a race-wide dialog",
    edits: [
      ["const outer = captors.filter(live => !captors.some(other => other !== live && inside(live, other)))", "const outer = captors"],
      ["return nested.length > 0 ? front(nested) : winner", "return winner"]
    ] },
  { rule: "tree order decides instead of recency", breaks: "the modal opened last",
    edits: [["return best.node.mounted > next.node.mounted ? best : next", "return next"]] },
  { rule: "the earlier in tree order wins a tie", breaks: "two modals of one commit",
    edits: [["best.node.mounted > next.node.mounted", "best.node.mounted >= next.node.mounted"]] },
  { rule: "global actions can be captured", breaks: "a global action passes",
    edits: [["(owner === null || owner === player) && !globals.includes(action) &&", "(owner === null || owner === player) &&"]] },
  { rule: "handling a press consumes it", breaks: "handling a press does not consume it",
    edits: [["      const handled = new Set<string>()\n", ""], ["    const changed = new Map<Live, string>()\n    /** What", "    const changed = new Map<Live, string>()\n    const handled = new Set<string>()\n    /** What"]] },
  { rule: "a player hears everybody's input", breaks: "an inventory takes its owner's",
    edits: [["(owner === null || owner === player) && (opener", "(opener"]] },
  // Frames and press groups
  { rule: "a press is any tick a button is held", breaks: "a held button is pressed once", edits: [["!button.pressed || handled", "!button.held || handled"]] },
  { rule: "a prediction repeats the press", breaks: "a held button is pressed once", file: "host.ts", edits: [["held: value.held, pressed: false", "held: value.held, pressed: value.pressed"]] },
  { rule: "sampling misses short taps", breaks: "a tap shorter than a tick", file: "host.ts", edits: [[", ...now.tapped ?? []]", "]"]] },
  { rule: "no press groups", breaks: "confirm and boost on one button", edits: [["      if (winner) for (const action of group)", "      if (winner && false) for (const action of group)"]] },
  { rule: "a group is blocked for one tick only", breaks: "the press stays with the captor", edits: [["later: [...now].filter(isHeld).sort(byText)", "later: [] as string[]"]] },
  { rule: "a group blocks global actions", breaks: "a global action passes", edits: [["if (!globals.includes(action) && captor(player, action) !== winner)", "if (captor(player, action) !== winner)"]] },
  { rule: "the local pass does not filter groups", breaks: "a local captor keeps the whole group", edits: [["groups: groups.map(group => group.filter(open)).filter(group => group.length > 1)", "groups"]] },
  { rule: "no local pass", breaks: "a pause menu empties", edits: [["session !== undefined && hears(session, player, action)", "true || hears(session!, player, action)"]] },
  // Who a scene belongs to
  { rule: "every seat operates every modal, and every press counts", breaks: "an owned modal: two seats confirm on the same tick",
    edits: [[" && (opener === null || opener === player)", ""], [" || handled.has(action)", ""]] },
  { rule: "every seat operates an owned modal", breaks: "an owned modal: two seats confirm on consecutive ticks", edits: [[" && (opener === null || opener === player)", ""]] },
  { rule: "an owned modal takes only its owner's input", breaks: "an owned modal hears only",
    edits: [["const withholds = ({ owner, scene: { captures } }: Live, player: string, action: string) =>\n", "const withholds = ({ owner, node: { opener }, scene: { captures } }: Live, player: string, action: string) =>\n    (opener === null || opener === player) &&\n"]] },
  { rule: "a shared modal handles every press", breaks: "a shared modal takes one press", edits: [[" || handled.has(action)", ""]] },
  { rule: "`owner: \"shared\"` is ignored", breaks: "`owner: \"shared\"`", edits: [[' || scene.owner === "shared"', ""]] },
  { rule: "a session belongs to the seat that started it", breaks: "a race that one seat started", file: "harbor.ts", edits: [['name: "Race", owner: "shared",', 'name: "Race",']] },
  { rule: "events do not carry the seat that caused them", breaks: "a scene opened by a chain of events", edits: [["({ ...mail, sender: live, cause })", "({ ...mail, sender: live, cause: null })"]] },
  // Roster, timers, player messages
  { rule: "a commit uses the old roster", breaks: "a player who joins", edits: [["commit({ tick: now, seed: state.seed, roster, spent }", "commit({ tick: now, seed: state.seed, roster: state.roster, spent }"]] },
  { rule: "a player who leaves keeps the boat", breaks: "a player who leaves",
    edits: [["commit({ tick: now, seed: state.seed, roster, spent }", "commit({ tick: now, seed: state.seed, roster: [...new Set([...state.roster, ...roster])], spent }"]] },
  { rule: "the frames of non-members count", breaks: "a player who returns",
    edits: [["    const { roster, frames, confirmed = [] } = input\n", "    const { frames, confirmed = [] } = input, roster = [...new Set([...input.roster, ...Object.keys(frames)])]\n"]] },
  { rule: "timers fire a tick late", breaks: "a timer fires on its tick", edits: [["node.timers.filter(timer => timer.due <= now)", "node.timers.filter(timer => timer.due < now)"]] },
  { rule: "scheduling a key again adds a timer", breaks: "a timer fires on its tick", edits: [["timers: [...without(key), {", "timers: [...draft.timers, {"]] },
  { rule: "timers run in scheduling order", breaks: "round 0 runs timers", edits: [[".sort((a, b) => byText(a.key, b.key))", ""]] },
  { rule: "a cancelled timer still fires", breaks: "round 0 runs timers", edits: [["due = own.timers.find(", "due = node.timers.find("]] },
  { rule: "any player may message any scene", breaks: "a player message reaches", edits: [[" && (live.owner === null || live.owner === player)\n", "\n"]] },
  { rule: "any message may be submitted", breaks: "a message no player may submit", edits: [["to === node.path && scene.submits?.includes(tag)", "to === node.path"]] },
  // Transitions, random, checkpoint
  { rule: "no check for discarded transitions", breaks: "a handler that drops", edits: [["if (latest !== start && end !== latest) throw", "if (false) throw"]] },
  { rule: "random streams depend on the scenes mounted before", breaks: "another scene's draws", edits: [["hash(`${at.seed}/${path}/${at.tick}`)", "hash(`${at.seed}/${nodes.length}/${at.tick}`)"]] },
  { rule: "mount serials live outside the checkpoint", breaks: "replaying the inputs from the start",
    edits: [["const MaxRounds = 64", "const MaxRounds = 64\nlet serial = 0"], ["mounted: at.tick,", "mounted: serial++,"]] },
  { rule: "held buttons blocked by a group are not saved", breaks: "replaying from the serialized checkpoint",
    edits: [["const MaxRounds = 64", "const MaxRounds = 64\nlet memory: State[\"spent\"] = {}"], ["route(order, state.spent, input, globals)\n    const desk", "route(order, memory, input, globals)\n    memory = spent\n    const desk"]] },
  { rule: "a checkpoint is trusted without looking at its tree", breaks: "a checkpoint whose tree", edits: [["if (orphan) throw", "if (false) throw"]] },
  { rule: "the recording is taken before local routing", breaks: "the recording replays", file: "host.ts", edits: [["recording.push(passed)", "recording.push(input)"]] },
  // Rollback
  { rule: "late frames do not correct the past", breaks: "rollback with 4 ticks", file: "host.ts", edits: [["simulation.tick(saved[late]!, truth[late]!, {", "simulation.tick(saved[late]!, known(late, late - 1), {"]] },
  { rule: "local scenes hear predicted events", breaks: "rollback with 9 ticks", file: "host.ts",
    edits: [["saved.push(simulation.tick(saved[now]!, known(now, late)))", "saved.push(simulation.tick(saved[now]!, known(now, late), { emitted: fact => heard.push(fact) }))"]] },
  { rule: "a HUD hears every player's laps", breaks: "a HUD hears", file: "host.ts", edits: [["{ ...input, confirmed }", "{ ...input, confirmed: confirmed.flatMap(fact => seats.map(key => ({ ...fact, key }))) }"]] }
]

const here = import.meta.dirname
/** Run the checks in a folder. */
function run(folder: string) {
  const { stdout } = spawnSync(process.execPath, ["--experimental-strip-types", "--no-warnings", join(folder, "run.ts")], { encoding: "utf8", timeout: 60_000 })
  const starting = (word: string) => stdout.split("\n").filter(line => line.startsWith(word)).map(line => line.slice(5))
  return { passed: starting("ok   "), failed: starting("FAIL ") }
}

const healthy = run(here)
if (healthy.failed.length > 0 || healthy.passed.length === 0) throw new Error("The unbroken model fails")
const untouched = new Set(healthy.passed)
let missed = 0
for (const { rule, breaks, file = "kernel.ts", edits } of sabotages) {
  const folder = mkdtempSync(join(tmpdir(), "harbor-"))
  try {
    cpSync(here, folder, { recursive: true })
    let source = readFileSync(join(folder, file), "utf8")
    for (const [from, to] of edits) {
      if (source.split(from).length !== 2) throw new Error(`"${rule}" no longer matches ${file}: ${from}`)
      source = source.replace(from, () => to)
    }
    writeFileSync(join(folder, file), source)
    const { failed } = run(folder), hit = failed.find(name => name.startsWith(breaks))
    if (!hit) missed++
    for (const name of untouched) if (failed.some(it => it.startsWith(name))) untouched.delete(name)
    console.log(`${hit ? "caught" : "MISSED"} ${rule}\n         ${hit ?? "expected: " + breaks}${failed.length > 1 ? ` (and ${failed.length - 1} more)` : ""}`)
  } finally { rmSync(folder, { recursive: true, force: true }) }
}
for (const name of untouched) console.log(`No sabotage breaks: ${name}`)
if (missed > 0) throw new Error(`${missed} sabotages were not caught`)
console.log(`${sabotages.length} rules broken, ${sabotages.length} caught`)
