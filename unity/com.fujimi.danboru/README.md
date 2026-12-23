# Danboru SDK for Unity

Live ops for your game from Metaru (`Danboru`, below in [Live ops](#live-ops)): consent, analytics events, remote settings, Locations, shops and live events. Optional player accounts (`GJ`): guest play, email and password, an emailed sign-in link, sign-in with the providers your Metaru server has switched on, guest-to-account merge, and the player's profile for your game. Your game's name, icon, platforms and profile fields are published from the Unity Editor, never from players' devices; what the console may change is declared in your manifest and published with `danboru publish` ([declaring-your-game](../../docs/declaring-your-game.md)).

- Package `com.fujimi.danboru`, assembly `FujimiDanboru`, namespace `Fujimi.Danboru`.
- Declared minimum Unity 2021.3. Accounts tested on Unity 6000.3; the live-ops runtime compiled and sent events from Unity 6000.6 in batch mode (2026-11-24). Older versions are not tested.
- No game vocabulary inside: provider keys, profile fields and merge rules are yours, registered on the server.

## 1. Install

**From OpenUPM** (needs the [openupm-cli](https://openupm.com/docs/getting-started-cli.html)):

```bash
openupm add com.fujimi.danboru
```

**From OpenUPM without the CLI**: add the registry and the package to `Packages/manifest.json`:

```json
{
  "scopedRegistries": [
    { "name": "OpenUPM", "url": "https://package.openupm.com", "scopes": ["com.fujimi.danboru"] }
  ],
  "dependencies": {
    "com.fujimi.danboru": "0.8.0"
  }
}
```

**From Git** (Window > Package Manager > + > Add package from git URL):

```
https://github.com/Fujimi-Games/danboru.git?path=/unity/com.fujimi.danboru#com.fujimi.danboru/0.8.0
```

`?path=` must come before `#`. Pin a release tag (`com.fujimi.danboru/<version>`) so every machine gets the same version. Needs Git 2.14 or later on the PATH.

**From disk** (no Git hosting): Package Manager > + > Add package from disk, and pick this folder's `package.json`.

## 2. Get your connection values

Your Metaru operator creates the game in your studio's player pool and gives you four values:

| Value | Looks like | Where it goes |
|---|---|---|
| API URL | `https://…` | Settings asset (ships in the build; public) |
| Publishable key | a long token | Settings asset (ships in the build; public by design) |
| Game ID | `app_` + 8 characters | Settings asset (ships in the build; public) |
| App secret | `gjsk_` + 43 characters | This computer or your CI only. **Never in the project or a build.** |

The app secret is shown once when the game is created; if it is lost, the operator rotates it and gives you a new one.

## 3. Project Settings > Danboru

1. Press **Create Danboru settings**.
2. **Connection:** API URL, publishable key and game ID.
3. **App secret:** paste it. It is saved in this computer's EditorPrefs, not in the project.
4. **Game details:** name, description, a square PNG icon (128 to 1024 px, up to 256 KB), website, store platforms, and the profile fields your game keeps per player.
5. Press **Publish game details**. Publish again whenever they change; publishing the same details twice changes nothing. Profile fields can be added later but not removed or retyped.
6. **Setup checks:** fix what is listed.
   - iOS: the return link's URL scheme, one click.
   - Android: turn on Player Settings > Publishing Settings > **Custom Main Manifest** (this creates `Assets/Plugins/Android/AndroidManifest.xml`), then copy the intent filter shown into it.
   - Server: ask your operator to add the return link to the allowed redirect list. Copy it exactly as Setup checks shows it (by default the game ID with `_` turned into `-`, for example `gj-app-xxxxxxxx://auth`). Provider sign-in does not return to the game until this is done.

## 4. Sign-in: what is ready

| Method | Call | Shown when |
|---|---|---|
| Guest | `SignInAsGuest()` | `Methods().Guest` (on today) |
| Email and password | `SignInWithPassword`, `SignUpWithPassword` | `Methods().Password` (on today) |
| Emailed sign-in link | `SendMagicLink(email)` | `Methods().MagicLink` (on today), and only once your studio's email can reach players |
| Google, Apple, Discord, Microsoft (`azure`) | `SignInWithProvider(key)` | the key is in `Methods().Providers` (none yet: each appears once the server switches it on) |
| Keep a guest's progress | `UpgradeGuest(email, password)` or `UpgradeGuest(providerKey)` | the player is a guest |
| Add or change a password | `SetPassword(password)` | signed in with a confirmed email (after `UpgradeGuest` returned `CheckEmail` and the player confirmed) |

Build the sign-in screen from `Methods()`, not from a fixed list: a method appears in a build already shipped as soon as the server switches it on. Until the server's email can reach every address, emailed links and confirmation mails reach only addresses it is allowed to send to; keep guest and password sign-in as the default paths.

## 5. Code

```csharp
using System;
using System.Collections.Generic;
using Fujimi.Danboru;

try { GJ.Init(); }                                        // reads the settings asset
catch (InvalidOperationException e) { ShowSetupError(e.Message); return; }   // settings missing or empty
GJ.Account.Changed += info => RefreshAccountUI(info);     // null = signed out; see "Account.Changed" below
RefreshAccountUI(GJ.Account.Current);                     // the account restored at start (no event for it)

var methods = await GJ.Account.Methods();                 // what the server has switched on: build the screen from this
await GJ.Account.SignInAsGuest();                         // play now, sign in later

// Email and password. A guest signing in to an existing account brings its progress along (merge).
await GJ.Account.SignInWithPassword(email, password);
if (await GJ.Account.SignUpWithPassword(email, password) == SignInStatus.CheckEmail) ShowCheckYourEmail();
await GJ.Account.SendMagicLink(email);                    // the emailed link opens the game through the return link

// Providers open the system browser and come back through the return link. A guest links the provider to its account.
await GJ.Account.SignInWithProvider("<provider key>");    // a key from methods.Providers
// A guest becomes a full account, same id and progress:
if (await GJ.Account.UpgradeGuest(email, password) == SignInStatus.CheckEmail) ShowCheckYourEmail();   // or UpgradeGuest("<provider key>")
// CheckEmail: the password is not set yet (a guest needs a confirmed email first). After the player confirms:
//   await GJ.Account.RefreshAsync(); await GJ.Account.SetPassword(password);
// A full (non-guest) account adds another provider with Link; signing in with it would switch accounts.
Application.OpenURL(await GJ.Account.Link("<provider key>"));

// Provider sign-in, emailed links and confirmation links return to the game through the return link, while running
// (deepLinkActivated) or as a cold start (Application.absoluteURL). Handle only links that start with your return link:
async void OnReturnLink(string url)
{
    if (!url.StartsWith(GJ.Client.Config.RedirectUrl, StringComparison.OrdinalIgnoreCase)) return;
    try { await GJ.Account.HandleCallback(url); }
    catch (GJException e) { ShowError(e); }
}
Application.deepLinkActivated += OnReturnLink;
if (!string.IsNullOrEmpty(Application.absoluteURL)) OnReturnLink(Application.absoluteURL);

// The provider already has its own account? HandleCallback throws GJException with Code "identity_already_exists".
// Offer the player to sign in to that account and bring the guest's progress along:
await GJ.Account.SignInWithProvider("<provider key>", existingAccount: true);
// If both accounts hold progress for a game, GJ.Account.MergePrompt (optional) lets the player choose per game
// ("existing", "guest" or "rules"); without it, the merge rules you published apply.

await GJ.Account.SetCountryAndAge("DE", "16_17");          // ISO country code + an age band key from your server
if (GJ.Account.Current.ConsentStatus != "at_or_above") DisableSocialAndMarketing();   // "below" or "unknown" 
var profile = await GJ.Profile.Get();
await GJ.Profile.Save(new Dictionary<string, object> { { "<your field key>", 1 } });   // checked against your published fields
await GJ.Account.SignOut();
```

- Calls fail with `GJException` (`Code`, `Message`, `HttpStatus`). `GJ.Init()` throws `InvalidOperationException` when settings are missing, and so does using `GJ.Account` before `Init`. Wrap calls from UI buttons in `try`/`catch`.
- `Account.Changed` fires at the end of an SDK call when the signed-in account or its status changed (sign-in, merge, sign-out, a session the server stopped accepting), and only after the game is linked to the login. Adding a provider to the same account changes neither, so read `GJ.Account.Current` after `HandleCallback`.
- `GJ.Account.LoginId` (the login) and `GJ.Account.AccountId` (this game's player id) are null until a sign-in has finished. `Current` can hold the new login a moment earlier, while the call runs; do not use it to decide that the player is signed in.
- Errors from the sign-in methods carry a sentence you can show (`e.Message`, for example "Email or password is wrong."); `e.Code` is the server's code and `e.ServerMessage` the server's own text, for your logs only.
- The same calls are on the static `Danboru` class (`Danboru.SignInWithPassword(...)`, `Danboru.Methods()`, `Danboru.LoginId`, ...) once `GJ.Init` has run.

**Events and achievements credited to the player.** When both `GJ.Init` and `Danboru.Init` run, the runtime follows the account by itself: it calls `SetLogin(LoginId)` at start and on every sign-in before your `Account.Changed` handlers run, and it sends the player's token on events and network calls unless you set `DanboruOptions.AccessToken` (new in 0.7.0: a 0.6.0 game that starts both now sends the player's token; set `AccessToken` yourself to choose). Events tracked from `Changed` onward are credited; events tracked before the sign-in finished are not. On sign-out it calls `Danboru.Client.Reset()`: a new anonymous id and a new session, so the next person on the device is not joined to the previous one. `Danboru.Init` keeps its own copy of your options. With another account system, call `Danboru.SetLogin(loginId)` yourself, from your own "signed in" moment and once after `Init`.

The **Quick Start** sample does all of the above with working buttons and the return-link wiring: Package Manager > Danboru SDK > Samples > Import, open `DanboruQuickStart.unity`, set your provider keys on the `Danboru` object, press Play. Guest sign-in works in the Editor; provider sign-in needs a device build, because the Editor cannot receive the return link.

## 6. Publish from CI

```
Unity -batchmode -projectPath . -executeMethod Fujimi.Danboru.Editor.GJPublisher.PublishFromCommandLine
```

Set `DANBORU_APP_SECRET` in the CI secret store. Leave out `-quit`: the command exits by itself with 0 (published or unchanged) or 1 (error, printed to the log).

## Live ops

Needs no account: the device gets an anonymous id. Declare your events, settings, Locations, shop and resources in a manifest and publish it first ([declaring-your-game](../../docs/declaring-your-game.md)).

```csharp
using Fujimi.Danboru;

Danboru.Init(new DanboruOptions {
    ApiUrl = "https://api.example.invalid", PublicApiKey = "<public key>", AppKey = "app_xxxxxxxx",
    DefaultPurpose = "play_data", NoticeVersion = "1",
    Purposes = { new DanboruPurpose("play_data") },          // the purposes your manifest declares
});
Danboru.Grant("play_data");                                 // from your consent screen; until then events wait

Danboru.Track("round_done", new Dictionary<string, object> { { "score", 42 } });
int magazine = Danboru.Get("magazine.base", 40);            // your coded default when nothing is scheduled
var items = await Danboru.GetLocation("home.top");           // draw each item with item.Layout and item.Fields
if (items.Count > 0) Danboru.MarkOverlayShown("home.top", items[0]);
var shop = await Danboru.GetShop("store");                   // null until the studio publishes it
foreach (var o in GJJson.Arr(GJJson.Obj(GJJson.Obj(shop?["placements"])?["spot_top"])?["offers"]) ?? new List<object>()) {
    var offer = GJJson.Obj(o);                               // offer["layout"] says how to draw offer["fields"]
    Danboru.MarkOfferShown("spot_top", offer);               // when it is on screen; then TrackOfferClick or TrackOfferDismiss
}
foreach (var b in Danboru.GetBundles()) Debug.Log(b.Label);
var achievements = await Danboru.AchievementsList();         // with the player's progress; needs a signed-in player
```

- Everything runs on Unity's main thread; `await` resumes there.
- **No hitches during play:** `FlushIntervalSeconds = 0` makes sending manual (nothing is sent, retried or refreshed on a timer; call `Danboru.Flush()` and `Danboru.Refresh()` at calm moments), and `SaveIntervalSeconds = 0` writes the device file only on `Flush`, pause, focus loss and quit. Two exceptions, on purpose: a consent change is written at once (the player's choice must survive a crash), and in manual mode a consent record waits for your next `Flush()`.
- **Properties on every event:** `Danboru.Register("build", "1.4.0")`; the event's own property of the same name wins; `Unregister` stops it.
- **Consent:** repeating the same answer (for example at every launch) records nothing new.
- **Setting reads:** `ConfigCoverage = "batched"` sends one `$config_coverage` event listing the settings read, `"off"` none (default `"each"`).
- **Crashes:** uncaught exceptions on the main thread are reported as `$crash` (each kind once per session, at most 25); exceptions on other threads or in tasks are not, so report those with `Danboru.TrackCrash(type, message, stack)` from the main thread. `CaptureExceptions = false` turns capture off.
- Products in a shop are descriptions: map `sku` to your store product, sell it your way, grant the `contents` yourself, and send your purchase event. Metaru never handles payments.
- Shops give a product only to players whose store has confirmed it. Set `Store` (iOS and Android are set for you), and after loading your store's products call `Danboru.ReportStoreProducts(store, foundIds, missingIds)`. A delivered product carries `store_id` for the player's store.
- Events go in batches of up to 50 (`MaxBatch`); the queue is kept on the device only once the storage purpose (`StoragePurpose`, default `DefaultPurpose`) is granted.
- Platform names sent: `pc` (Windows, macOS, Linux, the Editor), `ios`, `android`, `web`.

## Capture a screen

The console shows your store as it is: a picture of each screen with the spots that take offers ([Shops](../../docs/placements-and-motd.md#shops-screens-with-placements-filled-with-offers)). Take it from the Editor:

1. Add **Danboru Capture Tag** to the parts of the screen: `Section` with a key you choose, or `Mark` with the key of the placement or Location. A mark inside a tagged section belongs to it. Give the marks of a popup a `Layer`.
2. Set the Game view to the size of one variant, enter Play Mode with a test account (the picture must show no player data) and open the screen.
3. **Window > Danboru > Capture Screen**: the screen key, the variant key, **Capture**. For a popup, open it, fill in the layer key and press **Add layer**. Repeat per variant.
4. Commit the files in `metaru/screens/` and name the `.json` ones in the manifest's `screen.captures`. Publish with the `danboru` CLI: the Unity publisher sends app details only.

UI objects are measured by their `RectTransform`, other objects by their `Renderer`. For UI Toolkit or custom drawing, set `tag.ScreenRect` to a function that returns the rectangle in screen pixels from the bottom left. The picture is what the Game view shows, so make the Game view tall enough for a screen that scrolls. In a build the component holds its data and does nothing.

## Testing your integration

- `Danboru.Init(options)` creates a `DontDestroyOnLoad` object, so it works in Play Mode and PlayMode tests, not in EditMode tests.
- In EditMode tests, use `Danboru.Init(options, transport, store)` and `GJ.Init(config, transport, store)` with your own `IHttpTransport` (a fake) and `MemorySessionStore`, and call `Danboru.Client.Tick()` where the runner would.

## Common errors

| Code or message | Meaning |
|---|---|
| `InvalidOperationException`: Danboru is not set up | No settings asset, or API URL, key or game ID is empty. |
| `invalid app key or secret` | Publishing with a wrong or rotated secret. |
| `identity_already_exists` | The provider belongs to another account; offer the merge (above). |
| `no_return_link` | `GJConfig.RedirectUrl` is empty; provider sign-in, `Link` and emailed links need it. |
| `provider_disabled`: This sign-in method is not switched on. | The server has not switched that method on; build the screen from `Methods()`. |
| An emailed link or confirmation never arrives | The server cannot send to that address yet; use guest or password sign-in. |
| `42501` this sign-in belongs to another studio | The session was first used with another Metaru studio. Each game keeps its own sign-in; sign in again from this game. |
| `no_pending_auth` | A return link arrived but no sign-in was started on this device. |
| Provider sign-in ends on a web page instead of returning to the game | The return link is not on the server's allowed list, or the URL scheme is missing (Setup checks). |

## More

- [Reference](Documentation~/Reference.md): session, merge safety, events, client details, testing.
- [Changelog](CHANGELOG.md) · [License](LICENSE.md) (Apache 2.0) · [Notice](NOTICE.md)
