---
"arcadekit": patch
---

Draw the selected tick on the page again when you scrub the inspector's timeline, physics included. Selecting an earlier tick pauses the game on it, and the clock of `Browser.attach` takes the commits to draw as `clock.pause(commits)`.

Fix missed clicks in the inspector's Tree, World and Activity tabs while the game is running.
