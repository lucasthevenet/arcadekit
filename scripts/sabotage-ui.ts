/**
 * The rules of controls: where the layout puts them, and what they draw there.
 *
 * node --experimental-strip-types scripts/sabotage-ui.ts [--only <text>] [--from <text>] [--check]
 */
import { sabotage, type Sabotage } from "./sabotage.ts"

const layout = "internal/page/layout.ts"
const letters = "internal/page/letters.ts"
const scene = "internal/page/scene.ts"
const standing = "internal/page/standing.ts"
const ui = "ui/UI.ts"

/** Titles that several rules name. */
const lies = "fills the surface, or lies in it as it says"
const along = "puts its controls one after the other, with their share of the room"
const less = "makes less of what can be smaller when there is no room"
const looked = "looks through nodes that are no controls, moves what a place moves, and leaves out what is hidden"
const follows = "goes with the game node it follows, between two ticks, and has the surface when that one has no place"
const broken = "breaks between words, inside one that is too long, and between signs"
const cuts = "ends in an ellipsis when it is too long or too high"
const picture = "has the whole surface in a picture of its own, whatever carries that"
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
    file: ui, edits: [["wide > 0 ? width * high / wide : 0", "high + 0 * width"]] }
]

sabotage({ name: "ui", rules, suites: ["test/ui-layout.test.ts"] })
