/* Type definitions for "@danboru/web-sdk/accounts": player sign-in for web games. */
import type { DanboruClient } from "./danboru";

export type Provider = "google" | "apple" | "discord" | "azure";
export const PROVIDERS: Provider[];

/** The signed-in player as this game sees them. `loginId` is the sign-in (pass it to setLogin); `accountId` is the player's account in
 * this game's studio (pass it to identify). Both are done for you when createAccounts gets a `client`. */
export interface AccountState { loginId: string; accountId: string; handle: string | null; guest: boolean; email?: string }

/** The sign-in methods the server has switched on. `password` and `magicLink` need email; `azure` is Microsoft. */
export interface SignInMethods { password: boolean; magicLink: boolean; guest: boolean; providers: Provider[] }

export interface SignInResult { status: "signed_in" | "check_email" }
export interface RedirectResult { status: "redirecting"; url: string }

/** Every method rejects with this. `message` is a plain sentence to show the player; `code` is for the game's own logic. */
export class AccountsError extends Error {
  code: string;
  status?: number;
  /** the server's own text, when it gave one */
  detail?: string;
  /** for example "moderation:<action_id>" when the account is restricted in this game */
  hint?: string;
  /** set when a failed merge could not restore the guest session either */
  rollbackError?: unknown;
}

/** One game where both the guest and the existing account hold progress. */
export interface MergeApp { appKey: string; defaultStrategy: string; existing: Record<string, unknown> | null; guest: Record<string, unknown> | null }
/** app key -> "existing" | "guest" | "rules"; a missing key uses the game's registered strategy */
export type MergeChoices = Record<string, "existing" | "guest" | "rules">;

export interface AccountsOptions {
  /** the API address of the Metaru server */
  apiUrl: string;
  /** the public API key (the one the game uses) */
  apiKey: string;
  /** the game's app key */
  appKey: string;
  /** where the session is kept; default localStorage (memory when it is blocked) */
  storage?: { getItem(k: string): string | null; setItem(k: string, v: string): void; removeItem(k: string): void };
  /** a Danboru client to keep in step: setLogin and identify after every sign-in; setLogin(null) and reset() at sign-out and before a
   * different person's sign-in */
  client?: Pick<DanboruClient, "setLogin" | "identify" | "reset"> | DanboruClient;
  /** asked when a guest signs in to an existing account and both hold progress for a game; without it the registered strategies apply */
  mergePrompt?: (preview: { apps: MergeApp[] }) => Promise<MergeChoices | null> | MergeChoices | null;
  fetch?: typeof fetch;
  /** sent with link_game: the store or platform key the build runs on, the build version and the manifest hash it was published with */
  platformKey?: string; buildVersion?: string; manifestHash?: string;
  /** for tests and non-browser hosts: the page address, how to open a provider's page, and the history used to tidy the address after a return */
  location?: { href: string; origin?: string; pathname?: string; assign?(url: string): void };
  navigate?: (url: string) => void;
  history?: { state: unknown; replaceState(state: unknown, title: string, url: string): void };
  /** where the storage event of other tabs arrives (default: window; null turns it off) */
  window?: { addEventListener(type: "storage", fn: (e: { key: string | null }) => void): void; removeEventListener(type: "storage", fn: (e: { key: string | null }) => void): void } | null;
  /** Web Locks used so only one tab refreshes at a time (default: navigator.locks when present; null turns it off) */
  locks?: { request<T>(name: string, fn: () => Promise<T>): Promise<T> } | null;
}

/** One sign-in at a time: starting a sign-in that returns through the page (sign-up confirmation, magic link, provider, guest upgrade)
 * replaces any earlier one still waiting, and a return is accepted only while the sign-in it belongs to is waiting in this browser. */
export interface Accounts {
  /** read from the server's public auth settings; only these methods work */
  methods(): Promise<SignInMethods>;
  /** "check_email" when the server wants the address confirmed first (the link returns to redirectTo; call handleRedirect there).
   * A guest who signs up keeps their progress (same as upgradeGuest). */
  signUpWithPassword(email: string, password: string, options?: { redirectTo?: string }): Promise<SignInResult>;
  /** a guest who signs in to an existing account brings its progress along (merge; see mergePrompt) */
  signInWithPassword(email: string, password: string): Promise<SignInResult>;
  /** emails a sign-in link that returns to redirectTo (default: this page); the address must be on the server's allowed list. The link
   * must be opened in this browser. A guest's progress is brought along. */
  sendMagicLink(email: string, options?: { redirectTo?: string }): Promise<{ status: "check_email" }>;
  /** leaves the page for the provider (PKCE); the return lands on redirectTo, where handleRedirect finishes it. A guest links the provider
   * to the same account instead; when the provider already has an account (error code "identity_already_exists"), call again with
   * existingAccount: true to sign in to it and bring the guest's progress along. */
  signInWithProvider(provider: Provider, options?: { redirectTo?: string; existingAccount?: boolean }): Promise<RedirectResult>;
  signInAsGuest(): Promise<AccountState | null>;
  /** turn the current guest into a full account, keeping its progress: with email and password, or by linking a provider. The email is set
   * first; when the server answers "check_email" the password is not set yet: after the confirmation return (handleRedirect), call
   * setPassword. A guest who calls signUpWithPassword goes through here too. */
  upgradeGuest(how: { email: string; password: string; redirectTo?: string } | { provider: Provider; redirectTo?: string }): Promise<SignInResult | RedirectResult>;
  /** call on every page load: finishes a provider, magic-link or confirmation return this browser started, and tidies the address (only
   * when it reads the current page); null when the page is not such a return. Also settles a merge a closed page left unfinished. */
  handleRedirect(url?: string): Promise<AccountState | null>;
  /** add or change the signed-in player's password, for example after a guest upgrade's email was confirmed */
  setPassword(password: string): Promise<void>;
  signOut(): Promise<void>;
  /** a new access token now */
  refresh(): Promise<AccountState | null>;
  /** the current access token, refreshed when it is about to expire; null when signed out. Pass it to fetchTransport's accessToken. */
  accessToken(): Promise<string | null>;
  current(): AccountState | null;
  /** fires after the game is linked to the account (never before), and with null after sign-out; returns an unsubscribe function */
  onChange(handler: (state: AccountState | null) => void): () => void;
  /** stop listening to other tabs */
  destroy(): void;
}

export function createAccounts(options: AccountsOptions): Accounts;
