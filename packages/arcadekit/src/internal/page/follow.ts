/**
 * Nodes of a page that follow nodes of a game: each of them comes when its game node does and goes with it.
 *
 * The game may go back and run ticks again, and nobody here sees that happen. Once per beat, after every session has
 * moved on, the nodes are compared with the newest commit. A game node is the same one when it has the same class, the
 * same birth and the same props, so what follows it survives a rollback with all it holds.
 */
import * as Effect from "effect/Effect"
import { NodeFailed } from "../errors.js"
import type { Heard } from "../node/cell.js"
import { isOwnerOnly } from "../node/fields.js"
import { placeOf } from "../node/look.js"
import {
  bornOf, Channel, type Echo, type Live, type Owner, pathOf, type Run, type Saved, type Space, type View
} from "../node/tree.js"
import type { Fields } from "../../Node.js"
import type { Follow, Host } from "./host.js"
import type { Driven, Matches, Playing } from "./match.js"
import { pagedOf } from "./paged.js"
import { posesOf } from "./poses.js"
import { find } from "./views.js"

/** What makes a node of a commit the one it is: the nearest node that joined a group, and the ones that holds. */
interface Origin {
  readonly saved: Saved
  readonly above: Origin | undefined
}

const same = (a: Origin | undefined, b: Origin | undefined): boolean => {
  if (a === b) return true
  if (!a || !b) return false
  const one = a.saved, two = b.saved
  return (one === two || one.type === two.type && one.owner?.id === two.owner?.id && one.born!.tick === two.born!.tick && one.born!.random === two.born!.random
    && (one.props === two.props || JSON.stringify(one.props) === JSON.stringify(two.props))) && same(a.above, b.above)
}
/**
 * Whether two commits have the same game node here. Its number is no part of that: when a correction adds a node before
 * this one, all later ones get another number. Within what was made together the numbers always have the same distance.
 */
const alike = (a: Pick<Found, "saved" | "origin">, b: Pick<Found, "saved" | "origin">) =>
  a.saved.type === b.saved.type && a.saved.id - a.origin.saved.id === b.saved.id - b.origin.saved.id && same(a.origin, b.origin)

interface Found {
  readonly saved: Saved
  readonly origin: Origin
  /** The player whose branch it is in. */
  readonly owner: Owner | undefined
}

function collect(saved: Saved, type: string, above: Origin | undefined, into: Found[], around?: Owner) {
  if (saved.freed) return
  const origin = saved.born ? { saved, above } : above!, owner = saved.owner ?? around
  if (saved.type === type) into.push({ saved, origin, owner })
  for (const child of saved.children) collect(child, type, origin, into, owner)
}

/** Thrown where a page asks for what every machine agrees on, and the game node is not there. `Node.confirmed` knows it. */
export const absent = new Error("The game node is not in the confirmed tick")
/** Whether that is why something failed, however deep in what was asked. */
export function isAbsent(cause: unknown): boolean {
  return cause === absent || cause instanceof NodeFailed && isAbsent(cause.cause)
}

/** One game node, as the page node that follows it knows it. */
export class Followed {
  /** The last commit that had it, once it is gone. */
  end: View<unknown> | undefined
  /** Stops what it plays at its end. */
  stop: (() => void) | undefined
  live: Live | undefined
  readonly ears: Ear[] = []
  /** The newest commit that every machine agrees on and that had it, as far as anybody asked. */
  private known: View<unknown> | undefined
  private rest: { readonly at: View<unknown>; readonly space: Space<any>; readonly pose: unknown } | undefined
  /** The last commit that was asked whether it has the node, and the answer. */
  private sure: { readonly at: View<unknown>; readonly there: boolean } | undefined
  /** Whether it is in the branch of the player whose eyes the page sees it with. */
  mine = false
  constructor(
    readonly match: Driven<any, any>, readonly heard: Ears, readonly above: Followed | undefined,
    public saved: Saved, public origin: Origin, readonly owner: Owner | undefined,
    /** Its number in the commit before it got the one it has. Without one it was not there. */
    public was: { readonly at: View<unknown> | undefined; readonly id: number | undefined }
  ) {}
  /** The commit it is read from. What is held by a node that is gone stays with that one. */
  at(): View<unknown> | undefined {
    return this.last() ?? this.match.shown()?.now.game
  }
  last(): View<unknown> | undefined {
    return this.match.past ? undefined : this.end ?? this.above?.last()
  }
  /** Whether it is drawn. In the earlier commit of a development tool it may not be there yet. */
  drawn(): boolean {
    const { past } = this.match
    return !past || this.isIn(past.game)
  }
  /** Whether a commit has this node. In another history the same number can belong to another one. */
  private isIn(at: View<unknown>): boolean {
    if (this.sure?.at !== at) {
      const { saved, origin } = this, live = find(at, saved.id)?.live, born = live && bornOf(live), own = origin.saved.born!
      this.sure = { at, there: live?.kind.key === saved.type && born!.tick === own.tick && born!.random === own.random }
    }
    return this.sure.there
  }
  /** What was shown at the last tick, and the number it had then. */
  private earlier(): { readonly at: View<unknown>; readonly id: number } | undefined {
    const at = this.match.shown()?.before?.now.game, id = this.was.at === at ? this.was.id : this.saved.id
    return at && id !== undefined ? { at, id } : undefined
  }
  /** Ask it something, as of what is shown or as of the last tick. One that was not there then is asked how it is now. */
  find(earlier: boolean) {
    const then = earlier && !this.last() ? this.earlier() : undefined, was = then && find(then.at, then.id)
    if (was && was.live.kind.key === this.saved.type) return { ...was, view: then!.at }
    const view = this.at(), now = find(view, this.saved.id)
    return now && { ...now, view: view! }
  }
  /** The confirmed commit, when this node is in it. */
  agreed(): View<unknown> {
    const at = this.match.asked("confirmed")?.game
    if (at && this.isIn(at)) return this.known = at
    const last = this.match.node.tree.agreed !== "last" ? undefined
      : this.known && this.isIn(this.known) ? this.known : this.last()
    if (!last) throw absent
    return last
  }
  /** Remember how it was agreed on, with what holds it, for when it is gone. */
  look() {
    if (this.isThere()) this.known = this.match.shown()!.confirmed.game
    this.above?.look()
  }
  /** Whether every machine has agreed on it at some time. */
  wasThere(): boolean {
    return this.known !== undefined || this.isThere()
  }
  /** Whether the tick that every machine agrees on has it. */
  isThere(): boolean {
    const at = this.match.shown()?.confirmed.game
    return at !== undefined && this.isIn(at)
  }
  /** Whether it is gone from what is shown because of a guess, and somebody would follow it again if that is wrong. */
  mayReturn(): boolean {
    return this.isThere() && this.isAway()
  }
  /** Whether it is gone from what is shown, and may have said something that every machine has yet to agree on. */
  maySpeak(): boolean {
    const at = this.match.shown()?.confirmed
    return at !== undefined && (this.isThere() || at.tick < this.origin.saved.born!.tick) && this.isAway()
  }
  /** Whether it is gone from what is shown, on a page that still follows the ones of its class. */
  isAway(): boolean {
    const { match } = this, now = match.shown()?.now.game
    // What was held by a node that is gone comes back with that one.
    let top: Followed = this
    while (top.above?.last()) top = top.above
    return !match.node.freed && top.live?.parent?.freed === false && now !== undefined && !this.isIn(now)
  }
  /** Whether both follow the same game node, although a correction made the page follow it once more. */
  isAlso(other: Followed): boolean {
    return this.match === other.match && alike(this, other)
  }
  /** Where another node of its game is between the last tick and this one, or nothing when it is not there. */
  other<P>(space: Space<P>, alpha: number, id: number): P | undefined {
    const { tree } = this.match.node
    tree.suspect()
    const last = tree.agreed ? this.agreed() : this.last(), shown = this.match.shown()
    const game = last ?? shown?.now.game, here = game && posesOf(game, space).get(id)
    if (!here || last) return here?.pose
    // After a correction the same number can name another node.
    const past = shown!.before?.now.game, then = past && posesOf(past, space).get(id)
    return then?.type === here.type ? space.lerp(then.pose, here.pose, alpha) : here.pose
  }
  /** Whether it is somewhere, or what carries it is. */
  placed(space: Space<any>): boolean {
    const game = this.last() ?? this.match.shown()?.now.game
    return game !== undefined && posesOf(game, space).get(this.saved.id)?.placed === true
  }
  /** Where it is between the last tick and this one. */
  pose<P>(space: Space<P>, alpha: number): P {
    const { id, type } = this.saved
    if (this.match.node.tree.agreed) return posesOf(this.agreed(), space).get(id)?.pose ?? space.identity
    this.match.node.tree.suspect()
    const last = this.last()
    if (last) {
      if (this.rest?.at !== last || this.rest.space !== space) this.rest = { at: last, space, pose: posesOf(last, space).get(id)?.pose ?? space.identity }
      return this.rest.pose as P
    }
    const game = this.match.shown()?.now.game, past = this.earlier()
    const here = game && posesOf(game, space).get(id), then = past && posesOf(past.at, space).get(past.id)
    if (!here) return space.identity
    return then?.type === type ? space.lerp(then.pose, here.pose, alpha) : here.pose
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// What a page sees of a game node
// ---------------------------------------------------------------------------------------------------------------------

const seen = new WeakMap<object, Followed>()

/** The game node that a node of a page follows itself. */
export const followedOf = ({ props }: Live) => typeof props === "object" && props !== null ? seen.get(props) : undefined

/** The game node that a node of a page follows, or that the nearest one above it does. */
export function followedBy(node: Live | undefined): Followed | undefined {
  for (let at = node; at; at = at.parent) {
    const found = followedOf(at)
    if (found) return found
  }
  return undefined
}

const isPlain = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null
  && (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null)

/**
 * What a game node offers, without anything that could change it. An Effect asks the commit that is shown, and a commit
 * never changes, so it is asked once per commit however often it is read.
 */
function observe(followed: Followed, shape: unknown, select: (shape: never) => unknown): object {
  if (typeof shape !== "object" || shape === null) return {}
  const made: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(shape)) {
    const pick = (whole: never) => (select(whole) as Record<string, unknown>)[key]
    if (Effect.isEffect(value)) made[key] = asked(followed, pick)
    else if (typeof value === "function") continue
    else if (isPlain(value) && "~arcadekit/Node/Signal" in value) {
      // Most views listen to none of the signals, so an ear is made for one that does, and not for a tool that lists the props.
      const { of } = value["~arcadekit/Node/Signal"] as Channel
      Object.defineProperty(made, key, { get: () => followed.heard.listen(followed, key, of) })
    } else made[key] = isPlain(value) ? observe(followed, value, pick) : value
  }
  return made
}

/** What the contract of a node offers. What is for its owner alone is there only for that player. */
function told(followed: Followed, fields: Fields): object {
  return Object.fromEntries(Object.entries(fields).map(([name, field]) => {
    const value = asked(followed, shape => shape[name])
    return [name, isOwnerOnly(field) ? Effect.suspend(() => followed.mine ? Effect.asSome(value) : Effect.succeedNone) : value]
  }))
}

function asked(followed: Followed, pick: (shape: never) => unknown) {
  let known: { readonly at: View<unknown>; readonly value: unknown } | undefined
  let sure: typeof known
  return Effect.sync(() => {
    const { earlier, agreed } = followed.match.node.tree
    if (agreed) {
      const at = followed.agreed()
      if (sure?.at !== at) {
        const { tree, live } = find(at, followed.saved.id)!
        sure = { at, value: tree.read(live, pick as never) }
      }
      return sure!.value
    }
    followed.match.node.tree.suspect()
    if (!earlier && known && known.at === followed.at()) return known.value
    const found = followed.find(earlier)
    if (!found) throw new TypeError(`${followed.saved.type} is not in the game`)
    const value = found.tree.read(found.live, pick as never)
    if (!earlier) known = { at: found.view, value }
    return value
  })
}

// ---------------------------------------------------------------------------------------------------------------------
// Signals
// ---------------------------------------------------------------------------------------------------------------------

/** A signal of a game node on a page. */
export interface Shown<out A> extends Heard<A> {
  /**
   * The same signal once no rollback can take it back. It comes later, and a page node that has ended by then does not
   * hear it. What a game says at the end of a node is for `Node.announce`.
   */
  readonly confirmed: Heard<A>
}

interface Ear {
  readonly followed: Followed
  readonly key: { by: number; readonly at: number; readonly born: Echo["born"] }
  readonly said: Channel
  readonly sure: Channel
  /** What it has heard that a rollback may still take back. */
  open: readonly Echo[]
}
/** The ears whose confirmed side a signal is. */
const sides = new WeakMap<Channel, Ear>()
/** The game node that a signal is of, when it is the confirmed one of a followed node. */
export const speakerOf = (sure: Channel): Followed | undefined => sides.get(sure)?.followed
const nameOf = ({ by, at }: { readonly by: number; readonly at: number }) => `${by}/${at}`
const from = ({ by, at, born }: Ear["key"], echo: Echo) =>
  by === echo.by && at === echo.at && born.tick === echo.born.tick && born.random === echo.born.random

/** Who listens to the signals of one match. */
export class Ears {
  private readonly byName = new Map<string, Set<Ear>>()
  /** Those that heard something a rollback may still take back. */
  private readonly waiting = new Set<Ear>()
  /** Those of nodes that are gone, whose last words are still to be confirmed. */
  private readonly late = new Set<Ear>()
  /** What was predicted a beat ago. Who starts to listen now has missed that. */
  private past: readonly Echo[] = []
  constructor(readonly match: Driven<any, any>) {}

  private place(ear: Ear) {
    const name = nameOf(ear.key), there = this.byName.get(name) ?? new Set()
    this.byName.set(name, there.add(ear))
  }
  private remove(ear: Ear) {
    const name = nameOf(ear.key), there = this.byName.get(name)
    there?.delete(ear)
    if (there?.size === 0) this.byName.delete(name)
  }

  listen(followed: Followed, name: string, of: Channel["of"]): Shown<never> {
    if (!of) throw new TypeError(`${name} of ${followed.saved.type} is not a signal that a node of the game declared`)
    const key = { by: of.node.id, at: of.at, born: bornOf(of.node) }
    let ear = followed.ears.find(it => it.key.by === key.by && it.key.at === key.at)
    if (!ear) {
      ear = { followed, key, said: new Channel(), sure: new Channel(), open: this.past.filter(echo => from(key, echo)) }
      followed.ears.push(ear)
      sides.set(ear.sure, ear)
      this.place(ear)
      if (ear.open.length > 0) this.waiting.add(ear)
    }
    return { "~arcadekit/Node/Signal": ear.said, confirmed: { "~arcadekit/Node/Signal": ear.sure } } as Shown<never>
  }

  forget(followed: Followed) {
    for (const ear of followed.ears.splice(0)) {
      this.waiting.delete(ear)
      // Somebody may have stayed for its last word.
      if (ear.sure.heard && followed.maySpeak()) this.late.add(ear)
      else this.remove(ear)
    }
  }
  /** What the page saw go is there again and has new ears, or everything it said is settled. */
  private settle(over: (followed: Followed) => boolean) {
    for (const ear of this.late) if (over(ear.followed)) {
      this.late.delete(ear)
      this.remove(ear)
    }
  }

  /** The game node has another number now, and so has each part of it. */
  move({ ears }: Followed, by: number) {
    for (const ear of ears) this.remove(ear)
    for (const ear of ears) {
      ear.key.by += by
      this.place(ear)
    }
  }

  /**
   * Tell what is new since the last beat. A tick that ran again says the same things again, and a correction may move one
   * of them to another tick. Neither is new. What a correction added is, even when its tick is a little in the past.
   */
  get beat(): Run {
    const { running } = this.match
    if (!running) return Effect.void
    const { sure, guessed } = running.echoes(), settled = running.confirmed.tick
    this.past = guessed
    this.settle(followed => !followed.isAway())
    if (sure.length + guessed.length + this.waiting.size + this.late.size === 0) return Effect.void
    const all = [...sure, ...guessed], heard = new Map<Ear, number[]>()
    all.forEach((echo, i) => {
      for (const ear of this.byName.get(nameOf(echo)) ?? []) {
        if (!from(ear.key, echo)) continue
        const those = heard.get(ear)
        if (those) those.push(i)
        else heard.set(ear, [i])
      }
    })
    for (const ear of this.waiting) if (!heard.has(ear)) heard.set(ear, [])
    const told: { readonly at: number; readonly tell: () => Run }[] = []
    for (const [ear, those] of heard) {
      const open = [...ear.open], take = (at: number) => at >= 0 && open.splice(at, 1).length > 0
      const other = those.filter(i => !take(open.findIndex(it => it.tick === all[i]!.tick)))
      for (const i of other) if (!take(open.length - 1)) told.push({ at: i, tell: () => this.match.node.tree.guessing(ear.said.tell(all[i]!.value)) })
      for (const i of those) if (i < sure.length) told.push({ at: i, tell: () => ear.sure.tell(all[i]!.value) })
      // What a correction took back can come back with the next one, so it is known until its tick is settled.
      ear.open = [...open.filter(it => it.tick > settled), ...those.filter(i => i >= sure.length).map(i => all[i]!)]
      if (ear.open.length > 0) this.waiting.add(ear)
      else this.waiting.delete(ear)
    }
    return Effect.andThen(
      Effect.forEach(told.sort((a, b) => a.at - b.at), ({ tell }) => tell(), { discard: true }),
      Effect.sync(() => this.settle(followed => {
        followed.look()
        return !followed.maySpeak()
      }))
    )
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Coming and going
// ---------------------------------------------------------------------------------------------------------------------

interface Group extends Follow {
  readonly match: Driven<any, any>
  readonly ears: Ears
  readonly above: Followed | undefined
  /** The commit it was last compared with, and the part of that commit it looks at. */
  view: View<unknown> | undefined
  part: Saved | undefined
  /** Who sat here then, for a group that is about them. */
  sat: readonly Playing[] | undefined
  /** Whether its contract has something for the owner alone, and the player who looked at it then. */
  readonly secret: boolean
  eyes: string | undefined
  readonly members: Map<number, Followed>
  /** The nodes that still play their end. */
  readonly leaving: Set<Followed>
  /** The nodes that go when this beat has told what happened. */
  gone: Followed[]
}

export class Followers {
  private readonly groups = new Set<Group>()
  private readonly ears = new Map<Driven<any, any>, Ears>()
  constructor(private readonly matches: Matches<any, any>, private readonly fork: Host["fork"]) {}

  readonly add = (follow: Follow): Run => Effect.suspend(() => {
    const { holder, from } = follow, above = from ? undefined : followedBy(holder)
    const match = from ? this.matches.byPath.get(placeOf(from)) : above?.match
    if (!match) {
      throw new TypeError(from ? `${pathOf(from)} is no session that this page holds`
        : `${pathOf(holder.parent!)} follows no node of a game. Say in which match to look, with \`in\``)
    }
    if (!match.has(follow.type)) throw new TypeError(`${match.name} does not list ${follow.type}, so no node of it can be followed`)
    const ears = this.ears.get(match) ?? new Ears(match)
    this.ears.set(match, ears)
    const group: Group = {
      ...follow, match, ears, above, view: undefined, part: undefined, sat: undefined, eyes: undefined,
      secret: follow.fields !== undefined && Object.values(follow.fields).some(isOwnerOnly), members: new Map(), leaving: new Set(), gone: []
    }
    this.groups.add(group)
    holder.undo.push(() => this.groups.delete(group))
    return this.compare(group)
  })

  /** What a page hears of its games between two ticks: who came, what happened, and then who is gone. */
  get beat(): Run {
    return Effect.gen({ self: this }, function*() {
      // A node that comes may bring a group of its own, and a set goes on over what joins it meanwhile.
      for (const group of this.groups) yield* this.compare(group)
      for (const [match, ears] of this.ears) {
        if (match.node.freed) this.ears.delete(match)
        else yield* ears.beat
      }
      for (const group of this.groups) for (const followed of group.gone.splice(0)) this.leave(group, followed)
    })
  }

  private compare(group: Group): Run {
    return Effect.suspend(() => {
      const { above, members, leaving, holder } = group
      // What is held by a node that is gone goes with it, and until then it stays as it was.
      if (holder.freed || above?.last()) return Effect.void
      const view = group.match.shown()?.now.game, last = group.view
      const part = above ? above.saved : group.mine ? view?.image.root : group.match.part(holder)
      group.view = view
      const sat = group.mine ? group.match.mine : undefined
      const eyes = group.secret ? group.match.eyes(holder) : undefined
      if (part === group.part && sat === group.sat && eyes === group.eyes) return Effect.void
      group.part = part
      group.sat = sat
      group.eyes = eyes
      let found: Found[] = []
      const fresh: Found[] = []
      if (part && above) for (const child of part.children) collect(child, group.type, above.origin, found, above.owner)
      // All of a game for one player is in the branch of that player, and nothing in the commit says so.
      else if (part) collect(part, group.type, undefined, found, view!.tree.solo ? view!.image.players[0] : undefined)
      const sitter = ({ owner }: Found) => sat?.find(({ player }) => player.id === owner?.id)
      if (sat) found = found.filter(one => sitter(one) !== undefined)
      // What belongs to somebody who sits here is in the branch of their seat.
      const isMine = (one: Found) => sat !== undefined || eyes !== undefined && one.owner?.id === eyes
      const there = new Set<Followed>(), next = new Map<number, Followed>()
      const keep = (known: Followed, one: Found) => {
        const by = one.saved.id - known.saved.id
        if (by !== 0) {
          known.was = { at: last, id: known.saved.id }
          known.heard.move(known, by)
        }
        known.mine = isMine(one)
        next.set(one.saved.id, known)
        known.saved = one.saved
        known.origin = one.origin
        there.add(known)
        if (known.end) {
          // The end it played was a guess that did not hold.
          known.end = undefined
          known.stop?.()
          known.stop = undefined
          leaving.delete(known)
        }
      }
      const moved: Found[] = []
      for (const one of found) {
        const own = members.get(one.saved.id)
        if (own && alike(own, one)) keep(own, one)
        else moved.push(one)
      }
      // Only a correction leaves both some that are new and some that are not where they were.
      const lost = moved.length === 0 ? [] : [...leaving, ...[...members.values()].filter(it => !there.has(it))]
      for (const one of moved) {
        const known = lost.find(it => !there.has(it) && alike(it, one))
        if (known) keep(known, one)
        else fresh.push(one)
      }
      const before = [...members.values()]
      members.clear()
      for (const [id, followed] of next) members.set(id, followed)
      for (const followed of before) {
        if (there.has(followed)) continue
        followed.end = last ?? view
        group.gone.push(followed)
      }
      if (moved.length === 0) return Effect.void
      return Effect.andThen(
        Effect.forEach(fresh, one => {
          const followed = new Followed(group.match, group.ears, above, one.saved, one.origin, one.owner, { at: last, id: undefined })
          followed.mine = isMine(one)
          return this.come(group, followed, sitter(one))
        }, { discard: true }),
        Effect.sync(() => {
          // One that is drawn later is in front, so what came late because of a correction takes the place it always had.
          const at = (node: Live) => followedOf(node)!.saved.id
          if (holder.children.some((node, i) => i > 0 && at(holder.children[i - 1]!) > at(node))) {
            holder.tree.arrange(holder, (a, b) => at(a) - at(b))
          }
        })
      )
    })
  }

  private come(group: Group, followed: Followed, sitter: Playing | undefined): Run {
    return Effect.suspend(() => {
      const { saved } = followed, found = find(followed.at(), saved.id)
      if (!found) return Effect.void
      const props = group.fields ? told(followed, group.fields) : observe(followed, found.live.shape!.of, shape => shape)
      seen.set(props, followed)
      group.members.set(saved.id, followed)
      return Effect.map(group.holder.join!(props, sitter && { ...sitter, match: group.match.node }), live => {
        followed.live = live
        live.undo.push(() => {
          group.leaving.delete(followed)
          group.ears.forget(followed)
        })
      })
    })
  }

  private leave(group: Group, followed: Followed) {
    const live = followed.live!, { tree } = live, { ending } = pagedOf(live)
    if (live.freed) return
    if (!ending) return tree.free(live)
    group.leaving.add(followed)
    followed.stop = this.fork(live, Effect.andThen(ending, Effect.sync(() => tree.now(Effect.sync(() => tree.free(live))))))
  }
}
