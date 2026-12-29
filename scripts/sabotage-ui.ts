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
const cursors = "internal/page/cursors.ts"
const menus = "browser/cursor.ts"

/** Titles that several rules name. */
const forgot = "a menu whose view forgot an item says so once, and one that is all drawn does not"
const lies = "fills the surface, or lies in it as it says"
const along = "puts its controls one after the other, with their share of the room"
const less = "makes less of what can be smaller when there is no room"
const looked = "looks through nodes that are no controls, moves what a place moves, and leaves out what is hidden"
const follows = "goes with the game node it follows, between two ticks, and has the surface when that one has no place"
const broken = "breaks between words, inside one that is too long, and between signs"
const cuts = "ends in an ellipsis when it is too long or too high"
const picture = "has the whole surface in a picture of its own, whatever carries that"
const shows = "shows a part, says what is in sight, and stops at both ends"
const cutting = "cuts what it draws, leaves out what is not in sight, and shows how far it is"
const kept = "keeps what has the focus in sight, until the player scrolls away"
const chained = "scrolls what is around it once it is at its end, and sideways with a wheel that only goes down"
const items = "come and go with their items, stand where these do, and keep what they hold"
const wheels = "a wheel over a list scrolls it, and not the page or the game"
const finger = "a finger scrolls a list and does not press what it began on, and the list comes to rest"
const writes = "a player writes in a field, and the game hears nothing of it"
const decides = "the state decides what is in a field, and the caret stays where it is"
const composes = "a method that composes letters is not disturbed, and Enter there is its own"
const leaves = "a menu is left with its keys from a field in it"
const covered = "what is drawn over a field covers it, and what holds everything back closes it"
const shownBy = "a field is as large as its camera shows it, as faded as what it is in, and not cut by a list when it lies over it"
const inPlace = "Canvas draws a field at its place among the rest"
const inList = "a field in a list is cut with it, and a finger that scrolls does not open the keyboard"
const island = "HTML on a surface is that of the page, and its clicks run in the node that wrote it"
const stays = "the focus goes through HTML in the order of the page, and stays there until the player leaves"
const enters = "is told Enter and what accepts, and a press only gives it the focus"
const keeps = "holds what its state keeps, and no more than it may"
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
const gone = "goes to what took the place of an item that is gone, tells it once, and stays there"
const column = "keeps its column through a shorter row, until it goes somewhere else"
const speaks = "says whose key chose, and that a click is of its own seat or of the first one"
const twice = "refuses an item that is there twice"
const beside = "uses the keys itself, and leaves the drawn controls in its node to pointers"
const inRow = "the buttons in a row turn it and keep the focus, and the next key is for the cursor"
const newest = "the newest menu has the keys and the focus, and gives them back"
const mixed = "controls that are drawn beside a menu get no keys, and a drawn dialog over it has them all"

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
    file: layout, edits: [["let around = layer ? undefined : above", "let around = above"]] },
  { rule: "a control in a container goes with the game node it follows", breaks: follows, file: standing,
    edits: [["moved: arranged ? undefined : inside", "moved: arranged && !own ? undefined : inside"]] },
  { rule: "a control that follows something without a place is at a point", breaks: follows, file: layout,
    edits: [["followed?.placed(space)", "followed"]] },
  { rule: "a record leaves out what the camera does", breaks: "is where the camera of its picture shows it", file: layout,
    edits: [["return camera ? camera.view", "return camera && size.width < 0 ? camera.view"]] },
  { rule: "a control in one of your own has the whole surface", breaks: own, file: layout,
    edits: [["const cell = on?.size ?? room", "const cell = on && width < 0 ? on.size : room"]] },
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
    file: scene, edits: [["if (moved && !around && inner.length > 0) base.push(", "if (moved && !around && inner.length > 0) into.push("]] },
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
  // What scrolls
  { rule: "a list scrolls beyond its end", breaks: "goes back when what is in it gets shorter", file: layout,
    edits: [["Math.max(0, Math.min(by.offset[axis], most))", "Math.max(0 * most, by.offset[axis])"]] },
  { rule: "what scrolls is squeezed like in a stack", breaks: shows, file: layout,
    edits: [["by.along[axis] ? Math.max(free, largest(inside.map(one => outer(one, axis)))[1]) : free", "by.along[axis] && free < 0 ? 0 : free"]] },
  { rule: "a list needs all of its length", breaks: "has no more than it needs, and nothing to scroll then", file: layout,
    edits: [["flow.by.along[axis] ? [0, largest(needs)[1]] as const", "flow.by.along[axis] ? [0, 0 * largest(needs)[1]] as const"]] },
  { rule: "what is out of sight is drawn", breaks: cutting, file: layout,
    edits: [["control.away = left === undefined", "control.away = false && left === undefined"]] },
  { rule: "a list draws over its edge", breaks: cutting, file: ui,
    edits: [["draw.clip(key, { x: 0, y: 0, width, height }, shapes)", "draw.clip(key, { x: 0, y: 0, width, height: 9 * height }, shapes)"]] },
  { rule: "the focus goes out of sight", breaks: kept, file: layout,
    edits: [["?.at && reveal(keep)) place(true)", "?.at && width < 0 && reveal(keep)) place(true)"]] },
  { rule: "the focus pulls a list back that a player scrolls", breaks: kept, file: hands,
    edits: [["      this.follows = false\n      return true", "      return true"]] },
  { rule: "keys reach what is cut off from outside", breaks: kept, file: hands,
    edits: [["left = left && meet(left, rect)", "left = left && (rect.width < 0 ? meet(left, rect) : left)"]] },
  { rule: "keys leave a list before its end", breaks: kept, file: hands,
    edits: [["for (const around of [...scrollers(from, find), undefined])", "for (const around of [...scrollers(from, find), undefined].slice(-1))"]] },
  { rule: "keys cannot scroll a text", breaks: "can have the focus itself when nothing in it can, and keys scroll it", file: hands,
    edits: [["this.scrolls(one) && !served.has(one.node)", "this.scrolls(one) && served.has(one.node)"]] },
  { rule: "a list at its end holds the wheel", breaks: chained, file: hands,
    edits: [["if (next.x === offset.x && next.y === offset.y) continue", "if (next.x === offset.x && next.y === offset.y) return false"]] },
  { rule: "a list that is drawn larger runs away from the wheel", breaks: "goes as far as the wheel however large it is drawn", file: hands,
    edits: [["(flips[axis] ? -by : by) / zoom[axis] : 0", "(flips[axis] ? -by : by) : 0"]] },
  { rule: "a list that is mirrored scrolls against the wheel", breaks: "goes as far as the wheel however large it is drawn", file: hands,
    edits: [["(flips[axis] ? -by : by) / zoom[axis] : 0", "(flips[axis] ? by : by) / zoom[axis] : 0"]] },
  { rule: "a wheel that goes down does not scroll sideways", breaks: chained, file: hands,
    edits: [["near(\"x\", flat ? y : x)", "near(\"x\", flat ? x : x)"]] },
  { rule: "a row does not get the newest item", breaks: items, file: "Node.ts", edits: [["          known.item = item\n", ""]] },
  { rule: "rows stay in the order they came", breaks: items, file: "Node.ts",
    edits: [["tree.arrange(holder, (a, b) => place(a) - place(b))", "tree.arrange(holder, (a, b) => 0 * place(a) - 0 * place(b))"]] },
  { rule: "a row stays when its item is gone", breaks: items, file: "Node.ts", edits: [["if (live) tree.free(live)", "if (live && !tree) return Effect.void"]] },
  // What a player writes in
  { rule: "a field shows what it is for beside what is written in it", breaks: "shows what it is for until something is written in it", file: ui,
    edits: [["current === \"\" && placeholder ?", "current !== undefined && placeholder ?"]] },
  { rule: "a press sends a field", breaks: enters, file: hands,
    edits: [["if (this.record(node)?.acts?.write) this.focus(node)\n    else this.press(node, time)", "this.press(node, time)"]] },
  { rule: "a field takes more letters than it may", breaks: keeps, file: ui, edits: [["to.slice(0, maxLength)", "to.slice(0)"]] },
  { rule: "a field does not show that it has the focus", breaks: "shows what it is for until something is written in it", file: hands,
    edits: [["(this.shows || this.writing === node)", "this.shows"]] },
  // On a page
  { rule: "the game hears what is written", breaks: writes, file: devices, page: true,
    edits: [["(writes ? !out : !own && typing(event.target))", "(writes ? !out && !own : !own && typing(event.target))"]] },
  { rule: "a fast display takes back what was written", breaks: writes, file: elements, page: true,
    edits: [["composing === element || hands.busy(node)", "composing === element || node.freed"]] },
  { rule: "Enter does not send a field", breaks: writes, file: elements, page: true,
    edits: [["    hands.press(nodeAt(event.target)!, event.timeStamp)\n", ""]] },
  { rule: "a field keeps what its state does not", breaks: decides, file: elements, page: true,
    edits: [["    element.value = text\n", "    if (writing) return\n    element.value = text\n"]] },
  { rule: "the caret jumps to the end", breaks: decides, file: elements, page: true,
    edits: [["if (writing) element.setSelectionRange(selectionStart, selectionEnd)", "if (writing) element.setSelectionRange(text.length, selectionStart + text.length * Number(selectionEnd))"]] },
  { rule: "the state writes into what is being composed", breaks: composes, file: elements, page: true,
    edits: [["{ composing = target }", "{ composing = target && null }"]] },
  { rule: "Enter that ends a composition sends the field", breaks: composes, file: elements, page: true,
    edits: [["event.key !== \"Enter\" || event.isComposing", "event.key !== \"Enter\""]] },
  { rule: "a menu cannot be left from a field", breaks: leaves, file: devices, page: true,
    edits: [["new Set([\"ArrowUp\", \"ArrowDown\", \"Escape\"])", "new Set()"]] },
  { rule: "a click goes through what covers a field", breaks: covered, file: elements, page: true,
    edits: [["  if (holes.length === 0) return \"\"\n", "  if (holes.length < 99) return \"\"\n"]] },
  { rule: "a field is as large as without its camera", breaks: shownBy, file: elements, page: true,
    edits: [["transform:scale(${zoom.x},${zoom.y})", "transform:scale(1)"]] },
  { rule: "a field is not faded with what it is in", breaks: shownBy, file: layout, page: true,
    edits: [["about.field || about.island ? opacityOf(node, root, ask) : 1", "about.field && !root ? opacityOf(node, root, ask) : 1"]] },
  { rule: "a list cuts what lies over it", breaks: shownBy, file: layout, page: true,
    edits: [["const within = picture === outer ? holder : undefined", "const within = holder"]] },
  { rule: "the browser draws a surface in other units", breaks: writes, file: "internal/canvas.ts", page: true,
    edits: [["`scale(${across}, ${down})`", "`scale(${across === down ? 1 : across}, 1)`"]] },
  { rule: "a canvas does not know what covers a field", breaks: covered, file: elements, page: true,
    edits: [["return both !== undefined && both.width > 0 && both.height > 0", "return both !== undefined && both.width > 0 && both.height < 0"]] },
  { rule: "a field in a canvas takes a click where a list cuts it", breaks: inList, file: elements, page: true,
    edits: [["canvasTransform: { a: across * zoom.x, d: down * zoom.y, ...at }, canvasClip }", "canvasTransform: { a: across * zoom.x, d: down * zoom.y, ...at }, ...canvasClip && {} }"]] },
  { rule: "a field in a canvas is somewhere else under a camera", breaks: shownBy, file: elements, page: true,
    edits: [["{ a: across * zoom.x, d: down * zoom.y, ...at }", "{ a: across, d: down, ...at }"]] },
  { rule: "a canvas does not draw what is written in a field", breaks: inPlace, file: ui, page: true,
    edits: [["{ x: 0, y: 0, ...control.size, element }", "{ x: -9999, y: 0, ...control.size, element }"]] },
  { rule: "a canvas that is scaled has its elements somewhere else", breaks: writes, file: "internal/canvas.ts", page: true,
    edits: [["held = { canvas: held.canvas, across, down }", "held = { canvas: held.canvas, across: 1, down: 1 }"]] },
  { rule: "a finger that scrolls opens the keyboard", breaks: inList, file: hands, page: true,
    edits: [["inside(over.node, this.scope) && !waits)", "inside(over.node, this.scope) && waits !== null)"]] },
  { rule: "HTML shows what was there when it was made", breaks: island, file: "internal/page/surface.ts", page: true,
    edits: [["              root?.setProps(given())\n", "              if (!root) return\n"]] },
  { rule: "a wheel over HTML does not scroll it", breaks: island, file: devices, page: true,
    edits: [["if (island && scrollsIn(target as Element, island, deltaX, deltaY)) return", "if (island && scrollsIn(target as Element, island, 0 * deltaX, 0 * deltaY)) return"]] },
  { rule: "the controls take the focus back from HTML", breaks: stays, file: elements, page: true,
    edits: [["    if (!moved && islandOf(now)) return\n", ""]] },
  { rule: "a control uses Enter that is meant for HTML", breaks: stays, file: elements, page: true,
    edits: [["  return isIsland(found) ? null : found", "  return found"]] },
  { rule: "HTML stays when its control is gone", breaks: "HTML goes with its control", file: elements, page: true,
    edits: [["        element.remove()\n", "        if (!island) element.remove()\n"]] },
  { rule: "the game hears a wheel over a list", breaks: wheels, file: devices, page: true,
    edits: [["stays where it is.\n      return event.preventDefault()", "stays where it is.\n      event.preventDefault()"]] },
  { rule: "the page scrolls with a list", breaks: wheels, file: devices, page: true,
    edits: [["stays where it is.\n      return event.preventDefault()", "stays where it is.\n      return"]] },
  { rule: "a finger that scrolls presses", breaks: finger, file: hands, page: true,
    edits: [["this.gliding.set(was!.pan.by, was!.pan.speed)", "this.gliding.set(was!.pan.by, was!.pan.speed)\n        this.use(held)"]] },
  { rule: "a list stops where a finger lets go", breaks: finger, file: hands, page: true,
    edits: [["this.gliding.set(was!.pan.by, was!.pan.speed)", "this.gliding.delete(was!.pan.by)"]] },
  { rule: "a list never comes to rest", breaks: finger, file: hands, page: true,
    edits: [["Math.exp(-3 * dt)", "Math.exp(0 * dt)"]] },
  { rule: "the browser scrolls what stands for a list", breaks: "Tab brings a control into sight", file: elements, page: true,
    edits: [["pointer-events:none;overflow:clip;", "pointer-events:none;overflow:hidden;"]] },
  { rule: "a screen reader finds what is cut off under a finger", breaks: "Tab brings a control into sight", file: elements, page: true,
    edits: [["const cut = one.scrolled && one.seen", "const cut = one.scrolled && one.seen && size[0] < 0 && one.seen"]] },
  { rule: "a press that ends beside a button uses it", breaks: mouse, file: hands, page: true,
    edits: [["was!.first && over?.node === held)", "was!.first)"]] },
  { rule: "a press that began on the game becomes one on a button", breaks: mouse, file: hands, page: true,
    edits: [["on: over?.node ?? null, first, pan }", "on: over?.node, first, pan }"]] },
  { rule: "the game does not see the mouse over a button", breaks: mouse, file: devices, page: true,
    edits: [["if (type !== \"cancel\") return each(reader => reader.pointer({ ...sample, type: \"move\", buttons: 0 }))", "if (type !== \"cancel\") return"]] },
  { rule: "a finger on a button is one on the game", breaks: "a finger on a button does not fire", file: devices, page: true,
    edits: [["if (sample.device === \"touch\") return\n", "if (sample.device === \"touch\") return each(reader => reader.pointer(sample))\n"]] },
  { rule: "an element takes the pointer from the canvas", breaks: listed, file: elements, page: true,
    edits: [["${base};pointer-events:none;", "${base};"]] },
  { rule: "an element is somewhere else than its control", breaks: listed, file: elements, page: true,
    edits: [["width:${percent(rect.width, size[0])}", "width:${percent(rect.width, size[1])}"]] },
  { rule: "the browser uses a button as well as the player", breaks: "a button without the keys of the page is used by those of the browser", file: devices, page: true,
    edits: [["if (keyed && !writes && presses(own, event.key)) event.preventDefault()", "if (keyed && !writes && down && !own) event.preventDefault()"]] },
  { rule: "a control keeps its keys when the browser is somewhere else", breaks: tabbed, file: elements, page: true,
    edits: [["if (!elementOf(relatedTarget)) hands.leave()", "if (elementOf(relatedTarget)) hands.leave()"]] },
  { rule: "a control does not hear a screen reader", breaks: "a slider is moved by a drag", file: elements, page: true,
    edits: [["hands.set(node, event.target.valueAsNumber)", "hands.set(node, Number.NaN)"]] },
  { rule: "a slider jumps while nothing is left of it", breaks: "a slider and a list follow a finger", file: hands, page: true,
    edits: [["if (value && one.rect.width > 0) this.later", "if (value) this.later"]] },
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
  { rule: "a drawn button lets go where the pointer leaves it", breaks: "a drawn button holds its action until the pointer lifts", file: hands, page: true,
    edits: [["if (one) was!.holds?.move(placeIn(one, x, y))", "if (one && over?.node === held) was!.holds?.move(placeIn(one, x, y))\n      else was!.holds?.end()"]] },
  { rule: "a finger on a drawn button that holds scrolls", breaks: "a finger on a drawn button in a list holds it", file: hands, page: true,
    edits: [["!over?.acts?.value && !over?.holds ?", "!over?.acts?.value ?"]] },
  { rule: "a drawn wheel stays where it was pressed", breaks: "a drawn wheel holds an axis", file: hands, page: true,
    edits: [["      if (one) was!.holds?.move(placeIn(one, x, y))\n", ""]] },
  { rule: "a drawn button holds while it is disabled", breaks: "a drawn button that is disabled lets go", file: hands, page: true,
    edits: [["    for (const { on, holds } of this.hands.values()) if (holds && on && (this.record(on)?.disabled ?? !this.record(on))) holds.end()\n", ""]] },
  { rule: "keys use a button that holds and do not hold it", breaks: "on a button that holds an action holds it for the player who uses it", file: hands,
    edits: [["if (this.usable(one)) this.keyHolds = this.begin(one, undefined, player, time)", ""]] },
  { rule: "the first player holds what another one presses with a key", breaks: "on a button that holds an action holds it for the player who uses it",
    file: "internal/page/page.ts", edits: [["whose(node) ?? by }", "whose(node) ?? (by && players[0]!) }"]] },
  { rule: "a press goes on when the window has lost the focus", breaks: "lets go of what is held when the window loses the focus", file: devices,
    page: true, edits: [["    seats.clear?.()\n", ""]] },
  // When a press was
  { rule: "a click of a view has no time", breaks: "says when the finger lifted", file: "browser/Browser.ts", page: true,
    edits: [["answered = true\n          page.raise(raised, win.event?.timeStamp)", "answered = true\n          page.raise(raised)"]] },
  { rule: "a drawn control has no time", breaks: "says when the finger lifted", file: hands, page: true,
    edits: [["this.caused.time = time\n", "this.caused.time = time && undefined\n"]] },
  { rule: "a key that uses a drawn control has no time", breaks: "a drawn control says when its key went down", file: hands, page: true,
    edits: [["this.caused.at(data) : undefined", "this.caused.at(data) && undefined : undefined"]] },
  { rule: "a gamepad is read once a displayed frame", breaks: "a pad whose stick always moves says when", file: "browser/devices.ts", page: true,
    edits: [["read() }, 4)", "read() }, 4000)"]] },
  // The cursor of a menu in HTML
  { rule: "a cursor goes back when its item comes again", breaks: gone, file: cursors,
    edits: [["Effect.andThen(stand.set(at), was &&", "Effect.andThen(was ? Effect.void : stand.set(at), was &&"]] },
  { rule: "a cursor says nothing when its item is gone", breaks: gone, file: cursors,
    edits: [["was && was.id !== at.id ? moved.emit(at.id as Id) : Effect.void", "Effect.void"]] },
  { rule: "a cursor tells where it starts", breaks: gone, file: cursors,
    edits: [["was && was.id !== at.id ?", "was?.id !== at.id ?"]] },
  { rule: "a key does not tell that the item of a cursor is gone", breaks: gone, file: cursors,
    edits: [["const { at, was = at } = yield* now", "const { at: was } = yield* now"]] },
  { rule: "a cursor loses its column in a shorter row", breaks: column, file: cursors,
    edits: [["row: next, column }, \"key\")\n  }\n  const along", "row: next, column: near(column, items) }, \"key\")\n  }\n  const along"]] },
  { rule: "a cursor keeps the column that it had before it went elsewhere", breaks: column, file: cursors,
    edits: [["column: at === beside ? was.column : at }", "column: was.column }"]] },
  { rule: "a cursor takes every key for one of the first player", breaks: speaks, file: cursors,
    edits: [["does(at, rows, by)", "does(at, rows, by && own)"]] },
  { rule: "a cursor in the branch of a seat takes a click for one of the first player", breaks: speaks, file: cursors,
    edits: [["(seatOf(node) ?? seats[0])", "(seats[0] ?? seatOf(node))"]] },
  { rule: "a cursor has an item twice", breaks: twice, file: cursors,
    edits: [["if (usable.has(id)) throw", "if (usable.has(id) && !id) throw"]] },
  { rule: "a drawn control has the focus beside a cursor", breaks: beside, file: hands,
    edits: [["(!taken || one.node === this.writing)", "(!taken || !one.disabled)"]] },
  { rule: "nobody can write in a drawn field beside a cursor", breaks: beside, file: hands,
    edits: [["(!this.taken || acts?.write !== undefined)", "(!this.taken || acts === null)"]] },
  { rule: "Tab stops at a drawn button beside a cursor", breaks: mixed, file: hands, page: true,
    edits: [["(!this.taken || acts?.write !== undefined)", "(!this.taken || acts !== undefined)"]] },
  { rule: "a cursor takes the focus from a button in its item", breaks: inRow, file: menus, page: true,
    edits: [["!want.contains(now)", "want !== now"]] },
  { rule: "a key leaves the focus in a row of a cursor", breaks: inRow, file: menus, page: true,
    edits: [["(fresh === \"key\" || !want", "(!want"]] },
  { rule: "a mouse takes the focus from a field to the cursor", breaks: inRow, file: menus, page: true,
    edits: [["here && !writes &&", "here && (!writes || fresh === \"element\") &&"]] },
  { rule: "a gamepad takes the focus from a field to the cursor", breaks: inRow, file: menus, page: true,
    edits: [["(fresh !== \"key\" || now !== item && !elementOf(now))", "(fresh !== \"key\" && !elementOf(now))"]] },
  { rule: "a gamepad cannot leave a field that is an item", breaks: "a field that is an item keeps its keys", file: menus, page: true,
    edits: [["now !== item && !elementOf(now)", "!elementOf(now)"]] },
  { rule: "a key cannot leave a drawn field beside a cursor", breaks: mixed, file: menus, page: true,
    edits: [["now !== item && !elementOf(now)", "(now !== item || !elementOf(now))"]] },
  { rule: "the focus comes to a button in a row without the cursor", breaks: inRow, file: menus, page: true,
    edits: [["const item = around(target)\n    if (item && !on(item)) use(", "const item = itemOf(target)\n    if (item && !on(item)) use("]] },
  { rule: "Tab cannot leave a game with a cursor", breaks: "Tab leaves the game after the last item", file: menus, page: true,
    edits: [[" && doc.hasFocus()", ""]] },
  { rule: "a game takes the keys from a cursor of another one", breaks: "two games on one page each choose with the keys that they have", file: devices, page: true,
    edits: [["(item && element.contains(item) ? item : null)", "item"]] },
  { rule: "the focus stays at a cursor behind a drawn dialog", breaks: mixed, file: menus, page: true,
    edits: [["if (item && !typing(now)) now!.blur()", ""]] },
  { rule: "the focus does not come back to a cursor from a drawn dialog", breaks: mixed, file: menus, page: true,
    edits: [["cursors.fresh = \"game\"", "cursors.fresh = undefined"]] },
  { rule: "the focus cannot be at a cursor whose keys something drawn has", breaks: mixed, file: menus, page: true,
    edits: [["if (lost) {", "if (lost || front === undefined) {"]] },
  { rule: "a player who only used a cursor has not played", breaks: mixed, file: cursors, page: true,
    edits: [["      pageOf(node).hands.used = true\n", ""]] },
  { rule: "a click that opens a menu does not give its cursor the focus", breaks: newest, file: menus, page: true,
    edits: [["    hands.used = true\n", ""]] },
  { rule: "nobody hears of an item without an element", breaks: forgot, file: menus, page: true,
    edits: [["if (!want) return miss(front)", "if (!want) return void miss"]] },
  { rule: "an item without an element is told each time the cursor comes there", breaks: forgot, file: menus, page: true,
    edits: [["    told.add(message)\n", ""]] },
  { rule: "a menu that is all drawn is told to have elements", breaks: forgot, file: menus, page: true,
    edits: [["=== node)) return", "=== node && false)) return"]] }
]

sabotage({
  name: "ui", rules, suites: ["packages/arcadekit/test/ui-layout.test.ts", "packages/arcadekit/test/ui-input.test.ts", "packages/arcadekit/test/ui-scroll.test.ts", "packages/arcadekit/test/ui-field.test.ts",
    "packages/arcadekit/test/ui-cursor.test.ts"],
  pages: ["packages/arcadekit/test/browser/ui-input.test.ts", "packages/arcadekit/test/browser/hold.test.ts", "packages/arcadekit/test/browser/ui-field.test.ts",
    "packages/arcadekit/test/browser/press-moment-click.test.ts", "packages/arcadekit/test/browser/press-moment-pad.test.ts",
    "packages/arcadekit/test/browser/ui-cursor.test.ts"]
})
