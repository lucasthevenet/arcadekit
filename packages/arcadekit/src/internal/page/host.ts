/** What a page can do for its nodes, and what it knows of the surface that is drawn. The tree knows the part of it that it asks for. */
import type * as Effect from "effect/Effect"
import type { Fields } from "../../Node.js"
import { type Live, type Owner, type Page, pageOf, type Run, type Tree } from "../node/tree.js"
import type { Attention } from "./attention.js"
import type { Cursors } from "./cursors.js"
import type { Hands } from "./hands.js"
import type { Holding } from "./holding.js"
import type { Screen } from "./paged.js"
import type { Pointing } from "./pointing.js"
import type { Commits } from "./views.js"

/** A group of a page whose members come and go with the nodes of a game. */
export interface Follow {
  readonly holder: Live
  /** The class of the nodes to follow. */
  readonly type: string
  /** The node that holds the session. Without one it is the game node that the nearest node above follows. */
  readonly from: Live | undefined
  /** Only the nodes in the branch of a player who sits at this machine. */
  readonly mine: boolean
  /** The fields of the contract that is followed. Without them it is all that the node offers. */
  readonly fields: Fields | undefined
}

/** What a page can do and a game cannot, because a game has to run the same way everywhere. */
export interface Host extends Page {
  /** Run something that may wait, for as long as the node lives or until it is stopped. */
  readonly fork: (node: Live, effect: Effect.Effect<unknown, unknown, any>) => () => void
  /** Keep the members of a group those nodes of a game that are of one class. */
  readonly follow: (follow: Follow) => Run
  /** The seats that play in the match a node holds, and whom. It is the same list until that changes. */
  readonly playing: (match: Live) => readonly { readonly seat: number; readonly player: Owner }[]
  /** What the players do with the controls. */
  readonly hands: Hands
  /** What they hold with an element or a control. */
  readonly holding: Holding
  /** Where they point. */
  readonly pointing: Pointing
  /** The cursors of its menus. */
  readonly cursors: Cursors
  /** Whether they are there. */
  readonly attention: Attention
  /**
   * The moment that whoever asks now means, on the clock of the page in milliseconds: the end of the tick that runs, the
   * displayed frame that is drawn, or the click that is handled. `since` is how many seconds that is after the last tick.
   */
  readonly moment: () => { readonly time: number; readonly since: number }
  /** Open a session that lives as long as the node. */
  readonly hold: (node: Live, child: unknown, live: unknown) => unknown
  /** Whether any node ever was a control, so that there is something to lay out. */
  controls: boolean
  /** The surface that is drawn right now. */
  screen: Screen | undefined
  /** The element that the page has for a node on that surface, if its canvas holds it. */
  elements: ((node: Live) => HTMLElement | undefined) | undefined
  /** The earlier commits that a development tool wants drawn, while a page is drawn. */
  past: Commits | undefined
}

/** The page of a node, for what only a page can do. */
export const hostOf = (node: Live): Host => pageOf(node) as Host
/** The page that a tree is of. A surface can show a node of a game too, and that has none. */
export const hostIn = (tree: Tree): Host | undefined => tree.page as Host | undefined
