# Player accounts (sign-in)

How a player signs in to your game, on the web (`@danboru/web-sdk/accounts`, new in 0.7.0) and in Unity (`com.fujimi.danboru`). Signing in is optional: a game works without it, but a player's achievements, avatars, backer rewards, grants and moderation are tied to a signed-in player, and events are credited to a player only after sign-in completes.

One sign-in works across every game on the same Metaru server: a player who signed in to one game signs in to yours with the same login.

## Two ids, and where each goes

| Id | What it is | Web | Unity | Use it for |
|---|---|---|---|---|
| **login id** (`loginId`) | The player's login on the Metaru server (a UUID), the same in every game | `accounts.current().loginId` | `GJ.Account.LoginId` | `setLogin(loginId)`: events, achievements and rewards are credited to it |
| **account id** (`accountId`) | The player's account in your studio's player pool: the player id your studio sees in the console | `accounts.current().accountId` | `GJ.Account.AccountId` | `identify(accountId)`; the `playerId` of `moderation.report`; your own save data |
| **session token** | Proof of the sign-in, short-lived and refreshed by the module | `accounts.accessToken()` | handled by the package | `fetchTransport({ accessToken })`, so calls are made as that player |

Give the accounts module your Danboru client (`client` option on the web; automatic in Unity) and it calls `identify` and `setLogin` for you after every sign-in.

## Which sign-in methods a player sees

A method appears only when the Metaru server has it switched on. Ask, then show only what is on:

| Method | Switched on by | Web | Unity |
|---|---|---|---|
| Google, Apple, Discord, Microsoft | the server's provider settings (`google`, `apple`, `discord`, `azure`) | `signInWithProvider(provider, { redirectTo })` | `SignInWithProvider(provider)` |
| Email and password | email sign-in | `signUpWithPassword`, `signInWithPassword` | `SignUpWithPassword`, `SignInWithPassword` |
| Magic link (an emailed sign-in link) | email sign-in | `sendMagicLink(email, { redirectTo })` | `SendMagicLink(email)` |
| Guest (play now, sign in later) | anonymous sign-in | `signInAsGuest()` | `SignInAsGuest()` |

`accounts.methods()` (Unity: `Methods()`) reads the server's public sign-in settings (`GET {api}/auth/v1/settings` with the public API key) and answers `{ password, magicLink, guest, providers }`, where `providers` lists only the providers that are on. **Today the server has email (password and magic link) and guest switched on; Google, Apple, Discord and Microsoft are added as Fujimi registers them.** Never hard-code a button list: read `methods()` at start.

## Web

```js
// no-doctest: needs a real Metaru server and a browser (sign-in redirects and storage)
import Danboru, { fetchTransport, postgrestRoutes } from "@danboru/web-sdk";
import { createAccounts } from "@danboru/web-sdk/accounts";

const API_URL = "https://metaru.fujimi.games";
const API_KEY = "public-api-key";            // the server's public API key
const APP_KEY = "app_xxxxxxxx";              // your game's key for this environment

const accounts = createAccounts({ apiUrl: API_URL, apiKey: API_KEY, appKey: APP_KEY, client: Danboru });

await Danboru.init({
  apiKey: APP_KEY,
  transport: fetchTransport({
    endpoint: API_URL,
    headers: { apikey: API_KEY, Authorization: "Bearer " + API_KEY },
    routes: postgrestRoutes({ appKey: APP_KEY }),
    accessToken: () => accounts.accessToken(),   // the signed-in player's token, or null
  }),
});

await accounts.handleRedirect();   // on every page load: finishes a magic link or provider return; null when this load is not one
accounts.onChange((player) => { /* null when signed out; otherwise { loginId, accountId, handle, guest, email? } */ });

const methods = await accounts.methods();          // show only these buttons
```

Options of `createAccounts`: `apiUrl`, `apiKey` (the server's public API key), `appKey`, and optionally `storage` (where the session is kept; default `localStorage`, or memory when storage is blocked), `client` (a Danboru client to keep in step), `platformKey`, `buildVersion` and `manifestHash` (client details recorded when the player is linked to your game), and `fetch`, `location`, `navigate`, `history` for tests. The module has its own entry point, so a game that does not sign players in does not load it. It also exports `PROVIDERS` (the provider keys it knows) and `AccountsError`.

| Call | Result |
|---|---|
| `methods()` | `{ password, magicLink, guest, providers }` |
| `signUpWithPassword(email, password, { redirectTo? })` | `{ status: "signed_in" }`, or `{ status: "check_email" }` when the server asks the player to confirm the address first (the link returns to `redirectTo`, default the current page). Called while a guest is signed in, it upgrades the guest |
| `signInWithPassword(email, password)` | `{ status: "signed_in" }` |
| `sendMagicLink(email, { redirectTo })` | `{ status: "check_email" }`; the player finishes by opening the link **in the same browser** (the link is tied to it) |
| `signInWithProvider(provider, { redirectTo })` | `{ status: "redirecting", url }` and leaves the page for the provider; the return is finished by `handleRedirect()`. While a guest is signed in, it upgrades the guest |
| `signInAsGuest()` | a guest login, no email; with a session already open, it keeps that player |
| `handleRedirect()` | call once on page load; finishes a magic-link, confirmation or provider return and answers the player, or `null` when this load is not a return (a session kept from an earlier visit is restored and the client kept in step, without `onChange`) |
| `upgradeGuest({ email, password })` or `upgradeGuest({ provider, redirectTo })` | turns the current guest into a full account and keeps its progress: `{ status: "signed_in" }`, `{ status: "check_email" }` (still a guest until the address is confirmed) or `{ status: "redirecting", url }` |
| `signOut()` | signs out, also when offline. With `client`, it calls `setLogin(null)` and `reset()` on it, so the next player on the device starts with a fresh anonymous id; without it, do both yourself |
| `current()` | `{ loginId, accountId, handle, guest, email? }` or `null` |
| `accessToken()` | the session token for `fetchTransport({ accessToken })`, refreshed shortly before it expires; `null` when signed out |
| `refresh()` | renews the session now and answers `current()` |
| `onChange(callback)` | called after the game is linked to the player, never before; returns an unsubscribe function |

Errors are thrown as `AccountsError`: its `message` is a plain sentence you can show the player, such as "Email or password is wrong." or "This sign-in method is not switched on.", and its `code` is the server's code for your own logic.

**Sign-in completes in two steps.** The server signs the player in, then the module links the player to your game (`link_game`, which creates the player's account in your studio's pool on first sign-in and records the client's SDK version and platform). Only then does `onChange` fire and does the module call `setLogin(loginId)` and `identify(accountId)` on your client. Without `client`, make those two calls yourself in `onChange`. Start anything that needs the player (achievements, rewards, moderation) from `onChange`.

### Guest first, account later

A guest plays at once with no form. Their progress, achievements and rewards belong to the guest login. Offer `upgradeGuest(...)` from your settings or after a milestone: the same login gains an email and password, or a provider, and keeps everything. If that email or provider already belongs to another account, the upgrade is refused with an error sentence. In Unity, signing a guest in to an existing account can merge the guest's profile into it (`MergePrompt`, see the package README).

## Unity

The same methods are on `GJ.Account` and on the static `Danboru` facade: `SignInWithPassword`, `SignUpWithPassword`, `SendMagicLink`, `SignInWithProvider` (opens the system browser and returns through your game's deep link, the same redirect as before), `SignInAsGuest`, `UpgradeGuest`, `SignOut` and `Methods()`. Each is `async` and returns a `Task`.

- `GJ.Account.LoginId` and `GJ.Account.AccountId` are public; both are `null` until the game is linked to the player.
- `GJ.Account.Changed` fires only after the game is linked to the player. The facade calls `SetLogin` itself at that moment, so every event after `Changed` is credited to the player.
- Events sent before `Changed` (on the title screen, during sign-in) are stored but not credited to anyone.

Details and the deep-link setup: the package README, *Accounts*.

## Events count only after sign-in completes

Each event carries the login it happened under, and Metaru credits an event to a player only when it arrives with that same player's token. So:

- events from before sign-in are stored for your reports but are **not** credited to the player, and are not credited later either: a rule achievement does not count them when the player signs in afterwards;
- events queued under one player and sent after another signed in on the same device are not credited to the second;
- a guest is a real login: a guest's events count, and keep counting after `upgradeGuest`.

Sign the player in (or start a guest) before the play you want to count.

## Return addresses (`redirectTo`)

A magic link, an email confirmation and a provider sign-in end by sending the player back to an address in your game. The server sends players only to addresses on its **allowed list**; any other `redirectTo` is refused or replaced by the server's default page.

**Ask Fujimi to add your game's address** before you use these methods: every address you use, including your development and staging builds (for example a local development address and your staging site). Unity games use their deep-link address. Password sign-in and guest play need no return address.

## Magic links and confirmation emails need deliverable email

A magic link, and the confirmation email of a password sign-up, are emails the server sends. **The Metaru server can for now send email only to addresses that have been approved one by one; this lasts until its production email sending is switched on.** Until then a magic link or confirmation email does not reach an ordinary player. Plan for it: offer guest play and, where it is on, password sign-in; test the email flows with an approved address; ask Fujimi whether production email is on before you rely on them.

## One sign-in client per page

Do not run two sign-in clients for the same Metaru server on one page (for example this module and your own `supabase-js` client). Both read the sign-in return from the address bar and race for it; the loser shows a failed sign-in, and the two keep separate sessions that drift apart. Use the accounts module only. If you must keep another client, give it its own `storageKey` and `detectSessionInUrl: false`, and let only `accounts.handleRedirect()` finish returns. (The module keeps its own session under keys starting with `danboru-auth:`.)

## Games with their own backend

Your game server sees the ids the game sends it (`accountId`, `loginId`), but **Metaru offers no call yet that lets your server verify a player's session token** on its own. Until it does:

- treat an id your server receives from the game as a claim, not a proof;
- for anything valuable (an achievement worth points, an avatar, an unlock bought with money), decide on your server from your own records and report it with your service-account API key (`check: "server"` achievements, `game_call` avatars; see [declaring-your-game](declaring-your-game.md#4d-achievements-and-avatars));
- keep secrets (the app secret, service-account keys) on your server only, never in the game.

Ask Fujimi if your game needs server-side token checks; it is an open item.
