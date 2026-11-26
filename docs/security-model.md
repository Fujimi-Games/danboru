# Security model

A game build runs on the player's device. The player controls it. Design every decision on that basis. This page says what a forged or modified client can and cannot do against Metaru as designed, and is explicit about what is only a design today.

## What a forged client can do

| A modified client can... | Consequence |
|---|---|
| ignore a knob and use any value in its own memory | Only its own session is affected. Client-side rules are not enforcement. |
| call `get()` and see every `client_visible` value | Never put a secret in a knob value. Odds, prices and unreleased content names are readable if the knob is client-visible. |
| send any events with any properties | Analytics from a client are a **report**, not a fact. Expect noise and fabricated events. Revenue in particular: [events-and-roles](events-and-roles.md). |
| replay or skip `trackPurchase` | Client purchase events can be wrong in both directions. |
| call `register()` with a manifest | In the design this produces `observed` definitions only: it cannot add a knob to the published set or widen a range ([publishing](publishing.md)). |
| send the events a `check: "rule"` achievement counts | A rule achievement unlocks from client events, so a modified client signed in as a real player can unlock it without playing. Rules are fine for cosmetic progress; for anything valuable (many points, an avatar, a reward) use `check: "server"`, reported by your game server after its own check ([declaring-your-game](declaring-your-game.md#4d-achievements-and-avatars)). |
| change its own app version, platform or locale | It may be targeted as another build. Do not use these for security decisions. |
| ignore the consent state it was given | The server also filters by purpose; client consent is a first line, not the only one. **Check with your counsel.** |

## What it cannot do (by design)

- **Publish or widen definitions.** Publishing needs the app secret, which a build never contains.
- **Unlock a `check: "server"` achievement or grant a `game_call` avatar.** Those need a service-account API key with `network.achievement.grant`, which only your game server holds.
- **Credit its events to another player.** An event counts for a player only when it arrives with that player's session token ([accounts](accounts.md)).
- **See other players' values** or the audience rules. Only resolved values for its own identity are delivered; targeting is evaluated on the server.
- **See `client_visible: false` knobs.** They are returned only to the server API with a server key.
- **Change the console-side safety policy.** Duration limits are always enforced by the tool on the operator side; review and approvals are enforced only when the app turns `review_policy` to `game_declared` (default off).

## Server-side resolve for sensitive decisions

Anything that costs you money or grants value must be decided on a server you control, using the **server API** `resolve(identity, key)` rather than a value the client reports:

- gacha odds when pulls grant paid items: mark the table `client_visible: false`, read it on your server, run the draw there;
- prices and discounts: the server applies or verifies the effective price at purchase time;
- entering gated content: check the knob when the player enters, not only when the menu shows;
- maintenance and minimum version: have your API refuse old or blocked clients.

**This server API is specified, not built.** Until it exists you can only follow the rule in your own architecture: do not trust the client for anything that matters.

## The app key and the app secret

- The app key is public. It identifies the game; it grants no write access to definitions.
- The app secret is a developer credential. It never ships in a build or a front-end environment variable. Rotate it if it leaks (the old one stops working at once).
- The CLI reads the secret only from `DANBORU_APP_SECRET` (or its older alias `GJ_APP_SECRET`), never from an argument, and never prints it.

## Data minimisation

The SDK sends: a random anonymous id (in memory until storage consent), app version, platform, locale, time zone, session ids, the events you send, crash name and stack (4 KB), config coverage (key and coded default), and consent records. It sends no email, no IP of its own (the server sees the request IP; contract: truncated at the edge), no fingerprint. Do not put personal data in event properties; mark properties that could hold it with `contains_pii` in your event declarations and review them ([consent-and-privacy](consent-and-privacy.md)).

## Reporting an issue

Report security issues privately through the repository's **Security** tab (Report a vulnerability), not in a public issue.
