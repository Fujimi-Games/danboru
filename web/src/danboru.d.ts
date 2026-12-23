/* Type definitions for the Danboru web SDK (src/danboru.js, src/transports.js, src/manifest.js). */

export const SDK_VERSION: string;


export type Environment = "development" | "staging" | "production";
export type ConsentState = "granted" | "denied" | "withdrawn" | "objected" | "unset";
export type LawfulBasis = "consent" | "contract" | "legitimate_interest" | "legal_obligation";
export type ExemptionClass = "none" | "measurement_exempt" | "strictly_necessary";
export type ConfigDataType = "string" | "number" | "boolean" | "json";
export type PropertyDataType = "string" | "integer" | "decimal" | "boolean" | "timestamp" | "array" | "object";
export type ScopeKind = "none" | "single" | "range" | "list";
export type ProgressStatus = "start" | "complete" | "fail";
export type ErrorKind = "crash" | "anr" | "oom" | "non_fatal";
export type Json = string | number | boolean | null | Json[] | { [key: string]: Json };

/** A consent purpose registered by the game. `$operations` is built in. */
export interface Purpose {
  purpose_id: string;
  display_name?: string;
  description_key?: string;
  lawful_basis?: LawfulBasis;
  exemption_class?: ExemptionClass;
  /** the purpose shares or sells data to third parties; Global Privacy Control denies it automatically */
  sale_share?: boolean;
  /** initial state per coarse region tag, used until the player chooses */
  default_state_by_region?: Record<string, ConsentState>;
  requires_device_access_consent?: boolean;
  retention_policy_id?: string;
  version?: number | string;
  /** set by the SDK: "system", "init" or "sdk" */
  origin?: string;
}

export interface ConsentOptions {
  purposes?: Purpose[];
  /** purpose for events with no purpose of their own; without one, events are held and never sent */
  defaultPurpose?: string;
  /** purpose that allows persistent device storage (anonymous id, offline queue, cache). Defaults to defaultPurpose */
  storagePurpose?: string;
  /** purpose per event key, including $ events */
  eventPurposes?: Record<string, string>;
  /** coarse region tag known to the game (for example from the account); "unknown" when absent */
  region?: string;
  noticeVersion?: string | number;
  /** default true */
  honorGpc?: boolean;
}

export interface Transport {
  kind?: string;
  request(op: "register" | "events" | "config" | "placement" | "consent", params: Record<string, unknown>): Promise<{ status: number; etag?: string | null; body?: any }>;
}

export interface InitOptions {
  apiKey: string;
  /** Optional assertion. The server derives the environment from the key; a different value is refused with 409 environment_mismatch. */
  environment?: Environment;
  /** base URL of the Metaru API; required unless `transport` is given */
  endpoint?: string;
  transport?: Transport;
  consent?: ConsentOptions;
  appVersion?: string;
  osVersion?: string;
  deviceModel?: string;
  /** value of $platform; default "web" */
  platform?: string;
  /** the store this build sells through; shops then give only products that store has confirmed */
  store?: "steam" | "app_store" | "google_play" | "epic" | "stripe";
  /** default 1800 */
  sessionTimeoutSeconds?: number;
  batchSize?: number;
  flushIntervalMs?: number;
  /** where image fields of Location items are served from; default: the endpoint plus /storage/v1/object/public/overlay-assets */
  assetBaseUrl?: string;
  maxQueue?: number;
  maxBatch?: number;
  retryBaseMs?: number;
  maxBackoffMs?: number;
  /** listen to window error and unhandledrejection; default true */
  captureErrors?: boolean;
  /** $error_kind used for uncaught errors; default "crash" */
  crashKind?: ErrorKind;
  /** send $install on the first visit with persistent storage; default true */
  autoInstall?: boolean;
  /** periodic config refresh; 0 (default) refreshes only at session start, identify and expiry */
  configRefreshSeconds?: number;
  debug?: boolean;
  onError?: (e: { code: string; message: string }) => void;
}

export interface AllowedValue { value: Json; label: string; effect: string }

export type RefKind = "product" | "item" | "entitlement" | "placement" | "audience" | "action_key" | "progress";
export type RuleKind = "sum_equals" | "compare" | "unique" | "at_least_one";
export type ReviewLevel = "standard" | "sensitive";

/** Cross-field rule on a json value (`rules[]`, and `x-rules` inside a schema) */
export type ConfigRule =
  | { rule: "sum_equals"; over?: string; field?: string; equals: number; tolerance?: number; message?: string }
  | { rule: "compare"; left: string; op?: "lt" | "lte" | "gt" | "gte" | "eq" | "neq"; right: string; message?: string }
  | { rule: "unique"; over?: string; field?: string; message?: string }
  | { rule: "at_least_one"; fields: string[]; message?: string };

/** The JSON Schema subset the form understands, plus the Metaru keywords */
export interface ConfigSchema {
  type?: "object" | "array" | "string" | "number" | "integer" | "boolean";
  title?: string;
  description?: string;
  properties?: Record<string, ConfigSchema>;
  required?: string[];
  additionalProperties?: boolean;
  items?: ConfigSchema;
  minItems?: number; maxItems?: number; uniqueItems?: boolean;
  minimum?: number; maximum?: number; multipleOf?: number;
  minLength?: number; maxLength?: number; pattern?: string;
  enum?: Json[];
  default?: Json;
  localizable?: boolean;
  multiline?: boolean;
  /** step for a number (same meaning as multipleOf, counted from minimum) */
  "x-step"?: number;
  /** this string is a reference to a registered thing of that kind */
  "x-ref"?: RefKind;
  /** dependent field: shown, required and validated only while a sibling has the value */
  "x-show-if"?: { field: string; equals?: Json; in?: Json[]; not_equals?: Json };
  "x-rules"?: ConfigRule[];
  "x-unit"?: string;
}

/** Review policy the game declares for a knob. Informational unless the app sets review_policy to game_declared (default off); then the console can raise it, never lower it. */
export interface ReviewPolicy {
  level: ReviewLevel;
  /** people who must sign off, the author counting as the first; 1 to 5, at least 2 for "sensitive" (default 2) */
  approvers?: number;
  reason_required?: boolean;
  /** the sentence the reviewer reads */
  why?: string;
}
export interface MaxDuration { value: number; unit: "hours" | "days" }
/** Shape of a bundle guardrail. Authored in the console; validateGuardrails() checks the shape. */
export interface Guardrail { metric_ref: string; comparison: "control" | "baseline"; threshold_pct: number; window_days: number; action: "alert" | "auto_disable" }

/** Config Definition sent by the game */
export interface ConfigDefinition {
  key: string;
  display_name?: string;
  description?: string;
  /** plain words: what in the game this key changes */
  behaviour: string;
  data_type: ConfigDataType;
  default?: Json;
  constraints?: { min?: number; max?: number; step?: number; integer_only?: boolean; enum?: Json[]; regex?: string; max_length?: number; min_length?: number; min_items?: number; max_items?: number };
  allowed_values?: AllowedValue[];
  open_values?: boolean;
  /** a schema object, or the name of a system schema ("$motd_payload") */
  json_schema?: ConfigSchema | string;
  /** cross-field rules on a json value */
  rules?: ConfigRule[];
  unit?: string;
  /** display value = stored value x factor, for example stored seconds shown in minutes */
  unit_scale?: { factor: number; unit: string; decimals?: number };
  localizable?: boolean;
  /** string: one reference; json without a schema: a list of references */
  ref_kind?: RefKind;
  /** shorthand for scope_kind / scope_axis_ref */
  scope?: { kind: ScopeKind; axis?: string };
  scope_kind?: ScopeKind;
  scope_axis_ref?: string;
  client_visible?: boolean;
  group?: string;
  tags?: string[];
  /** feature group: knobs with the same feature are shown together */
  feature?: string;
  feature_label?: string;
  /** the feature's on/off switch; boolean, one per feature */
  is_master?: boolean;
  /** first and last app version that has the knob */
  since_build?: string;
  until_build?: string;
  /** alias of since_build */
  min_app_version?: string;
  review?: ReviewPolicy;
  max_duration?: MaxDuration;
  must_have_end?: boolean;
  /** operator note; written by the console only, dropped from a manifest with a warning */
  note?: string;
  /** "$location": where overlay items show; "$layout": the shape of items and offers; "$shop": a shop and its screens;
   * "$placement": a spot of a shop that takes offers; "$screen": a picture of one of the game's screens with its sections and spots */
  schema?: "$location" | "$layout" | "$shop" | "$placement" | "$screen";
  location?: LocationDefinition;
  layout?: LayoutDefinition;
  shop?: ShopDefinition;
  placement?: PlacementDefinition;
  screen?: ScreenDefinition;
  /** a json config's parameters: its value is an object of them, and the console builds its form from them */
  params?: ParamDefinition[];
}

export interface PropertyDefinition { key: string; data_type: PropertyDataType; display_name?: string; description?: string; unit?: string; role?: "dimension" | "measure" | "identifier"; enum_values?: Json[]; required?: boolean; contains_pii?: boolean }
export interface EventDefinition { key: string; display_name?: string; description?: string; category?: string; purpose?: string; properties?: PropertyDefinition[]; is_revenue?: boolean; is_conversion?: boolean; contains_pii?: boolean }
export interface RoleMapping { role: string; source_event_key: string; filters?: unknown[]; property_map?: Record<string, { from: "property"; key: string } | { from: "constant"; value: Json } | { from: "system"; key: string }>; transform?: Record<string, unknown> }
export interface ProgressDefinition { key: string; display_name?: string; parent_ref?: string; order_index?: number }
export interface ActionKey { key: string; display_name?: string; description?: string }
export interface ScopeAxis { key: string; display_name?: string; ordered?: boolean; min?: number; max?: number }

export interface Manifest {
  app?: Record<string, unknown>;
  /** player profile schema */
  profile?: Record<string, unknown>;
  events?: EventDefinition[];
  /** user-scope properties */
  properties?: PropertyDefinition[];
  roleMappings?: RoleMapping[];
  configs?: ConfigDefinition[];
  progressDefinitions?: ProgressDefinition[];
  actionKeys?: ActionKey[];
  scopeAxes?: ScopeAxis[];
  purposes?: Purpose[];
  items?: unknown[];
  entitlements?: unknown[];
  placements?: unknown[];
  /** @deprecated products are created in the console from resources; this section is not published */
  products?: unknown[];
  /** what a player can receive; `danboru publish` uploads each image */
  resources?: ResourceDefinition[];
  /** cards a studio attaches to its Shing Features (one per Feature); each backer gets a numbered copy. `danboru publish` uploads each
   * image (portrait .png or .webp, at least 256 px wide, height 1.3 to 1.5 times the width, up to 1024 px a side; the server checks the
   * size). The list is the whole set: a card left out is retired; leave the key out to keep the published cards as they are. */
  cards?: CardDefinition[];
  /** restriction types only the game can enforce; `danboru publish` sends them; `$access` is built in */
  moderation?: { restrictions?: { key: string; display_name: string; description?: string }[] };
  /** Discord links: the forum channels where the game's Shing features get threads. Production publish only; the list is
   * the whole set (a link left out is removed). Ids are Discord ids as strings; copy them from Shing Creator > Discord. */
  discord?: { links: { server_id: string; channel_id: string; tag_id?: string; posts?: DiscordPostKind[] }[] };
}
/** A resource the game declares: anything a player can receive, with an id and a quantity. */
export interface ResourceDefinition {
  /** lowercase letters, digits, underscore or dot, up to 40, starting with a letter */
  key: string;
  /** 1 to 80 characters */
  display_name: string;
  /** up to 500 characters */
  description?: string;
  /** true: a quantity (a currency, a material); false: owned or not (an unlock) */
  stackable: boolean;
  /** stackable only: the most one product may contain, 1 to 1,000,000,000,000 */
  max_quantity?: number;
  /** a .png, .jpg or .webp file relative to the manifest: up to 1 MB and 1024 x 1024 */
  image: string;
}

export interface RegisterResult { ok: boolean; problems: string[]; warnings: string[]; manifestHash?: string; noop?: boolean; sent: boolean; manifestVersion?: number; superseded?: boolean;
  /** a client register() can only produce "observed" definitions; publish with the CLI for the authoritative path */
  status?: "observed" }
export interface ValidationResult { ok: boolean; problems: string[]; warnings: string[] }

export interface Bundle { bundleId: string; label: string | null; phase: string | null; window: { start?: string; end?: string } | null; keys: string[] }
export interface MotdPayload { title?: string; body?: string; severity?: "info" | "promo" | "warning" | "critical"; call_to_action?: { label?: string; action_key?: string; action_params?: Record<string, Json> }; dismissible?: boolean; frequency_cap?: { max_impressions: number; per: "session" | "day" | "week" | "lifetime" }; [k: string]: unknown }
/** An action field's value: close the item, open another item of the game, or a game action the Location declares. */
export type OverlayAction = { type: "dismiss" } | { type: "open"; item_id: string } | { type: "game"; key: string };
/** A parameter value as delivered: empty ones are left out. */
export type ParamValue = string | number | boolean | OverlayImage | OverlayAction | ProductRef | Record<string, unknown>[];
/** A product field's value: one of the game's active products, made in the console from the game's resources.
 * The game draws the card from it. The charged price is the store's: show the localized price the store returned, and `price` only when it returned none. */
export interface ProductRef {
  sku: string;
  /** the store type it counts as: consumable, non_consumable or subscription */
  product_type: string;
  purchase: "one_time" | "recurring";
  /** how often a recurring product renews; null for one-time */
  period: "week" | "month" | "year" | null;
  /** the base price: a whole number in the currency's smallest unit and its ISO 4217 code; per period for a recurring product; null when it has none */
  price: { amount_minor: number; currency: string } | null;
  display_name: string;
  description: string | null;
  /** the product's own image (from the game's image library), or null: then draw the contents' images */
  image: OverlayImage | null;
  /** what the player receives, in the order the studio listed it */
  contents: ProductContent[];
}
/** One resource in a product: a quantity of a stackable resource, or 1 of one that is owned or not. */
export interface ProductContent { resource: string; display_name: string; quantity: number; stackable: boolean; image: ResourceImage | null }
/** A resource's image, uploaded by `danboru publish`, with the URL the SDK built for it. */
export interface ResourceImage { sha256: string; path: string; width: number; height: number; url: string | null }
/** An image field's value: the uploaded asset, with the URL the SDK built for it (null when it has no base URL; see `assetBaseUrl`). */
export interface OverlayImage { asset_id: string; path: string; width: number; height: number; url: string | null }
/** One item getLocation() returns. Its fields are the ones the Location declares in the manifest; the game draws the item from them. */
export interface OverlayItem {
  item_id: string; name: string;
  /** the Layout key: which shape the game draws */
  layout: string;
  /** the Layout's parameter values; a list parameter is an array of objects with its own values */
  fields: Record<string, ParamValue>;
  frequency_cap?: { max_impressions: number; per: "session" | "day" | "lifetime" };
  /** the end of the item's schedule; the SDK stops returning it after this time */
  expires_at?: string;
}
/** A parameter the game declares for a json config or a Layout. A `list` is a repeating group with its own `params` (one level). */
export interface ParamDefinition {
  key: string; display_name?: string; description?: string; type: "text" | "long_text" | "html" | "number" | "boolean" | "choice" | "image" | "action" | "list" | "product";
  required?: boolean; max_length?: number; min?: number; max?: number; integer?: boolean; options?: {
    value: string; display_name?: string;
    /** a .png, .jpg or .webp file relative to the manifest (up to 1 MB, 1024 x 1024): the console shows it when the studio picks the option */
    image?: string }[];
  /** the game actions an action parameter allows */
  actions?: { key: string; display_name?: string }[];
  params?: ParamDefinition[]; min_items?: number; max_items?: number; item_label?: string;
}
/** The `layout` of a config declared with `schema: "$layout"`: the parameters of the items that use it. */
export interface LayoutDefinition { params: ParamDefinition[] }
/** The `location` of a config declared with `schema: "$location"`: where items show; `layouts` lists the Layouts it accepts (all when left out). */
export interface LocationDefinition {
  max_items: number; context?: { key: string; data_type: "string" | "number" | "boolean"; display_name?: string }[]; layouts?: string[];
}
export type LocationContext = Record<string, string | number | boolean>;
/** The `shop` of a config declared with `schema: "$shop"`: the keys of its screens, 1 to 10, in order. */
export interface ShopDefinition { screens: string[] }
/** The `placement` of a config declared with `schema: "$placement"`: a spot of a shop. */
export interface PlacementDefinition {
  /** the key of its shop */
  shop: string;
  /** the Layouts an offer here may use, 1 to 50 */
  layouts: string[];
  /** how many offers the game shows here, 1 to 20 (1 for `single`) */
  max_offers: number;
  /** what the game does with several offers; the console tells the studio */
  display: "single" | "rotate" | "list";
}
/** [x, y, width, height] in the pixels of the variant's picture, per variant */
export type ScreenRects = Record<string, [number, number, number, number]>;
/** The `screen` of a config declared with `schema: "$screen"`: named by the files `danboru capture` wrote, or written out. Pictures must show no player data. */
export type ScreenDefinition = {
  /** 1 to 6 capture files (.json) relative to the manifest, one per variant */
  captures: string[];
  /** display names for the keys the captures use */
  names?: { variants?: Record<string, string>; sections?: Record<string, string>; layers?: Record<string, string> };
} | {
  /** the shapes of the screen, 1 to 6; `picture` is a .png, .jpg or .webp file up to 4 MB, 4096 px wide and 16384 px high */
  variants: { key: string; display_name?: string; width: number; height: number; picture: string }[];
  sections?: { key: string; display_name?: string; rects: ScreenRects }[];
  /** where a placement or a Location is; `layer`: it opens on top of the screen */
  marks?: { target: string; section?: string; layer?: { key: string; display_name?: string }; rects: ScreenRects }[];
};
/** An offer in a placement: one of the Layouts the placement accepts, filled by the studio. */
export interface ShopOffer { offer_id: string; layout: string; fields: Record<string, ParamValue> }
/** What getShop() returns: every placement of this build, each with its offers in the studio's order, at most max_offers. An empty list: draw the spot as it is without an offer. */
export interface Shop { shop_key: string; shop_version: number; etag: string; placements: Record<string, { offers: ShopOffer[] }> }
export interface ConfigChange { key: string; previous: Json | undefined; current: Json | undefined; scoped: boolean }
/** Augmentable by `danboru types`: every knob key with the type get() returns. Empty until you generate types. */
export interface ConfigKeys {}
/** Augmentable by `danboru types`: for each feature, the knobs of the group. */
export interface KnobGroups {}
/** Augmentable by `danboru types`: the scope axes the manifest declares. */
export interface ScopeAxes {}
/** scope context: an axis value; overrides carry [lo, hi] ranges, {in: [...]} lists or a single value */
export type ScopeContext = [keyof ScopeAxes] extends [never] ? Record<string, string | number> : Partial<ScopeAxes>;

/** a key that is not declared in ConfigKeys (any string when no types were generated, or when the key is a plain string variable) */
export type UndeclaredKey<K extends string> = string extends K ? unknown : K extends keyof ConfigKeys ? never : unknown;
export type UndeclaredFeature<F extends string> = string extends F ? unknown : F extends keyof KnobGroups ? never : unknown;
/** The state of a feature group (master switch and knobs) */
export interface KnobGroup<T = Record<string, Json>> { feature: string; label: string | null; master: string | null; enabled: boolean; knobs: T; keys: string[] }
export interface ExplainEntry { value: Json; scope: Record<string, unknown> | null; source: { kind: "override" | "experiment"; id: string } | null; bundleId: string | null; variantKey: string | null; expiresAt: string | null; trace: unknown; applied?: boolean }
/** The source trace the server sent for a key (no events are sent by explain) */
export interface ExplainResult { key: string; snapshot: string | null; fetchedAt: string | null; definition: ConfigDefinition | null; usedCodedDefault: boolean; applied: ExplainEntry | null; candidates: ExplainEntry[] }

export interface TrackOptions { purpose?: string }
export interface PurchaseInput { amount: number; currency: string; transactionId: string; productId: string; store?: string; quantity?: number; isSandbox?: boolean; offerId?: string; placementId?: string; properties?: Record<string, Json> }
export interface AccountLinkInfo { playerId: string; previousPlayerId: string | null; anonymousId: string; anonymousIdConsented: boolean }
export interface ConsentResult { ok: boolean; problems: string[]; refused: { purpose_id: string; reason: "gpc" }[]; applied: string[] }
export interface ConsentMeta { source?: string; uiHash?: string }

export interface Stats { queued: number; sendable: number; held: number; sent: number; dropped: { overflow: number; consent: number; rejected: number }; session: { id: string; index: number; startedAt: string } | null; persistent: boolean; snapshot: string | null }

export interface DanboruClient {
  readonly version: string;
  /** synchronous setup; the promise resolves after registration and the first config fetch (it never rejects) */
  init(options: InitOptions): Promise<DanboruClient>;
  register(manifest: Manifest): Promise<RegisterResult>;
  /** returns the event id, or null when the event was refused (see onError) */
  track(eventKey: string, properties?: Record<string, Json | undefined>, options?: TrackOptions): string | null;
  flush(options?: { keepalive?: boolean }): Promise<{ sent: number }>;
  identify(playerId: string, userProperties?: Record<string, Json>): void;
  setUserProperties(properties: Record<string, Json>): void;
  /** sign-out: new anonymous id, new session, cleared identity and config cache */
  reset(): void;
  destroy(): void;
  trackCrash(error: unknown, options?: { kind?: ErrorKind; fatal?: boolean; severity?: string; properties?: Record<string, Json> }): string | null;
  trackProgress(progressId: string, status: ProgressStatus, options?: { value?: number; attempt?: number; duration?: number }, extra?: Record<string, Json>): string | null;
  /** ok is false when the input is invalid or the event was not queued (consent denied, too large) */
  trackPurchase(purchase: PurchaseInput): { ok: boolean; problems?: string[]; duplicate?: boolean; eventId?: string | null };
  /** null before init() */
  getAnonymousId(): string | null;
  /** The environment the key belongs to, once a server response has named it; read-only. */
  getEnvironment(): Environment | undefined;
  getPlayerId(): string | null;
  /** hook for the account module: called when identify() links a player id */
  onAccountLink(handler: (info: AccountLinkInfo) => void): () => void;
  config: {
    /** typed: once `danboru types` has generated ConfigKeys, a declared key must be read with its declared type, and the key autocompletes */
    get<K extends keyof ConfigKeys>(key: K, codedDefault: ConfigKeys[K], scopeContext?: ScopeContext): ConfigKeys[K];
    /** synchronous; returns the resolved value or the coded default (required). These overloads serve keys that are not in the generated map */
    get<K extends string>(key: K & UndeclaredKey<K>, codedDefault: number, scopeContext?: ScopeContext): number;
    get<K extends string>(key: K & UndeclaredKey<K>, codedDefault: string, scopeContext?: ScopeContext): string;
    get<K extends string>(key: K & UndeclaredKey<K>, codedDefault: boolean, scopeContext?: ScopeContext): boolean;
    get<T extends Json, K extends string = string>(key: K & UndeclaredKey<K>, codedDefault: T, scopeContext?: ScopeContext): T;
    refresh(): Promise<{ status: "updated" | "not_modified" | "error" | "superseded"; changed?: string[] }>;
    onConfigChange(keys: string | string[] | null, handler: (changes: ConfigChange[]) => void): () => void;
    /** master switch and knobs of a feature, read with get() using the manifest default as the coded default; null for an unknown feature */
    getKnobGroup<F extends keyof KnobGroups>(feature: F): KnobGroup<KnobGroups[F]> | null;
    getKnobGroup<F extends string>(feature: F & UndeclaredFeature<F>): KnobGroup | null;
    /** which override, experiment or bundle gave the value of a key, as the server sent it */
    explain(key: string, scopeContext?: ScopeContext): ExplainResult;
    definitions(): ConfigDefinition[];
    snapshotVersion(): string | null;
  };
  /** same as config.get */
  get: DanboruClient["config"]["get"];
  /** same as config.onConfigChange */
  onConfigChange: DanboruClient["config"]["onConfigChange"];
  /** same as config.getKnobGroup */
  getKnobGroup: DanboruClient["config"]["getKnobGroup"];
  /** same as config.explain */
  explain: DanboruClient["config"]["explain"];
  getBundles(): Bundle[];
  getMotd(key: string): MotdPayload | null;
  /** records one impression for the frequency cap of the current message */
  markMotdShown(key: string): void;
  /** The items to show at a Location, best first, at most max_items; a capped item gives its slot to the next eligible one. With context, asks the server; offline, the last answer or the snapshot. */
  getLocation(key: string, context?: LocationContext): Promise<OverlayItem[]>;
  /** Call when the item is on screen: counts toward its frequency cap and sends $overlay_impression. */
  markOverlayShown(key: string, item: OverlayItem | string): string | null;
  /** Sends $overlay_click; pass the action the player chose. */
  trackOverlayClick(key: string, item: OverlayItem | string, action?: OverlayAction): string | null;
  /** Sends $overlay_dismiss. */
  trackOverlayDismiss(key: string, item: OverlayItem | string): string | null;
  getPlacement(placementKey: string, options?: { locale?: string }): Promise<any | null>;
  /** The published offers of a shop the game declared (`schema: "$shop"`) for this player, by placement, or null when nothing is published or the shop is not in this build. Image fields gain `url`. Offline: the last answer of this session. */
  getShop(shopKey: string): Promise<Shop | null>;
  /** Call when the offer is on screen: sends $offer_impression with the placement, the offer and its product's SKU. */
  markOfferShown(placementKey: string, offer: ShopOffer): string | null;
  /** Sends $offer_click. `sku`: the product the player chose, needed only when the offer has several. */
  trackOfferClick(placementKey: string, offer: ShopOffer, sku?: string): string | null;
  /** Sends $offer_dismiss. */
  trackOfferDismiss(placementKey: string, offer: ShopOffer): string | null;
  /** After loading products from its store: which ids the store returned and which it did not. Counts once 3 devices agree. */
  reportStoreProducts(store: "steam" | "app_store" | "google_play" | "epic" | "stripe", found: string[], missing?: string[]): Promise<{ ok: boolean; recorded?: number }>;
  /** The signed-in player's login id (auth user id) at sign-in, null at sign-out. Events carry it; the server credits them to that login only when sent with the same login's token. */
  setLogin(userId: string | null): void;
  /** Danboru network. Read-only: nothing on the client unlocks an achievement. Needs the signed-in player's token (fetchTransport accessToken). */
  achievements: {
    /** this game's achievements with the player's progress; null when the call failed */
    list(): Promise<AchievementState[] | null>;
  };
  rewards: {
    /** backer rewards (resources and cards) and grants waiting for this player in this game; null when the call failed */
    pending(): Promise<PendingReward[] | null>;
    /** confirm after granting the reward the game's own way; a second claim of the same reward is refused */
    claim(grantId: string): Promise<{ ok: boolean; error?: string }>;
  };
  /** Player moderation: the studio's decisions on the signed-in player in this game. Needs the player's token (fetchTransport accessToken). */
  moderation: {
    /** restrictions in force and unacknowledged warnings in this game (or the whole studio); null when the call failed. Show `notice` to the player. */
    status(): Promise<ModerationStatus | null>;
    /** after the player has read a warning; posting may resume */
    acknowledgeWarning(actionId: string): Promise<{ ok: boolean; error?: string }>;
    /** report another player of this game; `reason` is a reason key of the studio (spam, harassment, hate, cheating, impersonation, inappropriate_name, personal_info, illegal, other, or a studio reason); `context` is the game's own data (for example a match id) */
    report(playerId: string, reason: string, note?: string | null, context?: Record<string, Json> | null): Promise<{ ok: boolean; report_id?: string | null; duplicate?: boolean; error?: string }>;
    /** the player's appeal of a decision, quoting its action_id; one per decision */
    appeal(actionId: string, statement: string): Promise<{ ok: boolean; appeal_id?: string; error?: string }>;
  };
  consent: {
    purposes(): Purpose[];
    get(purposeId: string): ConsentState;
    all(): Record<string, ConsentState>;
    set(changes: Record<string, ConsentState>, meta?: ConsentMeta): ConsentResult;
    grant(purposeIds?: string | string[] | "all", meta?: ConsentMeta): ConsentResult;
    deny(purposeIds?: string | string[] | "all", meta?: ConsentMeta): ConsentResult;
    withdraw(purposeIds?: string | string[] | "all", meta?: ConsentMeta): ConsentResult;
    object(purposeIds?: string | string[] | "all", meta?: ConsentMeta): ConsentResult;
    gpc(): boolean;
    needsPrompt(): boolean;
    storagePersistent(): boolean;
    onChange(handler: (states: Record<string, ConsentState>) => void): () => void;
  };
  stats(): Stats;
}

export interface NetworkImage { sha256: string; path: string; width: number; height: number;
  /** where to load the image from: the API address + /storage/v1/object/public/overlay-assets/ + path (or init's assetBaseUrl + path); null when neither is known */
  url: string | null }
/** One achievement as achievements.list() returns it. A hidden achievement has no name or description until unlocked. */
export interface AchievementState {
  key: string; display_name: string | null; description: string | null; hidden: boolean; points: number; check: "server" | "rule";
  image: NetworkImage | null; target: number | null; progress: number; unlocked_at: string | null;
  /** unlocked by the studio's game server (check "server") */
  verified: boolean | null;
  /** percent of the game's players who unlocked it; null while the game has too few players */
  rarity_pct: number | null;
}
/** One decision as moderation.status() returns it. `type` is "$access" (enforced by the server) or a key the game declared (enforced by the game). */
export interface ModerationEntry {
  action_id: string; kind: "warning" | "restriction"; type: string | null; scope: "game" | "studio"; starts_at: string | null; ends_at: string | null;
  type_label: string | null; reason_label: string; facts: string;
  /** the statement of reasons to show the player, composed by the server */
  notice: { subject: string; body: string };
  appeal: { appeal_id: string; status: "open" | "granted" | "denied" } | null;
}
export interface ModerationStatus { restrictions: ModerationEntry[]; warnings: ModerationEntry[] }
export interface PendingReward {
  /** `source`: "backer" (a Shing pledge; `feature_id` and `feature` set), "grant" (given to this player on the Grants page; `action_id` and `note` set) or "campaign" (given to everyone or an audience; `campaign_id` and `note` set) */
  grant_id: string; source?: "backer" | "grant" | "campaign"; feature_id: string | null; feature: string | null; action_id?: string | null; campaign_id?: string | null; note?: string | null; earned_at: string;
  /** a resource: grant `quantity`; a card (a Shing backer's numbered copy of a card the game declares): honour it in the game; `serial` is the backer's copy number within the Feature (null when no numbered copy is on record) */
  reward: { kind: "resource"; key: string; display_name: string; quantity: number; image: NetworkImage | null }
    | { kind: "card"; key: string; display_name: string; quantity: 1; image: NetworkImage | null; serial: number | null };
}
/** one card of the manifest's `cards` section */
export interface CardDefinition { key: string; display_name: string; /** file path relative to the manifest */ image: string }

export interface HostOverrides { window?: any; storage?: { getItem(k: string): string | null; setItem(k: string, v: string): void; removeItem(k: string): void } | null; now?: () => number; setTimeout?: (f: () => void, ms: number) => any; clearTimeout?: (id: any) => void; uuid?: () => string; sha256?: (text: string) => Promise<string> }

export function createDanboru(host?: HostOverrides): DanboruClient;
export function validateManifest(manifest: Manifest): ValidationResult;
/** The milestone kinds a Discord link may post. */
export type DiscordPostKind = "first_pledge" | "progress" | "reached" | "funded" | "build" | "shipped" | "lapsed" | "extended" | "cancelled";
export const DISCORD_POST_KINDS: readonly DiscordPostKind[];
export function checkValue(definition: ConfigDefinition, value: Json, skipAllowed?: boolean, options?: { refs?: Partial<Record<RefKind, Set<string>>> }): string[];
/** problems with a bundle's guardrail list; empty = valid */
export function validateGuardrails(list: Guardrail[]): string[];
/** the idempotency hash register() uses: "sha256:<hex>" of the canonical JSON of the normalised manifest */
export function hashManifest(manifest: Manifest, sha256?: (text: string) => Promise<string>): Promise<string>;
export function fetchTransport(options: { endpoint: string; apiKey?: string; fetch?: typeof fetch; headers?: Record<string, string>;
  /** the signed-in player's session token, sent as the Authorization bearer on events and the network calls when present */
  accessToken?: () => string | null | Promise<string | null>; routes?: Record<string, (params: any) => { method: string; path: string; body?: unknown; headers?: Record<string, string>; keepalive?: boolean }> }): Transport;

export interface TrafficEntry { at: string; op: string; request: unknown; status: number | "network_error"; response: unknown }
export interface MockTransport extends Transport {
  traffic(): TrafficEntry[];
  onTraffic(fn: (entry: TrafficEntry) => void): () => void;
  clearTraffic(): void;
  received(): any[];
  registrations(): any[];
  consentRecords(): any[];
  setOffline(offline: boolean): void;
  failNext(count?: number, status?: number | "network", op?: string): void;
  setValue(key: string, value: Json | undefined, meta?: { scope?: Record<string, unknown>; source?: { kind: "override" | "experiment"; id: string }; bundle_id?: string; variant_key?: string; expires_at?: string; max_items?: number; shaped?: boolean }): void;
  removeValue(key: string): void;
  setBundle(bundle: { bundle_id: string; label?: string | null; phase?: string; window?: { start?: string; end?: string } }): void;
  setSnapshot(snapshot: { values?: any[]; bundles?: any[] }): void;
  setPlacement(key: string, payload: any): void;
  /** the answer for getShop(key); null: nothing published */
  setShop(key: string, payload: Shop | null): void;
  /** what achievements.list() answers */
  setAchievements(list: AchievementState[]): void;
  /** what rewards.pending() answers; a claimed reward leaves the list */
  setRewards(list: PendingReward[]): void;
  /** what `moderation.status()` answers; an acknowledged warning leaves it */
  setModeration(status: ModerationStatus): void;
}
export function mockTransport(options?: { backend?: any; resolver?: (identity: any) => any; target?: EventTarget | null; latencyMs?: number }): MockTransport;
export function toMockManifest(manifest: Manifest): Record<string, unknown>;

declare const Danboru: DanboruClient;
export default Danboru;

/** Routes for fetchTransport that call the Metaru backend as it exists today: events go to ingest_events, config fetches to resolve_config, consent records to record_consent. */
export function postgrestRoutes(options: { appKey: string }): Record<string, (params: any) => { method: string; path: string; body?: unknown; keepalive?: boolean }>;
