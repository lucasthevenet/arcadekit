/// <reference types="node" />
/**
 * Break one rule of the shipped kernel at a time and confirm that the matching conformance check fails.
 *
 * This is `design/rendering-api/model/sabotage.ts` for the production kernel: the same rules, edited in the package
 * source instead of a copy of the model, and checked through the `production` half of `test/scene-kernel.test.ts`.
 * Every edit is applied in place and restored in a `finally`, so an interrupted run leaves the tree as it found it.
 *
 * node --experimental-strip-types scripts/sabotage-kernel.ts [--only <text>]
 */
import { spawnSync } from "node:child_process"
import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"

type Source =
  | "internal/kernel/program.ts"
  | "internal/kernel/routing.ts"
  | "internal/kernel/records.ts"
  | "internal/kernel/host.ts"
  | "internal/kernel/timeline.ts"
  | "internal/kernel/world.ts"
  | "internal/kernel/paint.ts"
  | "internal/kernel/checkpoint.ts"
  | "input/frame.ts"
  | "input/sampler.ts"
  /** A fixture of the suite, not of the kernel: it proves the kernel reads `owner` from the record it is given. */
  | "harbor.ts"

type Edits = readonly (readonly [from: string, to: string])[]

interface Sabotage {
  readonly rule: string
  /** The start of the check that must fail. */
  readonly breaks: string
  readonly file: Source
  readonly edits: Edits
  /** A rule that needs two files at once, such as a captor that hears every seat and counts every press. */
  readonly also?: { readonly file: Source; readonly edits: Edits }
}

const sabotages: readonly Sabotage[] = [
  // Rounds and reads
  { rule: "reads see live models", breaks: "in round 0 every scene reads", file: "internal/kernel/program.ts",
    edits: [["      const model = settled.get(target)", "      const model = desk.get(target)!.model ?? settled.get(target)"]] },
  { rule: "reads stay at the last commit in later rounds", breaks: "a listener that handles LapCompleted",
    file: "internal/kernel/program.ts",
    edits: [["      settled = new Map(order.map(live => [live, desk.get(live)!.model]))\n", ""]] },
  { rule: "inboxes are not sorted", breaks: "an inbox is sorted", file: "internal/kernel/program.ts",
    edits: [["sent.toSorted((a, b) => order.indexOf(a.sender) - order.indexOf(b.sender))", "sent"]] },
  { rule: "no round limit", breaks: "64 rounds settle", file: "internal/kernel/records.ts",
    edits: [["export const MaxRounds = 64", "export const MaxRounds = Infinity"]] },
  { rule: "a round limit of 63", breaks: "64 rounds settle", file: "internal/kernel/records.ts",
    edits: [["export const MaxRounds = 64", "export const MaxRounds = 63"]] },
  { rule: "nothing sent is delivered within the tick", breaks: "a photo finish", file: "internal/kernel/program.ts",
    edits: [["for (let round = 1, inbox = turn(); inbox", "for (let round = 1, inbox = turn().slice(0, 0); inbox"]] },

  // Scene invariants
  { rule: "a commit is not held to the rules of its scenes", breaks: "stops the tick that breaks a rule",
    file: "internal/kernel/program.ts",
    edits: [["        judge(child.scene, made.node, child.props ?? {}, state.tick, made.next.live)\n", ""]] },
  { rule: "a model its own schema refuses is committed", breaks: "refuses a model or props its own schema refuses",
    file: "internal/kernel/program.ts", edits: [["check?.(value)", "void check"]] },
  { rule: "a handler can write into a commit", breaks: "freezes a commit",
    file: "internal/kernel/program.ts", edits: [
      ["        if (part === \"props\" || last === undefined) freeze(value)\n", ""], ["own.model = freeze(end.model)", "own.model = end.model"]
    ] },
  { rule: "a tick runs the tree of the newest commit instead of the state it was given",
    breaks: "carries on exactly where it was saved", file: "internal/kernel/program.ts",
    edits: [["derived.of === state)", "derived.of !== undefined)"]] },
  { rule: "a checkpoint is not held to the rules of its scenes", breaks: "refuses a checkpoint that breaks a rule",
    file: "internal/kernel/checkpoint.ts", edits: [["  program.judge(loaded)\n", ""]] },

  // What a renderer panel knows while the commit asks it for children
  { rule: "a panel with no size of its own reads no surface",
    breaks: "a panel drawn inside another reads that surface's size",
    file: "internal/kernel/paint.ts",
    edits: [["world: at.world, size: size ?? at.surface ?? [0, 0]", "world: at.world, size: size ?? [0, 0]"]] },
  { rule: "a surface stops at the panel that opened it",
    breaks: "a panel drawn inside another reads that surface's size",
    file: "internal/kernel/program.ts",
    edits: [[
      "(view: Sight | undefined, above: readonly [number, number] | undefined) => view?.size ?? above",
      "(view: Sight | undefined, above: readonly [number, number] | undefined) => view?.size ?? (above && undefined)"
    ]] },

  // Scope
  { rule: "a lookup may answer the reader itself", breaks: "scope: a boat sees its rivals",
    file: "internal/kernel/turn.ts",
    edits: [["live => live !== reader && live.scene.name === name", "live => live.scene.name === name"]] },
  { rule: "a lookup skips the reader's children", breaks: "scope: own children come first",
    file: "internal/kernel/turn.ts",
    edits: [["let at: Live | undefined = reader; at;", "let at: Live | undefined = reader.parent; at;"]] },

  // Captures
  { rule: "a capture blocks only what is declared before it", breaks: "the countdown, declared first",
    file: "internal/kernel/routing.ts",
    edits: [[
      "      return winner === undefined || inside(live, winner)",
      "      return winner === undefined || inside(live, winner) || order.indexOf(live) > order.indexOf(winner)"
    ]] },
  { rule: "only the captor hears, not its subtree", breaks: "an owned modal: two seats confirm on the same tick",
    file: "internal/kernel/routing.ts",
    edits: [[
      "      return winner === undefined || inside(live, winner)",
      "      return winner === undefined || live === winner"
    ]] },
  { rule: "unowned does not beat player-owned", breaks: "a race-wide modal beats", file: "internal/kernel/routing.ts",
    edits: [[
      "      if ((best.owner === null) !== (next.owner === null)) return best.owner === null ? best : next\n", ""
    ]] },
  { rule: "an unowned captor beats player-owned captors inside its subtree too",
    breaks: "a player's panel inside a race-wide dialog", file: "internal/kernel/routing.ts",
    edits: [
      [
        "    const outer = captors.filter(live => !captors.some(other => other !== live && inside(live, other)))",
        "    const outer = captors"
      ],
      ["    return nested.length > 0 ? front(nested) : winner", "    return nested.length >= 0 ? winner : front(nested)"]
    ] },
  { rule: "tree order decides instead of recency", breaks: "the modal opened last", file: "internal/kernel/routing.ts",
    edits: [["      return best.node.mounted > next.node.mounted ? best : next", "      return next"]] },
  { rule: "the earlier in tree order wins a tie", breaks: "two modals of one commit", file: "internal/kernel/routing.ts",
    edits: [["best.node.mounted > next.node.mounted", "best.node.mounted >= next.node.mounted"]] },
  { rule: "global actions can be captured", breaks: "a global action passes", file: "internal/kernel/routing.ts",
    edits: [[
      "    (owner === null || owner === player) && !globals.includes(action) &&",
      "    (owner === null || owner === player) &&"
    ]] },
  { rule: "handling a press consumes it", breaks: "handling a press does not consume it",
    file: "internal/kernel/program.ts",
    edits: [
      ["      const handled = new Set<string>()\n", ""],
      [
        "    const changed = new Map<Live, string>()\n",
        "    const changed = new Map<Live, string>()\n    const handled = new Set<string>()\n"
      ]
    ] },
  { rule: "a player hears everybody's input", breaks: "an inventory takes its owner's",
    file: "internal/kernel/routing.ts",
    edits: [["(owner === null || owner === player) && (opener", "(owner === null || owner === player || true) && (opener"]] },

  // Frames and press groups
  { rule: "a press is any tick a button is held", breaks: "a held button is pressed once",
    file: "internal/kernel/program.ts", edits: [["!button.pressed || handled", "!button.held || handled"]] },
  { rule: "a prediction repeats the press", breaks: "a held button is pressed once", file: "input/frame.ts",
    edits: [["{ held: value.held, pressed: false }", "{ held: value.held, pressed: value.pressed }"]] },
  { rule: "sampling misses short taps", breaks: "a tap shorter than a tick", file: "input/sampler.ts",
    edits: [[
      "        if (holding || pressed) actions[action.id] = { held: holding, pressed }",
      "        if (holding) actions[action.id] = { held: holding, pressed }"
    ]] },
  { rule: "a button pressed again between two ticks counts as still held", breaks: "a button let go and pressed again",
    file: "input/sampler.ts",
    edits: [["let pressed = starts.has(action.id)", "let pressed = action.age === 0 && starts.has(action.id)"]] },
  { rule: "a second source of a held button presses it again", breaks: "a button let go and pressed again",
    file: "input/sampler.ts", edits: [[" && !action.buttons.some(isDown)) starts", ") starts"]] },
  { rule: "no press groups", breaks: "confirm and boost on one button", file: "internal/kernel/routing.ts",
    edits: [[
      "      if (winner) {\n        for (const action of group) {",
      "      if (winner && false) {\n        for (const action of group) {"
    ]] },
  { rule: "a group is blocked for one tick only", breaks: "the press stays with the captor",
    file: "internal/kernel/routing.ts",
    edits: [["later: [...now].filter(isHeld).sort(byText)", "later: [...now].filter(isHeld).sort(byText).slice(0, 0)"]] },
  { rule: "a group blocks global actions", breaks: "a global action passes", file: "internal/kernel/routing.ts",
    edits: [[
      "          if (!globals.includes(action) && captor(player, action) !== winner) now.add(action)",
      "          if (captor(player, action) !== winner) now.add(action)"
    ]] },
  { rule: "the local pass does not filter groups", breaks: "a local captor keeps the whole group",
    file: "internal/kernel/program.ts",
    edits: [["groups: groups.map(group => group.filter(open)).filter(group => group.length > 1)", "groups"]] },
  { rule: "no local pass", breaks: "a pause menu empties", file: "internal/kernel/program.ts",
    edits: [[
      "      const open = (action: string) => session !== undefined && hears(session, player, action)",
      "      const open = (action: string) => Boolean(action) || (session !== undefined && hears(session, player, action))"
    ]] },

  // Who a scene belongs to
  { rule: "every seat operates every modal, and every press counts",
    breaks: "an owned modal: two seats confirm on the same tick", file: "internal/kernel/routing.ts",
    edits: [[" && (opener === null || opener === player)", " && (opener === null || opener === player || true)"]],
    also: { file: "internal/kernel/program.ts", edits: [[" || handled.has(action)", ""]] } },
  { rule: "every seat operates an owned modal", breaks: "an owned modal: two seats confirm on consecutive ticks",
    file: "internal/kernel/routing.ts",
    edits: [[" && (opener === null || opener === player)", " && (opener === null || opener === player || true)"]] },
  { rule: "an owned modal takes only its owner's input", breaks: "an owned modal hears only",
    file: "internal/kernel/routing.ts",
    edits: [[
      "  const withholds = ({ owner, scene: { captures } }: Live, player: string, action: string) =>\n",
      "  const withholds = ({ owner, node: { opener }, scene: { captures } }: Live, player: string, action: string) =>\n" +
        "    (opener === null || opener === player) &&\n"
    ]] },
  { rule: "a shared modal handles every press", breaks: "a shared modal takes one press",
    file: "internal/kernel/program.ts", edits: [[" || handled.has(action)", ""]] },
  { rule: "`owner: \"shared\"` is ignored", breaks: "`owner: \"shared\"`", file: "internal/kernel/program.ts",
    edits: [[' || scene.owner === "shared"', ""]] },
  { rule: "a session belongs to the seat that started it", breaks: "a race that one seat started", file: "harbor.ts",
    edits: [['name: "Race", owner: "shared",', 'name: "Race",']] },
  { rule: "events do not carry the seat that caused them", breaks: "a scene opened by a chain of events",
    file: "internal/kernel/program.ts",
    edits: [["({ ...mail, sender: live, cause })", "({ ...mail, sender: live, cause: null })"]] },

  // Roster, timers, player messages
  { rule: "a commit uses the old roster", breaks: "a player who joins", file: "internal/kernel/program.ts",
    edits: [[
      "commit({ tick: now, seed: state.seed, roster, spent }",
      "commit({ tick: now, seed: state.seed, roster: state.roster, spent }"
    ]] },
  { rule: "a player who leaves keeps the boat", breaks: "a player who leaves", file: "internal/kernel/program.ts",
    edits: [[
      "commit({ tick: now, seed: state.seed, roster, spent }",
      "commit({ tick: now, seed: state.seed, roster: [...new Set([...state.roster, ...roster])], spent }"
    ]] },
  { rule: "the frames of non-members count", breaks: "a player who returns", file: "internal/kernel/program.ts",
    edits: [[
      "    const { roster, frames, confirmed = [], authority } = input\n",
      "    const { frames, confirmed = [], authority } = input\n" +
        "    const roster = [...new Set([...input.roster, ...Object.keys(frames)])]\n"
    ]] },
  { rule: "timers fire a tick late", breaks: "a timer fires on its tick", file: "internal/kernel/program.ts",
    edits: [["node.timers.filter(timer => timer.due <= now)", "node.timers.filter(timer => timer.due < now)"]] },
  { rule: "scheduling a key again adds a timer", breaks: "a timer fires on its tick",
    file: "internal/kernel/turn.ts", edits: [["timers: [...this.without(key), { key, due,", "timers: [...this.draft.timers, { key, due,"]] },
  { rule: "timers run in scheduling order", breaks: "round 0 runs timers", file: "internal/kernel/turn.ts",
    edits: [[".sort((a, b) => byText(a.key, b.key))", '.sort(() => byText("", ""))']] },
  { rule: "a cancelled timer still fires", breaks: "round 0 runs timers", file: "internal/kernel/program.ts",
    edits: [["due = own.timers.find(", "due = node.timers.find("]] },
  { rule: "any player may message any scene", breaks: "a player message reaches", file: "internal/kernel/program.ts",
    edits: [[": live.owner === null || live.owner === player)", ": true)"]] },
  { rule: "any message may be submitted", breaks: "a message no player may submit",
    file: "internal/kernel/program.ts",
    edits: [["? scene.update?.[note.tag] !== undefined\n            : scene.submits?.includes(note.tag) === true",
      "? scene.update?.[note.tag] !== undefined\n            : note.tag !== \"\""]] },

  // Transitions, random, checkpoint
  { rule: "no check for discarded transitions", breaks: "a handler that drops", file: "internal/kernel/program.ts",
    edits: [["if (end.depth !== call.built) throw", "if (end.depth !== call.built && (false as boolean)) throw"]] },
  { rule: "only a handler that returns the untouched context counts as dropping one",
    breaks: "a handler that drops", file: "internal/kernel/program.ts",
    edits: [["if (end.depth !== call.built) throw", "if (call.built > 0 && end.depth === 0) throw"]] },
  { rule: "random streams depend on the scenes mounted before", breaks: "another scene's draws",
    file: "internal/kernel/program.ts",
    edits: [["hash(`${state.seed}/${path}/${state.tick}`)", "hash(`${state.seed}/${nodes.length}/${state.tick}`)"]] },
  { rule: "mount serials live outside the checkpoint", breaks: "replaying the inputs from the start",
    file: "internal/kernel/program.ts",
    edits: [
      ["export function program(", "let serial = 0\nexport function program("],
      ["mounted: state.tick,", "mounted: serial++,"]
    ] },
  { rule: "held buttons blocked by a group are not saved", breaks: "replaying from the serialized checkpoint",
    file: "internal/kernel/program.ts",
    edits: [
      ["export function program(", "let memory: State[\"spent\"] = {}\nexport function program("],
      [
        "route(here, state.spent, input, globals)\n    const desk",
        "route(here, memory, input, globals)\n    memory = spent\n    const desk"
      ]
    ] },
  { rule: "a checkpoint is trusted without looking at its tree", breaks: "a checkpoint whose tree",
    file: "internal/kernel/program.ts", edits: [["if (orphan) throw", 'if (orphan && orphan.path === "") throw']] },
  { rule: "the recording is taken before local routing", breaks: "the recording replays",
    file: "internal/kernel/host.ts", edits: [["recording.push(passed)", "recording.push(input)"]] },

  // Rollback
  { rule: "late frames do not correct the past", breaks: "rollback with 4 ticks", file: "internal/kernel/host.ts",
    edits: [[
      "for (const player of roster) line.submit(tickOf(late), player, frames[player] ?? neutral)",
      "for (const player of roster) line.submit(tickOf(late), player, player === own ? frames[player] ?? neutral : neutral)"
    ]] },
  { rule: "local scenes hear predicted events", breaks: "rollback with 9 ticks",
    file: "internal/kernel/timeline.ts",
    edits: [[
      "      const made = step(tip().state, plan(tick))\n      tail.push(made)\n      return made.state",
      "      const made = step(tip().state, plan(tick))\n      tail.push(made)\n" +
        "      onConfirmed?.(Object.freeze({ tick, state: made.state, input: made.input, hash: undefined,\n" +
        "        facts: Object.freeze(made.facts), corrected: false }))\n      return made.state"
    ]] },
  { rule: "a HUD hears every player's laps", breaks: "a HUD hears", file: "internal/kernel/host.ts",
    edits: [[
      "{ ...input, confirmed }",
      "{ ...input, confirmed: confirmed.flatMap(fact => seats.map(key => ({ ...fact, key }))) }"
    ]] },

  // What arrives from outside the types
  { rule: "a checkpoint may hold a timer no tick could have left", breaks: "refuses a timer already due and keeps the game it had",
    file: "internal/kernel/checkpoint.ts", edits: [["      plausible(scene, own, state.tick)", "      void plausible"]] },
  { rule: "a checkpoint may give a node another key than its path", breaks: "refuses another key than the path says and keeps the game it had",
    file: "internal/kernel/program.ts", edits: [["own?.path !== path || own.key !== (child.key ?? null)", "own?.path !== path"]] },
  { rule: "a checkpoint may list a player twice", breaks: "refuses a member twice in a scene with no children",
    file: "internal/kernel/checkpoint.ts", edits: [["new Set(read.roster).size !== read.roster.length", "false"]] },
  { rule: "a handler may wait", breaks: "refuses a handler that waits",
    file: "internal/kernel/contract.ts", edits: [["    sync(next)\n", "    void sync\n"]] },
  { rule: "a scene may emit an event it does not declare", breaks: "refuses to emit what the scene did not declare",
    file: "internal/kernel/contract.ts", edits: [["!compiled.events.has(event._tag)", "false"]] },
  { rule: "an unknown logic option is ignored", breaks: "names an option that does not exist, on a contract and on its logic",
    file: "internal/kernel/contract.ts", edits: [["!behavior.includes(option)", "!behavior.includes(option) && !option"]] },
  // An ECS world inside a simulation scene
  { rule: "a world is not carried through its codec in a checkpoint",
    breaks: "saves, restores and replays the world with its node", file: "internal/kernel/checkpoint.ts",
    edits: [["{ world: moveWorld(scene.world, own.world, way) }",
      "{ world: way === \"encode\" ? own.world : moveWorld(scene.world, own.world, way) }"]] },
  { rule: "a world is compared as an opaque handle",
    breaks: "notices a world that a rollback changed", file: "internal/kernel/program.ts",
    edits: [["      if (!state.nodes.some(node => node.world !== undefined)) return JSON.stringify(state)",
      "      if (state.nodes.length >= 0) return JSON.stringify(state)"]] },
  { rule: "a world's systems all run after the step",
    breaks: "runs its systems in round 0, around the messages and the step", file: "internal/kernel/program.ts",
    edits: [["      soil.round(worldFrame(live), () => outside(live), () => own(live))",
      "      outside(live)\n      own(live)\n      soil.round(worldFrame(live), () => {}, () => {})"]] },
  { rule: "a delay that is no number of ticks is taken", breaks: "refuses a delay that is not a whole number of ticks",
    file: "internal/kernel/records.ts",
    edits: [["  if (!Number.isSafeInteger(ticks) || ticks < 1 ||", "  if (ticks < -Infinity ||"]] },
  { rule: "a scene with no world accepts an edit and drops it",
    breaks: "refuses a world on a local scene", file: "internal/kernel/program.ts",
    edits: [["      if (end.writes.length > 0 && soil === undefined) {",
      "      if (false && end.writes.length > 0 && soil === undefined) {"]] },
  { rule: "every system sees only the first member's input",
    breaks: "gives every system the routed actions of each member", file: "internal/kernel/program.ts",
    edits: [["        seats: players as never,", "        seats: [] as never,"]] },
  { rule: "the commit keeps the open reader instead of the finished world",
    breaks: "saves, restores and replays the world with its node", file: "internal/kernel/world.ts",
    edits: [["      return transaction.finish()", "      transaction.finish()\n      return transaction.reader"]] },
  { rule: "a timer set in init counts from the node's own mount", breaks: "a node mounted long after the start",
    file: "internal/kernel/program.ts",
    edits: [["{ key, due: dueIn(state.tick, ticks), tag, ...(body !== undefined && { body }) }",
      "{ key, due: dueIn(0, ticks), tag, ...(body !== undefined && { body }) }"]] }
]

const root = join(dirname(import.meta.dirname), "")
const pathOf = (file: Source) => file === "harbor.ts"
  ? join(root, "design/rendering-api/model/harbor.ts")
  : join(root, "packages/arcadekit/src", file)

const report = join(root, "node_modules/.cache/sabotage-kernel.json")
mkdirSync(dirname(report), { recursive: true })

/** Build the package, then read which production checks failed. A build error is reported, never ignored. */
function run(): { readonly failed: readonly string[]; readonly passed: readonly string[]; readonly error?: string } {
  const built = spawnSync("pnpm", ["--filter", "arcadekit", "run", "build"], {
    cwd: root, encoding: "utf8", timeout: 300_000
  })
  if (built.status !== 0) return { failed: [], passed: [], error: `build failed\n${built.stdout}${built.stderr}` }
  const tested = spawnSync("pnpm", [
    "exec", "vitest", "run", "--project", "unit", "test/scene-kernel.test.ts", "test/scene-world.test.ts",
    "test/scene-timers.test.ts", "test/actions.test.ts",
    "test/scene-invariants.test.ts", "test/scene-rounds.test.ts", "test/scene-checkpoint.test.ts",
    "test/scene-paint.test.ts",
    "--reporter=json",
    `--outputFile=${report}`
  ], { cwd: root, encoding: "utf8", timeout: 300_000 })
  let results: {
    readonly testResults: readonly {
      readonly name: string
      readonly assertionResults: readonly {
        readonly ancestorTitles: readonly string[]
        readonly title: string
        readonly status: string
      }[]
    }[]
  }
  try {
    results = JSON.parse(readFileSync(report, "utf8"))
  } catch {
    return { failed: [], passed: [], error: `no report\n${tested.stdout}${tested.stderr}` }
  }
  // The conformance half of `scene-kernel`, the world suite, which only the production kernel has, and the one
  // check of `scene-paint` that pins what a renderer panel knows about its surface.
  const surfaces = "a panel drawn inside another reads that surface's size"
  // The timers a scene sets in `init` and the sampler's edges are checked by suites of their own.
  const mine = results.testResults.flatMap(file =>
    file.assertionResults.filter(test =>
      file.name.endsWith("scene-timers.test.ts") || file.name.endsWith("actions.test.ts") || test.title.startsWith(surfaces) ||
      test.ancestorTitles.some(title => title.includes("(production)") || title.includes("ECS world") ||
        ["scene invariants", "scene rounds", "scene checkpoint"].includes(title))))
  return {
    failed: mine.filter(test => test.status !== "passed").map(test => test.title),
    passed: mine.filter(test => test.status === "passed").map(test => test.title)
  }
}

const only = process.argv.includes("--only") ? process.argv[process.argv.indexOf("--only") + 1] : undefined
const chosen = only === undefined ? sabotages : sabotages.filter(it => it.rule.includes(only))

const healthy = run()
if (healthy.error) throw new Error(`The unbroken kernel does not run: ${healthy.error}`)
if (healthy.failed.length > 0) throw new Error(`The unbroken kernel fails: ${healthy.failed.join(", ")}`)
if (healthy.passed.length === 0) throw new Error("The suite reported no production checks")
console.log(`${healthy.passed.length} production checks pass before any sabotage\n`)

const untouched = new Set(healthy.passed)
let missed = 0
try {
  for (const { rule, breaks, file, edits, also } of chosen) {
    const parts = [{ file, edits }, ...(also ? [also] : [])]
    const originals = new Map(parts.map(({ file }) => [pathOf(file), readFileSync(pathOf(file), "utf8")]))
    try {
      for (const part of parts) {
        const target = pathOf(part.file)
        let source = originals.get(target)!
        for (const [from, to] of part.edits) {
          if (source.split(from).length !== 2) throw new Error(`"${rule}" no longer matches ${part.file}: ${from}`)
          source = source.replace(from, () => to)
        }
        writeFileSync(target, source)
      }
      const { failed, error } = run()
      if (error) throw new Error(`"${rule}" could not be checked: ${error}`)
      const hit = failed.find(name => name.startsWith(breaks))
      if (!hit) missed++
      for (const name of untouched) if (failed.some(it => it.startsWith(name))) untouched.delete(name)
      console.log(
        `${hit ? "caught" : "MISSED"} ${rule}\n         ${hit ?? "expected: " + breaks}` +
        `${failed.length > 1 ? ` (and ${failed.length - 1} more)` : ""}`
      )
    } finally {
      for (const [target, original] of originals) writeFileSync(target, original)
    }
  }
} finally {
  // The tree is restored, so leave a matching build behind however the run ended.
  spawnSync("pnpm", ["--filter", "arcadekit", "run", "build"], { cwd: root, encoding: "utf8", timeout: 300_000 })
}
if (only === undefined) for (const name of untouched) console.log(`No sabotage breaks: ${name}`)
if (missed > 0) throw new Error(`${missed} sabotages were not caught`)
console.log(`\n${chosen.length} rules broken, ${chosen.length} caught`)
