# Danboru SDK reference

Start with the [README](../README.md). This page covers behavior a game may need to rely on.

## Setup without the settings asset

`GJ.Init(new GJConfig { ApiUrl = "…", AnonKey = "…", AppKey = "…", RedirectUrl = "…" })` skips the asset. On this path set `RedirectUrl` yourself (its fallback, `gamejarvis://auth`, is shared by every game), and `Runtime`, `BuildVersion` and `ManifestHash` are sent only if you set them. `GJ.Init(config, transport, store)` takes your own `IHttpTransport` and `ISessionStore` (tests, non-Unity hosts). The core is UnityEngine-free; Unity-only code is under `#if UNITY_5_3_OR_NEWER`.

## Sign-in

- Methods: guest (`SignInAsGuest`), email and password (`SignInWithPassword`, `SignUpWithPassword`), an emailed sign-in link (`SendMagicLink`) and providers (`SignInWithProvider`). Each one works only when the server has it switched on; `Methods()` reads the server's public auth settings (`GET /auth/v1/settings`) and says which. A method that is off fails with "This sign-in method is not switched on."
- Errors from these methods carry a sentence a player can read in `Message` ("Email or password is wrong."); `Code` stays the server's and `ServerMessage` keeps the server's text for logs.
- `UpgradeGuest(email, password)` sets the email first, then the password: the server refuses a password on a guest without an email. If the server waits for the address to be confirmed it returns `CheckEmail` with no password set; after confirming, `RefreshAsync`, then `SetPassword`.
- Providers, emailed links and confirmation links return through the return link with a code (PKCE); finish with `HandleCallback`. The verifier is kept on the device that started the sign-in, so a link opened on another device cannot finish it.
- `link_game` runs after every sign-in (source `signup` for a new account, `login` otherwise). `LoginId` and `AccountId` stay null, and `Changed` does not fire, until it succeeded. `Current` may already hold the new login during the call.
- With `Danboru.Init` also started, the runtime follows the account: `SetLogin(LoginId)` runs at `GJ.Init`, at `Danboru.Init` and before `Changed` handlers, and events carry the player's token unless `DanboruOptions.AccessToken` is set. Events queued before the sign-in finished are not credited to the login. A sign-out calls `DanboruClient.Reset()` (new anonymous id and session).
- Tokens refresh 60 s before expiry and once after a 401. A refresh that fails with 429, a timeout or 5xx keeps the session; only a rejected refresh token signs the player out.
- Signing out a guest drops the device-bound guest account's session for good.
- With the settings asset, the return link defaults to one URL scheme per game (the game ID with `_` turned into `-`: `gj-app-xxxxxxxx://auth`), so two installed games never share one.

## Accounts, studios and consent (0.3.0)

- One login per person; one account per studio player pool. `Current.AccountId` is the account in this game's studio, so two studios never see the same id for one player. Use it as the player id.
- After a sign-in the SDK loads the account and keeps it on the device per game and login (at most four logins), so a restart restores `AccountId`, `Country`, `AgeBand` and `ConsentStatus` without a request. They are refreshed on sign-in and `RefreshAsync`. Sign-out removes them from the device.
- A restored session with nothing on the device (first start after updating from 0.2.0) has a null `AccountId` until the first SDK call, which loads it first. That load is part of the restore and does not fire `Changed`. `Changed` never reports a signed-in account whose id is not known yet.
- `SetCountryAndAge(country, ageBand)` stores an ISO 3166-1 alpha-2 country and a band key, never a birth date. The server compares the band with that country's consent age and returns `ConsentStatus`: `below`, `at_or_above`, or `unknown` (country or band missing). Under the consent age, or while unknown, turn off social features and marketing. The consent ages are server data, under legal review before launch.

## Account.Changed

Fires with `Current` (null when signed out) when the account ID or its status changed during an SDK call: sign-in, merge, sign-out, a session the server stopped accepting, and linking a provider when the server changes the guest's status. Adding a provider to the same account without a status change does not fire it; read `Current` after `HandleCallback`. It fires once, when the SDK call ends and its state is saved, so a merge reports only its outcome and a handler may call the SDK. It does not fire for the account restored at start: read `GJ.Account.Current` after `Init`. Each handler runs separately; one that throws goes to `GJConfig.HandlerError` (Unity: `Debug.LogException`) and the rest still run.

## Merging a guest into an existing account

`SignInProvider(key, existingAccount: true)` from a guest starts a merge. `GJ.Account.MergePrompt` may return, per game, `existing`, `guest` or `rules`; left null, the strategies registered for each game apply.

- While the merge runs, the guest session and the merge ticket are saved in the session store under `gj.merge`. If the claim fails, the server is asked (`merge_status`) whether it went through anyway; if not, the new session is logged out locally, the guest is restored and the claim's error is rethrown. If the rollback itself fails (offline, rate limit), the error carries `RollbackError` and the record stays.
- A remaining record (app killed mid-merge, or a failed rollback) is settled when the client starts and before each public call: claimed → stay on the existing account; ticket pending and no game needs the player's choice → claimed with the registered strategies; otherwise the guest is restored. If the guest's token is dead, `guest_session_lost` is reported and the record is dropped once the ticket can no longer be claimed.

## Client details

Every request sends `X-Client-Info: danboru-unity/<version>`. `link_game` also records the runtime (`Application.platform`), build version (`Application.version`), the manifest hash the build was published with and, if the game sets `GJConfig.PlatformKey`, its registered platform key. Nothing else is added to the SDK's payload. The HTTP layer still sends what every request carries (the IP address and the platform's default request headers, which can include a user agent).

## Errors

`GJException { Code, Message, HttpStatus }`. Codes come from the server (contract) or from the SDK:

| SDK code | When |
|---|---|
| `network_error` | No response (offline, timeout). |
| `bad_response` | The server answered with something that is not a usable JSON body (for example a captive portal page). |
| `not_signed_in` | The call needs a session. |
| `session_changed` | The signed-in account changed during the call; the request was not sent again. |
| `missing_code`, `no_pending_auth`, `exchange_failed`, `link_failed` | A return link (provider, emailed link, confirmation) that cannot be completed. |
| `provider_disabled` | `SignInWithProvider` or `UpgradeGuest` with a provider the server has not switched on. |
| `not_guest` | `UpgradeGuest` while signed in to a full account. |
| `no_return_link` | A sign-in that must come back to the game (provider, `Link`, emailed link) with no `RedirectUrl` set. |
| `invalid_choice` | `MergePrompt` returned a value other than `existing`, `guest` or `rules`. |
| `merge_needs_choice` | A merge left unfinished (app killed) needs the player's choice; the guest is restored. |
| `guest_session_lost`, `rollback_failed` | A merge rollback could not restore the guest (see above). |

## Testing the SDK

- In the Metaru repository, `danboru/tests` runs the core against fakes and a local backend (`dotnet run`).
- Use PlayMode tests for `Danboru.Init(options)`: it creates a `DontDestroyOnLoad` object, which fails in EditMode. In EditMode, start with `Danboru.Init(options, transport, store)` and `GJ.Init(config, transport, store)`, and drive the runtime with `Danboru.Client.Tick()`.
- Editor tests in `Tests/Editor` run in a project that lists `com.fujimi.danboru` under `testables`. The live publish test reads `GJ_TEST_APP_KEY`, `GJ_TEST_APP_SECRET` and `GJ_ANON` and is skipped without them.
