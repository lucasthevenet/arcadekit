---
"arcadekit": patch
---

A hosted match keeps going when the system clock is set back. `SessionHost.pace` measured the time between ticks with the wall clock, so a time correction of more than a second, or a virtual machine that resumed, could end every match on a server with a `RangeError`. It now uses the monotonic clock. A clock that is set forward no longer makes the match run several ticks at once.
