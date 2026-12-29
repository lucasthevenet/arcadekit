# One cursor for a menu in HTML

Status: **built.** This is U18 of [#973](https://github.com/lucasthevenet/arcadekit/issues/973). "Today" is fe83f91. The guide is [Build a menu](../../apps/docs/src/content/docs/guides/ui.md#build-a-menu).

## In short

1. A node of the page owns the cursor: `yield* UI.cursor(["play", "options"])`. A view says which element stands for which item: `h.item(menu, "play")`.
2. Keys and a gamepad move it with `UI.Keys`. A mouse, a finger, Tab and a screen reader use the same one.
3. The browser's focus follows the cursor, and the cursor follows the focus. So there is one place on the screen, and a screen reader hears of it.
4. The list says the shape of the menu. An item by itself is a row, and a list in the list is a row of several. A key table and a song list need no other option for the keys.
5. A menu takes `UI.Keys` from the game behind it, and the newest menu has them. So Escape closes one menu and not two.
6. A test plays all of it without a browser, with `story.press(0, UI.Keys.Down)`.

## The cause

A page has two things that look like a cursor, and neither is enough.

| | Has a place | Hears a gamepad and bound keys | One for each seat | In a test without a browser |
| --- | --- | --- | --- | --- |
| The browser's focus | Yes | No | No, a document has one | No |
| An index in a node, as in Feral Frets | Yes | Yes | Yes | Yes |

So Feral Frets keeps an index, and the focus of the browser is somewhere else. Tab and a screen reader have a second cursor, with a second look in CSS. After Tab, Enter clicks the button with the focus, while the look of the game is on another item.

A game cannot join the two from outside. The page decides in `browser/surface.ts` whether Enter on a button belongs to the browser or to the player's bindings, and a node has no element to focus.

A control drawn on a canvas has all of this. `Hands` owns its focus, and an element of the page follows it. `Hands` can find the next control because the layout is its own. The layout of HTML belongs to the browser, and a test has none.

## The API

```ts
// arcadekit/ui

/** From the top down. An item by itself is a row of its own. What is left out cannot be used now. */
type Rows<Id extends string> = readonly (Id | readonly Id[])[]

/** In the `make` of a node of the page. It asks for an `Input.layer` with `UI.Keys`. */
const cursor: <const Id extends string, R = never>(
  items: Rows<Id> | Effect<Rows<Id>, never, R>,
  options?: { readonly start?: NoInfer<Id> | undefined }
) => Effect<Cursor<Id>, never, Making | Current | OnPage | Wiring | Deferred<R> | EachListens<IdsOf<typeof UI.Keys>>>

interface Cursor<in out Id extends string> {
  readonly at: Effect<Id | undefined>                                  // nothing, while there are no items
  readonly moved: Heard<Id>                                            // also when its item went away
  readonly chosen: Heard<{ readonly id: Id; readonly by: Seat.Id }>    // the cursor is there already
  readonly turned: Heard<{ readonly id: Id; readonly way: -1 | 1 }>    // Left or Right on a row of one
  readonly go: (id: Id) => Effect<void>
  readonly choose: (id: Id) => Effect<void>
  readonly turn: (id: Id, way: -1 | 1) => Effect<void>
}

// arcadekit/browser, on the `h` of Browser.node

/** The attributes of an element that stands for an item. */
readonly item: <Id extends string>(
  cursor: Cursor<Id>, id: NoInfer<Id>, options?: { readonly click?: "choose" | "go" }
) => Readonly<Record<string, string>>
```

`by` is the seat that chose, as `pressed` of a drawn button says it. Two people who share a menu need it.

The element at the cursor has the attribute `data-cursor`, so one rule of CSS is enough: `[data-cursor] { … }`. An item that the list leaves out is `aria-disabled`.

Three things do not compile: an id that the menu does not have, a page without keys for `UI.Keys`, and a game that asks for a cursor.

## What a game writes

These are the menus of Feral Frets. They are cut from [the fixture](../../packages/arcadekit/test/fixtures/menus/menus.ts) that the tests play.

**The title** remembers its item, and has one sound for each signal. The pause, "failed" and "could not load" menus are the same with other items. A pause that stops everything adds `Seat.anyone.capture("all")`, as today.

```ts
const menu = yield* UI.cursor(["songs", "options", "keys"], { start })
yield* Node.connect(menu.moved, id => Effect.andThen(tick.play(), app.place.set(id)))
yield* Node.connect(menu.chosen, ({ id }) => app.go(id))

h.button.attrs(h.item(menu, "songs")).children("Songs")
```

**The options.** Left and Right turn the row. The buttons for less and more do the same. "Share" is there only online.

```ts
const rows = ["volume", "calm", "share", "back"] as const
const menu = yield* UI.cursor(Effect.map(online.get, on => rows.filter(id => on || id !== "share")))
yield* Node.connect(menu.turned, ({ id, way }) => id === "volume" ? volume.update(n => clamp(n + way)) : …)

h.div.attrs({ role: "slider", "aria-label": "Volume", "aria-valuenow": String(volume), …, ...h.item(menu, "volume") }).children(
  h.button.attrs({ tabindex: "-1" }).on("click", menu.turn("volume", -1)).children("−"), String(volume),
  h.button.attrs({ tabindex: "-1" }).on("click", menu.turn("volume", 1)).children("+"))
```

**The key table** is two rows. While a seat waits for a key, the next one is the answer and moves nothing.

```ts
const menu = yield* UI.cursor([["Green", "Red", "Blue", "Orange"], ["reset", "done"]])
yield* Node.connect(menu.chosen, ({ id }) => id === "done" ? back : id === "reset" ? keys.reset() : keys.listen(Frets[id]))
```

**The song list.** A mouse that passes does not start a preview. A click goes to a song, and a click on the song at the cursor plays it. The two buttons are the last row, so a gamepad reaches them too.

```ts
const menu = yield* UI.cursor([...songs, ["back", "stage"]])
yield* Node.connect(menu.moved, id => preview(id))
yield* Node.connect(menu.turned, ({ way }) => level.update(n => clamp(n + way)))

h.button.key(id).attrs(h.item(menu, id, { click: "go" })).children(title)
h.button.attrs(h.item(menu, "stage")).children("Go on stage")       // One click is enough here.
```

**The tap test** is a node of its own in the options, with a cursor of one item. It is newer, so it has the keys until it closes.

**The menu of one person.** In a branch of `Seat.each` or `Seat.group` the same line hears that seat alone. Two people can each have a menu.

| Feral Frets today, read from its published bundle | With this |
| --- | --- |
| `Choices`, a node with an index, five handlers and three signals | `UI.cursor` |
| `Menu.Up`, `Down`, `Left`, `Right` and `Confirm`, with bindings | `UI.Keys`, with `UI.DefaultKeys` or a table of its own |
| `pointermove` and `click` on each button | `h.item` |
| Two looks, `.on` and `:focus-visible` | `[data-cursor]` |

## Who owns what

| State | Owner | Written |
| --- | --- | --- |
| The item that a cursor is at, and its row | A state of the node that made it | By `UI.Keys` in the tick, by `go`, `choose` and `turn` at once, and in the next tick when its item went away |
| What can be used now | The game, in `items` | The cursor asks each time, and keeps no copy |
| The item to begin with next time | The game, with `moved` and `start` | By the game |
| Which cursor was used last | `Cursors` of the page | With every use |
| Who gets the keys | The routing of the page, as for each capture | Once per tick |
| `document.activeElement` | The browser | After each tick the page brings it to the cursor in front |

Each way in ends in the same three Effects. A mouse over an element is `go`, its focus is `go`, and a click is `choose`. They pass `page.raise`, as a click in any view does, so a menu that holds everything back also holds these back.

**An item that goes away.** The cursor goes to what took its place, and `moved` tells of it once, in the next tick. So a preview never plays a song that is gone. The cursor stays there when the item comes back. While there are no items at all it keeps its place, and nothing is told.

**Cancel.** The node of the cursor holds back all of `UI.Keys`, `Cancel` among them. So `Cancel` is heard in that node or below it, and not in a node above. A menu listens for it where it makes its cursor.

**When the page takes the focus.** Never before a player has used the page, so a game in a page of text does not scroll that page. After that:

| The focus is | The page brings it to the cursor |
| --- | --- |
| On nothing | Yes, while the document has the focus. After Tab has left the frame of the game it does not come back by itself |
| On another item | Yes |
| On a button beside the menu | Once a cursor is used |
| On a button inside of the item at the cursor | Once a key or a gamepad moves, turns or chooses |
| In an HTML field that a player writes in | No, also when somebody else moves the cursor with a gamepad |
| In a field that is an item itself, or in a drawn field | Once a key or a gamepad uses the cursor |
| Outside of the game | No |

When a menu loses its keys, such as to a drawn dialog over it, its item gives up the focus, so the dialog can have it.

**Enter and Space on an item are keys of the player.** The browser does not click with them. So a player who binds another key to `UI.Keys.Accept` uses that one, and Enter of the second person does not press a button of the first.

## How it behaves

| What happens | What the cursor does |
| --- | --- |
| Up or Down | It goes to the next row, and round at the ends. In a shorter row it goes to the last item, and the row after that is entered where it was before |
| Left or Right in a row of several | It goes to the neighbour, and round at the ends |
| Left or Right on a row of one | It stays, and `turned` is told |
| `Accept` on a key or a gamepad | `chosen` |
| A mouse moves over an item | It goes there. With `click: "go"` it stays |
| A click or a tap on an item | It goes there, and `chosen`. With `click: "go"` the first one only goes there |
| A click on a button inside of an item | The button has it, and nothing is chosen |
| Tab to that button, and Enter | The same. The focus stays on the button until a key moves or turns the cursor |
| The item at the cursor goes away | It goes to what took its place, and `moved` is told once |
| A click of a screen reader | `chosen` at once, also with `click: "go"` |
| Tab, or a screen reader moves the focus | It goes there |
| The list scrolls under a mouse that rests | It stays with the keys |
| The list is longer than its box | Keys and a gamepad bring the item into sight. A mouse scrolls nothing |
| A second menu opens | The second one has the keys and the focus. The first one can still be clicked |
| That menu closes | The first one has both again, at its old item |
| A menu with `capture("all")` opens | The elements of the first one do nothing, and Tab passes them |
| A match runs behind the menu | Keys that are also `UI.Keys` go to the menu, and all others to the match |
| Two seats have a menu each | Two elements have `data-cursor`. The focus is at the one used last |
| Several presses of a key in one tick | One press, as everywhere |
| Two cursors in one node, or an item that is listed twice | It throws, and says which node |

## How an author tests it

```ts
const story = yield* Story.run(AppView).pipe(Effect.provide(Input.layer(UI.DefaultKeys)))
yield* story.press(0, UI.Keys.Down)
expect(yield* story.look(Title, title => title.menu.at)).toBe("options")
yield* story.click(Title, title => title.menu.choose("songs"))   // What a click on that element does.
```

A story does not draw HTML. So it does not see that a view forgot an item, or named it for the wrong element. The page in a browser sees the first one, and [warns](#limits).

## `Focus.group`

It is gone, and `Focus` of `arcadekit/accessibility` with it. It had the same task, and it knew no bindings, seats, captures or tests. Its only user in the repository was its own fixture, the Bell Garden, which has a cursor now. A page without nodes loses it. So does a player who used `Home` and `End`, which are not among `UI.Keys`.

## Limits

- **The list and the view can disagree.** The author writes the order twice: in `items`, and in the view. An item without an element can still be reached with a key, and then nothing shows it. When the cursor stays there for 30 ticks, the page logs a warning with the node and the item, once. It says nothing of a menu without any element, because that one can be all drawn.
- **From right to left** the author turns the rows round, because a node does not know the direction of the page.
- **A field or a range input as an item** keeps the arrows for itself while it has the focus. Use a row with `turned`, as the volume above.
- **Drawn controls in the node of a cursor, or below it,** get no keys, and Tab passes them. The cursor has the keys. A mouse and a finger still use the controls, and a player can still write in a drawn field there. A drawn dialog in a node of its own that captures has its keys, as always.
- **`on("click")` on an item** does not run for a key or a gamepad. Use `chosen`. For the same reason Enter does not follow a link that is an item.
- **Every item is a stop of Tab**, as each drawn control is. In a list of 200 songs that is long.

## How it was chosen

Three designs were made apart from each other, each with a prototype and its own tests. All three came to the same core: a node owns the cursor, a mark says which element stands for which item, and the focus of the browser follows.

A judge then ran 25 scenarios without a browser and 54 in Chromium on all three. The judge was not from another vendor, because none was set up here. So the designs and the judge may share blind spots.

| | What is different | Score of 30 | What the scenarios showed |
| --- | --- | --- | --- |
| A | `UI.choices({ items, columns })`. Nothing is held back from a menu behind | 18 | Escape and the arrows reach both menus. A held Enter chooses six times. `columns` cannot say a row of four and a row of two |
| **B, the base** | `UI.cursor(rows)` in the node of the menu, which holds back `UI.Keys` | 24 | A lost item was not told, and the cursor jumped back when the item came back |
| C | `UI.Menu.add(name, { items })`, a child node of the menu | 24 | Escape reaches both menus, because a child cannot take it from its parent. A lost item was right |

B is the base for its owner. The node that makes the cursor is the node of the menu, so it can hold back `Cancel` and still hear it. A check of our own had shown the same before the judge was done.

**Taken from C:** a lost item is told with `moved`, an item listed twice throws, the column is kept through a shorter row, and a button inside of an item keeps the focus.

**Taken from A:** `chosen` says the seat. So the step of `turned` is called `way`, because `by` means who everywhere else.

**Repaired after the judge,** because all three or the base had it wrong:

- Drawn controls below a cursor took `Accept` while an item of HTML was shown as the one to choose.
- Another page of arcadekit on the same document could swallow Enter.
- Tab from the last item came back by itself. In a frame with something after it a player could not get out.
- A drawn dialog over a menu had the keys, and the focus stayed on the item behind it.

**Not taken:** a state of the caller as the place of the cursor (A). `start` and `moved` do the same with one line more.

## Alternatives not taken

| Who owns the cursor | How it would look | Why not |
| --- | --- | --- |
| **The browser.** The focus is the cursor | `h.button.attrs(h.stop())`, and the page looks for the nearest element that way | It is the shortest to write. But a document has one focus, so two people cannot have a menu each. Moving would need the layout, so no test without a browser could press Down. A song list needs the item in a node anyway, for its preview |
| **`Hands` of the page.** HTML joins the drawn controls | Each element registers a rectangle, as a drawn control does | One set of rules for both. But the rectangles come from the DOM a frame late, and a test has none. `Hands` also keeps one focus for all seats |
| **The view.** `Focus.group`, given bound keys | `h.menu(…)`, with its state in the component | The node cannot ask where it is, so a preview, a remembered item and a level of difficulty would each need a message back |
| **A component**, `UI.Menu.add("Menu", { items })` with a view of its own | A list of names and Effects | It fits the title and none of the four other menus |

Smaller choices:

- **Rows and not `columns: 4`.** The key table has a row of four and a row of two.
- **Signals and not a handler for each item.** A list of songs has one handler. A title can write `menu.chosen` with a record of Effects in one line.
- **`start` and `moved`, and no state that the caller owns.** It is one line more for the title, and one idea less for the rest.
- **`data-cursor` and not `aria-current`.** The focus is there, so a screen reader says it already.
- **`click: "go"` in the view and not on the cursor.** Two elements of one menu differ in it: a song and "Go on stage".

## What was checked

- **Without a browser:** 11 tests play the menus above, two seats, and items that come and go. All 1,737 tests of the unit suite passed.
- **In Chromium:** 13 tests with real keys, a real mouse, real touches over CDP and a made-up gamepad. All 214 tests in the browser folder of the package passed. An earlier run of the prototype, beside a build, failed once in `press-moment-click.test.ts`. It did not fail again in five runs alone, three of them under load.
- **End to end:** all 61 tests. The Bell Garden plays its melody with the cursor, also from right to left and with a gamepad.
- **The scenarios of the judge** ran again on the finished cursor, before the warning came, all 79. What differs from the base is what this document says.
- **The tests notice.** `sabotage-ui.ts` has 29 new rules. Each breaks one part of the build, and a test catches each.
- **Tab** also ran in a plain Chromium with real keys and no test driver, because Playwright says that every page has the focus. It leaves the game on a page of its own, in a frame, and in a frame with a button after it.
- **The cost**, for a menu of 200 items in Chromium: about 0.3 ms for a tick and its drawing, and about 0.2 ms when the view marks nothing. This is one run on software rendering.
- **The example of the guide** was compiled and played, and gives what the guide says.
- **Types:** a contract with the three lines that must not compile.
- **Not tried:** Safari, Firefox, a phone, a real gamepad, a real screen reader, and Feral Frets itself.

## Decided

1. **`Focus.group` goes**, in this change and without a time in between. The package is an alpha, and two ways to do one thing would be a question in each menu.
2. **Every item is a stop of Tab**, as each drawn control is. The other way is one stop for each menu, as ARIA describes it for menus. Nobody has asked for it yet, and `h.item` could do it later without a change for its callers.
