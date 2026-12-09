import { isStoreBuild } from "./platform.mjs";

export function parseProviderEndpoint(value) {
  let endpoint;
  try {
    endpoint = new URL(value);
  } catch {
    throw new Error("Enter a valid chat provider URL.");
  }
  if (!["http:", "https:"].includes(endpoint.protocol) || endpoint.username || endpoint.password ||
      endpoint.search || endpoint.hash) {
    throw new Error("Enter an HTTP or HTTPS URL without credentials, a query, or a fragment.");
  }
  if (isStoreBuild && endpoint.protocol === "http:" && !["127.0.0.1", "localhost"].includes(endpoint.hostname)) {
    throw new Error("Use HTTPS for remote chat providers. HTTP is available for providers on this computer.");
  }
  return endpoint;
}

export function chatProvider(settings) {
  if (!settings.base_url || !settings.chat_model) {
    throw new Error("Set the API base URL and chat model in ThunderQuail settings, then reopen.");
  }
  const endpoint = parseProviderEndpoint(settings.base_url);
  if (isStoreBuild && settings.provider_consent !== endpoint.origin) {
    throw new Error("Allow sending data to this chat provider in ThunderQuail settings.");
  }
  return { settings, endpoint };
}

export async function loadChatProvider() {
  let settings;
  try {
    settings = await browser.storage.local.get({
      base_url: "", api_key: "", indexer_token: "", chat_model: "", writing_prompt: "", writing_profile: "", provider_consent: ""
    });
  } catch {
    throw new Error("Could not load provider settings. Reopen ThunderQuail to retry.");
  }
  return chatProvider(settings);
}
