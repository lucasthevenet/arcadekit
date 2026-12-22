/// <reference types="node" />
/**
 * Break one rule of the local tier at a time and confirm that a check fails.
 *
 * `sabotage-kernel.ts` covers the tick and `sabotage-session.ts` the rollback timeline. This is their sibling for what
 * phase 4 of `design/rendering-api/PLAN.md` added: the local pass, the captor descent, ownership of a view's children,
 * inert views and the confirmed events a session hands its local scenes. Every edit is applied in place and restored in
 * a `finally`, so an interrupted run leaves the tree as it found it.
 *
 * node --experimental-strip-types scripts/sabotage-local.ts [--only <text>]
 */
import { spawnSync } from "node:child_process"
import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"

type Source =
  | "internal/kernel/local.ts"
  | "replication/peer.ts"
  | "internal/kernel/program.ts"
  | "internal/kernel/routing.ts"
  | "internal/kernel/session.ts"
  | "internal/kernel/sights.ts"
  | "internal/kernel/timeline.ts"
  | "input/sampler.ts"

type Edits = readonly (readonly [from: string, to: string])[]

interface Sabotage {
  readonly rule: string
  /** The start of the check that must fail. */
  readonly breaks: string
  readonly file: Source
  readonly edits: Edits
}

const sabotages: readonly Sabotage[] = [
  // The local pass: what a session is left of a raw frame
  { rule: "routing runs after framing instead of before", breaks: "blocks boats while the countdown",
    file: "internal/kernel/local.ts",
    edits: [["[seat, game.pass(state, input, path, seat)]", "[seat, input.frames[seat] ?? neutral]"]] },
  { rule: "a local captor does not reach into a session", breaks: "blocks boats while the countdown",
    file: "internal/kernel/program.ts",
    edits: [["session !== undefined && hears(session, player, action)",
      "session !== undefined && (hears(session, player, action) || true)"]] },

  // Captor descent and ownership, over the conformance suite, which routes both passes of the design
  { rule: "the captor search stops at the outermost captor", breaks: "a player's panel inside a race-wide dialog",
    file: "internal/kernel/routing.ts",
    edits: [["    return nested.length > 0 ? front(nested) : winner", "    return nested.length >= 0 ? winner : front(nested)"]] },
  { rule: "player-owned beats unowned", breaks: "a race-wide modal beats", file: "internal/kernel/routing.ts",
    edits: [["return best.owner === null ? best : next", "return best.owner === null ? next : best"]] },
  { rule: "a shared scene answers only the seat that opened it", breaks: "gives a shared screen to every seat",
    file: "internal/kernel/program.ts",
    edits: [["tier === \"simulation\" || owner !== null || scene.owner === \"shared\" || !parent ? null",
      "tier === \"simulation\" || owner !== null || !parent ? null"]] },

  // A replicated peer: what it sends, and what the tree is given of what it hears
  { rule: "a peer skips the ticks between its first view and its lead",
    breaks: "sends a frame for every tick after its first view", file: "replication/peer.ts",
    edits: [["          sent = Math.max(sent + 1, view!.tick + 1)", "          sent = Math.max(sent + 1, view!.tick + lead)"]] },
  { rule: "a held peer forgets what the held ticks would have sent",
    breaks: "reaches a shared scene once, and is not lost while the peer holds", file: "replication/peer.ts",
    edits: [["            carried = next\n", "            void next\n"]] },
  { rule: "a tick without news moves the last step again", breaks: "holds still on a tick that brought no news",
    file: "internal/kernel/local.ts",
    edits: [["        shown.before = shown.view\n", "        if (shown.view !== shown.peer.latest()) shown.before = shown.view\n"]] },
  { rule: "a replicated child asks the room for a station even when it wants none",
    breaks: "asks the room for no station", file: "internal/kernel/local.ts",
    edits: [["      const given = yield* transport.join(room, { seats: child.session.seats })",
      "      const given = yield* transport.join(room, { seats: count })"]] },
  { rule: "a replicated node holds no station, so this machine's controls reach nothing",
    breaks: "shows the chart its member was sent", file: "internal/kernel/local.ts",
    edits: [["          seats: shown.peer.player === null ? [] : [{ seat: talking.get(path) ?? 0, player: shown.peer.player }]",
      "          seats: []"]] },

  // Views
  { rule: "inertness is decided by place instead of by having a view", breaks: "rebinds one seat",
    file: "internal/kernel/local.ts",
    edits: [["if (live.view !== undefined && modal !== undefined", "if (live.view === undefined && modal !== undefined"]] },
  { rule: "a view does not see the node its slot already holds", breaks: "hears each lap of its own player once",
    file: "internal/kernel/program.ts",
    edits: [["      const found = before.get(path), live = found?.scene === scene ? found : undefined",
      "      const found = before.get(path), live = found?.scene === scene ? undefined : found"]] },
  { rule: "a view is asked before the children its logic selects are there",
    breaks: "lets a view read the children its own logic always selects from its very first commit",
    file: "internal/kernel/program.ts",
    edits: [["  if (at.view) ahead?.(", "  if (at.view && !at.view) ahead?.("]] },
  { rule: "a view inside a session hears nothing its simulation hears",
    breaks: "a view inside a session places a child on the action its own simulation hears",
    file: "internal/kernel/program.ts",
    edits: [["? new Map(order.map(live => [live.node.path, live])) : before", "? new Map(here.map(live => [live.node.path, live])) : before"]] },

  // What a view is asked for its children with
  { rule: "a view is asked for its children again after the commit decided them",
    breaks: "the commit asks each view once a host tick",
    file: "internal/kernel/program.ts",
    edits: [["    const views = placements.of === state\n      ? reusing(placements.at, state.tick)\n      : asking(new Map(), state.tick, () => 0)",
      "    const views = placements.of === undefined\n      ? asking(new Map(), state.tick, () => 0)\n      : asking(new Map(), state.tick, () => 0)\n    void reusing"]] },
  { rule: "the commit asks a view for its children with nothing routed",
    breaks: "a view that places a child on a held action",
    file: "internal/kernel/program.ts",
    edits: [["changed, shown, routed)", "changed, shown, () => 0 * routed(\"\", \"\"))"]] },

  // Confirmed events
  { rule: "confirmed events are delivered twice", breaks: "hears each lap of its own player once",
    file: "internal/kernel/local.ts",
    edits: [["        }\n        confirmed.push(...running.drain())",
      "        }\n        confirmed.push(...running.heard, ...running.drain())"]] },
  { rule: "confirmed events are never delivered", breaks: "hears each lap of its own player once",
    file: "internal/kernel/local.ts",
    edits: [["        }\n        confirmed.push(...running.drain())", "        }\n        running.drain()"]] },

  // Effects and hosting
  { rule: "a later life of a scene hears an old effect", breaks: "delivers an effect's result to the life",
    file: "internal/kernel/local.ts",
    edits: [["            if (state.nodes.some(node => node.path === path && node.mounted === mounted)) {",
      "            if (state.nodes.some(node => node.path === path && node.mounted >= mounted)) {"]] },
  // Online sessions
  { rule: "an online session is ticked alone instead of through its link",
    breaks: "reports connecting, then runs the match",
    file: "internal/kernel/local.ts",
    edits: [["      clients.set(path, client)", "      void client"]] },
  { rule: "a room the tree stopped wanting still installs its session",
    breaks: "reports connecting, then runs the match",
    file: "internal/kernel/local.ts",
    edits: [["      if (wanted.get(path) !== mounted) release(path)", "      if (wanted.get(path) === mounted) release(path)"]] },
  { rule: "a lost link keeps its session in the tree", breaks: "takes the simulation out of the tree",
    file: "internal/kernel/local.ts",
    edits: [["    sessions.delete(path)\n    clients.delete(path)\n    replicas.delete(path)\n    talking.delete(path)\n    // The node keeps",
      "    clients.delete(path)\n    replicas.delete(path)\n    talking.delete(path)\n    // The node keeps"]] },
  { rule: "a link never says it is connecting", breaks: "leaves an online session out of the tree",
    file: "internal/kernel/local.ts",
    edits: [["status: \"connecting\", member: null }", "status: \"live\", member: null }"]] },

  // Policies, command tickets and feeds
  { rule: "the policies of a tree never reach the sessions it opens",
    breaks: "runs on the confirmed event and submits its result into the simulation",
    file: "internal/kernel/local.ts",
    edits: [["record: keep, ...(dt !== undefined && { dt }), ...(policies.length > 0 && { policies })",
      "record: keep, ...(dt !== undefined && { dt })"]] },
  { rule: "a command ticket is started as a plain Effect, so its schedule is lost",
    breaks: "keeps one lane per key",
    file: "internal/kernel/local.ts",
    edits: [["if (effect instanceof Command.Request) {", "if (false as boolean) {"]] },
  { rule: "an unmounted scene keeps the lanes and feeds it opened",
    breaks: "stops a pending ticket when the scene that started it unmounts",
    file: "internal/kernel/local.ts",
    edits: [["      yield* retire()", "      void retire"]] },

  // Saving and resuming a whole session from a tree
  { rule: "a session ignores the checkpoint its plan told it to resume from",
    breaks: "autosaves and resumes after a reload",
    file: "internal/kernel/session.ts",
    edits: [["const anchor = options.checkpoint ?? plan.resume", "const anchor = options.checkpoint"]] },
  { rule: "a refused checkpoint takes down the tree instead of its own subtree",
    breaks: "leaves the session unmounted and says why when the checkpoint is not this logic's",
    file: "internal/kernel/local.ts",
    edits: [["links.set(path, { room: null, status: \"rejected\", member: null, reason: cause instanceof Error ? cause.message : String(cause) })",
      "throw cause"]] },

  // Bounded memory
  { rule: "a drained fact is kept", breaks: "hands each confirmed fact to the tree exactly once",
    file: "internal/kernel/session.ts",
    edits: [["    drain: () => heard.splice(0, heard.length),", "    drain: () => heard.slice(0),"]] },
  { rule: "confirmed input grows for the life of the session",
    breaks: "keeps only the retained window of confirmed input",
    file: "internal/kernel/timeline.ts",
    edits: [["        while (confirmedInputs.length > retain) {", "        while (confirmedInputs.length > 1e9) {"]] },
  { rule: "fingerprints grow for the life of the session",
    breaks: "keeps only the retained window of confirmed input",
    file: "internal/kernel/timeline.ts",
    edits: [["            if (fingerprints.size <= retain) break", "            if (fingerprints.size <= 1e9) break"]] },
  { rule: "a forgotten tick answers with the newest input instead",
    breaks: "keeps only the retained window of confirmed input",
    file: "internal/kernel/timeline.ts",
    edits: [["    inputAt: tick => confirmedInputs[tick - oldest],",
      "    inputAt: tick => confirmedInputs[tick - oldest] ?? confirmedInputs.at(-1),"]] },

  // The lifetime of a link, phase 5: one join per life of its node, released with that life
  { rule: "a join outlives the node that asked for it",
    breaks: "leaves the room when its session child is deselected", file: "internal/kernel/local.ts",
    edits: [[
      "        const scope = yield* Scope.fork(yield* Effect.scope)\n        scopes.set(next.path, scope)",
      "        const scope = yield* Scope.fork(yield* Effect.scope)"
    ]] },
  { rule: "a released link is not closed", breaks: "leaves the room when its session child is deselected",
    file: "internal/kernel/local.ts",
    edits: [["      for (const scope of closing.splice(0)) yield* Scope.close(scope, Exit.void)", "      closing.length = 0"]] },
  { rule: "a session node is remounted on every commit of the tree",
    breaks: "leaves the room when its session child is deselected", file: "internal/kernel/program.ts",
    edits: [["  const before = new Map(here.map(live => [live.node.path, live]))",
      "  const before = new Map(order.map(live => [live.node.path, live]))"]] },

  // Where a pointer landed: a zone is a region of the page, a surface is the drawing the player aimed at
  { rule: "a surface source answers off the surface too",
    breaks: "a surface pointer reads the canvas under it and ignores the page around it",
    file: "input/sampler.ts",
    edits: [
      ["(source.surface !== true || at.on !== undefined)", "(source.surface !== true || at.x !== undefined)"],
      ["          const at = onSurface()\n", "          const at = onSurface() ?? { x: mouse.x, y: mouse.y }\n"]
    ] },
  { rule: "a surface axis measures from the page rather than from the surface",
    breaks: "a surface pointer reads the canvas under it and ignores the page around it",
    file: "input/sampler.ts",
    edits: [["          return at === undefined ? 0 : clamp(2 * at[source.axis] - 1)",
      "          return at === undefined ? 0 : mouse[source.axis]"]] },
  { rule: "a session's frozen flag is read on every pass, not only at its open", breaks: "pausing stops the night's clock",
    file: "internal/kernel/local.ts",
    edits: [["if (running?.plan.mode === \"local\") running.freeze(child.session.frozen)",
      "if (running?.plan.mode === \"local\") running.freeze(running.plan.frozen)"]] },
  // A machine plays one member of a room, whoever else the roster holds.
  { rule: "a view inside an online session takes the whole roster for its own stations",
    breaks: "shows a view inside the match the one station this machine plays",
    file: "internal/kernel/local.ts",
    edits: [["        : client.player === null ? [] : [{ seat: talking.get(path) ?? 0, player: client.player }]",
      "        : running.state.roster.map((player, seat) => ({ seat, player }))"]] },
  { rule: "a view inside an online session speaks for the member of another machine",
    breaks: "shows a view inside the match the one station this machine plays",
    file: "internal/kernel/local.ts",
    edits: [["        : client.player === null ? [] : [{ seat: talking.get(path) ?? 0, player: client.player }]",
      "        : client.player === null ? [] : [{ seat: talking.get(path) ?? 0, player: running.state.roster[0]! }]"]] },
  // One scene may be drawn by several views
  { rule: "only the last view of a child is asked", breaks: "asks every view of a child",
    file: "internal/kernel/sights.ts",
    edits: [["  drawn.set(slot, together(drawn.get(slot), view))\n}\n\n/** Add", "  drawn.set(slot, view)\n}\n\n/** Add"]] },
  { rule: "a child two views place is two children", breaks: "asks every view of a child",
    file: "internal/kernel/sights.ts",
    edits: [["    if (same === undefined) placed.push(child)", "    if (same === undefined || at >= 0) placed.push(child)"]] },
  { rule: "a view drawn for one member is asked about all of them", breaks: "asks a view only about the members",
    file: "internal/kernel/sights.ts",
    edits: [["key === undefined ? name : `${name}\\0${key}`", "key === undefined ? name : name"]] },

  // The seam a development tool watches a tree through
  { rule: "a watching tool's probe does not replace the tier's own keys",
    breaks: "delivers an effect's result to the life of the scene that started it",
    file: "internal/kernel/local.ts",
    edits: [["          ...seen,\n          ran: (path, effect, seat) => started.push({ node: nodes.get(path)!, effect, seat }),",
      "          ran: () => {},"]] }
]

const suites = [
  "test/harbor-local.test.ts", "test/scene-local.test.ts", "test/scene-kernel.test.ts",
  "test/scene-online.test.ts", "test/scene-memory.test.ts", "test/scene-link.test.ts",
  "test/scene-seats.test.ts",
  "test/scene-policy.test.ts", "test/scene-feeds.test.ts", "test/scene-save.test.ts",
  "test/scene-paint.test.ts", "test/scene-audio.test.ts", "test/scene-replica.test.ts",
  "test/timers.test.ts", "test/actions.test.ts"
]

const root = join(dirname(import.meta.dirname), "")
const pathOf = (file: Source) => join(root, "packages/arcadekit/src", file)
const report = join(root, "node_modules/.cache/sabotage-session.json")
mkdirSync(dirname(report), { recursive: true })

/** Build the package, then read which checks failed. A build error is reported, never ignored. */
function run(): { readonly failed: readonly string[]; readonly passed: readonly string[]; readonly error?: string } {
  const built = spawnSync("pnpm", ["--filter", "arcadekit", "run", "build"], {
    cwd: root, encoding: "utf8", timeout: 300_000
  })
  if (built.status !== 0) return { failed: [], passed: [], error: `build failed\n${built.stdout}${built.stderr}` }
  const tested = spawnSync("pnpm", [
    "exec", "vitest", "run", "--project", "unit", ...suites, "--reporter=json", `--outputFile=${report}`
  ], { cwd: root, encoding: "utf8", timeout: 600_000 })
  let results: {
    readonly testResults: readonly {
      readonly assertionResults: readonly { readonly title: string; readonly status: string }[]
    }[]
  }
  try {
    results = JSON.parse(readFileSync(report, "utf8"))
  } catch {
    return { failed: [], passed: [], error: `no report\n${tested.stdout}${tested.stderr}` }
  }
  const mine = results.testResults.flatMap(file => file.assertionResults)
  return {
    failed: mine.filter(test => test.status !== "passed").map(test => test.title),
    passed: mine.filter(test => test.status === "passed").map(test => test.title)
  }
}

const only = process.argv.includes("--only") ? process.argv[process.argv.indexOf("--only") + 1] : undefined
const chosen = only === undefined ? sabotages : sabotages.filter(it => it.rule.includes(only))

/** `--check` only verifies that every edit still matches its file, which is cheap and catches a stale sabotage. */
if (process.argv.includes("--check")) {
  const stale = chosen.filter(({ file, edits }) => {
    const source = readFileSync(pathOf(file), "utf8")
    return edits.some(([from]) => source.split(from).length !== 2)
  })
  for (const { rule, file } of stale) console.log(`STALE ${rule} (${file})`)
  if (stale.length > 0) throw new Error(`${stale.length} sabotages no longer match`)
  console.log(`${chosen.length} sabotages match their sources`)
  process.exit(0)
}

const healthy = run()
if (healthy.error) throw new Error(`The unbroken local tier does not run: ${healthy.error}`)
if (healthy.failed.length > 0) throw new Error(`The unbroken local tier fails: ${healthy.failed.join(", ")}`)
if (healthy.passed.length === 0) throw new Error("The suites reported no checks")
console.log(`${healthy.passed.length} local checks pass before any sabotage\n`)

let missed = 0
try {
  for (const { rule, breaks, file, edits } of chosen) {
    const target = pathOf(file)
    const original = readFileSync(target, "utf8")
    try {
      let source = original
      for (const [from, to] of edits) {
        if (source.split(from).length !== 2) throw new Error(`"${rule}" no longer matches ${file}: ${from}`)
        source = source.replace(from, () => to)
      }
      writeFileSync(target, source)
      const { failed, error } = run()
      if (error) throw new Error(`"${rule}" could not be checked: ${error}`)
      const hit = failed.find(name => name.startsWith(breaks))
      if (!hit) missed++
      console.log(
        `${hit ? "caught" : "MISSED"} ${rule}\n         ${hit ?? "expected: " + breaks}` +
        `${failed.length > 1 ? ` (and ${failed.length - 1} more)` : ""}`
      )
    } finally {
      writeFileSync(target, original)
    }
  }
} finally {
  // The tree is restored, so leave a matching build behind however the run ended.
  spawnSync("pnpm", ["--filter", "arcadekit", "run", "build"], { cwd: root, encoding: "utf8", timeout: 300_000 })
}
if (missed > 0) throw new Error(`${missed} sabotages were not caught`)
console.log(`\n${chosen.length} rules broken, ${chosen.length} caught`)
