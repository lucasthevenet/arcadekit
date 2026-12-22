/// <reference types="node" />
/**
 * Break one rule of the session layer at a time and confirm that a check fails.
 *
 * `sabotage-kernel.ts` covers the tick itself through the conformance suite. This is its sibling for what phase 3 of
 * `design/rendering-api/PLAN.md` added around it: the rollback timeline, replay format 9 and wire version 8. Every
 * edit is applied in place and restored in a `finally`, so an interrupted run leaves the tree as it found it.
 *
 * node --experimental-strip-types scripts/sabotage-session.ts [--only <text>] [--from <text>]
 */
import { spawnSync } from "node:child_process"
import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"

type Source =
  | "internal/kernel/program.ts"
  | "internal/kernel/timeline.ts"
  | "internal/kernel/session.ts"
  | "internal/kernel/wire.ts"
  | "replay/session.ts"
  | "server/SessionHost.ts"
  | "input/frame.ts"

type Edits = readonly (readonly [from: string, to: string])[]

interface Sabotage {
  readonly rule: string
  /** The start of the check that must fail. */
  readonly breaks: string
  readonly file: Source
  readonly edits: Edits
}

const sabotages: readonly Sabotage[] = [
  // Prediction
  { rule: "a prediction repeats the press", breaks: "repeats a held button and never its press",
    file: "input/frame.ts",
    edits: [["{ held: value.held, pressed: false }", "{ held: value.held, pressed: value.pressed }"]] },
  { rule: "a prediction drops held values", breaks: "repeats a held button and never its press",
    file: "input/frame.ts",
    edits: [["{ held: value.held, pressed: false }", "{ held: false, pressed: false }"]] },

  // Rollback
  { rule: "late frames do not correct the past", breaks: "corrects a tick that arrives after it was predicted",
    file: "internal/kernel/timeline.ts",
    edits: [[
      "    if (ran === undefined || JSON.stringify(ran) !== JSON.stringify(frame)) mark(tick)",
      "    if (ran !== undefined && JSON.stringify(ran) === JSON.stringify(frame)) mark(tick)"
    ]] },
  { rule: "a rollback does not re-run the corrected ticks", breaks: "converges with input delay",
    file: "internal/kernel/timeline.ts",
    edits: [["    for (let tick = from; tick <= through; tick++) tail.push(step(",
      "    for (let tick = through + 1; tick <= through; tick++) tail.push(step("]] },
  { rule: "a rollback keeps the predictions above the tick it restarts from",
    breaks: "re-runs the predictions that rested on a confirmed tick",
    file: "internal/kernel/timeline.ts",
    edits: [["    tail.length = Math.max(0, from - base.state.tick - 1)",
      "    tail.length = Math.max(0, tip().state.tick - base.state.tick - 1)"]] },
  { rule: "a rollback restarts from the wrong tick", breaks: "corrects a tick that arrives after it was predicted",
    file: "internal/kernel/timeline.ts",
    edits: [["    tail.length = Math.max(0, from - base.state.tick - 1)", "    tail.length = Math.max(0, from - base.state.tick)"]] },
  { rule: "a desync is not reported", breaks: "catches a peer that confirmed a different tick",
    file: "internal/kernel/timeline.ts",
    edits: [["      if (actual !== undefined && actual !== expected) throw", "      if (actual !== undefined && actual === expected) throw"]] },
  { rule: "confirmed events are heard twice", breaks: "submits a policy result as a Message.authority",
    file: "internal/kernel/timeline.ts",
    edits: [[
      "        onConfirmed?.(Object.freeze({ tick, state, input, hash: digest, facts: Object.freeze(facts), corrected }))",
      "        const once = Object.freeze({ tick, state, input, hash: digest, facts: Object.freeze(facts), corrected })\n" +
        "        onConfirmed?.(once)\n        onConfirmed?.(once)"
    ]] },

  // Hosting
  { rule: "a joined client drops its queued messages", breaks: "serves a kernel session and joins a client",
    file: "server/SessionHost.ts",
    edits: [["player === null ? frame : session.outgoing(player, frame)", "frame"]] },

  // Root props
  { rule: "a session starts its root without props", breaks: "gives the root its props in the session",
    file: "internal/kernel/session.ts",
    edits: [["{ tier: \"simulation\", props: plan.props, ", "{ tier: \"simulation\", "]] },
  { rule: "a replay starts its root without props", breaks: "gives the root its props in the session",
    file: "replay/session.ts",
    edits: [["program(record, { props: recording.props as Model })", "program(record, { props: {} as Model })"]] },

  // Recording and replay
  { rule: "a recording leaves out the roster changes", breaks: "carries the roster changes a replay needs",
    file: "replay/session.ts",
    edits: [[
      "      if (last === undefined || last.join() !== input.roster.join()) {",
      "      if (last === undefined) {"
    ]] },
  { rule: "a recording is one tick out of step", breaks: "replays a recorded race",
    file: "replay/session.ts",
    edits: [["        frames: input.frames,", "        frames: ticks.at(-1)?.frames ?? input.frames,"]] },
  { rule: "a replay does not admit the recorded authority", breaks: "records the result as an input",
    file: "replay/session.ts",
    edits: [[
      "  ...(recording.authority !== undefined && { authority: recording.authority })\n})",
      "  ...(recording.authority !== undefined && { authority: \"nobody\" })\n})"
    ]] },
  { rule: "a replay ignores the recorded roster", breaks: "carries the roster changes a replay needs",
    file: "replay/session.ts",
    edits: [[
      "  recording.roster.findLast(item => item.at <= tick)?.members ?? recording.roster[0].members",
      "  recording.roster.find(item => item.at <= tick)?.members ?? recording.roster[0].members"
    ]] },
  { rule: "an anchor holds a state of the wrong tick", breaks: "replays a recorded race",
    file: "replay/session.ts",
    edits: [["hash: fingerprint(program, state), checkpoint: save(program, state)", "hash: fingerprint(program, state), checkpoint: anchor"]] },

  // The session around them
  { rule: "a policy result is never submitted", breaks: "submits a policy result as a Message.authority",
    file: "internal/kernel/session.ts",
    edits: [["        queue(authority!).push({ to, tag: message._tag, body: message })", "        void queue(authority!), message"]] },
  { rule: "a session without peers pays for fingerprints", breaks: "fingerprints no session that has no peer",
    file: "internal/kernel/session.ts",
    edits: [["plan.mode === \"local\" && options.role === undefined ? 0 : checkpointInterval", "checkpointInterval"]] },
  { rule: "a slow policy holds up the tick", breaks: "never holds up the game",
    file: "internal/kernel/session.ts",
    edits: [["    if (home === undefined) return answer\n", "    if (home !== undefined) return answer\n    if (home === undefined) return answer\n"]] },
  { rule: "a policy may fall behind without end", breaks: "stops the match when it fails, and when it falls too far behind",
    file: "internal/kernel/session.ts", edits: [["waiting.length >= policyLimit", "waiting.length < 0 && policyLimit > 0"]] },
  { rule: "a player message travels in the authority's frame", breaks: "drops an authority message that arrives",
    file: "internal/kernel/session.ts",
    edits: [["      queue(player).push({ to, tag: message._tag, body: message })", "      queue(authority ?? player).push({ to, tag: message._tag, body: message })"]] },
  { rule: "a frozen session still ticks", breaks: "a frozen local session does not advance",
    file: "internal/kernel/session.ts",
    edits: [["        if (frozen) return Effect.succeed(line.predicted)\n",
      "        if (frozen && seats < 0) return Effect.succeed(line.predicted)\n"]] },

  // The wire
  { rule: "the wire drops press groups", breaks: "carries a press group across the wire",
    file: "internal/kernel/wire.ts",
    edits: [[
      "        _tag: \"Input\", version: sessionWire, match, signature, tick: at, player, frame",
      "        _tag: \"Input\", version: sessionWire, match, signature, tick: at, player,\n        frame: { ...frame, groups: [] }"
    ]] },
  { rule: "the wire drops player messages", breaks: "carries a player message in the frame",
    file: "internal/kernel/wire.ts",
    edits: [[
      "        _tag: \"Input\", version: sessionWire, match, signature, tick: at, player, frame",
      "        _tag: \"Input\", version: sessionWire, match, signature, tick: at, player,\n        frame: { ...frame, messages: [] }"
    ]] },
  { rule: "a packet of another match is accepted", breaks: "rejects a packet of the old protocol",
    file: "internal/kernel/wire.ts",
    edits: [["if (data.signature !== signature || data.match !== match) throw", "if (data.signature !== signature \u0026\u0026 data.match !== match) throw"]] },
  { rule: "a start packet is not tied to its player", breaks: "hands a joining peer the checkpoint",
    file: "internal/kernel/wire.ts",
    edits: [["data.match !== match || data.player !== player ||", "data.match !== match || data.player === player ||"]] },
  { rule: "the wire drops the confirmed frames", breaks: "converges with input delay",
    file: "internal/kernel/wire.ts",
    edits: [["tick: at, frames: commit.frames,", "tick: at, frames: {},"]] },

  // Replication: a projected peer is served a view of its own member, and never the tree
  { rule: "a projected peer is also given the checkpoint and the seed",
    breaks: "is told its own part of the survey", file: "server/SessionHost.ts",
    edits: [["        if (peer.publisher === undefined) {", "        if (peer.publisher !== null) {"]] },
  { rule: "a projected host goes on to broadcast the commit as well", breaks: "is told its own part of the survey",
    file: "server/SessionHost.ts",
    edits: [["              yield* Effect.yieldNow\n            }\n            return\n          }", "              yield* Effect.yieldNow\n            }\n          }"],
      ["              broadcast = session.confirmed.tick\n", "              broadcast = session.confirmed.tick - 1\n"]] },
  { rule: "a peer's projection is opened for its own member", breaks: "is told its own part of the survey",
    file: "server/SessionHost.ts",
    edits: [["publisher: projection?.open(match, player)", "publisher: projection?.open(match, null)"]] },
  { rule: "a peer that has been told nothing is neutral, not predicted",
    breaks: "shows the chart its member was sent", file: "server/SessionHost.ts",
    edits: [["peer.live && peer.player !== null && (peer.publisher === undefined || peer.sent > 0) ? [peer.player] : []",
      "peer.live && peer.player !== null ? [peer.player] : []"]] },

  // Pacing and the confirmation grace, phase 5: a client holds a bounded lead and the authority never waits forever.
  { rule: "the client takes a tick for every tick of its own clock",
    breaks: "keeps a press for the next tick it takes when it skips one", file: "server/SessionHost.ts",
    edits: [["        const steps = Math.max(0, Math.min(window - ahead, ahead < want - 2 ? 2 : ahead > want ? 0 : 1))",
      "        const steps: number = ahead < want ? 1 : 1"]] },
  { rule: "a skipped tick drops the frame it was given",
    breaks: "keeps a press for the next tick it takes when it skips one", file: "server/SessionHost.ts",
    edits: [["        carried = carried === undefined ? frame : merge(carried, frame)",
      "        carried = merge(frame, frame)"]] },
  { rule: "a doubled tick repeats the press",
    breaks: "sends one press however many session ticks one tick of the tree takes", file: "server/SessionHost.ts",
    edits: [["          sending = predict(sending)", "          sending = [sending, predict(sending)][0]!"]] },
  { rule: "the authority waits for every member however long it takes", breaks: "confirms past a peer that stalls",
    file: "internal/kernel/session.ts", edits: [["    return Math.max(through, predicted - grace)", "    return through"]] },
  { rule: "a member with no live connection is predicted instead of neutral",
    breaks: "gives a member with no connection a neutral frame", file: "server/SessionHost.ts",
    edits: [["            if (Object.hasOwn(frames, member) || speaking.has(member)) continue",
      "            if (Object.hasOwn(frames, member) || speaking.has(member) || true) continue"]] },
  { rule: "what a late frame did is lost", breaks: "lets a tap and a message that came after", file: "server/SessionHost.ts",
    edits: [["            const did = peer.late.shift()", "        const did = peer.late.shift() && undefined"]] },
  { rule: "a repeated late packet does it again", breaks: "lets a tap and a message that came after", file: "server/SessionHost.ts",
    edits: [["const did = again ? undefined : once(given)", "const did = again && false ? undefined : once(given)"]] },
  { rule: "two late taps become one", breaks: "lets a tap and a message that came after", file: "server/SessionHost.ts",
    edits: [["            const did = peer.late.shift()", "        const did = peer.late.shift(); peer.late.length = 0"]] },
  { rule: "a link speaks for ticks before it was served", breaks: "takes nothing for a tick before the link was served", file: "server/SessionHost.ts",
    edits: [["tick <= peer.since || ", ""]] },
  { rule: "late frames wait without a bound", breaks: "takes nothing for a tick before the link was served", file: "server/SessionHost.ts",
    edits: [["did !== undefined && peer.late.length < window", "did !== undefined"]] },
  { rule: "a message of a projected peer goes to the first scene that takes it",
    breaks: "reaches the scene its player owns and nobody else's", file: "server/SessionHost.ts",
    edits: [["takes.find(live => live.owner === player) ?? takes.find(live => live.owner === null)", "takes.find(live => live.owner !== player)"]] },
  { rule: "the authority drops the frames its peers send",
    breaks: "takes a serve pressed on the first tick after the link opens", file: "server/SessionHost.ts",
    edits: [["      if (tick > confirmed.tick) return session.line.submit(tick, from, given)", "      if (tick > confirmed.tick) return void given"]] },
  // Seats, phase 5: a room admits and releases members of a running match over the same host.
  { rule: "a roster change is never enrolled",
    breaks: "admits a member beyond the match and takes it out again when its seat closes",
    file: "server/SessionHost.ts",
    edits: [["            session.line.enroll(next, now)", "            void now"]] },
  { rule: "a released seat keeps its member in the roster",
    breaks: "admits a member beyond the match and takes it out again when its seat closes",
    file: "server/SessionHost.ts",
    edits: [["              const at = extra.indexOf(player)", "              const at = -1"]] },
  { rule: "a member of the match can be seated twice",
    breaks: "hands out each member of the match once and refuses a held one",
    file: "server/SessionHost.ts",
    edits: [["        if (held.has(named)) return Effect.fail(new SeatRejected({ reason: \"occupied\" }))",
      "        if (!held.has(named)) void named"]] },
  { rule: "a room admits more members than the match holds",
    breaks: "hands out each member of the match once and refuses a held one",
    file: "server/SessionHost.ts",
    edits: [["          if (roster().length >= room) return Effect.fail(new SeatRejected({ reason: \"full\" }))\n          // The lowest member",
      "          if (roster().length > room + 1) return Effect.fail(new SeatRejected({ reason: \"full\" }))\n          // The lowest member"]] },
  { rule: "what a peer sent ahead outlives its link",
    breaks: "gives the next holder of a member nothing the last one left behind", file: "server/SessionHost.ts",
    edits: [["        session.line.withdraw(player)", "        void player"]] },
  { rule: "whoever takes a member again inherits the last holder's scene",
    breaks: "gives the next holder of a member nothing the last one left behind", file: "server/SessionHost.ts",
    edits: [["              leaving.add(player)", "              void leaving"]] },
  { rule: "an online match cannot open before anyone has come",
    breaks: "opens a match before anyone has come and lets a spectator in", file: "internal/kernel/session.ts",
    edits: [["(mode === \"local\" ? 1 : 0)", "(mode === \"local\" ? 1 : 1)"]] },
  { rule: "a peer joins whatever match its start packet names",
    breaks: "hands a joining peer the checkpoint, the seed and the roster", file: "internal/kernel/wire.ts",
    edits: [["data.match !== match || data.player", "match === \"\" || data.player"]] },
  { rule: "a client with another prediction window is let in",
    breaks: "hands a joining peer the checkpoint, the seed and the roster", file: "internal/kernel/wire.ts",
    edits: [["      if (data.maxPrediction !== maxPrediction) {", "      if (data.maxPrediction !== maxPrediction && match === \"\") {"]] },
  { rule: "a hidden page stops hearing its room", breaks: "keeps its match while its page is hidden",
    file: "server/SessionHost.ts",
    edits: [["        return ++unattended > rate / 2 ?", "        return ++unattended > Infinity ?"]] },
  { rule: "the host stores a frame for any tick a peer names",
    breaks: "stores no frame for a tick no honest peer could have reached", file: "server/SessionHost.ts",
    edits: [["tick > session.confirmed.tick + window) return", "tick > session.confirmed.tick + window * Infinity) return"]] },
  { rule: "a packet the host cannot read leaves its peer attached",
    breaks: "drops a peer that sends nonsense and goes on with the match", file: "server/SessionHost.ts",
    edits: [["Deferred.await(peer.over)), () => drop(peer)), {", "Deferred.await(peer.over)), () => Effect.void), {"]] },
  { rule: "a peer the host gave up is never told", breaks: "tells a peer it gave up, so that the page can join again",
    file: "server/SessionHost.ts", edits: [["        return peer.connection.close", "        return Effect.void"]] },
  { rule: "one blocked link holds up the match",
    breaks: "goes on at full pace while one peer's link takes nothing", file: "server/SessionHost.ts",
    edits: [["for (const peer of attached) yield* post(peer, packet)",
      "for (const peer of attached) yield* Effect.andThen(post(peer, \"\"), Effect.orDie(peer.connection.send(packet)))"]] },
  { rule: "a link that takes nothing is kept however far it falls behind",
    breaks: "goes on at full pace while one peer's link takes nothing", file: "server/SessionHost.ts",
    edits: [["if (!Queue.offerUnsafe(peer.outbox, packet)) return drop(peer)", "Queue.offerUnsafe(peer.outbox, packet)"]] },
  { rule: "a peer may send as much as it likes", breaks: "gives up a peer that floods it",
    file: "server/SessionHost.ts", edits: [["if (++peer.burst > budget)", "if (++peer.burst > Infinity)"]] },
  { rule: "the input budget is never renewed", breaks: "gives up a peer that floods it",
    file: "server/SessionHost.ts", edits: [["            peer.burst = 0\n", ""]] },
  { rule: "two clocks that disagree on the rate still pair up",
    breaks: "refuses a peer whose clock runs at another rate", file: "internal/kernel/wire.ts",
    edits: [["      if (data.rate !== undefined && Math.abs(data.rate - dt) > 1e-9) {",
      "      if (data.rate !== undefined && Math.abs(data.rate - dt) > 1e9) {"]] },

  // Bounded memory: the host must resend the tick it broadcasts, not whichever one an index happens to hold.
  { rule: "the host broadcasts a tick's input by position instead of by tick",
    breaks: "serves a kernel session and joins a client", file: "internal/kernel/timeline.ts",
    edits: [["    inputAt: tick => confirmedInputs[tick - oldest],",
      "    inputAt: tick => confirmedInputs[tick - oldest - 1] ?? confirmedInputs[tick - oldest],"]] },
  { rule: "the retained window forgets a tick the host still owes",
    breaks: "serves a kernel session and joins a client", file: "internal/kernel/timeline.ts",
    edits: [["        while (confirmedInputs.length > retain) {", "        while (confirmedInputs.length > 0) {"]] },

  // Confirming a tick: the prediction is reused only while it is still the simulation's own answer.
  { rule: "a confirmed tick is run again even when its prediction still holds",
    breaks: "runs a predicted tick once when the frames it guessed turn out to be the real ones",
    file: "internal/kernel/timeline.ts",
    edits: [["        const ahead = tail[0] ?? step(base.state, plan(tick))",
      "        const ahead = step(base.state, plan(tick))"]] },
  { rule: "a frame equal to the one the prediction ran with still leaves the tick stale",
    breaks: "leaves a tail that rested on a prediction that held exactly where it was",
    file: "internal/kernel/timeline.ts",
    edits: [["    const ran = stepAt(tick)?.input.frames[player]", "    const ran = undefined as Frame | undefined"]] },
  { rule: "a prediction a late frame contradicts is kept anyway",
    breaks: "runs it again, once, when a frame contradicts the guess",
    file: "internal/kernel/timeline.ts",
    edits: [["        const guess = dirty === tick ? tail[0]?.state : undefined",
      "        const guess = dirty === tick ? undefined : tail[0]?.state"]] },
  { rule: "a confirmed tick never reports that its prediction was wrong",
    breaks: "runs it again, once, when a frame contradicts the guess",
    file: "internal/kernel/timeline.ts",
    edits: [["        if (corrected) mispredicted++", "        if (!corrected) void mispredicted"]] },

  // Phase 3 of the online examples: one page or worker plays one member, and the room is what names it.
  { rule: "a seat attaches its holder as a spectator",
    breaks: "a worker thread hosts the match over its port and the page plays the member it is given",
    file: "server/SessionHost.ts",
    edits: [["            serve: (connection: Transport.Connection) => serve(player, connection)",
      "            serve: (connection: Transport.Connection) => serve(null, connection)"]] },
  { rule: "a seat tells its holder a member it was not given",
    breaks: "a worker thread hosts the match over its port and the page plays the member it is given",
    file: "server/SessionHost.ts",
    edits: [["          (player): Seat => Object.freeze({\n            player,",
      "          (player): Seat => Object.freeze({\n            player: player + \"!\","]] },

  // A handler keeps one chain of transitions, so a world edit cannot be built into one it drops.
  { rule: "a transition the handler built and dropped passes unnoticed",
    breaks: "never reaches the world, and is a tick failure rather than a silent loss",
    file: "internal/kernel/program.ts",
    edits: [["      if (end.depth !== call.built) throw new Error(", "      if (false as boolean) throw new Error("]] },

  // Message bodies that travelled
  { rule: "a body that travelled is handed over as it arrived",
    breaks: "carries a message body with a schema of its own through a recording",
    file: "internal/kernel/program.ts",
    edits: [["    made = scene.decode(tag, body ?? { _tag: tag })", "    made = tag ? body : null"]] },
  { rule: "a body that does not fit its schema fails the tick",
    breaks: "drops a message body that does not fit its schema and goes on with the tick",
    file: "internal/kernel/program.ts",
    edits: [["  } catch {\n    made = Dropped\n  }", "  } catch (cause) {\n    throw cause\n  }"]] },

  // The seam a development tool watches a session through
  { rule: "the timeline asks the watching tool for a probe once per tick",
    breaks: "keeps one entry per tick, with the commit of the session in it",
    file: "internal/kernel/timeline.ts",
    edits: [
      ["  const step = (from: State, input: Input): Step => {", "  let asked = 0\n  const step = (from: State, input: Input): Step => {"],
      ["    const watching = watch?.()", "    const watching = asked++ === 0 ? watch?.() : undefined"]
    ] },
  { rule: "the timeline keeps collecting its own facts while a tool watches",
    breaks: "leaves the session's own confirmed events alone while it watches",
    file: "internal/kernel/timeline.ts",
    edits: [["          facts.push(fact)\n          watching.emitted?.(fact)", "          watching.emitted?.(fact)"]] },
  { rule: "a session lets one tool watch it at a time",
    breaks: "lets one tool watch a session at a time",
    file: "internal/kernel/session.ts",
    edits: [["      if (open !== undefined && watching !== undefined) throw new Error(\"A tool already watches this session\")",
      "      if (false) throw new Error(\"A tool already watches this session\")"]] }
]

const suites = [
  "test/scene-link.test.ts",
  "test/scene-session.test.ts",
  "test/scene-policy.test.ts",
  "test/scene-memory.test.ts",
  "test/scene-multiplayer.test.ts",
  "test/scene-world-rollback.test.ts",
  "test/harbor.test.ts",
  "test/server.test.ts",
  "test/scene-seats.test.ts",
  "test/server-court.test.ts",
  "test/worker.test.ts",
  "test/scene-replica.test.ts",
  "test/inspect.test.ts"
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
/** Carry on from one rule, after a run that stopped there. */
const from = process.argv.includes("--from") ? process.argv[process.argv.indexOf("--from") + 1] : undefined
const chosen = (from === undefined ? sabotages : sabotages.slice(sabotages.findIndex(it => it.rule.includes(from))))
  .filter(it => only === undefined || it.rule.includes(only))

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
if (healthy.error) throw new Error(`The unbroken session layer does not run: ${healthy.error}`)
if (healthy.failed.length > 0) throw new Error(`The unbroken session layer fails: ${healthy.failed.join(", ")}`)
if (healthy.passed.length === 0) throw new Error("The suites reported no checks")
console.log(`${healthy.passed.length} session checks pass before any sabotage\n`)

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
