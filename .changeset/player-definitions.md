---
"arcadekit": minor
---

Store `Player.Id` in ordinary game state and read `$.inputOf(id)` in scene updates, steps and ECS systems. A disconnected or unassigned player gives neutral controls. Get the sender ID from `$.player.member` and use `Player.Id.make(value)` for custom rosters.
