/**
 * The rules of the node kernel: what a tick runs and in which order, who hears which input, and that going back to a
 * commit or loading a checkpoint gives the same game. Also those of modes, timelines, abilities and behavior trees, which
 * stand on it, of what goes after a target, of what speeds up and brakes, of noise, of what slides over a floor, of the
 * paths of a unit, and of units that steer around each other.
 *
 * node --experimental-strip-types scripts/sabotage-kernel.ts [--only <text>] [--from <text>] [--check]
 */
import { sabotage, type Sabotage } from "./sabotage.ts"

const tree = "internal/node/tree.ts"
const provided = "is that of the nodes below, also of those that join later, and of no other node"
const routing = "internal/node/routing.ts"
const cell = "internal/node/cell.ts"
const time = "internal/node/time.ts"
const bytes = "internal/kernel/bytes.ts"
const matches = "internal/page/match.ts"
const jolt = "./packages/jolt/src/internal/engine.ts"
const joltWorld = "./packages/jolt/src/internal/world.ts"
const joltSpace = "./packages/jolt/src/3d/internal/engine.ts"
const joltPlane = "./packages/jolt/src/2d/internal/engine.ts"
const cut = "./packages/jolt/src/2d/internal/outline.ts"
const outline = "physics/internal/outline.ts"
const hull = "physics/internal/hull.ts"
const mesh = "physics/internal/mesh.ts"
const geometry = "internal/geometry.ts"
const recording = "replay/recording.ts"
const bodies = "physics/internal/nodes.ts"
const mode = "internal/node/mode.ts"
const playback = "internal/node/playback.ts"
const behavior = "ai/Behavior.ts"
const branches = "internal/node/branches.ts"
const asked = "internal/node/controls.ts"
const program = "internal/kernel/program.ts"
const checkpoint = "internal/kernel/checkpoint.ts"
const players = "internal/kernel/players.ts"
const world = "ecs/internal/node.ts", sections = "level/world.ts"
const authority = "server/authority.ts"
const sending = "server/parts.ts", dues = "server/dues.ts", client = "server/client.ts", waiting = "server/patience.ts"
const follow = "math/follow.ts"
const accelerate = "math/accelerate.ts"
const body = "navigation/body.ts"
const units = "navigation/Avoidance.ts"
const avoid = "navigation/avoid.ts"
const grid = "navigation/grid.ts"
const noise = "math/Noise.ts"
const scalar = "math/Scalar.ts"
const quat = "math/Quat.ts"

/** Titles that several rules name. */
const small = "gets what does not fit in one packet in small ones"
const nearest = "gets what is nearest to its players first"
const jumps = "is the same for a target that jumps, whatever a step is"
const moves = "is the same for a target that moves, when it hears where that was"
const equation = "is that of the equation of a spring"
const rests = "comes to rest as the same object, at any size"
const extreme = "ends at its target for extreme times, and never at NaN"
const farSide = "take a target that came past the far side for one that was put there"
const signs = "keep the sign of a rotation, and make a target as long as 1"
const shortWay = "go the short way, and an angle is not wrapped"
const whole = "has every value that a player may know as it is"
const wholeTicks = "takes as many ticks as a time says, not one more or less"
const cutStep = "is the same in one step as in two, also when it is too fast"
const noFaster = "is never faster than what it steers for, or than it was"
const fits = "uses the time that fits what the velocity does"
const anyNumber = "takes extreme numbers, and never ends at NaN"
const refuses = "they refuse what is no number and what is negative"
const passes = "a unit goes in straight lines that its radius can pass"
const slides = "a unit slides along a wall, and a large one that was pushed into it can leave"
const upright = "a line that is almost upright or almost level"
const cheaper = "a straight line never costs more than the cells it skips"
const stands = "a unit starts where it stands, and saves its radius with the search"
const amongWalls = "among walls never overlaps and enters no wall"
const largeOnes = "of small ones around large ones never overlaps"
const crosses = "that crosses another one gets where it wants to"
const ownTime = "each in a time of its own never overlaps"
const headOn = "that meet head on both go to the right"
const lastCommit = "is the last commit, so it does not matter who goes first"
const makesWay = "units that arrived make way for one that has not, and come back"
const joinedFirst = "the one goes first that joined first"
const carriers = "is what carries a unit, or what it carries"
const nothingChanges = "gives back the same object when nothing changes"
const looksAlong = "keeps the direction however near it is to straight up, down, ahead or back"
const ownUp = "is level to the world when it looks along its own up"
const nearPole = "loses no digits however near to straight up or down it looks"
const shortestTurn = "is the angle of the shortest turn, down to the smallest"
const neverLonger = "clampLength is never too long, not even by a last bit"
const order = "runs who left, who joined, the authority, presses, timers and then every process"
const counts = "        for (const [node, timer, now] of running) {\n          const due = this.count(node, timer, now)\n          if (due) yield* due\n        }\n"
const serving = "        for (const [name, { step }] of this.serving()) {"
const frozen = "freezes what a player and the authority tell it, and state before the next handler sees them"
const again = "makes a node again just as it was made first"
const views = "refuses what a node could not repeat, and what a view must not do"
const ends = "ends a node and everything below it at once"
const member = "is heard by everybody who listens, and ignored from a player who is not in the match"
const messages = "brings every message of a tick, by slot and then in the order made, without data that does not fit"
const joins = "gives a player who joins a boat, takes it away with all it has"
const ownMake = "its own state, what it adds and the members that it spawns"
const reborn = "makes a member again when another history made it at another tick"
const turn = "processes from the next tick on, whoever adds it"
const filled = "belongs to the node that fills it, with its state, its handlers and its end"
const only = "has its handlers, timers and children only while it is on"
const goes = "goes on the same from every checkpoint and after every rollback"
const each = "has a branch for each player, which ends when the player leaves"
const named = "opens a branch for the player that is named, and holds back only what they do"
const strongest = "are those of one player, or the strongest of everybody"
const renewed = "leaves a branch that ended away until it is renewed"
const once = "gives nobody a second branch, and none to a stranger"
const forged = "refuses a checkpoint in which a branch belongs to somebody who is not in the match"
const bots = "internal/node/bots.ts"
const parts = "internal/parts.ts"
const said = "internal/said.ts"
const shared = "are one press for a panel that waits for it, and stay with the panel until the button is let go"

const rules: readonly Sabotage[] = [
  // The order of a tick
  { rule: "whoever joins is told before whoever left", breaks: order, file: tree, edits: [
    ["        for (const player of gone) yield* this.channel(\"left\").tell(player)\n", ""],
    ["        yield* mail\n",
      "        for (const player of gone) yield* this.channel(\"left\").tell(player)\n        yield* mail\n"]
  ] },
  { rule: "the authority is heard after the presses", breaks: order, file: tree, edits: [["        yield* mail\n", ""], [counts, `        yield* mail\n${counts}`]] },
  { rule: "timers run after the processes", breaks: order, file: tree, edits: [[counts, ""], [serving, counts + serving]] },
  { rule: "children process before their parent",
    breaks: "runs parents before children, and children in the order they were added",
    file: tree,
    edits: [["      order.push(at)\n      at.children.forEach(visit)",
      "      at.children.forEach(visit)\n      order.push(at)"]] },
  { rule: "listeners hear in the order they connected", breaks: "tells listeners in the order in which nodes joined",
    file: tree, edits: [["a.node.id - b.node.id || a.owner.id - b.owner.id || a.seq - b.seq", "a.seq - b.seq"]] },
  { rule: "a node is told the number of the tick before", breaks: "a node knows the number of the tick, and the first is 1",
    file: "Node.ts",
    edits: [["Effect.map(Current, node => node.tree.tick)", "Effect.map(Current, node => node.tree.tick - 1)"]] },
  { rule: "signals may answer each other for much longer", breaks: "fails on signals that answer each other for ever",
    file: tree, edits: [["const MaxDepth = 256", "const MaxDepth = 257"]] },
  { rule: "a handler that is done still counts as a call", breaks: "finishes a long tick in one piece",
    file: tree,
    edits: [["      tree.depth--\n      return Effect.succeed(value)", "      return Effect.succeed(value)"]] },
  { rule: "whoever is above a node that fails is blamed for it", breaks: "names the node that fails", file: tree,
    edits: [["error instanceof NodeFailed || error instanceof NodeStateError ? error : traced(", "traced("]] },
  { rule: "a node that fails does not say what it had called", breaks: "says which functions a node had called", file: tree,
    edits: [["Option.isSome(Context.getOption(calls, Cause.StackTrace))", "Option.isNone(Context.getOption(calls, Cause.StackTrace))"]] },
  { rule: "a game has the clock of its machine", breaks: "has the time of the match", file: tree,
    edits: [["const millis = () => Math.round(this.tick * this.dt * 1000)", "const millis = () => Date.now()"]] },

  // What leaves the game
  { rule: "a game announces what it does not list", breaks: "keeps every announcement in order", file: program,
    edits: [["if (!emits.has(message._tag)) throw", "if (emits.has(\"\")) throw"]] },
  { rule: "announcements leave in another order", breaks: "keeps every announcement in order", file: program,
    edits: [["for (const fact of said)", "for (const fact of said.toReversed())"]] },
  { rule: "a page hears what a prediction announced",
    breaks: "is corrected when everybody else is 9 ticks late, and confirms each announcement once",
    file: "internal/kernel/timeline.ts",
    edits: [[
      "      const made = step(tip().state, plan(tick))\n      tail.push(made)\n      return made.state",
      "      const made = step(tip().state, plan(tick))\n      tail.push(made)\n" +
        "      onConfirmed?.(Object.freeze({ tick, state: made.state, input: made.input, hash: undefined,\n" +
        "        facts: Object.freeze(made.facts), corrected: false }))\n      return made.state"
    ]] },

  // Commits
  { rule: "a handler can write into the state of its node", breaks: frozen, file: cell,
    edits: [["node.tree.page ? (value: A) => value : freezeState", "node.tree.page || freezeState.length > 0 ? (value: A) => value : freeze"]] },
  { rule: "a handler can write into what a player sent", breaks: frozen, file: said,
    edits: [["      return freeze(new this(", "      return (new this("]] },
  { rule: "a node is given data that is no instance of the class", breaks: "gives a node an instance of the class", file: said,
    edits: [["freeze(new this(jsonOf(codec).decode(data) as object, { disableChecks: true }))", "freeze(jsonOf(codec).decode(data) as object)"]] },
  { rule: "a frame has a message under another name than it had", breaks: "plays a recording from before there were messages", file: said,
    edits: [["Object.freeze({ id: tag, data", "Object.freeze({ id: `${tag}/`, data"]] },
  { rule: "anything goes into a frame", breaks: "puts a message in a frame as its data", file: "input/frame.ts",
    edits: [["const one = acting(act)", "const one = [act, acting][0] as typeof act"]] },
  { rule: "an action and a message share an entry of a frame", breaks: "refuses a game in which an action and a message", file: "internal/kernel/game.ts",
    edits: [["  if (taken) throw", "  if (taken?.tag === \"\") throw"]] },
  { rule: "a player can be made to send what the game does not take", breaks: "refuses to send for a player what the game does not take", file: "internal/kernel/game.ts",
    edits: [["if (!plays.has(tag)) throw", "if (!plays.has(tag) && tag === \"\") throw"]] },
  { rule: "a capture leaves out the messages in its list", breaks: "a capture of one message holds back", file: asked,
    edits: [["if (isFromPlayer(one)) return [one.tag]", "if (isFromPlayer(one)) return []"]] },
  { rule: "a page speaks for its first seat, whatever the branch or the name", breaks: "a page passes a message on for the seat", file: asked,
    edits: [["act(acting(act), whose(node, context)))", "act(acting(act), whose(node, context) && undefined))"]] },
  { rule: "a handler can write into what the authority sent", breaks: frozen, file: program,
    edits: [["attempt(() => freeze(jsonOf(message, \"ignore\").decode(body)))",
      "attempt(() => jsonOf(message, \"ignore\").decode(body))"]] },
  { rule: "an announcement can still be written into", breaks: frozen, file: program,
    edits: [["message: freeze(message)", "message"]] },
  { rule: "a tick goes on from where the tree stands instead of the commit it is given",
    breaks: "goes back to every tick and plays on the same way", file: program,
    edits: [["  const there = tree.at === view\n", "  const there = tree.at !== undefined\n"]] },
  { rule: "a failed tick is part of the next one", breaks: "fails on signals that answer each other for ever", file: program,
    edits: [["  tree.at = undefined\n", ""]] },
  { rule: "a commit forgets the random numbers that were drawn", breaks: "takes on the random numbers a handler drew",
    file: tree, edits: [["      this.random = state\n", "      void state\n"]] },
  { rule: "going back keeps the random numbers of later", breaks: "takes on the random numbers a handler drew", file: tree,
    edits: [["    this.random = image.random\n", ""]] },
  { rule: "going back makes every value anew", breaks: "keeps the identity of what no handler touched", file: tree,
    edits: [["      if (!decode) return value\n", "      if (!decode) return structuredClone(value)\n"]] },
  { rule: "a node is made again with another id", breaks: again, file: tree, edits: [["    this.next = saved.id\n", ""]] },
  { rule: "a node is made again with other random numbers", breaks: again, file: tree,
    edits: [["    this.random = saved.born!.random\n", ""]] },
  { rule: "a node is made again in the tick the tree is at", breaks: again, file: tree,
    edits: [["    this.tick = saved.born!.tick\n", ""]] },
  { rule: "a node that is gone still listens", breaks: "forgets who listened once they are gone", file: tree,
    edits: [["      for (const undo of at.undo.splice(0)) undo()\n", ""]] },
  { rule: "a node may look at the game while it is made", breaks: views, file: tree,
    edits: [["if (tree.making > 0 && !tree.page) {", "if (tree.making < 0 && !tree.page) {"]] },
  { rule: "a view may change the game", breaks: views, file: tree,
    edits: [["  if (node.tree.reading) throw new TypeError(\"A view reads the game. Only the game's own handlers can change it\")\n",
      ""]] },
  { rule: "two children may have one name", breaks: views, file: tree,
    edits: [["parent.children.some(it => it.name === name)", "parent.children.some(it => it.name === name && it.freed)"]] },
  { rule: "a node that ends leaves those below it", breaks: ends, file: tree,
    edits: [["      at.touched = true\n      at.children.forEach(mark)", "      at.touched = true"]] },
  { rule: "a member of another history is taken for this one", breaks: reborn, file: tree,
    edits: [["    if (node.born?.tick !== saved.born?.tick || node.born?.random !== saved.born?.random) return false\n", ""]] },
  { rule: "a load makes what `make` spawned once more", breaks: "answers in a view of an older tick, and in a game that was loaded",
    file: tree, edits: [["(decode ? !own.freed && this.same(own, member, true) : this.fits(own, member))", "!decode && this.fits(own, member)"]] },
  { rule: "a rollback knows a member only by the object of its props", breaks: "is the one its parent kept, after a load and after a rollback",
    file: tree, edits: [["    return write(node.props) === (decode ? textOf(saved.props) : write(saved.props))",
      "    return decode && write(node.props) === textOf(saved.props)"]] },
  { rule: "a node that is gone still answers", breaks: "does not answer for a member that ended with what it was at the end",
    file: tree, edits: [["  if (node.gone) {", "  if (false as boolean) {"]] },
  { rule: "a state holds what a node offers", breaks: "does not go into a state, because no commit can hold it", file: cell,
    edits: [["(value: A) => value : freezeState", "(value: A) => value : freeze"], ["import { freeze, freezeState }", "import { freeze }"]] },
  { rule: "a group reads the game for each member", breaks: "cannot read what is outside of it, which would have another answer in a rollback",
    file: tree, edits: [["  if (wiring !== undefined && !(wiring && inside(node, wiring))) throw", "  if (wiring === null) throw"]] },
  { rule: "a child that ended is forgotten by a checkpoint", breaks: "still offers what it was, and the same after a checkpoint",
    file: tree, edits: [["const kept = (node: Live) => node.join ? node.children.filter(it => !it.freed) : node.children",
      "const kept = (node: Live) => node.children.filter(it => !it.freed)"]] },
  { rule: "a node processes in the tick it joins", breaks: turn, file: tree,
    edits: [["        for (const node of there) {", "        for (const node of this.nodes()) {"]] },
  { rule: "a timer counts the tick that starts it", breaks: "has a timer wait as long, whoever starts it", file: tree, edits: [
    [counts, "        for (const node of there) for (const timer of node.timers) {\n          const now = node.cells[timer.cell] as Countdown\n" +
      "          const due = now && this.count(node, timer, now)\n          if (due) yield* due\n        }\n"]
  ] },
  { rule: "an unused solver stays", breaks: "goes on from a checkpoint after the last body left", file: tree,
    edits: [["    for (const [name, { idle }] of this.servers) if (idle()) this.servers.delete(name)\n", ""]] },
  { rule: "a node that ended still hears", breaks: ends, file: tree, edits: [
    ["      owner.freed && !aside || may && !may(node) ?", "      owner === undefined || may && !may(node) ?"],
    ["  if (node.freed) return Effect.void\n  const { tree } = node, { running: before", "  const { tree } = node, { running: before"]
  ] },
  { rule: "a node that ended is still found", breaks: ends, file: tree,
    edits: [["    return !node.freed || this.earlier && this.ended.has(node.id)\n", "    return !node.freed || node.freed\n"]] },

  // Timers
  { rule: "a timer takes a tick more", breaks: "counts time in ticks of the match", file: time,
    edits: [["Math.max(1, Math.round(", "1 + Math.max(1, Math.round("]] },
  { rule: "an interval runs once", breaks: "counts time in ticks of the match", file: tree,
    edits: [["every > 0 ? { every, left: ago < every ? exact(every - ago) : every } : null", "null"]] },
  { rule: "a timer counts from the start of the match", breaks: "counts from when its node joined", file: "Node.ts",
    edits: [["    const left = ticksIn(tree, time)\n    return { left,",
      "    const left = ticksIn(tree, time)\n    return { left: Math.max(1, left - tree.tick),"]] },
  { rule: "a timer that starts again keeps the time it had", breaks: "moves when it starts again", file: "Node.ts",
    edits: [["cell.set(from(time))", "Effect.flatMap(cell.get, now => cell.set(now ?? from(time)))"]] },
  { rule: "a timer that was stopped still runs", breaks: "moves when it starts again", file: "Node.ts",
    edits: [["    stop: cell.set(null)", "    stop: Effect.void"]] },
  { rule: "a timer may have no end", breaks: "needs an end", file: time,
    edits: [["if (!Number.isSafeInteger(ticks)) throw", "if (Number.isNaN(ticks)) throw"]] },

  // Members and what they do
  { rule: "the frame of somebody who is not in the match leaves a trace", breaks: member, file: tree,
    edits: [["route(this, sent, this.spent, this.globals)",
      "route(this, { ...sent, ...beat.frames }, this.spent, this.globals)"]] },
  { rule: "somebody who is not in the match presses buttons", breaks: member, file: program,
    edits: [["    for (const { id: player } of players) {\n      for (const [action",
      "    for (const player of new Set([...players.map(({ id }) => id), ...Object.keys(frames)])) {\n      for (const [action"]],
    also: { file: tree, edits: [["const sent = Object.fromEntries(players.flatMap(({ id }) => beat.frames[id] ? [[id, beat.frames[id]]] : []))",
      "const sent = beat.frames"]] } },
  { rule: "a player who left goes without a word", breaks: each, file: tree,
    edits: [["const gone = missing(before, players)", "const gone = missing(before, before)"]] },
  { rule: "whoever comes later joins without a word", breaks: each, file: tree,
    edits: [["came = missing(players, before)", "came = before.length > 0 ? [] : missing(players, before)"]] },
  { rule: "messages come in another order than the slots", breaks: messages, file: program,
    edits: [["    for (const { id: player } of players) {\n      for (const [action",
      "    for (const { id: player } of players.toReversed()) {\n      for (const [action"]] },
  { rule: "a tick hears one message of each kind", breaks: messages, file: program,
    edits: [["for (const data of entry) {", "for (const data of entry.slice(0, 1)) {"]] },
  { rule: "every tick a button is held is a press", breaks: "is a press when a tap is shorter than a tick", file: program,
    edits: [["if (isPress(entry) && entry.pressed) events.push", "if (isPress(entry) && entry.held) events.push"]] },

  // Branches of players
  { rule: "whoever left has nothing left when it is told", breaks: each, file: tree, edits: [
    ["        for (const player of gone) yield* this.channel(\"left\").tell(player)\n", ""],
    ["        for (const player of came) yield* this.channel(\"joined\")",
      "        for (const player of gone) yield* this.channel(\"left\").tell(player)\n        for (const player of came) yield* this.channel(\"joined\")"]
  ] },
  { rule: "whoever joins has no branch yet when it is told", breaks: each, file: tree, edits: [
    ["        for (const group of tenders) if (!group.freed) yield* group.tend!(players)\n", ""],
    ["        yield* mail\n",
      "        for (const group of tenders) if (!group.freed) yield* group.tend!(players)\n        yield* mail\n"]
  ] },
  { rule: "the branch of a player outlives them", breaks: each, file: branches,
    edits: [["    end(({ owner }) => !players.some(({ id }) => id === owner!.id))\n", ""]] },
  { rule: "branches are listed as they were made", breaks: each, file: branches,
    edits: [["living().toSorted((a, b) => a.owner!.slot - b.owner!.slot).map(offered)", "living().map(offered)"]] },
  { rule: "a branch that ended comes back when somebody joins", breaks: renewed, file: branches,
    edits: [["players.filter(({ id }) => !had.includes(id))",
      "players.filter(({ id }) => !living().some(it => it.owner!.id === id))"]] },
  { rule: "a branch that is renewed keeps the old one", breaks: renewed, file: branches,
    edits: [["      end(({ owner }) => owner!.id === player)\n", ""]] },
  { rule: "somebody whose turn has not come gets a branch early", breaks: once, file: branches,
    edits: [["if (!there || !had.includes(player)) return", "if (!there || had === undefined) return"]] },
  { rule: "a branch opened for a player outlives them", breaks: "ends its branches when their player leaves", file: branches,
    edits: [["Effect.sync(() => end(({ owner }) => !players.some(({ id }) => id === owner!.id)))", "Effect.sync(() => end(() => players.length === 0))"]] },
  { rule: "a branch is opened for somebody who has left", breaks: "ends its branches when their player leaves", file: branches,
    edits: [["return there ? Effect.asVoid(holder.join!(props, ownerOf(there))) : Effect.void",
      "return Effect.asVoid(holder.join!(props, ownerOf(there ?? { id: player, slot: 0 })))"]] },
  { rule: "a branch in the branch of a player has no owner", breaks: "is what a clean run is, in any order of arrival", file: tree,
    edits: [["const services = whose ? Context.merge(around, about(whose)) : around",
      "const services = whose ? Context.merge(around, about(whose)) : Context.omit(Me)(around as Context.Context<any>) as Context.Context<never>"]] },
  { rule: "a capture in a branch holds back everybody", breaks: named, file: asked,
    edits: [["captures.push({ actions, player: whose(node, context) })", "captures.push({ actions, player: whose(node, context) && undefined })"]] },
  { rule: "a node in no branch hears everybody", breaks: "refuses the controls of nobody, and names the node", file: asked,
    edits: [["if (me === undefined && !node.tree.solo) {", "if (me === undefined && node.name === \"\") {"]] },
  { rule: "everybody's axis is that of whoever has the last slot", breaks: strongest, file: parts,
    edits: [["return size(next) > size(most) ? next : most", "return size(next) > size(most) || next ? next : most"]] },
  { rule: "a rollback takes the branch of one player for that of another", breaks: "does not take the branch of one player for that of another",
    file: tree, edits: [["    if (node.owner?.id !== saved.owner?.id || node.owner?.slot !== saved.owner?.slot) return false\n", ""]] },
  { rule: "a branch may belong to somebody who is not in the match", breaks: forged, file: tree,
    edits: [["player.id === owner.id && player.slot === owner.slot)", "player.id !== \"\")"]] },
  { rule: "what the props were is not kept with a branch", breaks: "gives a branch its props once, from a handler", file: branches,
    edits: [["props => Effect.asVoid(holder.join!(props, owner))", "props => Effect.asVoid(holder.join!({ ...props as object, luck: 0 }, owner))"]] },

  // Holding input back
  { rule: "a capture holds from the tick it was made in", breaks: "holds back from the tick after it was made", file: tree,
    edits: [["return this.routing?.hears(node, player, action) !== false",
      "return route(this, this.beat?.frames ?? {}, this.spent, this.globals).hears(node, player, action)"]] },
  { rule: "a captor keeps input from the nodes below it", breaks: "of a player inside one of everybody keeps the input",
    file: routing,
    edits: [["return !winner || inside(node, winner.node)", "return !winner || node === winner.node"]] },
  { rule: "a capture of one player holds back everybody", breaks: "of one player leaves everybody else alone", file: routing,
    edits: [["(one.player === undefined || one.player === player) && ", "(one.player === undefined || player !== \"\") && "]] },
  { rule: "a capture that was made last for one player beats one of everybody",
    breaks: "of everybody beats one of a single player that was made later", file: routing,
    edits: [["    if ((best.player === undefined) !== (next.player === undefined)) return best.player === undefined ? best : next\n",
      ""]] },
  { rule: "the first capture is in front", breaks: "made last is in front", file: routing,
    edits: [["best.node.id > next.node.id ? best : next", "best.node.id < next.node.id ? best : next"]] },
  { rule: "a captor beats those inside it", breaks: "of a player inside one of everybody keeps the input", file: routing,
    edits: [["return nested.length > 0 ? front(nested) : winner", "return nested.length > 0 ? winner : winner"]] },
  { rule: "a node may hold back a global action by its name", breaks: "is refused for a global action", file: asked,
    edits: [["control._tag === \"Button\" && control.global) throw", "control._tag === \"Button\" && id === \"\") throw"]] },
  { rule: "a shared button does everything it can mean", breaks: shared, file: routing,
    edits: [["for (const group of groups) {", "for (const group of groups.slice(0, 0)) {"]] },
  { rule: "a captor keeps a press for one tick", breaks: shared, file: routing,
    edits: [["new Set(spent[player]?.filter(held))", "new Set(spent[player]?.filter(held).slice(0, 0))"]] },
  { rule: "a node takes a shared button for which nobody in it waits",
    breaks: "are not taken by a node that holds one back and waits for neither", file: routing,
    edits: [["one && tree.waits(one.node, player, action) ? [one] : []", "one && action !== \"\" ? [one] : []"]] },
  { rule: "a shared button holds back a global one", breaks: "do not hold back a global one", file: routing,
    edits: [["if (!globals.has(action) && one?.node !== winner.node)", "if (one?.node !== winner.node)"]] },
  { rule: "a checkpoint forgets which held buttons are spent",
    breaks: shared, file: tree,
    edits: [["    this.spent = image.spent ?? nobody\n", "    this.spent = nobody\n"]] },

  // Devices and frames
  { rule: "a prediction repeats the press", breaks: "is a press when a tap is shorter than a tick", file: "input/frame.ts",
    edits: [["{ held: value.held, pressed: false }", "{ held: value.held, pressed: value.pressed }"]] },
  { rule: "a prediction repeats a message", breaks: "is a press when a tap is shorter than a tick", file: "input/frame.ts",
    edits: [["if (!isTold(value)) actions[action] = isPress(value)",
      "actions[action] = isTold(value) ? value : isPress(value)"]] },
  { rule: "a wheel holds the axis it moves", breaks: "an axis that a wheel moved says so", file: "input/sampler.ts",
    edits: [["            if (wheel) turned", "            if (wheel && best === 0) turned"]] },
  { rule: "a turn lets go of what the later sample holds", breaks: "merging two samples adds what a wheel turned",
    file: "input/frame.ts", edits: [["const at = restOf(second, action)", "const at = 0 * restOf(second, action)"]] },
  { rule: "sampling misses short taps", breaks: "is a press when a tap is shorter than a tick", file: "input/sampler.ts",
    edits: [[
      "        if (pressed) actions[action.id] = pressing(",
      "        if (pressed && isHeld) actions[action.id] = pressing("
    ]] },
  { rule: "a button pressed again between two ticks counts as still held", breaks: "a button let go and pressed again",
    file: "input/sampler.ts",
    edits: [["let pressed = starts.has(action.id)", "let pressed = action.age === 0 && starts.has(action.id)"]] },
  { rule: "a second source of a held button presses it again", breaks: "a button let go and pressed again",
    file: "input/sampler.ts", edits: [[" && !holding(action)) start(", ") start("]] },
  { rule: "a hold on the page presses again what a key holds", breaks: "what an element holds is like one more key", file: "input/sampler.ts",
    edits: [["if (!own.axis && !holding(own)) start(", "if (!own.axis) start("]] },
  { rule: "a hold on the page lasts through a lost focus", breaks: "what an element holds is like one more key", file: "input/sampler.ts",
    edits: [["      holds.clear()\n", ""]] },
  { rule: "a tap on an axis is over before a tick reads it", breaks: "an axis that an element holds stands where it was put", file: "input/sampler.ts",
    edits: [["[...holds, ...tapped].filter(hold", "[...holds].filter(hold"]] },
  { rule: "only what a seat lists can be held", breaks: "an action that the seat does not list can still be held", file: "input/sampler.ts",
    edits: [["        others.set(action.id, action)\n", ""]] },
  { rule: "the last finger that went down aims", breaks: "a finger that came first aims", file: "input/sampler.ts",
    edits: [["[...touching.values()].find(", "[...touching.values()].findLast("]] },
  { rule: "a finger that has lifted aims on", breaks: "a mouse aims from where it was last on the picture", file: "input/sampler.ts",
    edits: [["if (device !== \"touch\") rests =", "rests ="]] },
  { rule: "a tap is over before an axis reads where it was", breaks: "a tap too short to span a tick", file: "input/sampler.ts",
    edits: [["?? released ?? rests", "?? rests"]] },
  { rule: "a table may leave out an action", breaks: "a table has a line for every action", file: "input/layer.ts",
    edits: [["const own = lists[i] as readonly Source[] | undefined\n", "const own = (lists[i] ?? []) as readonly Source[] | undefined\n"]] },
  { rule: "a key may drive an axis", breaks: "a table has a line for every action", file: "input/layer.ts",
    edits: [["if (!own.every(drives(action.control)))", "if (!own.every(drives(action.control)) && own.length < 0)"]] },
  { rule: "two keys are faster than one", breaks: "is never longer than 1, whatever a player sends", file: parts,
    edits: [["freeze(length > 1 ?", "freeze(length > 9 ?"]] },
  { rule: "the vector of everybody mixes those of two players", breaks: "is never longer than 1, whatever a player sends", file: parts,
    edits: [["const size = (value: Read) => typeof value === \"object\" ? magnitude(value.x, value.y)", "const size = (value: Read) => typeof value === \"object\" ? Math.abs(value.x)"]] },
  { rule: "a stick at rest bends the way of a key", breaks: "does not let a stick that rests beside its center", file: "input/sampler.ts",
    edits: [["filter(({ _tag }) => _tag !== \"Keys\")", "filter(({ _tag }) => _tag !== \"Wheel\")"]] },
  { rule: "a vector leaves its dead zone with a jump", breaks: "has a round dead zone that a stick leaves from 0", file: "input/sampler.ts",
    edits: [["(far - deadZone) / (1 - deadZone)", "far"]] },
  { rule: "a wheel may drive a vector", breaks: "has a line for each axis in a table", file: "input/actions.ts",
    edits: [["source._tag !== \"Wheel\" && isAxisSource(source)", "isAxisSource(source)"]] },
  { rule: "an axis of a vector has no steps", breaks: "has two axes of its own, with the steps of the vector", file: "input/actions.ts",
    edits: [["control: axis(steps === undefined ? {} : { steps }) })", "control: axis(steps === undefined ? {} : {}) })"]] },
  { rule: "a held vector moves one of its axes", breaks: "is held at a place until it is let go", file: "input/sampler.ts",
    edits: [["for (const [i, [, one]] of levels(action, value).entries()) all[i]!.move(one)", "for (const [i, [, one]] of levels(action, value).entries()) if (i === 0) all[i]!.move(one)"]] },
  { rule: "a system does not ask for the axes of a vector", breaks: "is read by a system, for each player", file: "ecs/internal/schedule.ts",
    edits: [["Object.values(spec.actions ?? {}).flatMap(partsOf)", "Object.values(spec.actions ?? {}).flatMap(action => partsOf(action).slice(0, 1))"]] },
  { rule: "a vector goes through what holds it back", breaks: "is held back as a whole, or one axis of it", file: asked,
    edits: [["Object.values(one as Group)).flatMap(partsOf)", "Object.values(one as Group)).flatMap(action => partsOf(action).slice(0, 1))"]] },
  { rule: "an action may be called like a message when it is a vector", breaks: "does not share the name of a message", file: "internal/kernel/game.ts",
    edits: [["[...declared, ...actions].some(", "actions.some("]] },
  { rule: "a pad button held through a lost focus presses again", breaks: "a gamepad button held through a lost focus",
    file: "input/sampler.ts", edits: [["      for (const index of down) stale.add(index)\n", ""]] },
  { rule: "a rebind starts a held button's repeat again", breaks: "a rebind keeps what is held", file: "input/sampler.ts",
    edits: [["action.age = ages.get(action.id) ?? 0", "action.age = ages.size * 0"]] },

  // Checkpoints that no tick could have left behind
  { rule: "a checkpoint may have fields nobody knows", breaks: "refuses a field nobody knows and keeps", file: checkpoint,
    edits: [["{ onExcessProperty: \"error\" }", "{ onExcessProperty: \"ignore\" }"]] },
  { rule: "a node may have fields nobody knows", breaks: "refuses a field nobody knows in a node", file: tree,
    edits: [["{ onExcessProperty: \"error\" }", "{ onExcessProperty: \"ignore\" }"]] },
  { rule: "a checkpoint may belong to another game", breaks: "refuses another game", file: checkpoint,
    edits: [["if (game !== program.name) throw", "if (game === \"\") throw"]] },
  { rule: "a checkpoint may be of other rules", breaks: "is refused by other rules", file: checkpoint,
    edits: [["if (version !== own) throw", "if (version < 0) throw"]] },
  { rule: "a checkpoint may be of another tick than its nodes", breaks: "refuses a tick that is not the tree's",
    file: checkpoint, edits: [["if (state.tick !== tick) throw", "if (state.tick < 0) throw"]] },
  { rule: "a checkpoint may list a player twice", breaks: "refuses a player twice", file: players,
    edits: [["})).check(once, ", "})).check("]] },
  { rule: "a checkpoint may put two players in one slot", breaks: "refuses two players in one slot", file: players,
    edits: [["slot > players[i - 1]!.slot", "slot >= players[i - 1]!.slot"]] },
  { rule: "a checkpoint may name other players than its nodes know", breaks: "refuses players that are not the tree's",
    file: checkpoint,
    edits: [["if (textOf(state.game.image.players) !== textOf(joined)) throw", "if (textOf(joined) === \"\") throw"]] },
  { rule: "an id may be given out again", breaks: "refuses an id that is given out again", file: tree,
    edits: [["if (ids.has(id) || id >= image.next) throw", "if (ids.has(id)) throw"]] },
  { rule: "a node may be made after the save", breaks: "refuses a node made after the save", file: tree,
    edits: [["if (born && born.tick > image.tick) throw", "if (born && born.tick < 0) throw"]] },
  { rule: "members of a group may stand in another order than they joined", breaks: "refuses group members in another order",
    file: tree,
    edits: [["if (children.some((child, i) => child.id <= (children[i - 1]?.id ?? id))) {", "if (children.length < 0) {"]] },
  { rule: "a node takes the values of another class", breaks: "refuses a child of another class", file: tree,
    edits: [["    if (node.kind.key !== saved.type) throw", "    if (saved.type === \"\") throw"]] },
  { rule: "a node may keep other state than the game declares", breaks: "refuses a value too few", file: tree,
    edits: [["    if (node.cells.length !== saved.cells.length) throw", "    if (saved.cells.length < 0) throw"]] },
  { rule: "a node the game does not add is left out", breaks: "refuses a child the game does not add", file: tree,
    edits: [["      if (saved.children.length !== node.children.length ||", "      if ("]] },
  { rule: "what no part of the game uses is left out", breaks: "refuses a part that nothing uses", file: tree,
    edits: [["    if (unknown !== undefined) throw", "    if (unknown === \"\") throw"]] },
  { rule: "a timer may be due already", breaks: "refuses a timer already due", file: tree,
    edits: [["left: Ticks.check(Schema.isGreaterThan(0))", "left: Ticks"]] },
  { rule: "a member takes its props as they were written", breaks: "gives back a bigint", file: tree,
    edits: [["decode && codec ? jsonOf(codec).decode(saved.props) : saved.props",
      "decode && codec ? jsonOf(codec).decode(saved.props) && saved.props : saved.props"]] },
  { rule: "a value JSON does not hold is saved without a schema",
    breaks: "asks for a schema where JSON does not hold a value", file: tree,
    edits: [["  if (isJson(value)) return value\n", "  if (isJson(value) || value !== null) return value\n"]] },

  // Values that JSON does not hold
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

  // What a game shows
  { rule: "a game may show what its schema refuses", breaks: "stops the tick that does not fit", file: program,
    edits: [["      fits!(now, last)\n", "      fits!(last ?? now)\n"]] },
  { rule: "a field that a tick adds is not looked up in the schema", breaks: "is refused in a later tick",
    file: "internal/kernel/checks.ts", edits: [["if (!field?.fits(", "if (field && !field.fits("]] },
  { rule: "a field that a tick takes away is not missed", breaks: "is refused in a later tick",
    file: "internal/kernel/checks.ts", edits: [["(!optional || name in now)", "(optional && name in now)"]] },
  { rule: "a tick that adds to a list is taken at its word", breaks: "is refused in a later tick",
    file: "internal/kernel/checks.ts",
    edits: [["i < before.length ? before[i] : nothing", "i < before.length ? before[i] : value[i]"]] },
  { rule: "a rule over a whole value is not asked again", breaks: "is refused in a later tick",
    file: "internal/kernel/checks.ts", edits: [["if (ast.checks || ast.encoding)", "if (ast.encoding)"]] },

  // ECS worlds
  { rule: "every system sees only the first member's input", breaks: "gives every system the routed actions of each member",
    file: world, edits: [["tree.players.map(({ id: player, slot }) => {", "tree.players.slice(0, 1).map(({ id: player, slot }) => {"]] },
  { rule: "a world hears what another node holds back", breaks: "gets no action that another node holds back", file: world,
    edits: [["tree.level(node, player, action)", "beat.level(player, action)"]] },
  { rule: "a commit does not notice that a world has changed", breaks: "is corrected when a late frame contradicts",
    file: world,
    edits: [["      touch(node)\n      write(node, 0, within(tx => tx.execute",
      "      write(node, 0, within(tx => tx.execute"]] },
  { rule: "a commit keeps the open world instead of the finished one", breaks: "is saved, restored and replayed with the game",
    file: world, edits: [["        return tx.finish()\n", "        tx.finish()\n        return tx.reader\n"]] },
  { rule: "a node hears nothing of what its systems send", breaks: "runs its systems once per tick", file: world,
    edits: [["        send: tell\n", "        send: () => {}\n"]] },
  { rule: "a world writes what JSON does not hold as plain JSON", breaks: "saves what JSON cannot hold as it is",
    file: "ecs/internal/storage.ts",
    edits: [["  ...jsonOf(data.schema)", "  ...jsonOf(data.schema),\n  encode: Schema.encodeUnknownSync(data.schema, strict)"]] },
  { rule: "a world reads the form of a bigint as the text it is", breaks: "saves what JSON cannot hold as it is",
    file: "ecs/internal/storage.ts",
    edits: [["  ...jsonOf(data.schema)", "  ...jsonOf(data.schema),\n  decode: Schema.decodeUnknownSync(data.schema, strict)"]] },

  // What a node provides to those below it
  { rule: "a child is not given what the node above provides", breaks: provided, file: tree,
    edits: [["Effect.succeed(parent.services) : Effect.context<never>()", "Effect.succeed(parent.services) : Effect.succeed(this.services)"]] },
  { rule: "a member is not given what its group was given", breaks: provided, file: tree,
    edits: [["parent.join ? Effect.succeed(parent.services)", "parent.join ? Effect.succeed(this.services)"]] },
  { rule: "a handler finds what the program provides instead", breaks: provided, file: tree,
    edits: [["    givenTo(node),\n", "    node.tree.services as Context.Context<any>,\n"]] },
  { rule: "what a group does for a member finds what the program provides instead", breaks: provided, file: branches,
    edits: [["givenTo(holder)", "givenTo(tree.root)"]] },
  // Boxes
  { rule: "what is declared in a box is of the box", breaks: filled, file: tree,
    edits: [["Effect.provideService(inside, Into, box))",
      "Effect.provideContext(inside, Context.make(Into, box).pipe(Context.add(Making, box), Context.add(Current, box)) as Context.Context<any>))"]] },
  { rule: "what a box should hold goes to the node", breaks: "moves and hides what is in it, and nothing else", file: tree,
    edits: [["Effect.provideService(inside, Into, box))", "Effect.provideService(inside, Into, box.parent!))"]] },
  { rule: "what is in a box is no part of the node", breaks: filled, file: "Node.ts",
    edits: [["const found = childOf(it, type)", "const found = childOf(it, \"\")"]] },

  // Modes
  { rule: "a mode that is left stays on", breaks: only, file: mode, edits: [["if (last) tree.free(last)", "if (last && from === to) tree.free(last)"]] },
  { rule: "a mode is entered again by a rollback", breaks: goes, file: "Mode.ts",
    edits: [["node.tree.restoring ? Effect.void : node", "node"]] },
  { rule: "the first mode of the root is entered again by a load", breaks: "enters its first mode once for a match, a load", file: program,
    edits: [["solo, again: true, ...root.born!", "solo, ...root.born!"]] },
  { rule: "the first mode of the root is entered again by a second tree", breaks: "enters its first mode once for a match, a load", file: tree,
    edits: [["copy: true, again: true,", "copy: true,"]] },
  { rule: "a new mode is entered before the change is told", breaks: only, file: mode,
    edits: [["return Effect.andThen(mode.set(to), enter(data))",
      "return Effect.andThen(Effect.andThen(mode.set(to), enter(data)), changed.emit({ from, to }))"],
      ["        change = { from, to }\n", ""]] },
  { rule: "the data of a mode may be anything", breaks: "takes data that can be saved", file: mode,
    edits: [["{ data: freezeState(data) }", "{ data: [data, freezeState][0] }"]] },
  { rule: "what a mode forks lasts as long as the node", breaks: "a page has screens as modes", file: "Node.ts",
    edits: [["pageOf(node).fork(node, effect)", "pageOf(node).fork(actor(node), effect)"]] },
  { rule: "a mode captures for itself alone", breaks: "a page has screens as modes", file: tree,
    edits: [["({ ...one, node: actor(node) })", "({ ...one, node })"]] },

  // Timelines and tweens
  { rule: "a timeline plays by itself again after a rollback", breaks: "runs what stands at its start once", file: playback,
    edits: [["autoplay && !tree.restoring", "autoplay"]] },
  { rule: "a pause takes back a tick", breaks: "stands still while it is paused", file: playback,
    edits: [["{ at: reached(now), since: null, over: false }", "{ at: Math.max(0, reached(now) - 1), since: null, over: false }"]] },
  { rule: "skipping runs every call", breaks: "runs nothing it was sought past", file: playback,
    edits: [["it.onSkip && it.at > from", "it.at > from"]] },
  { rule: "a call cannot send its timeline elsewhere", breaks: "lets its calls send it elsewhere", file: playback,
    edits: [["if (node.freed || next !== now && !waits) return", "if (node.freed || waits) return"]] },
  { rule: "a page draws a timeline where it was at the last tick", breaks: "a page draws both on their way", file: playback,
    edits: [["const behind = (1 - tree.alpha) * clock.pace", "const behind = 0 * tree.alpha * clock.pace"]] },
  { rule: "a tween that turns around jumps", breaks: "turns around from where it is", file: "timeline/Tween.ts",
    edits: [["{ from: now(last), to: value", "{ from: last.to, to: value"]] },

  // Abilities
  { rule: "a new cast delays the charge that is on its way", breaks: "gets its charges back one by one", file: "abilities/Ability.ts",
    edits: [["there.count === charges.max ? time.now : there.since", "time.now"]] },
  { rule: "an ability is paid for before it is refused", breaks: "pays from every pool at once", file: "abilities/Ability.ts",
    edits: [["      if (no) return yield* Effect.fail(no)\n      yield* pay(ability)\n",
      "      yield* pay(ability)\n      if (no) return yield* Effect.fail(no)\n"]] },
  { rule: "any cast can be cancelled", breaks: "stops when it is cancelled", file: "abilities/Ability.ts",
    edits: [[" || ruleOf(ability).interruptible === false", ""]] },

  // Behavior trees
  { rule: "a mind counts its turns and not time", breaks: "a wait takes as long as it says", file: behavior,
    edits: [["name === now?.active ? now : { active: name, since: began }", "{ active: name, since: name === now?.active ? exact(began - age(now) - time.pace) : began }"]] },
  { rule: "a mind has the time of the match", breaks: "a wait takes as long as it says", file: behavior,
    edits: [["exact(time.now - (", "exact(node.tree.tick - ("]] },
  { rule: "a tick counts for a mind before its turn", breaks: "what a task, a handler and a page read", file: behavior,
    edits: [["done !== node.tree.beat ? time.pace : 0", "done !== node.tree.beat ? 0 : 0"]] },
  { rule: "a mind writes its cell while a task runs", breaks: "a tree writes its cell when another task takes over", file: behavior,
    edits: [["name === now?.active ? now :", "name === now?.active ? { ...now } :"]] },
  { rule: "an unscaled mind cleans up in the time of its node", breaks: "what an unscaled tree cleans up", file: behavior,
    edits: [["inTime(node, node.apart, Effect.flatMap", "inTime(node, false, Effect.flatMap"]] },
  { rule: "a tool sees where the clock stood for a mind", breaks: "a tool shows the running task", file: behavior,
    edits: [["elapsed: age(now) })", "elapsed: now?.since ?? 0 })"]] },

  // How fast time goes
  { rule: "a time scale does not reach the nodes below", breaks: "is followed to the tick by everything", file: time,
    edits: [["node.scaled ? node : keeperAround(node)", "node.scaled ? node : undefined"]] },
  { rule: "a time scale adds up errors", breaks: "is followed to the tick by everything", file: time,
    edits: [["Number.isInteger(ticks) ? ticks : Math.round(ticks * parts) / parts", "Number.isInteger(ticks) ? ticks : ticks * parts / parts"]] },
  { rule: "a time scale of 0 does not stop a process", breaks: "is followed to the tick by everything", file: time,
    edits: [["time.pace === 0 ? Effect.void : own", "time.pace < 0 ? Effect.void : own"]] },
  { rule: "a time scale above 1 loses the beats of a timer", breaks: "is followed to the tick by everything", file: tree,
    edits: [["if (every === 0 || ago < every) return told", "if (every === 0 || ago >= 0) return told"]] },
  { rule: "a time scale takes the place of the one above it", breaks: "multiplies down the tree", file: tree,
    edits: [["() => paceAt(around, scale)", "() => paceAt(around && 1, scale)"]] },
  { rule: "the time scale of a node reaches what it declares unscaled", breaks: "stops a fighter that hits", file: time,
    edits: [["node.apart ? timeAround(node) : timeOf(node)", "timeOf(node)"]] },
  { rule: "the clock of a time scale starts at nothing", breaks: "counts from when its node joins", file: "Node.ts",
    edits: [["{ at: around.now, since", "{ at: 0, since"]] },
  { rule: "a time scale writes its clock in every tick", breaks: "writes its clock when the pace changes", file: tree,
    edits: [["if (pace === undefined || pace === was.pace) return", "if (pace === undefined) return"]] },
  { rule: "a time scale answers without the ones above it", breaks: "says how fast time goes", file: tree,
    edits: [["const around = timeAround(node).pace\n", "const around = 0 * timeAround(node).pace + 1\n"]] },
  { rule: "what a time scale does not reach is told it stands still", breaks: "gives what is unscaled the seconds", file: time,
    edits: [["node.apart ? inTime(node, true, run) : run", "node.apart && node.timers.length < 0 ? inTime(node, true, run) : run"]] },
  { rule: "what a timeline does goes by the time of its node, also in Node.unscaled", breaks: "tells what a timeline does the seconds", file: playback,
    edits: [["inTime(node, apart, effect)", "inTime(node, false && apart, effect)"]] },
  { rule: "what a timeline does goes by the time of whoever plays it", breaks: "tells what a timeline does the seconds", file: time,
    edits: [["if ((before === node) === apart) return run", "if (before === node || !apart) return run"]] },
  { rule: "a page draws an animation on its way while its time stands still", breaks: "draws what stands still where it is", file: tree,
    edits: [["before?.tick === tick && !(agreed", "before && tick >= 0 && !(agreed"]] },
  { rule: "a time scale above 1 goes on past a pause", breaks: "does everything that is due in a fast tick", file: playback,
    edits: [["      if (paused !== undefined && at > paused) return\n", ""]] },
  { rule: "a tool shows how a clock is counted", breaks: "says how fast its time goes", file: "internal/node/look.ts",
    edits: [["node.shows[at]?.(value) ?? value", "value"]] },
  { rule: "what says a time scale may change the game", breaks: "says what is wrong with a time scale", file: tree,
    edits: [["return this.asking(Effect.map(\n", "return (Effect.map(\n"]] },

  // Bodies at a pace of their own
  { rule: "a body forgets its motion while it stands still", breaks: "holds a body that stands still", file: bodies,
    edits: [["if (!part.velocity || pace === 0) return", "if (!part.velocity) return"]] },
  { rule: "a slow body moves at full speed", breaks: "falls the same way in a slow branch", file: bodies,
    edits: [["velocity: paced(velocity ? node.cells[velocity.at] as M : still, pace)", "velocity: paced(velocity ? node.cells[velocity.at] as M : still, 1)"]] },
  { rule: "a slow body is told the speed that the solver has", breaks: "falls the same way in a slow branch", file: bodies,
    edits: [["[name, value / pace]", "[name, value]"]] },
  { rule: "a slow body slides at full speed", breaks: "slides as far in its own time", file: bodies,
    edits: [["const dt = deltaOf(node)", "const dt = deltaOf(node) && tree.dt"]] },

  // Bots
  { rule: "a bot is asked before the match knows who is here", breaks: "plays while nobody is at the controls", file: tree,
    edits: [["        if (this.bots().length > 0) {\n", "        if (this.bots().length > 0) {\n          const now = this.players\n          this.players = before\n"],
      ["          const frames = yield* this.think(sent)\n", "          const frames = yield* this.think(sent)\n          this.players = now\n"]] },
  { rule: "a bot presses for as long as it holds the button", breaks: "presses a button when it goes down", file: bots,
    edits: [["pressed: value && !was.includes(action)", "pressed: value && was.length >= 0"]] },
  { rule: "what a bot holds down is not in the commit", breaks: "presses a button when it goes down", file: tree,
    edits: [["now.some((action, at) => action !== was[at]))) yield* cell.set(now)",
      "now.some((action, at) => action !== was[at]))) {\n          (node.drives[0] as any).was = now\n          if (now === was) yield* cell.set(now)\n        }"],
      ["        const was = node.cells[down.at] as readonly string[]\n",
        "        const was = ((node.drives[0] as any).was ?? node.cells[down.at]) as readonly string[]\n"]] },
  { rule: "a bot that says nothing of an action leaves it to the player", breaks: "takes the whole group", file: bots,
    edits: [["Object.entries(group).flatMap(([name", "Object.entries(group).filter(([name]) => Object.hasOwn(said, name)).flatMap(([name"]] },
  { rule: "a button of the bot is still one press with another of the player", breaks: "is not held back by a key of its player", file: bots,
    edits: [["groups: groups.map(group => group.filter(free)).filter(({ length }) => length > 1)", "groups"]] },
  { rule: "a bot pushes an axis further than it goes", breaks: "moves an axis as far as a device could", file: bots,
    edits: [["scalar(Number(level), control.steps)", "control.steps ? Number(level) : scalar(Number(level), control.steps)"]] },
  { rule: "a bot reads what an earlier tick heard", breaks: "reads what the player does", file: tree,
    edits: [["    this.beat = { ...beat, ...done }\n    const there", "    this.beat = { ...beat, ...done, level: () => 0 }\n    const there"]] },
  { rule: "the bot that joined first has the controls", breaks: "gives way to one that joined later", file: tree,
    edits: [[".toSorted((a, b) => a.id - b.id)\n      .flatMap", ".toSorted((a, b) => b.id - a.id)\n      .flatMap"]] },
  { rule: "a bot that has to wait still holds its buttons", breaks: "gives way to one that joined later", file: bots,
    edits: [["      if (Object.hasOwn(has, action)) continue\n      if (value === true) holds.push(action)\n",
      "      if (value === true) holds.push(action)\n      if (Object.hasOwn(has, action)) continue\n"]] },
  { rule: "a bot may name what is not in its group", breaks: "is stopped with its name", file: bots,
    edits: [["if (unknown !== undefined) throw", "if (unknown === \"\") throw"]] },
  { rule: "a bot with an empty list lets its player speak", breaks: "tells the game what is in its list", file: bots,
    edits: [["return Object.fromEntries(all)", "return Object.fromEntries([...all].filter(([, sent]) => sent.length > 0))"]] },
  { rule: "a bot may send what the game does not take", breaks: "is stopped with its name", file: bots,
    edits: [["if (!sent) throw new TypeError(`The bot sends ${id}, which the game does not list in accepts`)", "if (!sent) continue"]] },
  { rule: "nothing holds a bot back", breaks: "is held back by what holds back its player", file: tree,
    edits: [["          routing = this.routing = route(this, frames, this.spent, this.globals)\n",
      "          routing = this.routing = { ...route(this, frames, this.spent, this.globals), hears: () => true }\n"]] },
  { rule: "a bot plays for somebody who has left", breaks: "is not asked for a player who has left", file: tree,
    edits: [["if (player === undefined || !this.players.some(({ id }) => id === player)) continue", "if (player === undefined) continue"]] },
  { rule: "a tool is shown what the devices do and not the bot", breaks: "shows a tool what it presses", file: tree,
    edits: [["        beat.done?.(done)\n", ""], ["    this.beat = { ...beat, ...done }\n    const there", "    this.beat = { ...beat, ...done }\n    beat.done?.(done)\n    const there"]] },
  { rule: "a bot plays on a page", breaks: "is no part of a page", file: asked,
    edits: [["if (node.tree.page) throw new TypeError(`${pathOf(node)} is part of a page, and a bot", "if (node.freed) throw new TypeError(`${pathOf(node)} is part of a page, and a bot"]] },
  { rule: "the presses of a bot come in the order of the devices", breaks: "presses in the order of its group", file: bots,
    edits: [["actions: { ...Object.fromEntries(Object.entries(actions).filter(([action]) => free(action))), ...has }", "actions: { ...actions, ...has }"]] },
  // What goes after a target
  { rule: "damp forgets the way that its target went", breaks: moves, file: follow, edits: [["left - gone / s : 0", "0 : 0"]] },
  { rule: "a spring does not go as fast as its target", breaks: moves, file: follow, edits: [["vx * far + (1 - vv) / dt", "0"]] },
  { rule: "a target that jumps counts as one that went", breaks: jumps, file: scalar,
    edits: [["follow.swing(numbers, state, target, spring, dt, was)", "follow.swing(numbers, state, target, spring, dt, was ?? state.value)"]] },
  { rule: "a spring next to no swing at all has a wrong sign", breaks: equation, file: follow, edits: [["zeta < 1 ? -y * y : y * y", "y * y * 9"]] },
  { rule: "a spring that creeps is a little too fast", breaks: equation, file: follow, edits: [["fade(wt / rate)", "fade(wt / rate * 1.0000001)"]] },
  { rule: "a very short time has no end", breaks: extreme, file: follow, edits: [["s > 746 ? 0 : exp(-s)", "exp(-s)"]] },
  { rule: "what is left of nothing is no number", breaks: extreme, file: follow, edits: [["  if (c === 0 && s === 0) return { xx: 0, xv: 0, vx: 0, vv: 0 }\n", ""]] },
  { rule: "a follower never rests", breaks: rests, file: follow, edits: [["Math.abs(offset) <= Math.max(1e-12, Math.abs(goal) * 2 ** -50)", "Math.abs(offset + goal * 0) < 0"]] },
  { rule: "a small gap counts as none", breaks: "does not take a small gap for none", file: follow, edits: [["Math.max(1e-12,", "Math.max(1e-6,"]] },
  { rule: "a follower that stands still is a new object each time", breaks: rests, file: follow,
    edits: [["? state : Object.freeze({ value: at", "? Object.freeze({ ...state }) : Object.freeze({ value: at"]] },
  { rule: "an angle goes the long way", breaks: shortWay, file: scalar, edits: [["...numbers, delta: angleDelta,", "...numbers,"]] },
  { rule: "an angle that is followed is wrapped", breaks: shortWay, file: scalar,
    edits: [["target + turn * Math.round((value + way - target) / turn)", "target + turn * 0 * (value + way)"]] },
  { rule: "an angle does not see the far side of its turn", breaks: farSide, file: scalar, edits: [["Math.abs(way - went) > Math.PI ? undefined : ", "way > 9 ? undefined : "]] },
  { rule: "a rotation does not see the far side of its turn", breaks: farSide, file: quat, edits: [["|| Vec3.distance(way, went) > Math.PI ?", "|| Vec3.distance(way, went) > 99 ?"]] },
  { rule: "a rotation takes the sign of its target", breaks: signs, file: quat, edits: [["? make(-q.x, -q.y, -q.z, -q.w) : q", "? q : q"]] },
  { rule: "a rotation takes a target of any length", breaks: signs, file: quat, edits: [["signed(normalize(target), value)", "signed(target, value)"]] },
  { rule: "a follower can be changed", breaks: "is frozen, and has no negative zero", file: follow,
    edits: [["Object.freeze({ value: at, velocity: next })", "({ value: at, velocity: next })"]] },
  { rule: "a camera in space forgets that its node turned", breaks: "a camera in space stays behind an even turn", file: "internal/page/camera3d.ts",
    edits: [["lag, dt, was.rotation)", "lag, dt)"]] },
  // What speeds up and brakes
  { rule: "rounding makes it a tick late", breaks: wholeTicks, file: accelerate, edits: [["by * (1 + 1e-9)", "by"]] },
  { rule: "a step may be short by a thousandth", breaks: cutStep, file: accelerate, edits: [["1 + 1e-9", "1 + 1e-3"]] },
  { rule: "what is left of a step after a turn is lost", breaks: cutStep, file: accelerate, edits: [["left = Math.max(0, 1 + along / lose)", "left = 0"]] },
  { rule: "what goes to the side is not cut where it turns", breaks: cutStep, file: accelerate,
    edits: [["    if (side > 0) across = Math.max(side, across - lose * (1 - left))\n", ""]] },
  { rule: "a zigzag is faster than full speed", breaks: noFaster, file: accelerate,
    edits: [["return [Math.min(next, Math.max(along, Math.sqrt(Math.max(0, most - side)) * Math.sqrt(most + side))), side]", "return [next + most * 0, side]"]] },
  { rule: "a turn may be as fast as the step began", breaks: cutStep, file: accelerate,
    edits: [["magnitude(along + (at === 0 ? 0 : at * more), across - at * less)", "magnitude(along, across + at * 0)"]] },
  { rule: "half a stick may turn faster than half the speed", breaks: noFaster, file: accelerate, edits: [["const most = Math.max(wanted,", "const most = Math.max(wanted * 1.1,"]] },
  { rule: "a stick can be pressed further than it goes", breaks: noFaster, file: accelerate, edits: [["wanted = Math.min(1, length) * how.speed", "wanted = length * how.speed"]] },
  { rule: "too fast slows down like a turn", breaks: fits, file: accelerate, edits: [["along - fall, side]", "along - lose, side]"]] },
  { rule: "grip does nothing", breaks: fits, file: accelerate, edits: [["time = dt * grip", "time = dt"]] },
  { rule: "a turn is never shorter than braking", breaks: "turns in the shorter of the other two times", file: accelerate,
    edits: [["turn = Math.min(accelerate, brake)", "turn = brake"]] },
  { rule: "a time that never ends is at once", breaks: anyNumber, file: accelerate, edits: [["whole === Infinity ? 0 : ", ""]] },
  { rule: "a time of 0 can be no number", breaks: anyNumber, file: accelerate, edits: [["whole === 0 ? Infinity : ", ""]] },
  { rule: "a velocity is not checked", breaks: refuses, file: accelerate, edits: [["speed = finite(magnitude(x, y, z))", "speed = magnitude(x, y, z)"]] },
  { rule: "a negative step goes away from the target", breaks: refuses, file: accelerate,
    edits: [["  if (!(by >= 0)) throw new RangeError(`${what} is 0 or more`)\n", "  if (what === \"\") throw new RangeError(what)\n"]] },
  { rule: "at full speed the last bits still change", breaks: nothingChanges, file: accelerate,
    edits: [["  if (next === wanted && side === 0) return [i * wanted, j * wanted, k * wanted]\n", ""]] },
  { rule: "a velocity that did not change is a new object", breaks: nothingChanges, file: "math/Vec2.ts",
    edits: [["!next || next[0] === velocity.x && next[1] === velocity.y ? velocity", "!next ? velocity"]] },
  { rule: "a length can be a last bit too long", breaks: neverLonger, file: accelerate, edits: [["while (magnitude(x * k, y * k, z * k) > max)", "while (magnitude(x * k, y * k, z * k) > max * 2)"]] },
  { rule: "an angle that moves evenly goes the long way", breaks: "turns the short way, and does not wrap", file: scalar,
    edits: [["const way = angleDelta(value, target)\n", "const way = target - value\n"]] },
  { rule: "a far target is too far to step to", breaks: "goes just as far as asked, and stops on the target", file: scalar,
    edits: [["const way = finite(target) - finite(value)", "const way = finite(finite(target) - finite(value))"]] },
  // What aims, turns and reads a rotation
  { rule: "opposite directions have a turn without digits", breaks: "takes one direction to the other by the shortest turn", file: quat,
    edits: [["w = Vec3.lengthSquared(between) / 2", "w = 1 + Vec3.dot(a, b)"]] },
  { rule: "half a turn goes around any axis", breaks: "turns half a circle around what is nearest to up", file: quat,
    edits: [["side === Vec3.zero ? Vec3.unitZ : side)", "Vec3.length(side) > 9 ? side : Vec3.unitZ)"]] },
  { rule: "a rotation does not lean until its top is up", breaks: "looks along the direction with its top up", file: quat, edits: [["if (side < 1e-6) continue", "if (side < 9) continue"]] },
  { rule: "what looks up leans by what is left of rounding", breaks: ownUp, file: quat, edits: [["if (side < 1e-6) continue", "if (side < 0) continue"]] },
  { rule: "what looks along its own up leans to any side", breaks: ownUp, file: quat, edits: [["tops = [Vec3.normalize(up), Vec3.unitY]", "tops = [Vec3.normalize(up)]"]] },
  { rule: "a slow turn is a tick late", breaks: "is not a tick late in the smallest steps", file: quat, edits: [[" || follow.close(far - by, 0)", ""]] },
  { rule: "a rotation leans the wrong way when it is upside down", breaks: looksAlong, file: quat,
    edits: [["y < 0 ? make(0, 0, side - y, -x)", "y < 0 ? make(0, 0, side - y, x)"]] },
  { rule: "a direction of 0 looks ahead", breaks: "has none for a direction of 0", file: quat,
    edits: [["if (Vec3.normalize(direction) === Vec3.zero) return Option.none()", "if (Vec3.normalize(direction) === Vec3.zero) return Option.some(identity)"]] },
  { rule: "a small angle between rotations is lost", breaks: shortestTurn, file: quat,
    edits: [["4 * atan2(Math.min(less, more), Math.max(less, more))", "4 * atan2(Math.sqrt(Math.max(0, 4 - Math.max(less, more) ** 2)), Math.max(less, more))"]] },
  { rule: "the angle between rotations is that of the long way", breaks: shortestTurn, file: quat,
    edits: [["4 * atan2(Math.min(less, more), Math.max(less, more))", "4 * atan2(less, more)"]] },
  { rule: "a rotation turns past its target", breaks: "turns just as far as asked around one axis, and stops on the target", file: quat,
    edits: [["part = drive.part(far, by)", "part = drive.part(by, by) * by / far"], [" || follow.close(far - by, 0)", ""]] },
  { rule: "a rotation that is there is a new object", breaks: "gives back the same object when it is there, or takes no step", file: quat,
    edits: [["return space.same(next, value) ? value : next", "return next"]] },
  { rule: "yaw and roll share what is left of rounding straight up", breaks: "gives the whole turn to yaw", file: quat,
    edits: [["const [yaw, roll] = offUp < pole ? [2 * halfDifference, 0] : offDown < pole ? [2 * halfSum, 0] : ", "const [yaw, roll] = pole < 0 ? [0, 0] : "]] },
  { rule: "near to straight up there is no roll", breaks: nearPole, file: quat, edits: [["pole = 1e-12", "pole = 1e-6"]] },
  { rule: "an angle is more than half a turn", breaks: "is in range, frozen and without a negative zero", file: quat, edits: [["yaw: Scalar.angleDelta(0, yaw)", "yaw"]] },
  // Noise
  { rule: "noise in space reaches past its cell", breaks: "has no step and no crease", file: noise,
    edits: ["x0 * x0 - y0 * y0 - z0 * z0", "x1 * x1 - y1 * y1 - z1 * z1", "x2 * x2 - y2 * y2 - z2 * z2", "x3 * x3 - y3 * y3 - z3 * z3"].map(far => [`0.5 - ${far}`, `0.6 - ${far}`]) },
  { rule: "noise keeps 32 bits of its seed", breaks: "has as many worlds as a match draws seeds", file: noise,
    edits: [["mix(mix(seed | 0) ^ Math.floor(seed / 4294967296))", "mix(mix(seed | 0))"]] },
  { rule: "noise on a line is the same as on a plane", breaks: "is another one for every seed, kind and number of dimensions", file: noise,
    edits: [["+ salt | 0", "+ salt * 0 | 0"]] },
  { rule: "more octaves flatten noise", breaks: "is from -1 to 1, and about a quarter of it is above 0.4", file: noise, edits: [["Math.sqrt(squares)", "squares"]] },
  { rule: "noise in space is lower at 0 than elsewhere", breaks: "is as high at 0, where games begin, as anywhere", file: noise,
    edits: [["const m = (x + y + z) / 3, u = x + m + shiftX(s), v = y + m + shiftY(s), w = z + m + shiftZ(s)",
      "const p = x + shiftX(s), q = y + shiftY(s), r = z + shiftZ(s), m = (p + q + r) / 3, u = p + m, v = q + m, w = r + m"]] },
  { rule: "noise takes a coordinate that is undefined for none", breaks: "refuses what is no place, no seed and no pattern", file: noise,
    edits: [["n = arguments.length - 3", "n = z === undefined ? y === undefined ? 0 : 1 : 2"]] },
  { rule: "a hill of noise is smaller than its size", breaks: "has one hilltop a size from the next", file: noise, edits: [["cells: 0.77,", "cells: 0.85,"]] },
  // The usual kind for a line. It is 0 at every whole cell.
  { rule: "noise on a line keeps a beat", breaks: "goes up and down on no beat", file: noise,
    edits: [["simplexPlane(s, 5 * x, 12 * x)", "[0, 1].reduce((sum, k) => { const i = Math.floor(13 * x), d = 13 * x - i - k; return sum + (1 - d * d) ** 4 * mix(s ^ i + k) * d }, 0)"]] },
  // What slides over the floor
  // Polygons
  { rule: "an outline may cross itself", breaks: "refuses an outline that crosses itself", file: outline,
    edits: [["if (meet(a, b, p[j]!, p[(j + 1) % n]!))", "if (n > 9 && meet(a, b, p[j]!, p[(j + 1) % n]!))"]] },
  { rule: "an outline may touch itself", breaks: "refuses an outline that touches itself with a point", file: outline,
    edits: [["Math.sign(turn(a, b, c)) !== Math.sign(turn(a, b, d))", "turn(a, b, c) * turn(a, b, d) < 0"]] },
  { rule: "the last side of an outline is not looked at", breaks: "refuses an outline that crosses itself on the last side", file: outline, edits: [["j < n - (i ? 0 : 1)", "j < n - 1"]] },
  { rule: "an outline is checked in 64 bits", breaks: "refuses an outline that has a point twice in 32 bits", file: outline, edits: [["x: Math.fround(x), y: Math.fround(y)", "x, y"]] },
  { rule: "an outline may go back on itself", breaks: "refuses an outline that goes back on itself", file: outline, edits: [["(c.y - b.y) < 0", "(c.y - b.y) < -1e9"]] },
  { rule: "a hull is checked in 64 bits", breaks: "refuses a hull that is flat in 32 bits", file: hull, edits: [["points.map(p => ({ x: Math.fround(p.x), y: Math.fround(p.y), z: Math.fround(p.z) }))", "points"]] },
  { rule: "a hull is measured from its first point", breaks: "is thick enough or not", file: hull, edits: [["from(longest(near)[0], near)", "near"]] },
  { rule: "a hull may be too thin", breaks: "is thick enough or not", file: hull, edits: [["* 100 >", "* 250 >"]] },
  { rule: "a mesh may name a vertex it lacks", breaks: "refuses a mesh that names a vertex it lacks", file: mesh, edits: [["index >= count)", "index >= count + 1e9)"]] },
  { rule: "a mesh may have a vertex that is not finite", breaks: "refuses a mesh that is too large", file: mesh, edits: [["!Number.isFinite(n)", "Number.isNaN(n)"]] },
  { rule: "an index of a mesh is rounded", breaks: "refuses a mesh that names half a vertex", file: mesh, edits: [["index !== triangles[i]", "index !== Math.floor(triangles[i]!)"]] },
  { rule: "a part of a larger array is read whole", breaks: "gives back its numbers, of 32 bits", file: mesh, edits: [["numbers.vertices.set(vertices)", "numbers.vertices.set(vertices instanceof Float32Array ? new Float32Array(vertices.buffer, 0, vertices.length) : vertices)"]] },
  { rule: "a mesh falls when a save says so", breaks: "is only for a body that stands or is moved", file: "physics/3d/Body.ts", edits: [["if (kind === \"dynamic\") return", "if (kind === \"dynamic\" && sensor) return"]] },
  { rule: "a mesh is a sensor when a save says so", breaks: "is only for a body that stands or is moved", file: "physics/3d/Body.ts", edits: [["return sensor ?", "return sensor && kind !== \"fixed\" ?"]] },
  // What a `make` may read
  { rule: "a `make` reads another node", breaks: "cannot read a state", file: tree, edits: [["  if (strays(node)) throw strayed(", "  if (strays(node) && tree.depth < 0) throw strayed("]] },
  { rule: "a `make` may not read what it adds", breaks: ownMake, file: tree, edits: [["at = at.parent) if (at.id === maker)", "at = undefined) if (at.id === maker)"]] },
  { rule: "a `make` reads whoever spawns it, while that is made", breaks: "and not that of whoever spawns it", file: tree, edits: [["if (at.id === maker) return false", "if (at.id === maker || !tree.root.shape) return false"]] },
  { rule: "a `make` sets another node to what it is already", breaks: "cannot change a state to what it is already", file: cell, edits: [["    if (node.tree.making > 0) reach(node, \"Changing\", node.reads[at])\n    // A guess", "    // A guess"]] },
  { rule: "a change by what a state was is called a read", breaks: "cannot change a state by what it was", file: cell, edits: [["      if (node.tree.making > 0) reach(node, \"Changing\", node.reads[at])\n      put(", "      put("]] },
  { rule: "a `make` reads how fast the time of another node goes", breaks: "cannot read how fast its time goes", file: "Node.ts", edits: [["reach(node, \"Reading\", pace)", "if (node.tree.tick < 0) reach(node, \"Reading\", pace)"]] },
  { rule: "a `make` ends the members of another node, and it is called a read", breaks: "cannot change a group that loses its members", file: branches, edits: [["        reach(holder, \"Changing\")\n", ""]] },
  { rule: "a `make` skips a timeline of another node that is over", breaks: "cannot change a timeline that is over", file: playback, edits: [["      reach(node, \"Changing\")\n", "      if (length < 0) reach(node, \"Changing\")\n"]] },
  { rule: "the error of a `make` does not name its line", breaks: "fails at its own line", file: tree, edits: [["    if (strays(node)) {\n      try", "    if (node === undefined) {\n      try"]] },
  { rule: "a tick that failed names a line of the session", breaks: "fails at its own line", file: "internal/errors.ts", edits: [["if (lines >= 0) this.stack", "if (lines >= 1e9) this.stack"]] },
  // Meshes by name
  { rule: "a match keeps the numbers of its meshes for itself", breaks: "goes on the same way from every save, which has", file: checkpoint, edits: [["text.includes(key) ? program.geometry(state, commit.tree) : []", "[]"]] },
  { rule: "a save brings the mesh along that a `make` gives", breaks: "is as large as with a box", file: bodies, edits: [["node.gives.push(geometry)", "void geometry"]] },
  { rule: "a save has no mesh of props that a `make` gives too", breaks: "goes on the same way from every save, which has", file: tree, edits: [["return [...early.values(), ", "return [...[...early.values()].filter(({ name }) => !given.has(name)), "]] },
  { rule: "a save loads without a mesh that nobody has", breaks: "fails when it lacks a mesh of a state", file: tree, edits: [["        shelf.whole()\n", ""]] },
  { rule: "a mesh in a save is not held to its name", breaks: "fails when it has another number", file: geometry, edits: [["|| nameFor(content) !== name) throw", "|| nameFor(content) === \"\") throw"]] },
  { rule: "a mesh in a save may name a vertex it lacks", breaks: "is refused when a mesh names a vertex it lacks", file: geometry, edits: [["undefined : faultOf(content)\n  if (fault !== undefined) throw", "undefined : faultOf(content)\n  if (fault === \"\") throw"]] },
  { rule: "a mesh in a save may have half a triangle", breaks: "is refused when a mesh has half a triangle", file: mesh, edits: [["rest <= 0 || rest % 3)", "rest <= 0)"]] },
  { rule: "a copy of the fields of a mesh is saved", breaks: "does not save a mesh that is only a copy", file: tree, edits: [["else bare.set(name, node)", "else if (node === \"\") bare.set(name, node)"]] },
  { rule: "an error of a sphere speaks of meshes", breaks: "goes into JSON as its name and its box", file: "physics/3d/Shape.ts", edits: [["Make it with Shape.mesh\", \"~sentinels\": [{ key: \"kind\", literal: \"mesh\" }]", "Make it with Shape.mesh\""]] },
  { rule: "a recording leaves out the meshes of its anchors", breaks: "records each mesh once", file: recording, edits: [["keep(geometry)", "keep(geometry.slice(9))"]] },
  { rule: "a recording leaves out the meshes of its props", breaks: "records the meshes of its props", file: recording, edits: [["keep(geometryIn(given))", "keep(geometryIn([]))"]] },
  { rule: "the meshes that a save brings along are a part of the tick", breaks: "records each mesh once", file: "replay/Snapshot.ts", edits: [["  const { geometry: _, ...commit } = JSON.parse(checkpoint)\n", "  const commit = JSON.parse(checkpoint)\n"]] },
  { rule: "a machine that joins gets no meshes", breaks: "lets a machine join at any time", file: client, edits: [["checkpoint: start.checkpoint, geometry, ", "checkpoint: start.checkpoint, "]] },
  { rule: "a caller says only the name of the meshes in its props", breaks: "comes to a server with the props of whoever calls", file: "internal/kernel/wire.ts", edits: [["table(geometryIn(greeting.props))", "table(geometryIn([]))"]] },
  { rule: "a message holds a mesh", breaks: "refuses a mesh in a message", file: geometry, edits: [["if (namedIn(message).next().done) return", "if (namedIn([message].slice(1)).next().done) return"]] },
  { rule: "equal meshes are several shapes for the solver", breaks: "is one shape for the solver", file: "./packages/jolt/src/internal/shapes.ts", edits: [["this.space.nameOf?.(shape) ?? shape", "this.space.nameOf ? shape : shape"]] },
  // Jolt
  { rule: "a body in space that is written by hand is not checked", breaks: "breaks one game only when a mesh written by hand", file: jolt, edits: [["else check(config)\n", "else if (config.density === -1) check(config)\n"]] },
  { rule: "a mesh slides", breaks: "does not move a mesh", file: "./packages/jolt/src/internal/queries.ts", edits: [["if (space.hollow(body.config.shape)) {", "if (space.hollow(body.config.shape) && body.config.groups === 7) {"]] },
  { rule: "a tick with more contacts than there is room for is kept", breaks: "starts over with more room", file: jolt, edits: [["if (count < 0) {", "if (count < -9) {"]] },
  { rule: "a slow body in space falls as a fast one", breaks: "falls and turns the same way in a slow branch", file: joltSpace, edits: [["j.angularZ, pace\n", "j.angularZ, pace && 1\n"]] },
  { rule: "the place of a body in Jolt is taken for the number of its node", breaks: "bodies still meet after", file: joltWorld, edits: [["this.slots.get(slotOf(id))", "this.links.get(slotOf(id))"]] },
  { rule: "two bodies get one place in Jolt", breaks: "a body never gets the place of another one", file: jolt, edits: [["while (taken.has(slot)) slot", "while (taken.has(slot) && index === 7) slot"]] },
  { rule: "a save loads with room for the bodies of the next tick only", breaks: "goes on from a save when the last", file: jolt, edits: [["[...links, ...retired.values()]", "[...links]"]] },
  { rule: "a solver answers after its scope", breaks: "answers nothing after its scope", file: jolt, edits: [["if (closed) throw", "if (closed && cache.size > 99) throw"]] },
  { rule: "what was joined to a body that is gone sleeps on", breaks: "goes on from its bytes as it does alive", file: joltWorld, edits: [["      this.shuffled = true\n", ""]] },
  { rule: "a slow body in the plane falls as a fast one", breaks: "falls the same way in a slow branch", file: joltPlane, edits: [["j.angular, pace)", "j.angular, pace && 1)"]] },
  { rule: "a body in the plane weighs a part of its outline", breaks: "weighs its area", file: joltPlane, edits: [["massOf(shape.points)", "massOf(shape.points.slice(0, 3))"]] },
  { rule: "an outline becomes its hull in Jolt", breaks: "is empty in its notch", file: cut, edits: [["if (convex && p.length", "if ((convex || area) && p.length"]] },
  { rule: "a polygon is cut in one winding only", breaks: "weighs its area", file: cut, edits: [["if (area < 0) ring.reverse()", "if (area < -1e9) ring.reverse()"]] },
  { rule: "a triangle covers a corner of the outline", breaks: "is empty in its notch", file: cut, edits: [["t > 0 && !ring.some(k => k !== before", "t > 0 && !ring.some(k => k < 0 && k !== before"]] },
  // What a unit has room for on its path
  { rule: "a unit may clip a wall a little", breaks: passes, file: body, edits: [["square(radius * slack), margin", "square(radius * 0.95), margin"]] },
  { rule: "a unit that touches a wall is stopped by the last bit", breaks: slides, file: body, edits: [["square(radius * slack), margin", "square(radius * (2 - slack)), margin"]] },
  { rule: "the outside of the map is open", breaks: passes, file: body, edits: [["edge = radius * slack - 0.5", "edge = -0.5"]] },
  { rule: "a line only looks at walls near its ends", breaks: passes, file: body, edits: [["< reach * length)", "< 0)"]] },
  { rule: "a point slips between two walls that touch", breaks: "a point does not slip through a corner", file: body,
    edits: [["- dy * (x - a.x)) * slack <=", "- dy * (x - a.x)) <"]] },
  { rule: "a unit clips a wall on the way to its first cell", breaks: "a unit does not clip a wall on the way to its first cell", file: body, edits: [["fits(rows, p, at, free)", "fits(rows, p, at, free * 0)"]] },
  { rule: "a straight line may cost more than the cells", breaks: cheaper, file: body, edits: [["if (less(Math.abs(walked[to]! - walked[at]!), next))", "if (next === Infinity)"]] },
  { rule: "a line may cross any dear cell", breaks: "a line enters no cell between its ends", file: body, edits: [["cost > most &&", "cost > most * 99 &&"]] },
  { rule: "a line that is almost upright has no price", breaks: upright, file: body,
    edits: [["(x - 0.5 - a.x) / dx, t", "(x - 0.5 - p) / dx, t"]] },
  { rule: "a line that is almost level looks at no wall", breaks: upright, file: body,
    edits: [["((Math.max(a.y, y - margin) - a.y) / dy)", "(1 / dy) * (Math.max(a.y, y - margin) - a.y)"]] },
  { rule: "a large unit looks only one cell far for room", breaks: "a large unit against a wall", file: body, edits: [["Math.ceil(radius - 0.5)", "1"]] },
  { rule: "a line goes only one cell far", breaks: passes, file: body, edits: [["while (far - near > 1)", "while (far - near > 1e9)"]] },
  { rule: "a large unit steps where it has no room", breaks: "a large unit goes around a passage", file: grid,
    edits: [["if (radius > 0.5 && !fits(rows, { x, y }", "if (radius > 1e9 && !fits(rows, { x, y }"]] },
  { rule: "a search follows the size of its unit", breaks: stands, file: "navigation/Nav.ts",
    edits: [["Object.freeze({ radius: finite(unit.radius) })", "Object.assign(unit, { radius: finite(unit.radius) })"]] },
  // Units that steer around each other: what no velocity may do
  { rule: "each of two units may go all the way to the other", breaks: amongWalls, file: avoid, edits: [["Math.max(0, d - both) / (2 * dt)", "Math.max(0, d - both) / dt"]] },
  { rule: "the line between two units goes along without an end", breaks: amongWalls, file: avoid,
    edits: [["half + Math.max(-half, Math.min(half, (mine + its) / 2))", "half + (mine + its) / 2"]] },
  { rule: "a unit counts on others to stop who do not ask", breaks: "is never walked into, whatever the units want", file: avoid,
    edits: [["Math.max(0, 2 * half + Math.min(0, its))", "2 * half"]] },
  { rule: "a unit counts on a player to go on", breaks: "is reached by a unit that chases it, and may stop", file: avoid, edits: [["2 * half + Math.min(0, its)", "2 * half + its"]] },
  { rule: "a unit that begins to ask goes on as fast as it came", breaks: "of which one moved by itself and then asks", file: avoid,
    edits: [["Math.min(2 * half, Math.max(0, mine))", "Math.max(0, mine)"]] },
  { rule: "a unit that begins to ask goes as if the others knew", breaks: largeOnes, file: units, edits: [["steers: before.steered >= tree.tick - 1", "steers: true"]] },
  { rule: "a unit that asked once is taken for one that asks", breaks: "a unit that no longer asks holds its place", file: units,
    edits: [["steers: kept.steered === tree.tick - 1", "steers: kept.steered >= 0"]] },
  { rule: "a unit minds only the nearest ones, however many could touch it", breaks: "that presses on a large unit from all sides", file: units,
    edits: [["if (nearby) close.add(mover, far, Infinity)", "if (nearby) others.add(mover, far, Most)"]] },
  { rule: "a unit goes through walls beside it", breaks: amongWalls, file: avoid, edits: [["else if (level) flat(", "else if (level && far < 0) flat("], ["const right = rows[0]!.length - 0.5, bottom", "const far = speed, right = rows[0]!.length - 0.5, bottom"]] },
  { rule: "a unit goes through walls above and below it", breaks: amongWalls, file: avoid, edits: [["if (beside) flat(0, Math.sign(dy), Math.abs(dy) - 0.5)", "if (beside) flat(0, Math.sign(dy), Math.abs(dy) + 9)"]] },
  { rule: "a unit cuts corners", breaks: amongWalls, file: avoid, edits: [["corners.find(({ x, y }) => hits(me, then, x, y, reach))", "corners.find(({ x, y }) => hits(me, then, x, y, reach * 0))"]] },
  { rule: "a wall next to another one is no corner", breaks: "leads into and through no wall", file: avoid,
    edits: [["else corners.push(", "else if (!blocked(i - Math.sign(dx), j) && !blocked(i, j - Math.sign(dy))) corners.push("]] },
  { rule: "a unit leaves the map on the right", breaks: "leads out of the map on no side", file: avoid, edits: [["  flat(1, 0, right - x)\n", ""]] },
  { rule: "a unit leaves the map at the top", breaks: "leads out of the map on no side", file: avoid, edits: [["  flat(0, -1, y + 0.5)\n", ""]] },
  { rule: "an answer is faster than its limit", breaks: "is as wanted for a unit alone, but never above its speed", file: avoid,
    edits: [["if (length > speed) wanted", "if (length > speed * 99) wanted"]] },
  { rule: "a line is as far away in slow motion as at full speed", breaks: ownTime, file: units, edits: [["const dt = deltaOf(node), pace = dt / tree.dt", "const pace = deltaOf(node) / tree.dt, dt = tree.dt"]] },
  { rule: "others move at their own pace in the time of whoever asks", breaks: ownTime, file: units, edits: [["pace === 1 ? mover : {", "pace > 0 ? mover : {"]] },
  { rule: "a unit moves in the tick in which it joined", breaks: "is none in the tick in which a unit joined", file: units,
    edits: [["if (dt === 0 || !node.last) return still", "if (dt === 0) return still"], ["const before = node.last.cells[cell.at] as Kept", "const before = (node.last?.cells[cell.at] ?? kept()) as Kept"]] },
  { rule: "a unit that asks again has steered already", breaks: "is none in the tick in which a unit joined, and the same", file: units,
    edits: [["const before = node.last.cells[cell.at] as Kept", "const before = kept()"]] },
  { rule: "a path needs a speed above 0", breaks: "is none at a speed of 0", file: units, edits: [["go(speedOf(speed), map, (at", "go(positive(speed, \"speed\"), map, (at"]] },
  { rule: "units that overlap stay as they are", breaks: "that start in each other come apart", file: avoid, edits: [["if (most < 0) soft.push", "if (most < -1e9) soft.push"]] },
  { rule: "units on one spot all go the same way", breaks: "on one spot come apart", file: avoid, edits: [["d === 0 ? between(me.id, other.id)", "d === 0 ? between(1, 2)"]] },

  // How they go around each other
  { rule: "units that meet head on go to the left", breaks: headOn, file: avoid, edits: [["[{ c, s: -s }, { c, s }]", "[{ c, s }, { c, s: -s }]"]] },
  { rule: "each of two units goes all the way around the other", breaks: crosses, file: avoid, edits: [["shared = !solid && me.steers", "shared = solid && !solid"]] },
  { rule: "a unit takes its time with a player who comes", breaks: "crosses the middle of a crowd that walks", file: avoid, edits: [["const Stern = 6", "const Stern = 1"]] },
  { rule: "a unit does not step back from a player", breaks: "drives a unit back that has no room beside it", file: avoid,
    edits: [["other.steers ? apart : Math.min(apart, 2 * half + its)", "other.steers ? apart : apart + 0 * its"]] },
  { rule: "nobody makes way for a unit that is stuck", breaks: makesWay, file: avoid, edits: [["const behind = speed > 0 ?", "const behind = speed < 0 ?"]] },
  { rule: "a unit asks others to make way only for itself", breaks: makesWay, file: avoid, edits: [["    rank = its.rank\n", ""]] },
  { rule: "a unit that arrived goes before one that has not", breaks: makesWay, file: units, edits: [["rank: goal ? id + Later : id,", "rank: goal ? id : id + Later,"]] },
  { rule: "the one goes first that joined last", breaks: joinedFirst, file: units, edits: [["rank: goal ? id + Later : id,", "rank: goal ? id + Later : Later - id,"]] },
  { rule: "a unit has not arrived while it makes way", breaks: makesWay, file: units, edits: [["let arrived = been, lost", "let arrived = false, lost"]] },
  { rule: "a unit that was put somewhere else is still at its goal", breaks: "has to be reached again", file: units, edits: [["const goal = jump ? null : before.goal", "const goal = before.goal"]] },
  { rule: "a goal is never taken", breaks: "is taken by the first one", file: units, edits: [["<= radius / 1000 || blocked(end)", "<= radius / 1000 || blocked(end) && radius < 0"]] },
  { rule: "whoever is in the way has taken the goal", breaks: "is not taken by those that are only in the way", file: avoid,
    edits: [["return magnitude(goal.x - o.x, goal.y - o.y) < both ||", "return both > 0 ||"]] },
  { rule: "a unit runs past its goal", breaks: "may be a single point, and ends right there", file: units, edits: [["Math.min(speed, far / dt) / far", "Math.min(speed, 2 * far / dt) / far"]] },

  // What a unit knows of the others
  { rule: "a unit sees where others are by now", breaks: lastCommit, file: units, edits: [["const { x, y, height } = then(node)", "const { x, y, height } = now(node)"]] },
  { rule: "a unit sees the others of another history", breaks: "is what happened in its own history", file: units,
    edits: [["found?.root === root && found.tick === tree.tick", "found && found.tick === tree.tick"]] },
  { rule: "who asked last stays the same while nothing changes", breaks: "come after ticks in which nothing changed", file: units,
    edits: [["found?.root === root && found.tick === tree.tick", "found?.root === root"]] },
  { rule: "a unit that is made again is the last one", breaks: "come when a unit is made again", file: units, edits: [[".sort((a, b) => a.id - b.id)", ""]] },
  { rule: "a unit that ends is gone at once", breaks: "is a unit that ended, from the next tick on", file: units, edits: [["if (!other || rides", "if (!other || other.freed || rides"]] },
  { rule: "others seem to stand", breaks: "of which one never asks and comes leave all of it", file: units, edits: [["const jump = far > 2 * radius", "const jump = far >= 0"]] },
  { rule: "a unit that is carried seems to stand", breaks: "is how fast they go, also of one that is carried", file: units, edits: [["    if (!node.last) return\n", "    if (!node.last || node.parent?.place) return\n"]] },
  { rule: "a jump is taken for a movement", breaks: "is not that one goes who was put somewhere else", file: units, edits: [["const jump = far > 2 * radius", "const jump = far > 1e9 * radius"]] },
  { rule: "a unit that is very fast is taken for one that jumps", breaks: "is that one goes who is so fast because it was told to", file: units,
    edits: [["far <= told.far * 1.01", "far < 0"]] },
  { rule: "a unit goes as told by a tick that was taken back", breaks: "come when a tick runs again", file: units, edits: [["before.steered === tree.tick && told.tick", "told.tick"]] },
  { rule: "a unit minds what carries it", breaks: carriers, file: units, edits: [["rides(node, actor(other)) ||", "rides(node, actor(other)) && radius < 0 ||"]] },
  { rule: "a unit minds what it carries", breaks: carriers, file: units, edits: [["|| rides(other, actor(node))", "|| rides(other, actor(node)) && radius < 0"]] },
  { rule: "a unit carries a body that has a place of its own", breaks: "of a child is an obstacle for its parent", file: units, edits: [["at.place?.free ? undefined : at.parent", "at.parent"]] },
  { rule: "one group is enough for two units to mind each other", breaks: "is a unit of another group, unless both accept", file: units,
    edits: [["((a >>> 16) & b & 0xffff) !== 0 &&", "((a >>> 16) & b & 0xffff) !== 0 ||"]] },
  { rule: "a unit on a bridge is in the way of those below", breaks: "those mind each other whose heights differ", file: units, edits: [["Math.abs(height - at.height) > radius", "Math.abs(height - at.height) > 1e9 + radius"]] },
  { rule: "the ground of a game in 3D is a wall", breaks: "units go as in 2D, with z for y", file: units, edits: [["{ x: at.x, y: at.z, height: at.y }", "{ x: at.x, y: at.y, height: at.z }"]] },
  { rule: "a commit does not have what a unit keeps while its own place stays", breaks: "is how fast they go, also of one that is carried", file: units,
    edits: [["    touch(node)\n", ""], ["reach, rest, type Saved, touch, type Tree", "reach, rest, type Saved, type Tree"]] },
  { rule: "a commit holds the point that a game gave", breaks: "stay as they are when the game changes a point", file: units,
    edits: [["goal ? Vec2.make(goal.x + 0, goal.y + 0) : null", "goal ?? null"]] },
  { rule: "a unit remembers beside its commits how fast it went", breaks: "come from every checkpoint and after every rollback", file: units, edits: [
    ["let told = { tick: -1, far: 0 }", "let told = { tick: -1, far: 0 }, went = { x: 0, y: 0 }"], ["    if (x !== before.x", "    went = { x, y }\n    if (x !== before.x"],
    ["vx: before.x / pace, vy: before.y / pace", "vx: went.x / pace, vy: went.y / pace"]
  ] },

  // How they find back to a path
  { rule: "a path is always gone from its start", breaks: "is gone on with from the nearest part", file: body, edits: [["a.far - b.far || b.corner - a.corner", "a.corner - b.corner"]] },
  { rule: "a unit goes for a part of its path behind a wall", breaks: "is gone on with from a part that the unit sees", file: body, edits: [[".find(({ p }) => sees(p))", ".find(({ p }) => sees(p) || true)"]] },
  { rule: "a unit goes to each point of its path", breaks: "is gone straight over open ground", file: body, edits: [["Vec2.distance(at, now) < Far", "Vec2.distance(at, now) < Far * 0"]] },
  { rule: "a unit without a map goes straight for the end", breaks: "is followed from corner to corner on a mesh", file: body, edits: [["Vec2.distance(at, now) <= radius / 1000", "true"]] },
  { rule: "a unit goes straight back to its path", breaks: "is not gone back to where it is nearest", file: body, edits: [["to = along(to, path[corner]!, from)", "to = along(to, path[corner]!, from * 0)"]] },
  { rule: "a unit cuts across ground that its path went around", breaks: "leads around what costs more", file: body, edits: [["ground(rows, at, next) * slack <=", "0 * ground(rows, at, next) <="]] },
  { rule: "a unit is never lost", breaks: "is lost for a unit that sees no part of it", file: units, edits: [["          lost = true\n", ""]] },

  // The last body of a match
  { rule: "a packet may go on after its end", breaks: "takes no piece that does not go on", file: bytes,
    edits: [["if (this.at !== this.bytes.length) throw", "if (this.at > this.bytes.length) throw"]] },
  { rule: "the last body stays for whoever asks", breaks: "is found no longer than one of several that goes in a rule", file: bodies,
    edits: [["bodiesIn(before) === 0", "bodiesIn(before) >= 0"]] },
  { rule: "a match steps without bodies", breaks: "costs no step once it is gone", file: bodies,
    edits: [["rows.length === 0 && bodiesIn(before) === 0", "rows.length < 0 && bodiesIn(before) === 0"]] },

  // What a machine that joins lacks, in packets of its own
  { rule: "parts go by their names alone", breaks: nearest, file: sending,
    edits: [["a.away === b.away ? byText(a.name, b.name) : a.away - b.away", "byText(a.name, b.name)"]] },
  { rule: "a mesh is as far away as the middle of its node", breaks: nearest, file: dues,
    edits: [["awayFrom(eyes, at) - reachOf(one)", "awayFrom(eyes, at) - 0 * reachOf(one)"]] },
  { rule: "a mesh that two nodes hold is where the last of them is", breaks: nearest, file: dues,
    edits: [["away.get(name) ?? Infinity)))", "Infinity)))"]] },
  { rule: "all parts are sent at once", breaks: "sends no more ahead of the answers than a window", file: sending,
    edits: [["windowBytes = 262_144", "windowBytes = 2 ** 40"]] },
  { rule: "an answer that comes late takes back a newer one", breaks: "has no more on its way than the window", file: sending,
    edits: [["if (got <= this.got) return", "if (got === this.got) return"]] },
  { rule: "a part is one packet, however large it is", breaks: small, file: sending,
    edits: [["packetBytes = 16_384", "packetBytes = 163_840"]] },
  { rule: "a machine gets again what it says it has", breaks: "gets only what it does not have from before", file: sending,
    edits: [["!this.holds.has(name)", "!this.holds.has(\"\")"]] },
  { rule: "a machine puts pieces together that do not belong together", breaks: "takes no piece that does not go on", file: sending,
    edits: [["part.at !== at || ", ""]] },
  { rule: "the start goes ahead of what it names", breaks: small, file: authority,
    edits: [["if (!start || !parts.near || !peer.live) return", "if (!start || !peer.live) return"]] },
  { rule: "somebody on their way has no place yet", breaks: small, file: authority,
    edits: [["(there.size < places ?", "([...there.values()].filter(({ as }) => as !== \"coming\").length < places ?"]] },
  { rule: "somebody on their way is in the match", breaks: small, file: authority,
    edits: [["as === \"coming\" ? [] : [{ id,", "as === \"coming\" && id === \"\" ? [] : [{ id,"]] },
  { rule: "somebody on their way is at the controls", breaks: "is that of a bot who stays as it is", file: authority,
    edits: [["peer.live && !peer.parts && peer.voices.some", "peer.live && peer.voices.some"]] },
  { rule: "a bot leaves with somebody who never came", breaks: "is that of a bot who stays as it is", file: authority,
    edits: [["if (there.get(player)?.as !== \"bot\") there.delete(player)", "there.delete(player)"]] },
  { rule: "a machine on its way is told of the ticks", breaks: small, file: authority,
    edits: [["for (const peer of started()) yield* post(peer, packet)", "for (const peer of attached) yield* post(peer, packet)"]] },
  { rule: "a link that takes nothing keeps its place for ever", breaks: "is free when nothing arrives there for twenty seconds", file: authority,
    edits: [["parts.waited() > patience * rate", "parts.waited() > patience * Infinity"]] },
  { rule: "a room tells nobody of the pause that came while they were on their way", breaks: "is told of the pause that holds when they come", file: authority,
    edits: [["        ...(holding.now && { pause: holding.now })\n", ""]] },
  { rule: "a machine takes a mesh for what its name says", breaks: "hears why when a byte of it is damaged", file: geometry,
    edits: [["|| nameFor(content) !== name) throw", "|| nameFor(content) === \"\") throw"]] },
  { rule: "a machine waits for ever for a room that sends nothing", breaks: "waits for a link that still moves", file: waiting,
    edits: [["const silence = \"10 seconds\"", "const silence = \"10 hours\""]] },
  { rule: "a machine gives up while a large start is on its way", breaks: "waits for as long as the start takes", file: waiting,
    edits: [["loading.got === loading.of ? receive", "loading.got > loading.of ? receive"]] },
  { rule: "a machine that lacks what the start names has lost its link", breaks: "hears why when the page said that it had it", file: client,
    edits: [["if (!lacking) throw cause", "if (!lacking?.message.startsWith(\"?\")) throw cause"]] },
  { rule: "a page forgets the meshes of a match that ends", breaks: "gets only what it does not have from before", file: matches,
    edits: [["if (geometry) matches.kept = {", "if (geometry?.length === -1) matches.kept = {"]] },
  { rule: "a page forgets what came before its link broke", breaks: "goes on with the rest when it broke off halfway", file: matches,
    edits: [["had = [...had ?? [], ...came]", "had = [...had ?? [], ...came.slice(0, 0)]"]] },
  { rule: "a page keeps the meshes of another room", breaks: "gets only what it does not have from before", file: matches,
    edits: [["  const { kept } = matches\n  matches.kept = undefined\n", "  const { kept } = matches\n"]] },

  // Geometry in a message
  { rule: "a player sends the name of geometry as a text", breaks: "is ignored, and the match can still be saved", file: said,
    edits: [["if (mentions(data)) throw", "if (mentions(0)) throw"]] },
  { rule: "a player sends what becomes geometry when it is read", breaks: "is ignored, and the match can still be saved", file: said,
    edits: [["  refuse(message.tag, read)\n", ""]] },

  // How a `make` can end
  { rule: "a node cannot end in its own `make`", breaks: "can end itself there", file: tree,
    edits: [["if (this.making === 0 || this.maker !== node.id || this.wiring !== undefined) touch", "touch"]] },
  { rule: "a node stays when its `make` failed", breaks: "leaves nothing behind when whoever spawns it catches", file: tree,
    edits: [["        this.end(node, true)\n        this.waiting.length", "        this.waiting.length"]] },
  { rule: "a node is still being made after its `make` failed", breaks: "leaves nothing behind when whoever spawns it catches", file: tree,
    edits: [["        this.making = making\n        this.maker = maker\n        return blame", "        this.making = Math.max(making, this.making)\n        return blame"]] },
  { rule: "what a node began in a `make` that failed still happens", breaks: "says nothing of a mode that nobody could enter", file: tree,
    edits: [["this.waiting.length = waiting", "this.waiting.length = Math.max(waiting, this.waiting.length)"]] }
]

sabotage({
  name: "kernel", builds: ["@arcadekit/jolt..."],
  rules,
  suites: [
    "packages/arcadekit/test/node-kernel.test.ts", "packages/arcadekit/test/node-box.test.ts", "packages/arcadekit/test/node-rollback.test.ts", "packages/arcadekit/test/node-outside.test.ts", "packages/arcadekit/test/nodes.test.ts", "packages/arcadekit/test/player-branches.test.ts", "packages/arcadekit/test/bots.test.ts", "packages/arcadekit/test/told.test.ts", "packages/arcadekit/test/level-world.test.ts", "packages/arcadekit/test/node-shows.test.ts", "packages/arcadekit/test/world-node.test.ts",
    "packages/arcadekit/test/session-checkpoint.test.ts", "packages/arcadekit/test/actions.test.ts", "packages/arcadekit/test/mode.test.ts", "packages/arcadekit/test/timeline.test.ts", "packages/arcadekit/test/abilities.test.ts", "packages/arcadekit/test/ai.test.ts", "packages/arcadekit/test/vector.test.ts", "packages/arcadekit/test/time-scale.test.ts", "packages/arcadekit/test/follow.test.ts", "packages/arcadekit/test/accelerate.test.ts", "packages/arcadekit/test/navigation.test.ts", "packages/arcadekit/test/avoidance.test.ts", "packages/arcadekit/test/quat.test.ts", "packages/arcadekit/test/noise.test.ts", "packages/jolt/test/time-scale2d.test.ts", "packages/jolt/test/slide2d.test.ts", "packages/jolt/test/hero.test.ts", "packages/jolt/test/polygon.test.ts", "packages/jolt/test/hull.test.ts", "packages/jolt/test/adapter.test.ts", "packages/jolt/test/long-match.test.ts", "packages/jolt/test/last-body.test.ts", "packages/jolt/test/page-bodies.test.ts", "packages/jolt/test/rollback.test.ts", "packages/jolt/test/slide.test.ts", "packages/jolt/test/time-scale.test.ts", "packages/jolt/test/mesh.test.ts", "packages/jolt/test/geometry.test.ts", "packages/arcadekit/test/physics-shape.test.ts", "packages/arcadekit/test/geometry.test.ts", "packages/arcadekit/test/parts.test.ts", "packages/arcadekit/test/loading.test.ts", "packages/devtools/test/inspect.test.ts"
  ]
})
