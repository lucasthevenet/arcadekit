/**
 * One tick of a world.
 *
 * Every timer that runs loses a tick. Then the scene goes first. After it the timers that ended and the input of the
 * entities are told, and then the steps run, phase by phase. So a timer that is set to n on some tick ends n ticks later,
 * wherever in the tick it was set. What a rule sends is delivered once that rule is through, so no handler runs in the
 * middle of another. Entities and parts come and go at the end of a phase, and only then do their rules begin.
 */
import type * as Message from "../../Message.js"
import { MaxRounds } from "../../internal/kernel/records.js"
import { type ContactSource, type Frame, PhysicsContacts, type Press } from "../../internal/world.js"
import type * as Component from "../Component.js"
import type { Column } from "../Field.js"
import { type Actor, actor, type Now, type Turn } from "./actor.js"
import type { Catalog, Running } from "./catalog.js"
import { ordered } from "./order.js"
import { Owner } from "./owner.js"
import { ranges } from "./rows.js"
import { phases, type Ruled, timersOf } from "./spec.js"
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
  const hearing = grouped(all.flatMap(one => one.rule.spec.accepts.map(type => [type.tag, { type, one }] as const)))
  const pressing = grouped(all.flatMap(one => Object.entries(one.rule.spec.input).flatMap(([name, { id }]) =>
    one.rule.spec.on[name] ? [[id, { name, one }] as const] : [])))
  const solvers = systems.flatMap(system => {
    const source = (system as { readonly [PhysicsContacts]?: ContactSource })[PhysicsContacts]
    return source ? [source] : []
  })
  const clocks = all.flatMap(({ rule: { holder, query, spec }, actor }) => {
    const timers = holder ? timersOf(holder) : []
    return timers.length > 0 ? [{ actor, holder: holder!, query: query!, timers, told: timers.filter(timer => spec.on[timer]) }] : []
  })

  /** Hand a message to every rule of one entity that accepts it. The touches of two solvers have one tag and two types. */
  function tell(at: Turn, index: number, message: { readonly _tag: string }, from?: Message.Any) {
    for (const { type, one } of hearing.get(message._tag) ?? []) {
      if (from !== undefined && type !== from) continue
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

  /** Take a tick off every timer that runs. The timers of a rule that sleeps stand still. */
  function count({ draft }: Turn) {
    for (const { holder, query, timers, told } of clocks) {
      const runs = ranges(draft.store, query)
      const due = new Map<string, Set<number>>()
      for (const name of timers) {
        let column = table(draft.store, holder).columns[name] as Column, owned = false
        const ended = new Set<number>()
        for (const { start, end } of runs) {
          for (let index = start; index < end; index++) {
            if (column[index] === 0) continue
            if (!owned) {
              column = draft.write(holder).columns[name] as Column
              owned = true
            }
            if (--column[index]! === 0) ended.add(index)
          }
        }
        if (ended.size > 0 && told.includes(name)) due.set(name, ended)
      }
      if (due.size > 0) draft.write(holder).due = due
    }
  }

  /** Tell the timers that ended, rule by rule and entity by entity, unless an earlier handler of this tick set them again. */
  function ring(at: Turn) {
    for (const { actor, holder, told } of clocks) {
      const { due } = table(at.draft.store, holder)
      if (!due) continue
      const indices = new Set([...due.values()].flatMap(ended => [...ended]))
      for (const index of [...indices].sort((a, b) => a - b)) {
        for (const name of told) {
          if (!due.get(name)?.delete(index)) continue
          if (actor.awake(at, index)) actor.handle(at, index, name)
          // It fell asleep in this tick, so its last tick is still to come.
          else if (!at.draft.gone.has(index)) (at.draft.write(holder).columns[name] as Column)[index] = 1
        }
      }
      at.draft.write(holder).due = undefined
    }
  }

  /** Tell what belongs to a player when they press. What a handler gives them does not hear the press that got it. */
  function press(at: Turn, { player, action, first, data }: Press) {
    const heard = (pressing.get(action) ?? []).flatMap(({ name, one }) => {
      const { values } = table(at.draft.store, Owner)
      return having(at.draft, one.rule.holder!).flatMap(index => {
        const owner = values.get(index)
        return owner === player || (owner === "anyone" && (first || data !== undefined)) ? [{ name, one, index }] : []
      })
    })
    for (const { name, one, index } of heard) one.actor.handle(at, index, name, data)
  }

  function contacts(at: Turn, scene: Pick<Frame, "tell" | "accepts">) {
    for (const { contact, touch, resource, read } of solvers) {
      const met = read(at.draft.store.resources.get(resource))
      for (const { touches } of met) {
        for (const { to, message } of touches) if (at.draft.here(to)) tell(at, to.index, message, touch)
      }
      if (scene.accepts(contact)) for (const meeting of met) scene.tell(meeting.contact)
    }
  }

  return {
    plan,
    /** Whether a rule of this world hears a message. */
    hears: (tag: string) => hearing.has(tag),
    produces: (type: Message.Any) => solvers.some(({ contact, touch }) => contact === type || touch === type),
    /** Let in what `init` of a scene spawned. */
    populate: (draft: Draft, now: Now) => settle({ draft, now }, nobody),
    settle: (draft: Draft, frame: Frame) => settle({ draft, now: frame }, frame),
    execute(draft: Draft, frame: Frame, handlers: () => void, step: () => void) {
      const at: Turn = { draft, now: frame }
      count(at)
      handlers()
      settle(at, frame)
      ring(at)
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
