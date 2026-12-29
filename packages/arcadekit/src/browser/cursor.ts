/** The DOM side of the cursors of a page: pointers and the focus of the browser in, and that focus out. */
import { pathOf } from "../internal/node/tree.js"
import { firstMark, itemMark } from "../internal/page/cursors.js"
import { elementOf } from "../internal/page/elements.js"
import type { Page } from "../internal/page/page.js"
import { itemOf, typing } from "./surface.js"

/** How many beats a view may take to show an item before that counts as forgotten. */
const patience = 30

/** `taken` says whether a click that goes on now belongs to a picture, and `warn` tells the author of a mistake. */
export function cursors(
  element: Element, { cursors, hands, raise, tree }: Pick<Page, "cursors" | "hands" | "raise" | "tree">, taken: () => boolean, warn: (message: string) => void
) {
  const listeners = new AbortController(), options = { signal: listeners.signal, capture: true }
  const doc = element.ownerDocument, root = element.getRootNode() as Document | ShadowRoot
  /** The item of the front cursor when a pointer went down, before the browser gave what is there its focus. */
  let before: string | undefined
  /** Whether a menu had its keys at the last beat. */
  let had = false
  /** The item at the front cursor while no element shows it, for how many beats, and what the author was told. */
  let missing: string | undefined, beats = 0
  const told = new Set<string>()
  const miss = (front: string) => {
    beats = missing === front ? beats + 1 : 1
    missing = front
    if (beats !== patience) return
    const read = (mark: string) => JSON.parse(mark) as [number, string], [node, id] = read(front)
    // A menu that is all drawn has no elements, and needs none.
    if (![...element.querySelectorAll(`[${itemMark}]`)].some(item => read(item.getAttribute(itemMark)!)[0] === node)) return
    const message = `The cursor of ${pathOf(tree.byId.get(node)!)} is at ${JSON.stringify(id)}, and no element shows that. Give one \`h.item(menu, ${JSON.stringify(id)})\`, or leave it out of the items.`
    // A menu that opens again is another node with the same mistake.
    if (told.has(message)) return
    told.add(message)
    warn(message)
  }
  const use = (item: Element, what: "go" | "choose", time: number) => {
    const [node, id] = JSON.parse(item.getAttribute(itemMark)!) as [number, string], doing = cursors.use(node, what, id)
    if (doing) raise({ _tag: "@arcadekit/raised", source: "", node, doing }, time)
  }
  const on = (item: Element) => item.hasAttribute("data-cursor")
  /** The item that something is in, also when it is a button of its own there. */
  const around = (target: EventTarget | null) => target instanceof Element ? target.closest<HTMLElement>(`[${itemMark}]`) : null

  element.addEventListener("pointermove", event => {
    const { pointerType, buttons, target, timeStamp } = event as PointerEvent
    if (pointerType === "touch" || buttons !== 0) return
    const item = around(target)
    if (!item || on(item) || item.hasAttribute(firstMark)) return
    use(item, "go", timeStamp)
  }, options)
  element.addEventListener("pointerdown", ({ target }) => {
    const item = itemOf(target)
    before = item && on(item) ? item.getAttribute(itemMark)! : undefined
  }, options)
  element.addEventListener("click", event => {
    const { target, detail, timeStamp } = event as MouseEvent, item = itemOf(target)
    // Also one on a button that opens a menu.
    hands.used = true
    if (!item || taken()) return
    // A screen reader clicks without a pointer, and means it.
    const first = detail > 0 && item.hasAttribute(firstMark) && before !== item.getAttribute(itemMark)
    use(item, first ? "go" : "choose", timeStamp)
  }, options)
  element.addEventListener("focusin", ({ target, timeStamp }) => {
    const item = around(target)
    if (item && !on(item)) use(item, "go", timeStamp)
  }, options)

  return {
    /** Bring the focus of the browser to the cursor. Until it is there, each beat tries again. */
    sync() {
      const front = cursors.front(), { fresh } = cursors, now = root.activeElement as HTMLElement | null
      const here = now !== null && element.contains(now), item = here ? around(now) : null, lost = had && front === undefined
      had = front !== undefined
      if (lost) {
        // What has the keys now, such as a drawn dialog, is to get the focus as well. A menu takes it back like a new one.
        cursors.fresh = "game"
        if (item && !typing(now)) now!.blur()
      }
      if (front === undefined) return
      if (!hands.used) return void (cursors.fresh = undefined)
      const want = item?.getAttribute(itemMark) === front ? item : element.querySelector<HTMLElement>(`[${itemMark}="${CSS.escape(front)}"]`)
      // The view can be a frame behind its node.
      if (!want) return miss(front)
      missing = undefined
      cursors.fresh = undefined
      // A field keeps it while a player writes there, also when somebody else has a gamepad. A key leaves one that is drawn or
      // is an item itself.
      const writes = typing(now) && (fresh !== "key" || now !== item && !elementOf(now))
      // A key brings it back from anywhere else in the game. A mouse leaves it in the item it is at.
      const gives = here && !writes && (fresh === "key" || !want.contains(now) && (item !== null || fresh !== undefined))
      // Nobody has it also when Tab has left the frame that the game is in, and then it is not to come back by itself.
      const nobody = (doc.activeElement ?? doc.body) === doc.body && doc.hasFocus()
      if (want !== now && (nobody || gives)) want.focus({ preventScroll: fresh === "element" })
    },
    close: () => listeners.abort()
  }
}
