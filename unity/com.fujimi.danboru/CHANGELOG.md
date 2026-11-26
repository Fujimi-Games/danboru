# Changelog

All notable changes to this package. Format: [Keep a Changelog](https://keepachangelog.com/en/1.1.0/); versions follow [Semantic Versioning](https://semver.org/). Before 1.0.0, a minor version may break the API.

## [0.6.0] - 2026-11-26

### Added
- **Store page** in the game details asset: pitch, status, store description, features, tags, Steam, itch.io and Epic links (the website field is reused), cover, up to 5 screenshots, and a YouTube link or an MP4 file. Shared with the game's Shing page and the Fujimi site.
- Publishing uploads the cover, screenshots and video first (only what the server does not have), then publishes the store page with the game details. Only the production app changes it.

## [0.5.1] - 2026-11-25

Asked for by the first Unity game.

### Added
- `SaveIntervalSeconds` (0: write the device file only on Flush, pause, focus loss and quit).
- Manual mode: `FlushIntervalSeconds = 0` sends, retries and refreshes only when the game calls `Flush()` / `Refresh()`; `AutoRefreshAtExpiry`.
- `Register(key, value)` / `Unregister(key)`: properties sent with every event.
- `ConfigCoverage`: `each` (default), `batched` (one event with `config_keys`) or `off`.
- `$crash` from uncaught exceptions (`CaptureExceptions`, default on) and `TrackCrash(type, message, stack, fatal)`.

### Changed
- Repeating the same consent answer under the same notice version records nothing (a new notice version is recorded).
- `Flush()` also retries at once, ignoring the backoff, and writes the device file after sending; sends on the timer do not write it.

## [0.5.0] - 2026-11-24

The live-ops runtime: what the web SDK does, now in Unity. Accounts are unchanged and optional.

### Added
- `Danboru.Init(DanboruOptions)`: app key, API address and public key; platform, version and locale from Unity; an anonymous id per device; data kept in `Application.persistentDataPath`; work driven every frame by a hidden runner, with a flush on pause and a session end on quit.
- Consent (`Grant`, `Deny`, `Withdraw`, `ConsentState`): events of a purpose wait for its consent unless its legal basis says otherwise; choices are recorded with `record_consent`; nothing identifying is kept on the device until the storage purpose is granted, and a denial removes it.
- `Track(key, properties)` with `$install`, `$session_start` and `$session_end`; an offline queue that survives restarts; batches of up to 50, split further when the server times out; retries with backoff.
- `Get<T>(key, codedDefault, scope)`, `Refresh()`, `OnConfigChange`; the last answer is used offline; `$override_exposure` and `$exposure` logged once per session.
- `GetLocation(key, context)` with frequency caps, `MarkOverlayShown`, `TrackOverlayClick`, `TrackOverlayDismiss`.
- `GetShop(shopKey)`: products arrive as descriptions (SKU, contents with resource images); your game sells them and grants the contents.
- `GetBundles()`: the live events reaching this player.
- Store availability: `DanboruOptions.Store` (iOS `app_store` and Android `google_play` by default) and `ReportStoreProducts(store, found, missing)`.

## [0.4.0] - 2026-11-18

Renamed. The package is now **Danboru** and the platform it connects to is **Metaru** (formerly GameJarvis). No behaviour change at runtime.

### Changed (breaking)
- Package `com.fujimi.gamejarvis` is now `com.fujimi.danboru`; namespace `Fujimi.GameJarvis` is now `Fujimi.Danboru`; assemblies `FujimiGameJarvis*` are now `FujimiDanboru*`.
- `GameJarvisSettings` is now `DanboruSettings`, `GameJarvisGameDetails` is now `DanboruGameDetails`. Script GUIDs are unchanged, so existing assets keep their data.
- Project Settings > GameJarvis is now Project Settings > Danboru. Settings now live in `Assets/Danboru` (`Resources/DanboruSettings.asset` and `DanboruGameDetails.asset`).
- The `X-Client-Info` header is now `danboru-unity/<version>`.

### Upgrading from 0.3.0
- Move `Assets/GameJarvis` to `Assets/Danboru` and rename `Resources/GameJarvisSettings.asset` to `Resources/DanboruSettings.asset` and `GameJarvisGameDetails.asset` to `DanboruGameDetails.asset`. Without this, `GJ.Init()` reports that Danboru is not set up.
- Update your own asmdef references from `FujimiGameJarvis` to `FujimiDanboru`, and change `using Fujimi.GameJarvis` to `using Fujimi.Danboru`.
- Enter the app secret again in Project Settings > Danboru: it is stored per computer under a new key.
- Unchanged on purpose: the `GJ*` class names, saved sign-in keys (`gj.*`), and the return links (`gj-<app key>://auth`, fallback `gamejarvis://auth`), so signed-in players stay signed in and existing deep links keep working.

## [0.3.0] - 2026-11-14

Needs a Metaru server with player pools.

### Added
- `AccountInfo.Country`, `AgeBand` and `ConsentStatus` (`below`, `at_or_above` or `unknown`). Under the consent age, turn off social features and marketing.

### Changed
- Each studio has its own player pool. One login can hold an account in several studios; `AccountInfo.AccountId` is the account in this game's studio, no longer the login id. The SDK remembers it on the device so a restart restores it.
- **Breaking:** `SetRegionAndAge(region, ageBand)` is now `SetCountryAndAge(country, ageBand)`. Country is an ISO 3166-1 alpha-2 code; age bands are read from the server (`under_13`, `13`, `14`, `15`, `16_17`, `18_plus` today). It updates `Current` and does not raise `Changed`.

## [0.2.0] - 2026-11-01

### Added
- Project Settings > Danboru: connection settings, app secret kept on this computer, game details (name, description, icon, platforms, profile fields, merge rules), **Publish game details**, and setup checks for the return link.
- Publishing from CI: `GJPublisher.PublishFromCommandLine` with `GJ_APP_SECRET`.
- `GJ.Init()` with no arguments reads the settings asset.
- `GJ.Account.Changed` event.
- `GJ.Account.SetRegionAndAge(region, ageBand)`.
- Client details: every request names the SDK and its version; `link_game` records runtime, build version, manifest hash and the optional platform key.
- Request timeout of 30 s on Unity.
- Quick Start sample, quick-start guide, reference page, Apache 2.0 license.

### Changed
- With the settings asset, the default return link is one URL scheme per game: the game ID with `_` turned into `-`, for example `gj-app-xxxxxxxx://auth`.

### Removed
- Email sign-up and sign-in from the public API. Players sign in as a guest or with a provider. **Breaking:** move any `SignUpEmail` or `SignInEmail` call to `SignInProvider`.

## [0.1.0] - 2026-10-31

### Added
- Guest sign-in, provider sign-in with PKCE, linking, guest merge with crash-safe rollback, profile read and save.
