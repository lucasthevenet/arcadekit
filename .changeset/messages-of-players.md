---
"arcadekit": minor
---

What a player does with data, such as playing a card, is a `Message.player`. It is declared beside the other messages, and a game lists it in `accepts`:

```ts
class Play extends Message.player("Table.Play", { card: Schema.String }) {}

yield* Node.connect(Node.told(Play), ({ card }) => cards.remove(card)) // In the branch of a player
yield* Node.connect(Player.anyone.told(Play), ({ by, data }) => log(by, data.card)) // Everybody's
h.button.on("click", new Play({ card })).children(card) // In a view
Node.simulation(Table, { input: [Pad], accepts: [Play] })
```

It goes with the input of its tick as before: recorded, predicted, rolled back, and heard once. `Seat.tell` sends one from a node of the page, `Input.capture([Play])` holds one back, `Player.drive` lets a bot send some, and `story.tell` and `session.tell` send one in a test or a tool.

**Breaking**

- `Input.choice` is gone. Declare a `Message.player`. With the old ID as its tag, such as `"Cards.Play"`, recordings from before still play.
- `Input.pressed`, `Input.press`, `story.press` and `Input.drive` are for buttons and axes only. `Player.anyone.pressed` and `Seat.anyone.pressed` bring `{ by }`, because a press has no data.
- A node of the page hears no messages. A view calls a method of the node, as in `h.button.on("click", hand.play(card))`.
- `Replica.define` takes `accepts` for the messages, and `input` for buttons and axes.
- `choice` and `maxChoices` of `Property` are `message` and `maxMessages`, and `chosen` of a `Property.Turn` is `told`.
- The types `Input.Choices`, `Input.DataOf`, `Input.Chosen`, `Input.Declared`, `Input.Captures` and `Input.Pressed` are gone.
