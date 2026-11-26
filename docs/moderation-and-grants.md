# Moderation and grants in your game

What your game must expose so the studio can moderate players on the Metaru frontend (Operate › Moderation) and give them things (Operate › Grants), and how the game receives bans, restrictions, warnings, appeals and grants.

Every call here needs a **signed-in player**: pass `accessToken` to `fetchTransport` (web) or `DanboruOptions.AccessToken` (Unity), and use `postgrestRoutes`. The player id the studio sees is the player's Account id, the same id your game passes to `identify`.

## What reaches the game

| The studio does | Where | What your game does |
|---|---|---|
| **Suspends or bans access** to your game, or to all of the studio's games | Moderation | Nothing to build: Metaru refuses the sign-in (`link_game`) and progress saves. Show the reason (below) when sign-in fails. |
| **Restricts** with a type your game declared (for example muting chat) | Moderation | Read it from `moderation.status()` and enforce it yourself. |
| **Warns** | Moderation | Show it; call `moderation.acknowledgeWarning` once the player has read it. |
| **Resets the player's name** | Moderation | Nothing: the name is replaced on the server; read it again with your account call. |
| **Grants** resources, a product's contents or an avatar, to one player or to everyone or an audience | Grants | Read `rewards.pending()`, give the items your own way, confirm with `rewards.claim`. Avatars are given by Metaru at once. |
| Decides an **appeal** | Moderation | Nothing: a lifted restriction leaves `moderation.status()`. |

## 1. Declare the restrictions only your game can enforce

Suspensions and bans of access are built in. Declare anything else your game can enforce, in your own words, in the manifest, and publish it with `danboru publish`:

```js
// no-doctest: a fragment of your manifest
moderation: {
  restrictions: [
    { key: "chat_mute", display_name: "Chat mute", description: "The player cannot send chat messages." },
    { key: "ranked_block", display_name: "Ranked block", description: "The player cannot join ranked matches." },
  ],
},
```

The console's Take action dialog then lists them for your game. A type you remove from the list is retired: restrictions already in force keep it, new ones cannot use it.

## 2. Read the player's status and enforce it

Call `moderation.status()` after sign-in and when your game resumes. Each entry carries `notice` (a subject and a body: the statement of reasons Metaru writes from the studio's decision). Show it as it is.

```js
// doctest
import Danboru, { mockTransport } from "@danboru/web-sdk";
const mock = mockTransport();
await Danboru.init({ apiKey: "app_demo", environment: "staging", transport: mock });
mock.setModeration({
  restrictions: [{ action_id: "mac_1", kind: "restriction", type: "chat_mute", scope: "game", starts_at: null, ends_at: "2026-12-01T00:00:00Z",
    type_label: "Chat mute", reason_label: "Harassment", facts: "Insults in match chat.", notice: { subject: "A restriction on your account", body: "…" }, appeal: null }],
  warnings: [{ action_id: "mac_2", kind: "warning", type: null, scope: "game", starts_at: null, ends_at: null,
    type_label: null, reason_label: "Spam", facts: "The same message many times.", notice: { subject: "A warning on your account", body: "…" }, appeal: null }],
});

const status = await Danboru.moderation.status();          // null when the call failed: keep the last answer
const muted = status.restrictions.some((r) => r.type === "chat_mute");
assert.equal(muted, true);                                  // your chat checks this before sending

for (const w of status.warnings) {
  // show w.notice.subject and w.notice.body; when the player closes it:
  await Danboru.moderation.acknowledgeWarning(w.action_id);
}
assert.equal((await Danboru.moderation.status()).warnings.length, 0);
```

A restriction with `type: "$access"` means the player cannot play here. You will rarely see it in `status()`, because Metaru already refuses the sign-in; when `link_game` fails with the message "this account is restricted in this game", its `hint` is `moderation:<action_id>`: show the player that the account is restricted and how to appeal.

Unity: `await client.ModerationStatus()` returns the same object as a dictionary; `await client.AcknowledgeWarning(actionId)`.

## 3. Let players report other players

Put a Report button where players meet (profiles, chat, the end-of-match screen). Send the reported player's id, a reason key and anything that helps the studio decide, as `context` (your own data, such as a match id or a chat line).

```js
// doctest
import Danboru, { mockTransport } from "@danboru/web-sdk";
await Danboru.init({ apiKey: "app_demo", environment: "staging", transport: mockTransport() });
const r = await Danboru.moderation.report("player-account-id", "cheating", "Wins every round in 3 seconds.", { match: "m_42" });
assert.equal(r.ok, true);                                   // r.duplicate is true when this player already has an open report from you
```

Reason keys: `spam`, `harassment`, `hate`, `cheating`, `impersonation`, `inappropriate_name`, `personal_info`, `illegal`, `other` (needs a note), and any reason the studio added. Up to 20 reports an hour per player; a player restricted in your game cannot report in it.

Unity: `await client.ReportPlayer(playerId, "cheating", note, new Dictionary<string, object> { { "match", "m_42" } })` returns the report id, `""` for a duplicate, or `null`.

## 4. Let players appeal

Every notice ends with a reference (`action_id`). Offer an Appeal button next to the notice; the studio decides on its Moderation page, and a granted appeal lifts the restriction.

```js
// doctest
import Danboru, { mockTransport } from "@danboru/web-sdk";
await Danboru.init({ apiKey: "app_demo", environment: "staging", transport: mockTransport() });
const a = await Danboru.moderation.appeal("mac_1", "I was not in that match.");
assert.equal(a.ok, true);                                   // one appeal per decision
```

Unity: `await client.Appeal(actionId, statement)` returns the appeal id or `null`.

## 5. Receive grants

Grants arrive in the same list as Shing backer rewards. `source` tells them apart: `"grant"` (to this player) or `"campaign"` (to everyone or an audience), with a `note` from the studio to show.

```js
// doctest
import Danboru, { mockTransport } from "@danboru/web-sdk";
const mock = mockTransport();
await Danboru.init({ apiKey: "app_demo", environment: "staging", transport: mock });
mock.setRewards([{ grant_id: "rgr_1", source: "grant", feature_id: null, feature: null, action_id: "mac_9", note: "Sorry about the outage.",
  earned_at: "2026-11-25T12:00:00Z", reward: { kind: "resource", key: "res_soft", display_name: "Soft resource", quantity: 100, image: null } }]);

const given = new Set();                                    // keep what you already gave, with the grant_id, in your save
for (const g of (await Danboru.rewards.pending()) ?? []) {
  if (given.has(g.grant_id)) continue;
  // give g.reward.quantity of g.reward.key your own way, and show g.note
  given.add(g.grant_id);
  await Danboru.rewards.claim(g.grant_id);
}
assert.equal((await Danboru.rewards.pending()).length, 0);
```

A grant to an audience reaches each matching player once, the first time their game reads `rewards.pending()` while it runs, so call it after sign-in and when the game resumes. Each environment is separate: a development build never receives or uses up a production grant.

Unity: `await client.RewardsPending()` and `await client.RewardsClaim(grantId)` (returns `RewardClaim.Claimed`, `AlreadyClaimed` or `Failed`).

## Checklist

1. Declare `moderation.restrictions` for what only your game can enforce, and publish.
2. After sign-in and on resume: `moderation.status()` (enforce your types, show warnings and notices) and `rewards.pending()` (give, then claim).
3. When sign-in is refused as restricted, show the reason and an Appeal button.
4. A Report button where players meet, with `context` the studio can use.
5. An Appeal button next to every notice.
