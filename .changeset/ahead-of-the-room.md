---
"arcadekit": minor
"@arcadekit/jolt": patch
---

A page runs ahead of its room in a game with `authority: "server"` too, on the part of the game that it knows. What a player does shows at once.

```ts
export const Battle = Node.simulation(Field, { input: [Drive, Weapons], authority: "server", shares: [Drive] })
```

- A rule that asks for what the page may not know, or draws a random number, does nothing at all there. Its result comes from the room. `Known.wait` makes a part of a rule wait, and `Known.server` leaves it to the room.
- `shares` tells those who know a player how that player holds the actions of these groups, so their page can walk others on. It never tells of a press or of a message, and it tells only those who know all branches of the player and all nodes that ask for these actions.
- A page that was right about a tick does not run it again. When it was wrong about where something is, it draws that on its way to the right place in a tenth of a second.
- `match.progress` works in such a room.
- `Story.twins` also finds how somebody steers, where a game shares that.
- The number of the protocol went up, so pages and rooms need the same version.
- In such a game, Jolt takes bodies in the order in which they joined, so a page and its room get the same result. Other games are the same as before.

[The guide](https://arcadekit.dev/guides/hidden-information/) says what a page does ahead of the room.
