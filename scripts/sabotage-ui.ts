/**
 * The rules of controls: where the layout puts them, what they draw there, and what a player does with them.
 *
 * node --experimental-strip-types scripts/sabotage-ui.ts [--only <text>] [--from <text>] [--check]
 */
import { sabotage, type Sabotage } from "./sabotage.ts"

const layout = "internal/page/layout.ts"
const letters = "internal/page/letters.ts"
const scene = "internal/page/scene.ts"
const standing = "internal/page/standing.ts"
const ui = "ui/UI.ts"
const hands = "internal/page/hands.ts"
const elements = "internal/page/elements.ts"
const routing = "internal/node/routing.ts"
const devices = "browser/surface.ts"

/** Titles that several rules name. */
const lies = "fills the surface, or lies in it as it says"
const along = "puts its controls one after the other, with their share of the room"
const less = "makes less of what can be smaller when there is no room"
const looked = "looks through nodes that are no controls, moves what a place moves, and leaves out what is hidden"
const follows = "goes with the game node it follows, between two ticks, and has the surface when that one has no place"
const broken = "breaks between words, inside one that is too long, and between signs"
const cuts = "ends in an ellipsis when it is too long or too high"
const picture = "has the whole surface in a picture of its own, whatever carries that"
const outside = "does nothing outside of what captures everything"
const moves = "starts at the first control of what holds the keys, and moves to the nearest one that way"
const alone = "is not moved by keys when nothing holds them, and what has it takes them from the game"
const back = "goes on near the control that is gone, and comes back to where it was"
const slides = "is set by keys in steps, and never beyond its ends"
const mouse = "a press on a button belongs to it until it is let go, and the game only sees the mouse move"
const listed = "has an element for each control where it is, with what it is called and what it says"
const tabbed = "goes through its buttons with Tab, and uses them with the keys that the player bound"
const dialog = "a menu is a dialog, holds the focus of the browser, and leaves it to what was there before"
const polite = "takes the focus of the browser from nothing else on the page"
const own = "knows its size, and gives what lies in it all of its room"

const rules: readonly Sabotage[] = [
  // Where a control goes
  { rule: "a margin after a control is forgotten", breaks: lies, file: layout,
    edits: [["room = length - before - after", "room = length - before - 0 * after"]] },
  { rule: "a control that fills its cell is larger than it may be", breaks: lies, file: layout,
    edits: [["Math.max(least, Math.min(room, asked.most[axis]))", "Math.max(least, room)"]] },
  { rule: "a control at a point fills the surface", breaks: "is at a point when a place carries it", file: layout,
    edits: [["return carried ? \"point\" : \"cell\"", "return carried ? \"cell\" : \"cell\""]] },
  { rule: "what carries a picture carries its controls", breaks: picture, file: layout,
    edits: [["    if (layerOf(space, at)) same = false\n", ""]] },
  { rule: "a picture of its own is laid out in the container around it", breaks: "can be the node itself, whose parts then go into it",
    file: layout, edits: [["let around = layerOf(space, node) ? undefined : above", "let around = above"]] },
  { rule: "a control in a container goes with the game node it follows", breaks: follows, file: standing,
    edits: [["moved: arranged ? undefined : inside", "moved: arranged && !own ? undefined : inside"]] },
  { rule: "a control that follows something without a place is at a point", breaks: follows, file: layout,
    edits: [["followed?.placed(space)", "followed"]] },
  { rule: "a record leaves out what the camera does", breaks: "is where the camera of its picture shows it", file: layout,
    edits: [["      return camera\n", "      return camera && width < 0\n"]] },
  { rule: "a control in one of your own has the whole surface", breaks: own, file: layout,
    edits: [["const cell = on?.size ?? { width, height }", "const cell = on && width < 0 ? on.size : { width, height }"]] },
  // How a container shares its room
  { rule: "free room is shared by all", breaks: along, file: layout,
    edits: [["all > 0 ? wish + free * grow[i]! / all : wish", "all > 0 ? wish + 0 * grow[i]! + free / needs.length : wish"]] },
  { rule: "a line forgets its gaps when it shares its room", breaks: along, file: layout,
    edits: [["share(needs, grow, free - gap * (all.length - 1))", "share(needs, grow, free)"]] },
  { rule: "nothing gets smaller", breaks: less, file: layout,
    edits: [["part = slack > 0 ? Math.min(1, -free / slack) : 0", "part = 0 * slack"]] },
  { rule: "a height is asked for before the width is known", breaks: less, file: layout,
    edits: [["asked.content(axis, control.size.width)", "asked.content(axis, control.size.width + Infinity)"]] },
  { rule: "a grid has rows of another length", breaks: "puts them in columns as wide as the widest in each", file: layout,
    edits: [["axis === \"x\" ? i % columns : Math.floor(i / columns)", "axis === \"x\" ? Math.floor(i / columns) : i % columns"]] },
  { rule: "a container forgets its padding", breaks: "puts them over each other", file: layout,
    edits: [["held[i] + padding", "held[i] + 0 * padding"]] },
  { rule: "a control that is not visible has a cell", breaks: looked, file: layout,
    edits: [["if (!asked?.visible) return", "if (!asked) return"]] },
  { rule: "a control in a hidden node has a cell", breaks: looked, file: layout,
    edits: [["ask(at, drawing.opacity) === undefined) return undefined", "ask(at, drawing.opacity) === undefined) continue"]] },
  { rule: "a control that is nowhere has a cell", breaks: looked, file: layout,
    edits: [["    if (place?.space === space && place.own() === undefined) return undefined\n", ""]] },
  // What is drawn
  { rule: "a control that is left out is drawn", breaks: "draws nothing of what is not visible", file: scene,
    edits: [["if (node.freed || node.control?.space === space && node.control.at === undefined) return", "if (node.freed) return"]] },
  { rule: "a control on a picture of its own is drawn in the one around it", breaks: "draws a menu in its own picture, where its layout says",
    file: scene, edits: [["if (moved && inner.length > 0) base.push(", "if (moved && inner.length > 0) into.push("]] },
  { rule: "the space at the end of a line is counted", breaks: broken, file: letters,
    edits: [["fits(font, (line + part).trimEnd(), width)", "fits(font, line + part, width)"]] },
  { rule: "a word that is longer than a line goes over the edge", breaks: broken, file: letters,
    edits: [["if (line && !fits(font, line + letter, width)) {", "if (width < 0) {"]] },
  { rule: "a text that is cut off below does not say so", breaks: cuts, file: ui,
    edits: [["cut(font, text, width, i === count - 1 && all.length > count)", "cut(font, text, width)"]] },
  { rule: "a bar is squeezed", breaks: "fills a bar as far as its value says, and says the value", file: ui,
    edits: [["painted(draw, `${key}/bar`, bar, size)", "painted(draw, `${key}/bar`, bar, { ...size, width: size.width * part })"]] },
  { rule: "a picture in a column keeps its height", breaks: "keeps the shape of a picture in a column, and leaves out one that is loading",
    file: ui, edits: [["wide > 0 ? width * high / wide : 0", "high + 0 * width"]] },
  // What a player does with a control
  { rule: "a control that is disabled is used", breaks: "uses the control it was pressed and let go on", file: hands,
    edits: [["one.acts !== undefined && !one.disabled", "one.acts !== undefined"]] },
  { rule: "a press goes through a panel", breaks: "does not go through what has something behind it", file: hands,
    edits: [["(one.solid || one.acts)", "one.acts"]] },
  { rule: "a control under a menu is used", breaks: outside, file: hands,
    edits: [["!one.node.freed && !this.inert(one.node)", "!one.node.freed"]] },
  { rule: "a control that is disabled looks like any other", breaks: "is on one that cannot be used, which is dimmed", file: ui,
    edits: [["? 0.5 : 1", "? 1 : 1"]] },
  { rule: "the focus goes to one that is off to the side", breaks: "rather goes far straight on than near and to the side", file: hands,
    edits: [["Math.max(0, ahead) + 2 * beside", "Math.max(0, ahead) + 0 * beside"]] },
  { rule: "the focus moves the wrong way", breaks: moves, file: hands,
    edits: [["by > 0 ? start - high : low - end", "by > 0 ? low - end : start - high"]] },
  { rule: "keys move the focus where nothing holds them", breaks: alone, file: hands,
    edits: [["        if (!focus.scope) return Effect.void\n", ""]] },
  { rule: "the game hears the key that uses a control", breaks: alone, file: routing,
    edits: [["const captors = focus ? [", "const captors = focus && tree.tick < 0 ? ["]] },
  { rule: "the game hears the keys that move the focus of a menu", breaks: "takes the keys of a menu from the game under it, and gives them back",
    file: "internal/node/tree.ts", edits: [["focus.scope === node && focus.moves.has(action)", "focus.scope === node && !focus.moves"]] },
  { rule: "what asks for the focus while it is made does not get it", breaks: "goes to what asked for it in a menu that opens later",
    file: hands, edits: [["this.fresh = this.record(node) ? undefined : node", "this.fresh = undefined"]] },
  { rule: "the focus starts again when its control is gone", breaks: back, file: hands,
    edits: [["const from = before?.rect && middle(before.rect)", "const from = tree.tick < 0 ? middle(before!.rect!) : undefined"]] },
  { rule: "any player moves the focus of one", breaks: "is moved by the player whose keys are held back, and by nobody else", file: hands,
    edits: [["focus.player !== undefined && focus.player !== player", "focus.player === \"\""]] },
  { rule: "the focus shows after a tap", breaks: "shows for a player with keys, and not after a tap", file: hands,
    edits: [["      this.shows = false\n", ""]] },
  { rule: "a slider goes on after its end", breaks: slides, file: ui,
    edits: [["Math.min(max, Math.max(min, near))", "near"]] },
  { rule: "steps add up their errors", breaks: slides, file: ui,
    edits: [[".toPrecision(12))", ".toPrecision(17))"]] },
  { rule: "a slider forgets how wide its knob is", breaks: "goes to where a pointer presses", file: ui,
    edits: [["(part * width - knob.width / 2) / room", "part * width / room"]] },
  // On a page
  { rule: "a press that ends beside a button uses it", breaks: mouse, file: hands, page: true,
    edits: [["was!.first && over?.node === held)", "was!.first)"]] },
  { rule: "a press that began on the game becomes one on a button", breaks: mouse, file: hands, page: true,
    edits: [["on: over?.node ?? null, first }", "on: over?.node, first }"]] },
  { rule: "the game does not see the mouse over a button", breaks: mouse, file: devices, page: true,
    edits: [["if (type !== \"cancel\") return each(reader => reader.pointer({ ...sample, type: \"move\", buttons: 0 }))", "if (type !== \"cancel\") return"]] },
  { rule: "a finger on a button is one on the game", breaks: "a finger on a button does not fire", file: devices, page: true,
    edits: [["if (sample.device === \"touch\") return\n", "if (sample.device === \"touch\") return each(reader => reader.pointer(sample))\n"]] },
  { rule: "an element takes the pointer from the canvas", breaks: listed, file: elements, page: true,
    edits: [["all:initial;pointer-events:none;", "all:initial;"]] },
  { rule: "an element is somewhere else than its control", breaks: listed, file: elements, page: true,
    edits: [["width:${percent(rect.width, size[0])}", "width:${percent(rect.width, size[1])}"]] },
  { rule: "the browser uses a button as well as the player", breaks: "a button without the keys of the page is used by those of the browser", file: devices, page: true,
    edits: [["if (keyed && presses(own, event.key)) event.preventDefault()", "if (keyed && down && !own) event.preventDefault()"]] },
  { rule: "a control keeps its keys when the browser is somewhere else", breaks: tabbed, file: elements, page: true,
    edits: [["if (!elementOf(relatedTarget)) hands.leave()", "if (elementOf(relatedTarget)) hands.leave()"]] },
  { rule: "a control does not hear a screen reader", breaks: "a slider is moved by a drag", file: elements, page: true,
    edits: [["hands.set(node, event.target.valueAsNumber)", "hands.set(node, Number.NaN)"]] },
  { rule: "a menu is no dialog", breaks: dialog, file: elements, page: true,
    edits: [["modal ? \"dialog\" : \"group\"", "modal ? \"group\" : \"group\""]] },
  { rule: "a screen reader finds what is under a menu", breaks: dialog, file: elements, page: true,
    edits: [["hands.inert(one.node) && !inside(hands.modal!, one.node) ? \"\" : undefined", "undefined"]] },
  { rule: "the focus of the browser stays where it was when a menu opens", breaks: dialog, file: elements, page: true,
    edits: [["had || now === box || elementOf(now)", "now === box"]] },
  { rule: "a page takes the focus before anybody plays", breaks: polite, file: elements, page: true,
    edits: [["nobody && hands.used", "nobody"]] },
  { rule: "a page takes the focus from a field", breaks: polite, file: elements, page: true,
    edits: [["now === null || now === doc.body", "now === null || now !== null"]] },
  { rule: "a press goes on when the window has lost the focus", breaks: "lets go of what is held when the window loses the focus", file: devices,
    page: true, edits: [["    seats.clear?.()\n", ""]] }
]

sabotage({
  name: "ui", rules, suites: ["test/ui-layout.test.ts", "test/ui-input.test.ts"], pages: ["test/browser/ui-input.test.ts"]
})
