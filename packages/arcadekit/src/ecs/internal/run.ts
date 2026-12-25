/**
 * One tick of a world.
 *
 * The scene goes first. Then the timers and the input of the entities, and after them the steps, phase by phase. What a
 * rule sends is delivered once that rule is through, so no handler runs in the middle of another. Entities and parts
 * come and go at the end of a phase, and only then do their rules begin.
 */
import type * as Message from "../../Message.js"
import { MaxRounds } from "../../internal/kernel/records.js"
import { type ContactSource, type Frame, PhysicsContacts, type Press } from "../../internal/world.js"
import type * as Component from "../Component.js"
import { type Actor, actor, type Now, type Turn } from "./actor.js"
import { type Catalog, Owner, type Running } from "./catalog.js"
import { ordered } from "./order.js"
import { phases, type Ruled } from "./spec.js"
import { alive, type Draft, table } from "./storage.js"

interface Player {
  readonly rule: Running
  readonly actor: Actor
}

const nobody: Pick<Frame, "accepts" | "tell"> = {
  accepts: () => false,
  tell: ({ _tag }) => {
    throw new TypeError(`${_tag} was told before the scene is there to hear it`)
  }
}

function grouped<A>(entries: readonly (readonly [string, A])[]): ReadonlyMap<string, readonly A[]> {
  const groups = new Map<string, A[]>()
  for (const [key, value] of entries) groups.set(key, [...groups.get(key) ?? [], value])
  return groups
}

export function runner(catalog: Catalog, systems: readonly Ruled[]) {
  const { rules, kinds } = catalog
  const plan = ordered(rules, kinds)
  const players = new Map(rules.map(rule => [rule, { rule, actor: actor(rule) } satisfies Player]))
  const steps = phases.map(phase => ({
    phase, rules: plan.filter(rule => rule.spec.phase === phase).map(rule => players.get(rule)!)
  }))
  const all = [...players.values()]

  /** Who begins with a component, who hears a message, and who hears an action. */
  const beginning = new Map(all.flatMap(one => one.rule.holder && one.rule.spec.init ? [[one.rule.holder, one] as const] : []))
  const hearing = grouped(all.flatMap(one => one.rule.spec.accepts.map(({ tag }) => [tag, one] as const)))
  const pressing = grouped(all.flatMap(one => Object.entries(one.rule.spec.input).flatMap(([name, { id }]) =>
    one.rule.spec.on[name] ? [[id, { name, one }] as const] : [])))
  const solvers = systems.flatMap(system => {
    const source = (system as { readonly [PhysicsContacts]?: ContactSource })[PhysicsContacts]
    return source ? [source] : []
  })

  /** Hand a message to every rule of one entity that accepts it. */
  function tell(at: Turn, index: number, message: { readonly _tag: string }) {
    for (const one of hearing.get(message._tag) ?? []) {
      if (table(at.draft.store, one.rule.holder!).present[index]) one.actor.handle(at, index, message._tag, message)
    }
  }

  const having = ({ store }: Draft, component: Component.Any) => {
    const { present } = table(store, component)
    return store.roster.ids.flatMap((id, index) => id && present[index] ? [index] : [])
  }

  /** Deliver what was said, and what is said in answer. */
  function deliver(at: Turn, scene: Pick<Frame, "tell">) {
    const { draft } = at
    for (let round = 0; draft.mail.length > 0; round++) {
      if (round === MaxRounds) throw new Error(`TickFailed: entities still answer each other after ${MaxRounds} rounds`)
      const mail = draft.mail
      draft.mail = []
      for (const letter of mail) {
        if (letter.kind === "Scene") {
          scene.tell(letter.message)
          continue
        }
        const { to, message } = letter
        if ("generation" in to) {
          // One that is spawned in this phase is not there yet, and one that is gone never will be.
          if (alive(draft.store, to)) tell(at, to.index, message)
          else if (draft.expects(to)) draft.mail.push(letter)
        } else for (const index of having(draft, to)) tell(at, index, message)
      }
      // What is left waits for an entity that enters when the phase ends.
      if (draft.mail.every(letter => mail.includes(letter))) return
    }
  }

  /** Let entities and parts in and out until nothing moves. */
  function settle(at: Turn, scene: Pick<Frame, "tell">) {
    deliver(at, scene)
    for (let round = 0; at.draft.changed; round++) {
      if (round === MaxRounds) throw new Error(`TickFailed: entities still make each other after ${MaxRounds} rounds`)
      for (const { index, component } of at.draft.flush()) beginning.get(component)?.actor.begin(at, index)
      deliver(at, scene)
    }
  }

  /** Timers that are due, rule by rule and entity by entity. One that belongs to a sleeping rule waits. */
  function timers(at: Turn) {
    for (const { rule, actor } of all) {
      if (!rule.holder || rule.spec.accepts.length === 0) continue
      const due = [...table(at.draft.store, rule.holder).timers.keys()].sort((a, b) => a - b)
      for (const index of due) {
        const now = () => table(at.draft.store, rule.holder!).timers.get(index) ?? []
        for (const { key } of now()) {
          const timer = now().find(one => one.key === key && one.due <= at.now.tick)
          if (!timer || !actor.awake(at, index)) continue // An earlier handler of this tick replaced it, or it sleeps.
          at.draft.timers(rule.holder, index, list => list.filter(one => one !== timer))
          actor.handle(at, index, timer.message._tag, timer.message)
        }
      }
    }
  }

  function press(at: Turn, { player, action, first, data }: Press) {
    for (const { name, one } of pressing.get(action) ?? []) {
      const { values } = table(at.draft.store, Owner)
      for (const index of having(at.draft, one.rule.holder!)) {
        const owner = values.get(index)
        if (owner === player || (owner === "anyone" && (first || data !== undefined))) one.actor.handle(at, index, name, data)
      }
    }
  }

  function contacts(at: Turn, scene: Pick<Frame, "tell" | "accepts">) {
    for (const { contact, resource, read } of solvers) {
      const met = read(at.draft.store.resources.get(resource))
      for (const { touches } of met) {
        for (const { to, message } of touches) if (at.draft.here(to)) tell(at, to.index, message)
      }
      if (scene.accepts(contact.tag)) for (const meeting of met) scene.tell(meeting.contact)
    }
  }

  return {
    plan,
    produces: (type: Message.Any) => solvers.some(({ contact, touch }) => contact === type || touch === type),
    /** Let in what `init` of a scene spawned. */
    populate: (draft: Draft, now: Now) => settle({ draft, now }, nobody),
    settle: (draft: Draft, frame: Frame) => settle({ draft, now: frame }, frame),
    execute(draft: Draft, frame: Frame, handlers: () => void, step: () => void) {
      const at: Turn = { draft, now: frame }
      handlers()
      settle(at, frame)
      timers(at)
      settle(at, frame)
      for (const one of frame.presses) press(at, one)
      settle(at, frame)
      for (const { phase, rules } of steps) {
        for (const { rule, actor } of rules) {
          if (frame.tick % rule.spec.every) continue
          const start = frame.timer?.now()
          actor.run(at)
          deliver(at, frame)
          if (frame.timer) frame.timer.system(rule.name, phase, start!, frame.timer.now())
        }
        if (phase === "physics") contacts(at, frame)
        settle(at, frame)
      }
      step()
      settle(at, frame)
    }
  }
}
export type Runner = ReturnType<typeof runner>
