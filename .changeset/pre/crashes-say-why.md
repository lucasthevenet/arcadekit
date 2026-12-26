---
"arcadekit": minor
---

A match or a page that crashes now says why.

- When a rule or a policy fails, `SessionHost` closes every link, so clients get a `TransportFailure` instead of a match that stands still. `SessionHost.pace` logs the cause. A connection served after that is closed at once, and `serve` fails.
- `Browser.run`, `Browser.attach` and `Browser.drive` log a rule or a view that throws. The page used to go blank with nothing in the console. An asset that does not load is still a typed error for the page to handle.
