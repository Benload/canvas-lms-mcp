import path from "node:path";

export interface CanvasConfig {
  baseUrl: URL;
  accessToken: string;
  downloadDir: string;
  requestTimeoutMs: number;
  maxDownloadBytes: number;
}

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1"]);

function requiredEnv(env: NodeJS.ProcessEnv, names: string[]): string {
  for (const name of names) {
    const value = env[name]?.trim();
    if (value) return value;
  }

  throw new Error(`Missing environment variable: ${names.join(" or ")}`);
}

export function normalizeCanvasBaseUrl(value: string): URL {
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    throw new Error("CANVAS_BASE_URL must be a valid URL");
  }

  if (url.username || url.password) {
    throw new Error("CANVAS_BASE_URL must not include credentials");
  }

  if (url.protocol !== "https:" && !(url.protocol === "http:" && LOCAL_HOSTS.has(url.hostname))) {
    throw new Error("CANVAS_BASE_URL must use HTTPS except when testing on localhost");
  }

  url.hash = "";
  url.search = "";
  url.pathname = url.pathname.replace(/\/+$/, "").replace(/\/api\/v1$/, "") || "/";
  return url;
}

function parseTimeout(value: string | undefined): number {
  if (!value) return 30_000;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 1_000 || parsed > 120_000) {
    throw new Error("CANVAS_REQUEST_TIMEOUT_MS must be an integer from 1000 to 120000");
  }
  return parsed;
}

function parseMaxDownloadBytes(value: string | undefined): number {
  if (!value) return 100 * 1024 * 1024;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 1024 * 1024 * 1024) {
    throw new Error("CANVAS_MAX_DOWNLOAD_BYTES must be an integer from 1 to 1073741824");
  }
  return parsed;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): CanvasConfig {
  const baseUrl = normalizeCanvasBaseUrl(requiredEnv(env, ["CANVAS_BASE_URL"]));
  const accessToken = requiredEnv(env, ["CANVAS_ACCESS_TOKEN", "CANVAS_TOKEN"]);
  const configuredDownloadDir = env.CANVAS_DOWNLOAD_DIR?.trim();
  const downloadDir = path.resolve(configuredDownloadDir || path.join(process.cwd(), "canvas-downloads"));

  return {
    baseUrl,
    accessToken,
    downloadDir,
    requestTimeoutMs: parseTimeout(env.CANVAS_REQUEST_TIMEOUT_MS),
    maxDownloadBytes: parseMaxDownloadBytes(env.CANVAS_MAX_DOWNLOAD_BYTES),
  };
}
