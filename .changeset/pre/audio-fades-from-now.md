---
"arcadekit": patch
---

Fades of a bus or a voice start from the current gain. In Chromium a fade counted from the last change of the gain, so one that began seconds later jumped most of the way at once. This also affects ducks, `Audio.snapshot` and the crossfades of `Audio.music`.
