import { Effect, Schema, Stream } from "effect"
import { Mount, type View } from "effect/ui"
import type { Html } from "effect/ui/html"
import type { Input } from "arcadekit"
import { focused, type GameModel, Menu, rowsOf } from "../game/menu.ts"

/** Where a dial stands, and where it ends. It starts at 0. */
interface Range {
  readonly now: number
  readonly most: number
}
/** The elements of a view. Every view of this page raises input and nothing else. */
export type H = Html.H<Input.Pressable>
export type Children = View.Children<Input.Pressable, never>

/** Moves the browser's focus to the item the model has chosen, so a screen reader follows a gamepad. */
const Follow = Mount.make("Follow", { args: { on: Schema.Boolean } }, (node: HTMLElement, _args, changes) =>
  Stream.runForEach(changes, ({ on }) => Effect.sync(() => {
    if (on && document.activeElement !== node) node.focus()
  })).pipe(Effect.andThen(Effect.never))
)

/** Draws the items of the open menu. Which ones there are, and what they do, is up to `rowsOf`. */
export function menuOf(h: H, model: GameModel) {
  const items = new Map(rowsOf(model).flat().map(item => [item.id, item]))
  const now = focused(model)?.id
  /** The mouse chooses by moving. A menu that opens under a mouse at rest keeps its own choice. */
  const reach = (id: string) => () => now === id ? undefined : Menu.Point({ id })
  return {
    now,
    /** A button, or nothing while the menu does not have the item. */
    button(id: string, ...children: Children) {
      const item = items.get(id)
      if (!item) return null
      return h.button.key(id).class("item", now === id && "on").attr("type", "button")
        .onMount(Follow({ on: now === id }))
        .on("click", item.press).on("pointermove", reach(id)).on("focus", reach(id)).children(...children)
    },
    /** Something that left and right turn. `text` is its value as words, and `range` its value as a number. */
    dial(id: string, label: string, text: string, range: Range, ...children: Children) {
      const item = items.get(id)
      if (!item?.turn) return null
      const nudge = (by: 1 | -1) =>
        h.button.class(by < 0 ? "less" : "more").attrs({ type: "button", tabindex: "-1", "aria-hidden": "true" })
          .on("click", item.turn!(by)).children(chevron(h))
      return h.div.key(id).class("item dial", now === id && "on")
        .attrs({
          role: "slider", tabindex: "0", "aria-label": label, "aria-valuetext": text,
          "aria-valuemin": "0", "aria-valuemax": `${range.most}`, "aria-valuenow": `${range.now}`
        })
        .onMount(Follow({ on: now === id })).on("pointermove", reach(id)).on("focus", reach(id))
        .children(
          h.span.class("label").children(label), nudge(-1), h.span.class("value").children(...children), nudge(1)
        )
    }
  }
}
export type Drawer = ReturnType<typeof menuOf>

export const chevron = (h: H) =>
  h.svg.attrs({ class: "chevron", viewBox: "0 0 12 20", "aria-hidden": "true" }).children(
    h.path.attr("d", "M2.5 2 9.5 10 2.5 18")
  )

/** Japanese is always brushed and never read aloud: the English beside it says the same. */
export const brushed = (h: H, text: string, ...classes: readonly string[]) =>
  h.span.class("brushed", ...classes).attrs({ lang: "ja", "aria-hidden": "true" }).children(text)

/** The name, broken along one crack and mended with gold. */
export const wordmark = (h: H) =>
  h.svg.attrs({ class: "wordmark", viewBox: "-12 -160 1026.4 176", role: "img", "aria-label": "Kintsugi" }).children(
    h.use.attr("href", "#name-pieces"), h.use.attr("href", "#name-gold")
  )
