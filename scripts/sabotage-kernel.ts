/**
 * The rules of the shipped kernel.
 *
 * Each rule is edited in the package source and checked through the `production` half of `test/scene-kernel.test.ts`.
 *
 * node --experimental-strip-types scripts/sabotage-kernel.ts [--only <text>] [--from <text>] [--check]
 */
import { sabotage, type Sabotage } from "./sabotage.ts"

/** Fixtures of the suite: what surrounds a simulation there, and a record the kernel must read `owner` from. */
const scenePeers = "./test/scene-peers.ts"
const harbor = "./test/scene-kernel-model/harbor.ts"

const rules: readonly Sabotage[] = [
  // Rounds and reads
  { rule: "reads see live models", breaks: "in round 0 every scene reads", file: "internal/kernel/program.ts",
    edits: [["const model = (live: Live) => settled.get(live)", "const model = (live: Live) => desk.get(live)?.model ?? settled.get(live)"]] },
  { rule: "reads stay at the last commit in later rounds", breaks: "a listener that handles LapCompleted",
    file: "internal/kernel/program.ts",
    edits: [["      settled = new Map(order.map(live => [live, desk.get(live)!.model]))\n", ""]] },
  { rule: "inboxes are not sorted", breaks: "an inbox is sorted", file: "internal/kernel/program.ts",
    edits: [["sent.toSorted((a, b) => rank.get(a.sender)! - rank.get(b.sender)!)", "sent"]] },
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
    file: "internal/kernel/program.ts", edits: [["check?.(value, held)", "void check"]] },
  { rule: "a field that a tick adds is not looked up in the schema", breaks: "refuses in a later tick",
    file: "internal/kernel/checks.ts", edits: [["if (!field?.fits(", "if (field && !field.fits("]] },
  { rule: "a field that a tick takes away is not missed", breaks: "refuses in a later tick",
    file: "internal/kernel/checks.ts", edits: [["(!optional || name in now)", "(optional && name in now)"]] },
  { rule: "a tick that adds to a list is taken at its word", breaks: "refuses in a later tick",
    file: "internal/kernel/checks.ts", edits: [["i < before.length ? before[i] : nothing", "i < before.length ? before[i] : value[i]"]] },
  { rule: "a rule over a whole value is not asked again", breaks: "refuses in a later tick",
    file: "internal/kernel/checks.ts", edits: [["if (ast.checks || ast.encoding)", "if (ast.encoding)"]] },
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
    edits: [["size: surfaceAt(at.measured) ?? at.surface ?? [0, 0]", "size: surfaceAt(at.measured) ?? [0, 0]"]] },
  { rule: "a surface stops at the panel that opened it",
    breaks: "a panel drawn inside another reads that surface's size",
    file: "internal/kernel/program.ts",
    edits: [["view.surface(panel => measured?.(path, panel)) : above",
      "view.surface(panel => measured?.(path, panel)) : above && undefined"]] },

  // Scope
  { rule: "a lookup may answer the reader itself", breaks: "scope: a boat sees its rivals",
    file: "internal/kernel/turn.ts",
    edits: [["live.scene.name === name && placeOf(live) !== self", "live.scene.name === name && (self !== undefined || placeOf(live) === self)"]] },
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
    file: "internal/kernel/program.ts", edits: [["!entry.pressed || handled", "!entry.held || handled"]] },
  { rule: "a prediction repeats the press", breaks: "a held button is pressed once", file: "input/frame.ts",
    edits: [["{ held: value.held, pressed: false }", "{ held: value.held, pressed: value.pressed }"]] },
  { rule: "a prediction repeats a choice", breaks: "a held button is pressed once", file: "input/frame.ts",
    edits: [["if (!isChosen(value)) actions[action] = isPress(value)", "actions[action] = isChosen(value) ? value : isPress(value)"]] },
  { rule: "a wheel holds the axis it moves", breaks: "an axis that a wheel moved says so", file: "input/sampler.ts",
    edits: [["            if (wheel) turned", "            if (wheel && best === 0) turned"]] },
  { rule: "a turn lets go of what the later sample holds", breaks: "merging two samples adds what a wheel turned",
    file: "input/frame.ts", edits: [["const at = restOf(second, action)", "const at = 0 * restOf(second, action)"]] },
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
  { rule: "the local pass lets every choice through", breaks: "a pause menu empties", file: "internal/kernel/program.ts",
    edits: [["Object.entries(actions).filter(([action]) => open(action))",
      "Object.entries(actions).filter(([action, entry]) => isChosen(entry) || open(action))"]] },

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
  { rule: "a session belongs to the seat that started it", breaks: "a race that one seat started", file: harbor,
    edits: [['name: "Race", owner: "shared",', 'name: "Race",']] },
  { rule: "a message does not carry the seat that caused it", breaks: "a scene opened by a chain of messages",
    file: "internal/kernel/program.ts",
    edits: [["({ ...mail, sender: live, cause })", "({ ...mail, sender: live, cause: null })"]] },

  // Roster, timers, choices, messages from outside the tick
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
  { rule: "a choice reaches the scenes of every player", breaks: "a choice reaches the scenes of the player who made it",
    file: "internal/kernel/program.ts",
    edits: [["isChosen(entry) && hears(live, player, action)", "isChosen(entry)"]] },
  { rule: "a tick hears one choice of each action", breaks: "every choice of a tick is heard",
    file: "internal/kernel/program.ts", edits: [["for (const data of entry) {\n              const body", "for (const data of entry.slice(0, 1)) {\n              const body"]] },
  { rule: "any player may message a simulation", breaks: "a simulation takes a message only from its authority",
    file: "internal/kernel/program.ts", edits: [["authority === undefined ? [] : [authority]", "authority === undefined ? [] : roster"]] },
  { rule: "the authority may send a scene any message", breaks: "a simulation takes a message only from its authority",
    file: "internal/kernel/program.ts", edits: [["scene.authorized?.includes(note.tag) === true", "note.tag !== \"\""]] },
  { rule: "a local scene takes a message from every seat", breaks: "a local scene takes a message only from the seat",
    file: "internal/kernel/program.ts",
    edits: [["scene.update?.[note.tag] !== undefined && listens(live, speaker)",
      "scene.update?.[note.tag] !== undefined && (listens(live, speaker) || true)"]] },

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
    file: scenePeers, edits: [["recording.push(passed)", "recording.push(input)"]] },

  // Rollback
  { rule: "late frames do not correct the past", breaks: "rollback with 4 ticks", file: scenePeers,
    edits: [[
      "for (const player of roster) line.submit(tickOf(late), player, frames[player] ?? neutral)",
      "for (const player of roster) line.submit(tickOf(late), player, player === own ? frames[player] ?? neutral : neutral)"
    ]] },
  { rule: "local scenes hear what a prediction emitted", breaks: "rollback with 9 ticks",
    file: "internal/kernel/timeline.ts",
    edits: [[
      "      const made = step(tip().state, plan(tick))\n      tail.push(made)\n      return made.state",
      "      const made = step(tip().state, plan(tick))\n      tail.push(made)\n" +
        "      onConfirmed?.(Object.freeze({ tick, state: made.state, input: made.input, hash: undefined,\n" +
        "        facts: Object.freeze(made.facts), corrected: false }))\n      return made.state"
    ]] },
  { rule: "a HUD hears every player's laps", breaks: "a HUD hears", file: scenePeers,
    edits: [[
      "{ ...input, confirmed }",
      "{ ...input, confirmed: confirmed.flatMap(fact => seats.map(key => ({ ...fact, key }))) }"
    ]] },

  // Devices
  { rule: "a zoned pointer is read where it is and not where it went down",
    breaks: "a zoned axis follows a finger dragged across its own half", file: "input/sampler.ts",
    edits: [["for (const at of touching.values()) if (within(zone, at.from)) return at",
      "for (const at of touching.values()) if (within(zone, at)) return at"]] },
  { rule: "an axis that ignores hovering follows a resting mouse", breaks: "a zoned axis without hover waits for a press",
    file: "input/sampler.ts", edits: [["source.hover !== false", "true"]] },
  { rule: "a pad button held through a lost focus presses again", breaks: "a gamepad button held through a lost focus",
    file: "input/sampler.ts", edits: [["      for (const index of down) stale.add(index)\n", ""]] },
  { rule: "a rebind starts a held button's repeat again", breaks: "a rebind keeps what is held", file: "input/sampler.ts",
    edits: [["action.age = ages.get(action.id) ?? 0", "action.age = ages.size * 0"]] },

  // What arrives from outside the types
  { rule: "a checkpoint may hold a timer no tick could have left", breaks: "refuses a timer already due and keeps the game it had",
    file: "internal/kernel/checkpoint.ts", edits: [["      plausible(scene, own, state.tick)", "      void plausible"]] },
  { rule: "a checkpoint may give a node another key than its path", breaks: "refuses another key than the path says and keeps the game it had",
    file: "internal/kernel/program.ts", edits: [["own?.path !== path || own.key !== (child.key ?? null)", "own?.path !== path"]] },
  { rule: "a checkpoint writes what JSON does not hold as plain JSON", breaks: "gives back a bigint",
    file: "internal/json.ts", edits: [["      return json\n", "      return json && written as Schema.Json\n"]] },
  { rule: "a checkpoint reads the form of a bigint as the text it is", breaks: "gives back a bigint",
    file: "internal/json.ts", edits: [["return fromJson(json)", "return fromJson(json) && json"]] },
  { rule: "a checkpoint writes an undefined as null beside a bigint", breaks: "leaves an undefined field out",
    file: "internal/json.ts", edits: [["fits(without) ? without : encoded", "fits(without) ? encoded : encoded"]] },
  { rule: "a checkpoint leaves out an undefined that its schema requires", breaks: "gives back an undefined that has to be there",
    file: "internal/json.ts", edits: [["fits(without) ? without : encoded", "fits(without) ? without : without"]] },
  { rule: "a checkpoint keeps a bigint that its reader takes for text", breaks: "refuses a bigint that would come back as text",
    file: "internal/json.ts", edits: [["!== textOf(filled(written, null))", "=== undefined"]] },
  { rule: "a checkpoint reads what JSON holds as the form of something else",
    breaks: "gives back a null where undefined fits too",
    file: "internal/json.ts", edits: [["return decode(json)", "return decode(json) && fromJson(json)"]] },
  { rule: "a checkpoint may list a player twice", breaks: "refuses a member twice in a scene with no children",
    file: "internal/kernel/checkpoint.ts", edits: [["new Set(read.roster).size !== read.roster.length", "false"]] },
  { rule: "a handler may wait", breaks: "refuses a handler that waits",
    file: "internal/kernel/contract.ts", edits: [["    sync(next)\n", "    void sync\n"]] },
  { rule: "a scene may emit a message it does not list", breaks: "refuses to emit what the scene did not declare",
    file: "internal/kernel/contract.ts", edits: [["!compiled.emits.has(message._tag)", "false"]] },
  { rule: "an unknown logic option is ignored", breaks: "names an option that does not exist, on a contract and on its logic",
    file: "internal/kernel/contract.ts", edits: [["!behavior.includes(option)", "!behavior.includes(option) && !option"]] },
  { rule: "a button may share its name with a message of the scene", breaks: "names what two of its lists would call the same",
    file: "internal/kernel/contract.ts", edits: [["Object.hasOwn(options.input ?? {}, message.tag)", "Object.hasOwn({}, message.tag)"]] },
  { rule: "a button may share its name with a scene that is heard", breaks: "names what two of its lists would call the same",
    file: "internal/kernel/contract.ts", edits: [["emitted !== undefined && emitted.size > 0", "emitted !== undefined && emitted.size < 0"]] },
  { rule: "a scene may listen to what another never emits", breaks: "names a message a scene in its uses does not emit",
    file: "internal/kernel/contract.ts", edits: [["emitted?.has(tag) === false", "emitted?.has(tag) === null"]] },
  // An ECS world inside a simulation scene
  { rule: "a world is not carried through its codec in a checkpoint",
    breaks: "saves, restores and replays the world with its node", file: "internal/kernel/checkpoint.ts",
    edits: [["\"encode\", saveWorld, props", "\"encode\", (plan, world) => world ?? saveWorld(plan, world), props"]] },
  { rule: "a world writes what JSON does not hold as plain JSON", breaks: "saves what JSON cannot hold as it is",
    file: "ecs/internal/storage.ts",
    edits: [["  ...jsonOf(data.schema)", "  ...jsonOf(data.schema),\n  encode: Schema.encodeUnknownSync(data.schema, strict)"]] },
  { rule: "a world reads the form of a bigint as the text it is", breaks: "saves what JSON cannot hold as it is",
    file: "ecs/internal/storage.ts",
    edits: [["  ...jsonOf(data.schema)", "  ...jsonOf(data.schema),\n  decode: Schema.decodeUnknownSync(data.schema, strict)"]] },
  { rule: "a world is compared as an opaque handle",
    breaks: "notices a world that a rollback changed", file: "internal/kernel/program.ts",
    edits: [["      if (!state.nodes.some(node => node.world !== undefined)) return textOf(state)",
      "      if (state.nodes.length >= 0) return textOf(state)"]] },
  { rule: "a world's systems all run after the step",
    breaks: "runs its systems in round 0, around the messages and the step", file: "internal/kernel/program.ts",
    edits: [["      if (soil !== undefined) {\n", "      if (soil !== undefined && !residents.has(live)) {\n        outside(live)\n        step()\n        return soil.round(worldFrame(live), () => {}, () => {})\n      }\n      if (soil !== undefined) {\n"]] },

  // Scenes that live in the world of a scene above them, and collections
  { rule: "a resident puts straight into the world", breaks: "puts before the systems and shares",
    file: "internal/kernel/program.ts", edits: [
      ["live.host === undefined || placed === undefined ? live.parts : placed.get(live) ?? partsIn(live)",
        "live.host === undefined ? live.parts : partsIn(live)"]
    ] },
  { rule: "a resident that leaves keeps its entity", breaks: "fires a shell that damages",
    file: "internal/kernel/program.ts", edits: [["if (host) at(host).leave.push(live.node.entity!)", "void host"]] },
  { rule: "an entity that is gone is not missed", breaks: "stops the tick when somebody else ends its entity",
    file: "internal/kernel/program.ts", edits: [["if (missing !== undefined) {", "if (missing === \"\") {"]] },
  { rule: "two scenes may live at one entity", breaks: "restores a checkpoint in the middle of a volley",
    file: "internal/kernel/program.ts", edits: [["if (claimed.has(entity.index)) {", "if (claimed.has(-1)) {"]] },
  { rule: "a contact is told from the other side", breaks: "fires a shell that damages",
    file: "physics/internal/frames.ts", edits: [["a: contact.b, b: contact.a", "a: contact.a, b: contact.b"]] },
  { rule: "births are not sorted by who asked", breaks: "gives the same bytes when scenes are visited in reverse",
    file: "internal/kernel/program.ts", edits: [["grouped(ordered(births), birth", "grouped(births, birth"]] },
  { rule: "a collection that closes keeps its members", breaks: "belongs to the scene that holds it",
    file: "internal/kernel/program.ts", edits: [["live.filter(one => names.includes(one.slot))", "live"]] },
  { rule: "a scene that freed itself still hears what is sent to it", breaks: "hears nothing after it has freed itself",
    file: "internal/kernel/program.ts", edits: [["if (!handler || freed.has(live)) return", "if (!handler) return"]] },
  { rule: "any scene may end itself", breaks: "ends only what was spawned",
    file: "internal/kernel/program.ts", edits: [["if (!spawnedIn(live)) {", "if (!spawnedIn(live) && live.node.path === \"\") {"]] },
  { rule: "a delay that is no number of ticks is taken", breaks: "refuses a delay that is not a whole number of ticks",
    file: "internal/kernel/records.ts",
    edits: [["  if (!Number.isSafeInteger(ticks) || ticks < 1 ||", "  if (ticks < -Infinity ||"]] },
  { rule: "a scene with no world accepts an edit and drops it",
    breaks: "refuses a world on a local scene", file: "internal/kernel/program.ts",
    edits: [["      if (end.writes.length > 0 && soil === undefined) {",
      "      if (false && end.writes.length > 0 && soil === undefined) {"]] },
  { rule: "every system sees only the first member's input",
    breaks: "gives every system the routed actions of each member", file: "internal/kernel/program.ts",
    edits: [["        seats,\n", "        seats: seats.slice(0, 1),\n"]] },
  { rule: "the commit keeps the open reader instead of the finished world",
    breaks: "saves, restores and replays the world with its node", file: "internal/kernel/world.ts",
    edits: [["      return transaction.finish()", "      transaction.finish()\n      return transaction.reader"]] },
  { rule: "a timer set in init counts from the node's own mount", breaks: "a node mounted long after the start",
    file: "internal/kernel/program.ts",
    edits: [["{ key, due: dueIn(state.tick, ticks), tag, ...(body !== undefined && { body }) }",
      "{ key, due: dueIn(0, ticks), tag, ...(body !== undefined && { body }) }"]] }
]

/** The conformance half of `scene-kernel` that runs the shipped kernel, and the suites only the shipped kernel has. */
const groups = ["scene invariants", "scene rounds", "scene checkpoint"]
const whole = ["scene-timers.test.ts", "actions.test.ts", "devices.test.ts", "scene-residents.test.ts"]

sabotage({
  name: "kernel",
  rules,
  suites: [
    "test/scene-kernel.test.ts", "test/scene-world.test.ts", "test/scene-timers.test.ts", "test/actions.test.ts",
    "test/devices.test.ts", "test/scene-invariants.test.ts", "test/scene-rounds.test.ts",
    "test/scene-checkpoint.test.ts", "test/scene-paint.test.ts", "test/scene-residents.test.ts"
  ],
  keep: (file, { title, ancestorTitles }) =>
    whole.some(name => file.endsWith(name)) || title.startsWith("a panel drawn inside another reads that surface's size") ||
    ancestorTitles.some(group => group.includes("(production)") || group.includes("ECS world") || groups.includes(group))
})
