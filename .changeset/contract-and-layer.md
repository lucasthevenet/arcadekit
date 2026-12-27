---
"arcadekit": minor
---

What a player can do and which keys do it are two things now. A game declares its actions without a device, and the page brings a table of keys for them:

```ts
// Beside the rules
export const Pad = Input.actions("Pad", { Steer: Input.axis({ steps: 127 }), Boost: Input.button(), Close: Input.button() })

// Beside the page
export const PadKeys = Input.bind(Pad, {
  Steer: [Input.keys("KeyA", "KeyD"), Input.padAxis("LeftX", { deadZone: 0.12 })],
  Boost: [Input.key("Space"), Input.pad("South"), Input.pointerDown()],
  Close: [] // Only a button of the page has it
})
Browser.run(ScreenView, element).pipe(Effect.provide(Input.layer(PadKeys)))
```

An action without a line, a key for an axis and a page without a table for one of its actions do not compile. A test of the rules and a server name no key at all.

- **Several people at one machine** have a table each: `Input.layerSeats([{ controls: [Letters], pad: 0 }, { controls: [Arrows], pad: 1 }])`.
- **A preset** is another table. `keys.use(Arrows)` gives it to the seat, and `keys.reset()` goes back.
- **`Input.pointerDown()`** is the source for a mouse button, a pen or a finger. It counts when the pointer goes down, which `Input.click()` did not say.
- **`Input.pointer("x")`** is where the pointer is on the picture. A mouse keeps its last place there while it is over HTML, so the aim no longer jumps to the middle. A finger counts while it is down, and of several the first one.

**Breaking**

- `Input.axis` and `Input.button` take no sources and no `seats`. Write them in `Input.bind`.
- `input`, `seats` and `pads` of `Browser.run`, `Browser.attach` and `Story.run` are gone. Provide `Input.layer` or `Input.layerSeats`.
- `Input.click` is `Input.pointerDown`.
- `surface`, `zone` and `hover` of a pointer are gone, and the type `Input.Zone`. A pointer is always on the picture. Where a player sees something to touch, use [`h.hold(action)`](https://arcadekit.dev/guides/input/#hold-an-action-with-an-element) or `hold` of a control.
- `keys.rebind` and `keys.sources` are gone. Use `keys.change`, `keys.use`, `keys.slots` and `keys.label`.
- `Input.layerBindings` is `Input.layerStore`.
- `Input.sampler` and `TestDevices.seats` take `controls`, a list of tables, in place of `actions`.
- `UI.Keys` holds the actions and `UI.DefaultKeys` their keys. Give the latter to `Input.layer`.

Action IDs, recordings and the network format stay the same. Saved keys and gamepad buttons load as they are. A saved binding with a `zone` is left out, and its action has the keys of the table again. The [upgrade guide](https://arcadekit.dev/guides/migration/#input) lists each old name beside its replacement.
