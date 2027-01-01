/** Two matches side by side, as one player knows them. */
import * as Context from "effect/Context"
import { compiledOf, type Game, type Shape } from "../internal/kernel/game.js"
import type { Fact } from "../internal/kernel/records.js"
import { unseen } from "../internal/node/known.js"
import { cellsOf } from "../internal/node/look.js"
import { nodeIn, Part } from "../internal/node/part.js"
import { type Live, Me, type View } from "../internal/node/tree.js"
import type { Id } from "../Player.js"
import type { Story } from "./Story.js"

/** Something that a player can tell two matches apart by. */
export interface Leak {
  readonly tick: number
  /** What it is, such as `health of a Tank of player 3`. */
  readonly what: string
  /** What it was in each of the two matches. Undefined where the player does not know it. */
  readonly one: unknown
  readonly other: unknown
}

/** One of the two matches. */
interface Side {
  readonly story: Story
  /** Take what the player knows now. */
  readonly look: () => Look
}
interface Look {
  readonly root: Live
  /** Where each node is among those that the player knows. A page can see that, and no id. */
  readonly places: ReadonlyMap<number, string>
  /** What the player heard in this tick, in order. */
  readonly heard: readonly Heard[]
  /** How others steer, by their id, in a game that shares it. */
  readonly steers: ReadonlyMap<string, readonly number[]>
}
interface Heard {
  readonly what: string
  /** Where the node is that said it, or where it was. */
  readonly from: string | undefined
  readonly value: unknown
}

const ownerOf = (node: Live) => Context.getOrUndefined(node.services as Context.Context<Me>, Me)?.id
const called = (node: Live) => {
  const owner = ownerOf(node)
  return owner === undefined ? `a ${node.kind.key}` : `a ${node.kind.key} of player ${owner}`
}

const placesIn = (view: View<unknown>) => {
  const places = new Map<number, string>()
  const visit = (node: Live, place: string) => {
    places.set(node.id, place)
    node.children.forEach((child, i) => visit(child, `${place}/${i}`))
  }
  visit(view.tree.lease(view).root, "")
  return places
}
/** What a part of a game looks like, for {@link difference}. */
export const look = (view: View<unknown>, heard: readonly Heard[] = [], steers: Look["steers"] = new Map()): Look =>
  ({ root: view.tree.lease(view).root, places: placesIn(view), heard, steers })

function side(story: Story, blind: Id): Side {
  const part = new Part(() => [blind])
  let before = story.state.game as View<unknown>, was = placesIn(part.of(before)), emitted = 0
  return {
    story,
    look() {
      const now = story.state.game as View<unknown>, known = part.of(now), places = placesIn(known)
      const facts = story.emitted.slice(emitted).flatMap(({ tag, message, from }: Fact): readonly Heard[] => {
        const said = part.hear(before, now, from!, message)
        return said ? [{ what: `the message ${tag}`, from: undefined, value: said.of }] : []
      })
      const signals = now.echoes.flatMap(echo => part.heard(before, now, echo)).map(({ by, at, value }) =>
        ({ what: `signal ${at}`, from: places.get(by) ?? was.get(by), value }))
      before = now
      was = places
      emitted = story.emitted.length
      return { root: known.tree.lease(known).root, places, heard: [...facts, ...signals], steers: part.steers(now, story.state.held) }
    }
  }
}

/** The first difference between what the player knows of one match and of the other. */
export function difference(one: Look, other: Look): Omit<Leak, "tick"> | undefined {
  const equal = (a: unknown, b: unknown): boolean => {
    if (Object.is(a, b) || a === b) return true
    if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false
    const mine = nodeIn(a), yours = nodeIn(b)
    if (mine !== undefined && yours !== undefined && "node" in a === "node" in b) return one.places.get(mine) === other.places.get(yours)
    const names = Object.keys(a)
    return Array.isArray(a) === Array.isArray(b) && names.length === Object.keys(b).length &&
      names.every(name => Object.hasOwn(b, name) && equal(a[name as never], b[name as never]))
  }
  const shown = (value: unknown) => value === unseen ? undefined : value
  const inNode = (a: Live, b: Live): Omit<Leak, "tick"> | undefined => {
    if (a.kind.key !== b.kind.key || ownerOf(a) !== ownerOf(b)) return { what: called(a), one: called(a), other: called(b) }
    if (!equal(a.props, b.props)) return { what: `props of ${called(a)}`, one: a.props, other: b.props }
    // How a store is saved is what two of them have in common.
    const read = ({ codecs, cells }: Live, at: number) => codecs[at]?.store ? codecs[at].encode(cells[at]) : cells[at]
    const at = a.cells.findIndex((_, at) => !equal(read(a, at), read(b, at)))
    if (at >= 0) {
      const name = at === a.place?.cell ? "place" : cellsOf(a).find(cell => cell.at === at)!.name
      return { what: `${name} of ${called(a)}`, one: shown(read(a, at)), other: shown(read(b, at)) }
    }
    for (let i = 0; i < Math.max(a.children.length, b.children.length); i++) {
      const mine = a.children[i], yours = b.children[i]
      if (!mine || !yours) return { what: called((mine ?? yours)!), one: mine && called(mine), other: yours && called(yours) }
      const found = inNode(mine, yours)
      if (found) return found
    }
    return undefined
  }
  const found = inNode(one.root, other.root)
  if (found) return found
  for (let i = 0; i < Math.max(one.heard.length, other.heard.length); i++) {
    const mine = one.heard[i], yours = other.heard[i]
    if (mine && yours && mine.what === yours.what && mine.from === yours.from && equal(mine.value, yours.value)) continue
    return { what: (mine ?? yours)!.what, one: mine?.value, other: yours?.value }
  }
  for (const player of new Set([...one.steers.keys(), ...other.steers.keys()])) {
    const mine = one.steers.get(player), yours = other.steers.get(player)
    if (!equal(mine, yours)) return { what: `how player ${player} steers`, one: mine, other: yours }
  }
  return undefined
}

export function compare(
  game: Game<Shape, unknown>, stories: readonly [Story, Story], blind: Id, ticks: number,
  plays: readonly [(story: Story, tick: number) => void, (story: Story, tick: number) => void]
): Leak | undefined {
  if (!compiledOf(game).authority) throw new TypeError(`${game.name} keeps nothing from anybody. Say \`authority: "server"\` in its Node.simulation`)
  if (!Number.isSafeInteger(ticks) || ticks < 1) throw new RangeError("Expected a positive number of ticks")
  const [one, other] = stories.map(story => side(story, blind)) as [Side, Side]
  for (let tick = 1; tick <= ticks; tick++) {
    const [mine, yours] = [one, other].map(({ story, look }, i) => {
      plays[i]!(story, tick)
      if (story.state.tick !== tick - 1) throw new TypeError("Twins run each tick themselves. Use hold, raise and submit, which wait for it")
      story.tick()
      return look()
    }) as [Look, Look]
    const found = difference(mine, yours)
    if (found) return { tick, ...found }
  }
  return undefined
}
