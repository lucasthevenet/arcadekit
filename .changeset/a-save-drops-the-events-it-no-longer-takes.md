---
"arcadekit": minor
---

A save loads after the game removed an event, or changed an event's schema, while some of its events were waiting to be read, with no migration and no new version. After the game's migrations, the load drops the waiting events of a name the game no longer defines, and each waiting event its schema no longer takes. It keeps the other events of that name. A system or a handler that had read some of an event goes on from where it was among the events kept, and reads none of them twice. The warning that `App.make` and `Save.load` log lists each event the load dropped, how many, and why, with the changes to components.

Such a save was refused with `"store changed"`. A load into an app now meets `"store changed"` only for queued actions that are not in the form an app saves them in. `World.load` still refuses a waiting event it doesn't take.

Nothing breaks. Each save that loaded before loads as it did.
