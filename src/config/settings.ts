import { clampDebounceMs } from "../completion/debounce.js";

export interface ConfigurationReader {
  get<T>(section: string, defaultValue: T): T;
}

export type FimFormat = "codestral" | "openai" | "qwen" | "seed" | "zeta";

export interface ReticleSettings {
  allowInsecureHttp: boolean;
  apiKey: string;
  baseURL: string;
  debounceMs: number;
  enableAutoTrigger: boolean;
  extraHeaders: Record<string, string>;
  fimFormat: FimFormat;
  languageAllowlist: string[];
  languageDenylist: string[];
  maxLines: number;
  maxTokens: number;
  model: string;
  multiFileContext: boolean;
  temperature: number;
}

export class SettingsError extends Error {
  override readonly name = "SettingsError";
}

function stringValue(
  configuration: ConfigurationReader,
  section: string,
  fallback: string,
): string {
  const value = configuration.get<unknown>(section, fallback);
  if (typeof value !== "string") {
    throw new SettingsError(`Reticle: reticle.${section} must be a string.`);
  }
  return value.trim();
}

function numberValue(
  configuration: ConfigurationReader,
  section: string,
  fallback: number,
): number {
  const value = configuration.get<unknown>(section, fallback);
  if (typeof value !== "number") {
    throw new SettingsError(`Reticle: reticle.${section} must be a number.`);
  }
  return value;
}

function booleanValue(
  configuration: ConfigurationReader,
  section: string,
  fallback: boolean,
): boolean {
  const value = configuration.get<unknown>(section, fallback);
  if (typeof value !== "boolean") {
    throw new SettingsError(`Reticle: reticle.${section} must be true or false.`);
  }
  return value;
}

function fimFormatValue(configuration: ConfigurationReader): FimFormat {
  const value = stringValue(configuration, "fimFormat", "openai");
  if (
    value !== "codestral" &&
    value !== "openai" &&
    value !== "qwen" &&
    value !== "seed" &&
    value !== "zeta"
  ) {
    throw new SettingsError(
      'Reticle: reticle.fimFormat must be "codestral", "openai", "qwen", "seed", or "zeta".',
    );
  }
  return value;
}

function stringList(value: unknown, section: string): string[] {
  if (!Array.isArray(value)) {
    throw new SettingsError(`Reticle: reticle.${section} must be an array of language IDs.`);
  }
  if (!value.every((item) => typeof item === "string")) {
    throw new SettingsError(`Reticle: every reticle.${section} entry must be a string.`);
  }
  return [...new Set(value.map((item) => item.trim().toLowerCase()).filter(Boolean))];
}

export function isLanguageEnabled(
  settings: Pick<ReticleSettings, "languageAllowlist" | "languageDenylist">,
  languageId: string,
): boolean {
  const normalized = languageId.toLowerCase();
  if (settings.languageDenylist.includes(normalized)) {
    return false;
  }
  return settings.languageAllowlist.length === 0 || settings.languageAllowlist.includes(normalized);
}

function stringHeaders(value: unknown): Record<string, string> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new SettingsError("Reticle: reticle.extraHeaders must be an object of string values.");
  }
  if (!Object.values(value).every((item) => typeof item === "string")) {
    throw new SettingsError("Reticle: every reticle.extraHeaders value must be a string.");
  }
  return Object.fromEntries(Object.entries(value).filter(([name]) => Boolean(name.trim())));
}

export function readSettings(configuration: ConfigurationReader): ReticleSettings {
  return {
    allowInsecureHttp: booleanValue(configuration, "allowInsecureHttp", false),
    apiKey: stringValue(configuration, "apiKey", ""),
    baseURL: stringValue(configuration, "baseURL", "http://127.0.0.1:8001/v1"),
    debounceMs: clampDebounceMs(numberValue(configuration, "debounceMs", 100)),
    enableAutoTrigger: booleanValue(configuration, "enableAutoTrigger", true),
    extraHeaders: stringHeaders(configuration.get<unknown>("extraHeaders", {})),
    fimFormat: fimFormatValue(configuration),
    languageAllowlist: stringList(
      configuration.get<unknown>("languageAllowlist", []),
      "languageAllowlist",
    ),
    languageDenylist: stringList(
      configuration.get<unknown>("languageDenylist", []),
      "languageDenylist",
    ),
    maxLines: numberValue(configuration, "maxLines", 8),
    maxTokens: numberValue(configuration, "maxTokens", 256),
    model: stringValue(configuration, "model", ""),
    multiFileContext: booleanValue(configuration, "multiFileContext", false),
    temperature: numberValue(configuration, "temperature", 0),
  };
}

function ipv4Parts(hostname: string): [number, number, number, number] | undefined {
  const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(hostname);
  if (!match) {
    return undefined;
  }
  const parts = match.slice(1).map(Number);
  return parts.every((part) => part <= 255)
    ? [parts[0]!, parts[1]!, parts[2]!, parts[3]!]
    : undefined;
}

function isPrivateIPv4(parts: [number, number, number, number]): boolean {
  const first = parts[0];
  const second = parts[1];
  return (
    first === 10 ||
    first === 127 ||
    (first === 100 && second >= 64 && second <= 127) ||
    (first === 169 && second === 254) ||
    (first === 172 && second >= 16 && second <= 31) ||
    (first === 192 && second === 168)
  );
}

function isPrivateIPv6(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (host === "::1") {
    return true;
  }
  const mapped = /^::ffff:(.+)$/i.exec(host);
  if (mapped) {
    const tail = mapped[1] ?? "";
    const dotted = ipv4Parts(tail);
    if (dotted !== undefined) {
      return isPrivateIPv4(dotted);
    }
    const hex = /^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i.exec(tail);
    if (hex) {
      const high = Number.parseInt(hex[1] ?? "0", 16);
      const low = Number.parseInt(hex[2] ?? "0", 16);
      return isPrivateIPv4([high >> 8, high & 0xff, low >> 8, low & 0xff]);
    }
    return false;
  }
  const hextet = /^([0-9a-f]{1,4}):/.exec(host);
  if (!hextet || host.includes(".")) {
    return false;
  }
  const value = Number.parseInt(hextet[1] ?? "0", 16);
  return (value >= 0xfc00 && value <= 0xfdff) || (value >= 0xfe80 && value <= 0xfebf);
}

function isLoopbackHostname(hostname: string): boolean {
  const host = hostname.toLowerCase();
  if (host === "localhost" || host.endsWith(".localhost") || host === "[::1]") {
    return true;
  }
  const parts = ipv4Parts(host);
  return parts !== undefined && parts[0] === 127;
}

export function isLoopbackURL(value: string): boolean {
  try {
    const url = new URL(value);
    return (
      (url.protocol === "http:" || url.protocol === "https:") && isLoopbackHostname(url.hostname)
    );
  } catch {
    return false;
  }
}

export function isPrivateNetworkHostname(hostname: string): boolean {
  const host = hostname.toLowerCase();
  if (isLoopbackHostname(host)) {
    return true;
  }
  if (
    host.endsWith(".local") ||
    host.endsWith(".lan") ||
    host.endsWith(".home.arpa") ||
    host.endsWith(".internal")
  ) {
    return true;
  }
  if (/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/i.test(host)) {
    return true;
  }
  const parts = ipv4Parts(host);
  if (parts !== undefined) {
    return isPrivateIPv4(parts);
  }
  return isPrivateIPv6(host);
}

export function isPrivateNetworkURL(value: string): boolean {
  try {
    const url = new URL(value);
    return (
      (url.protocol === "http:" || url.protocol === "https:") &&
      isPrivateNetworkHostname(url.hostname)
    );
  } catch {
    return false;
  }
}

export function validateSettings(settings: ReticleSettings): ReticleSettings {
  let endpoint: URL;
  try {
    endpoint = new URL(settings.baseURL);
  } catch {
    throw new SettingsError(
      "Reticle: Base URL is invalid. Set reticle.baseURL to an http(s) OpenAI-compatible /v1 endpoint.",
    );
  }
  if (endpoint.protocol !== "http:" && endpoint.protocol !== "https:") {
    throw new SettingsError("Reticle: Base URL must use http or https.");
  }
  if (endpoint.username || endpoint.password || endpoint.search || endpoint.hash) {
    throw new SettingsError(
      "Reticle: Base URL must not contain credentials, a query string, or a fragment. Put credentials in reticle.apiKey or reticle.extraHeaders.",
    );
  }
  if (!settings.model) {
    throw new SettingsError(
      "Reticle: No model is configured. Set reticle.model to the FIM model ID reported by /v1/models.",
    );
  }
  const privateNetwork = isPrivateNetworkURL(settings.baseURL);
  if (!privateNetwork && !settings.apiKey) {
    throw new SettingsError(
      "Reticle: Remote endpoints require reticle.apiKey. Add the provider key in Settings, or use a keyless loopback or private LAN URL such as http://127.0.0.1:8001/v1 or http://192.168.1.50:8001/v1.",
    );
  }
  if (!privateNetwork && endpoint.protocol !== "https:" && !settings.allowInsecureHttp) {
    throw new SettingsError(
      "Reticle: Remote endpoints must use https so the API key and source context are encrypted in transit. Set reticle.allowInsecureHttp to true to permit plain HTTP to a trusted remote endpoint.",
    );
  }
  if (!Number.isInteger(settings.maxLines) || settings.maxLines < 1 || settings.maxLines > 64) {
    throw new SettingsError("Reticle: reticle.maxLines must be an integer from 1 to 64.");
  }
  if (
    !Number.isInteger(settings.maxTokens) ||
    settings.maxTokens < 1 ||
    settings.maxTokens > 2_048
  ) {
    throw new SettingsError("Reticle: reticle.maxTokens must be an integer from 1 to 2048.");
  }
  if (
    !Number.isFinite(settings.temperature) ||
    settings.temperature < 0 ||
    settings.temperature > 2
  ) {
    throw new SettingsError("Reticle: reticle.temperature must be a number from 0 to 2.");
  }
  for (const [name, value] of Object.entries(settings.extraHeaders)) {
    if (/[:\r\n]/.test(name) || /[\r\n]/.test(value)) {
      throw new SettingsError(
        `Reticle: extra header ${JSON.stringify(name)} contains invalid characters.`,
      );
    }
  }
  return settings;
}
