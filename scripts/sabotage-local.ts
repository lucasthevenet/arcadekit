/**
 * The rules of the local tier: the local pass, the captor descent, ownership of a view's children, inert views, the
 * confirmed messages a session hands its local scenes, and what a page samples and draws.
 *
 * node --experimental-strip-types scripts/sabotage-local.ts [--only <text>] [--from <text>] [--check]
 */
import { sabotage, type Sabotage } from "./sabotage.ts"

const rules: readonly Sabotage[] = [
  // The local pass: what a session is left of a raw frame
  { rule: "routing runs after framing instead of before", breaks: "blocks boats while the countdown",
    file: "internal/kernel/local.ts",
    edits: [["[seat, passed(input, path, seat)]", "[seat, input.frames[seat] ?? neutral]"]] },
  { rule: "a session is sent the choices only a local scene hears", breaks: "sends the room the choices its scenes list",
    file: "internal/kernel/local.ts", edits: [["!isChosen(entry) || listed.has(action)", "!isChosen(entry) || listed.has(action) || true"]] },
  { rule: "a click reaches a session past the captures of the scenes around it",
    breaks: "holds back a click while a scene captures what it raises", file: "internal/kernel/program.ts",
    edits: [["Object.entries(actions).filter(([action]) => open(action))",
      "Object.entries(actions).filter(([action, entry]) => isChosen(entry) || open(action))"]] },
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
    edits: [["seats: shown.peer.player === null ? [] : [{ seat: talking.get(path) ?? 0, player: shown.peer.player }]", "seats: []"]] },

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

  // What a session confirmed
  { rule: "what a session confirmed is delivered twice", breaks: "hears each lap of its own player once",
    file: "internal/kernel/local.ts",
    edits: [["        }\n        confirmed.push(...running.drain())",
      "        }\n        confirmed.push(...running.heard, ...running.drain())"]] },
  { rule: "what a session confirmed is never delivered", breaks: "hears each lap of its own player once",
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
    breaks: "runs on a confirmed message and submits its result into the simulation",
    file: "internal/kernel/local.ts",
    edits: [["record: keep, ...(dt !== undefined && { dt }), ...(policies.length > 0 && { policies })",
      "record: keep, ...(dt !== undefined && { dt })"]] },
  { rule: "a command ticket is started as a plain Effect, so its schedule is lost",
    breaks: "keeps one lane per key",
    file: "internal/kernel/local.ts",
    edits: [["if (effect instanceof Command.Request) {", "if (false as boolean) {"]] },
  { rule: "a scene hears the rest of what a stopped feed had sent", breaks: "hears nothing more from a feed it stopped",
    file: "internal/kernel/program.ts",
    edits: [["          if (note.feed !== undefined && stopped.get(live)?.has(note.feed)) continue\n", ""]] },
  { rule: "stopping one feed silences the others for the tick", breaks: "hears nothing more from a feed it stopped",
    file: "internal/kernel/program.ts", edits: [["stopped.get(live)?.has(note.feed)", "stopped.has(live)"]] },
  { rule: "a scene hears what a stopped feed says while the tick ends", breaks: "hears nothing from a feed that speaks",
    file: "internal/kernel/local.ts",
    edits: [["if (stream === null) forget(", "if (stream === undefined) forget("]] },
  { rule: "stopping one feed drops what the others say while the tick ends",
    breaks: "hears nothing from a feed that speaks", file: "internal/kernel/local.ts",
    edits: [["note.to !== path || note.feed !== feed", "note.to !== path || feed === \"\""]] },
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

  // The lifetime of a link: one join per life of its node, released with that life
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
      ["(source.surface !== true || at.on !== undefined)", "(source.surface !== true || at.buttons !== 0)"],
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
    edits: [["      : client.player === null ? [] : [{ seat: talking.get(path) ?? 0, player: client.player }]",
      "      : at.roster.map((player, seat) => ({ seat, player }))"]] },
  { rule: "a view inside an online session speaks for the member of another machine",
    breaks: "shows a view inside the match the one station this machine plays",
    file: "internal/kernel/local.ts",
    edits: [["      : client.player === null ? [] : [{ seat: talking.get(path) ?? 0, player: client.player }]",
      "      : client.player === null ? [] : [{ seat: talking.get(path) ?? 0, player: at.roster[0]! }]"]] },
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
      "          ran: () => {},\n          ...seen,"]] },

  // What a page samples and draws
  { rule: "the button that opened a rebind answers it", breaks: "the button that opened a rebind is not its answer",
    page: true, file: "internal/kernel/station.ts",
    edits: [["!known?.has(index)", "index >= 0 || !known"]] },
  { rule: "a pad the browser lists late loses its first press", breaks: "the first press of a pad the browser had not listed yet",
    page: true, file: "internal/kernel/station.ts",
    edits: [["!known?.has(index)", "known !== undefined && !known.has(index)"]] },
  { rule: "a drag is lost at the edge of the game", breaks: "a drag that leaves the game still steers", page: true,
    file: "browser/surface.ts",
    edits: [["if (grabbed.has(event.pointerId) && !event.composedPath()", "if (grabbed.size < 0 && !event.composedPath()"]] },
  { rule: "a missing renderer is a bug of the game", breaks: "a renderer the machine does not have", page: true,
    file: "internal/kernel/paint.ts",
    edits: [["yield* Effect.mapError(panel.open(canvas), cause =>\n          cause instanceof Unavailable ? cause : new Unavailable({ backend: name, cause }))",
      "yield* panel.open(canvas)"]] },
  { rule: "each draws the first child only", breaks: "two placements of one scene hear only their own player", page: true,
    file: "internal/kernel/screen.ts", edits: [["found.map(one => show(", "found.slice(0, 1).map(one => show("]] },
  { rule: "a frame draws the commit before its own tick", breaks: "a frame draws the commit its own tick just made",
    page: true, file: "internal/kernel/paint.ts",
    edits: [["if (now?.mounted === snapshot.mounted) snapshot = now", "if (now?.mounted === -1) snapshot = now"]] }
]

const suites = [
  "test/harbor-local.test.ts", "test/scene-local.test.ts", "test/scene-kernel.test.ts",
  "test/scene-online.test.ts", "test/scene-memory.test.ts", "test/scene-link.test.ts",
  "test/scene-seats.test.ts",
  "test/scene-policy.test.ts", "test/scene-feeds.test.ts", "test/scene-save.test.ts",
  "test/scene-paint.test.ts", "test/scene-audio.test.ts", "test/scene-replica.test.ts",
  "test/timers.test.ts", "test/actions.test.ts"
]

const pages = ["test/browser/input.test.ts", "test/browser/scene-renderers.test.ts"]

sabotage({ name: "local", rules, suites, pages })
