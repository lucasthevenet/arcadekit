/**
 * The rules of the entity engine.
 *
 * Each rule is edited in the package source and checked through the tests of entities, their rules and their timers.
 *
 * node --experimental-strip-types scripts/sabotage-ecs.ts [--only <text>] [--from <text>] [--check]
 */
import { sabotage, type Sabotage } from "./sabotage.ts"

const run = "ecs/internal/run.ts", order = "ecs/internal/order.ts", actor = "ecs/internal/actor.ts"
const storage = "ecs/internal/storage.ts", rule = "ecs/internal/rule.ts"

const rules: readonly Sabotage[] = [
  // Timers
  { rule: "timers count at the end of a tick", breaks: "a timer that is set to n in some tick ends n ticks later", file: run,
    edits: [["      count(at)\n      handlers()", "      handlers()"], ["      step()\n      settle(at, frame)\n", "      step()\n      settle(at, frame)\n      count(at)\n"]] },
  { rule: "a timer that ended is told before the scene goes", breaks: "a timer that is set to n in some tick ends n ticks later", file: run,
    edits: [["      count(at)\n      handlers()\n      settle(at, frame)\n      ring(at)\n", "      count(at)\n      ring(at)\n      handlers()\n      settle(at, frame)\n"]] },
  { rule: "a timer that the scene set again is told all the same", breaks: "a timer that is set to n in some tick ends n ticks later", file: storage,
    edits: [["data.due?.get(name)?.delete(id.index)", "data.due?.get(name)"]] },
  { rule: "a timer that a handler took back is told all the same", breaks: "two timers of one rule that end together", file: "ecs/internal/lens.ts",
    edits: [["due?.delete(index)", "due?.delete(-1)"]] },
  { rule: "timers run while their rule sleeps", breaks: "a timer stands still while its rule sleeps", file: run,
    edits: [["const runs = ranges(draft.store, query)", "const runs = ranges(draft.store, { ...query, without: [] })"]] },
  { rule: "a timer is lost when its rule falls asleep in its last tick", breaks: "a rule that falls asleep in the tick its timer ends", file: run,
    edits: [["          else if (!at.draft.gone.has(index)) (at.draft.write(holder).columns[name] as Column)[index] = 1\n", ""]] },
  { rule: "a timer takes a fraction", breaks: "a timer that is set to what is no number of ticks", file: storage,
    edits: [["kind === \"timer\" && !Number.isInteger(value)", "kind === \"timer\" && value < 0"],
      ["if (!Number.isInteger(value) || value < lower", "if (value < lower"]] },
  { rule: "a component can have a timer", breaks: "a timer counts whole ticks, in the state of a rule", file: "ecs/Component.ts",
    edits: [["if (kind === \"timer\") {", "if (kind === \"value\" && field === \"timer\") {"]] },

  // Rules that sleep
  { rule: "nothing sleeps", breaks: "a rule that sleeps still suspends what it lists", file: "ecs/internal/catalog.ts",
    edits: [["other.spec.suspends.some(one => one === holder)", "other.spec.suspends.some(one => one === holder && one === other.holder)"]] },
  { rule: "a rule that sleeps hears messages", breaks: "a shield keeps hits from one of them", file: actor,
    edits: [["at.draft.gone.has(index) || !finds(at.draft.store, query, index)", "at.draft.gone.has(index)"]] },
  { rule: "two rules that never run together need an order", breaks: "the own rule of a kind can be suspended", file: order,
    edits: [["return (x: Mode, y: Mode) => apart\n", "return (x: Mode, y: Mode) => apart && rules.length === 1\n"]] },

  // The order of a tick
  { rule: "readers run before writers", breaks: "rules run by phase", file: order,
    edits: [["if (read) return { rank: 1, edge: { from, to, why", "if (read) return { rank: 1, edge: { from: to, to: from, why"]] },
  { rule: "a change runs before the write", breaks: "a query that changes a component runs after", file: order,
    edits: [["if (changed) return { rank: 2, edge: { from, to, why", "if (changed) return { rank: 2, edge: { from: to, to: from, why"]] },
  { rule: "two writers run in the order they were declared", breaks: "two own rules that write the same need an order", file: order,
    edits: [["    if (disputed) {", "    if (disputed && phase !== a.spec.phase) {"]] },
  { rule: "the own rule of an entity does not run last", breaks: "a rule that sleeps still suspends what it lists", file: order,
    edits: [["return [{ from, to, why: `the own rule", "return [{ from: to, to: from, why: `the own rule"]] },
  { rule: "contacts are told at the end of the tick", breaks: "and hears what it touches", file: run,
    edits: [["if (phase === \"physics\") contacts(at, frame)", "if (phase === \"physics\" && frame.tick < 0) contacts(at, frame)"]] },

  // Messages
  { rule: "one entity dies twice", breaks: "and two hits in one tick wreck it once", file: actor,
    edits: [["if (!query || at.draft.gone.has(index) || ", "if (!query || "]] },
  { rule: "the scene hears the last message of a rule first", breaks: "the scene hears what a rule tells it in order", file: actor,
    edits: [["draft().mail.push({ kind: \"Scene\", message: freeze(message) })", "draft().mail.unshift({ kind: \"Scene\", message: freeze(message) })"]] },
  { rule: "a rule sends what it does not list", breaks: "a message that nobody accepts is refused", file: actor,
    edits: [["if (!spec.sends.some(({ tag }) => tag === message._tag))", "if (!message._tag)"]] },
  { rule: "the scene sends what nobody accepts", breaks: "a message that nobody accepts is refused", file: "ecs/internal/build.ts",
    edits: [["if (!hears(message._tag)) {", "if (!hears(message._tag) && !message._tag) {"]] },
  { rule: "a contact of one solver is told as one of the other", breaks: "a scene can have a flat world and a solid one", file: "internal/kernel/program.ts",
    edits: [["scene.codecs?.messages?.[type.tag] === type", "scene.codecs?.messages?.[type.tag] !== undefined"]] },
  { rule: "a touch of one solver is told as one of the other", breaks: "a scene can have a flat world and a solid one", file: run,
    edits: [["if (from !== undefined && type !== from) continue", "if (from !== undefined && type.tag !== from.tag) continue"]] },
  { rule: "entities answer each other forever", breaks: "a tree of rules that answer each other forever", file: run,
    edits: [["if (round === MaxRounds) throw new Error(`TickFailed: entities still answer", "if (round === 2) return\n      if (round === MaxRounds) throw new Error(`TickFailed: entities still answer"]] },

  // What an entity is made of
  { rule: "two parts share a name", breaks: "a name is taken in one definition", file: rule,
    edits: [["    if (other !== undefined) throw new TypeError(`${owner}: ${part.name} and", "    if (other === owner) throw new TypeError(`${owner}: ${part.name} and"]] },
  { rule: "a value of the definition wins over the spawn", breaks: "a part is called with values to start from", file: storage,
    edits: [["Object.hasOwn(said, name) ? said[name] : Object.hasOwn(chosen, name) ? chosen[name] : field.initial",
      "Object.hasOwn(chosen, name) ? chosen[name] : Object.hasOwn(said, name) ? said[name] : field.initial"]] },
  { rule: "what a rule sees of a part has no fields for a spawn", breaks: "what a rule sees of a part can be given", file: storage,
    edits: [["for (const name in given) found", "for (const name of Object.keys(given)) found"]] },
  { rule: "a rule finds what was removed", breaks: "later rules see writes at once, a despawn at once", file: storage,
    edits: [["    if (alive(this.store, id)) this.gone.add(id.index)\n", ""]] },
  { rule: "an id is good for the next entity of its slot", breaks: "a checkpoint preserves slot reuse order", file: storage,
    edits: [["roster.generations[index] = generation + 1", "roster.generations[index] = generation"]] },
  { rule: "a definition as a query gives state that can be set", breaks: "a definition is a query", file: "ecs/internal/rows.ts",
    edits: [["part(prototype, component, place, false)]", "part(prototype, component, place, true)]"]] }
]

const suites = [
  "test/entities.test.ts", "test/ecs-parts.test.ts", "test/ecs-timers.test.ts", "test/ecs-systems.test.ts", "test/ecs-queries.test.ts",
  "test/ecs-relations.test.ts", "test/ecs-replay.test.ts", "test/ecs.test.ts", "test/scene-world.test.ts",
  "test/scene-world-rollback.test.ts", "test/scene-rollback-fuzz.test.ts"
]

sabotage({ name: "ecs", rules, suites })
