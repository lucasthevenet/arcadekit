---
"arcadekit": minor
---

An accessor that `each` handed out throws, naming its component, when it is read or written after the loop returned or its callback threw. Before, it went on reading and writing the row the loop ended on, the last entity the loop visited, and nothing said so. When it returns, the loop leaves its rows at one that no column has, which refuses: one assignment a row, with nothing to bind again at the next call, and the getters and setters still check nothing. A loop whose callback is not inlined, as in a game of many systems, costs what it did. A loop whose callback is inlined, as in a program of one system, measures 2% to 8% slower, by the loop and the machine. A loop after a change of the world's entities is 13% to 60% faster, since the change no longer retracts what `each` handed out. Inside the loop, an accessor kept from an earlier entity still reads and writes the current one. `single()` is not affected: its accessors outlive the call, until the world's entities change.

**Breaking**

- An accessor kept past the `each` that handed it out throws where it read and wrote. Keep the entity's id and read it again with `world.get`, or take the one entity a query matches with `single()`.
