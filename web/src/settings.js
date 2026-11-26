/* Settings names shared by the CLI and the MCP server. Each setting is read from its DANBORU_* name first, then from the older names,
 * which stay accepted as aliases. An empty value counts as unset. */
export const SETTINGS = {
  apiUrl: ["DANBORU_API_URL", "GJ_API_URL", "GJ_ENDPOINT"],
  apiKey: ["DANBORU_API_KEY", "GJ_API_KEY"],
  appKey: ["DANBORU_APP_KEY", "GJ_APP_KEY"],
  appSecret: ["DANBORU_APP_SECRET", "GJ_APP_SECRET"],
};

/** readSetting(env, "apiUrl") -> the first non-empty value among the setting's names, or undefined */
export function readSetting(env, name) {
  const names = SETTINGS[name];
  if (!names) throw new Error("unknown setting " + name);
  for (const n of names) { const v = env && env[n]; if (typeof v === "string" && v !== "") return v; }
  return undefined;
}

/** readSettings(env) -> { apiUrl, apiKey, appKey, appSecret } */
export function readSettings(env) {
  const out = {};
  Object.keys(SETTINGS).forEach((k) => { out[k] = readSetting(env, k); });
  return out;
}
