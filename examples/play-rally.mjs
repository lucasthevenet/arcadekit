import { sessionPage } from "./session-page.mjs"

await sessionPage("rally", "Slipstream", "Rally  /  One shared track",
  "Tap the track or press Space to boost the mint racer.", `
<section aria-label="Matchmaking">
<label>Connection
<select id="scenario" aria-label="Connection scenario">
<option value="race">Local server</option>
<option value="queue-error">Queue unavailable</option>
<option value="bad-snapshot">Invalid snapshot</option>
</select></label>
<button id="play">Find match</button><button id="cancel" hidden>Cancel search</button>
<button id="leave" hidden>Leave match</button><button id="drop" hidden>Disconnect</button>
<button id="end">End run</button>
</section>
<p role="status" id="status">Practice while the queue finds a rival.</p>`)
