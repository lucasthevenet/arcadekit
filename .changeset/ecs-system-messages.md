---
"arcadekit": minor
---

List messages in `sends` on an ECS system to send them to the node that holds the world, which hears them with `world.heard(Message)` before the next system runs. To tell the page and policies too, pass a message on with `Node.connect(world.heard(Message), Node.announce)` and list it in `emits` of the game. These replace `messages` and `events` on a system.
