---
"arcadekit": patch
---

`arcadekit` no longer lists `@cloudflare/workers-types` as an optional peer dependency, which none of its code uses. Nothing breaks: a game whose Worker names Cloudflare's types installs `@cloudflare/workers-types` itself.
