import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

import type { CanvasConfig } from "./config.js";
import type { CanvasFile, CanvasId } from "./types.js";

type QueryValue = string | number | boolean | null | undefined | Array<string | number | boolean>;
export type CanvasQuery = Record<string, QueryValue>;

export interface PaginationOptions {
  maxItems?: number;
  perPage?: number;
}

export interface DownloadedCanvasFile {
  file: CanvasFile;
  path: string;
  bytes: number;
  contentType: string | null;
}

export class CanvasApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly details?: unknown,
  ) {
    super(message);
    this.name = "CanvasApiError";
  }
}

export class CanvasClient {
  constructor(private readonly config: CanvasConfig) {}

  async get<T>(apiPath: string, query: CanvasQuery = {}): Promise<T> {
    const url = this.apiUrl(apiPath, query);
    const response = await this.fetchCanvas(url);
    return (await response.json()) as T;
  }

  async getPaginated<T>(
    apiPath: string,
    query: CanvasQuery = {},
    options: PaginationOptions = {},
  ): Promise<T[]> {
    const maxItems = Math.min(Math.max(options.maxItems ?? 100, 1), 500);
    const perPage = Math.min(Math.max(options.perPage ?? Math.min(maxItems, 100), 1), 100);
    let nextUrl: URL | undefined = this.apiUrl(apiPath, { ...query, per_page: perPage });
    const items: T[] = [];
    let pages = 0;

    while (nextUrl && items.length < maxItems) {
      if (++pages > 100) {
        throw new Error("Canvas devolvió demasiadas páginas; se detuvo la consulta por seguridad");
      }

      const response = await this.fetchCanvas(nextUrl);
      const page = (await response.json()) as unknown;
      if (!Array.isArray(page)) {
        throw new Error("Canvas devolvió una respuesta inesperada para una consulta paginada");
      }

      items.push(...(page as T[]).slice(0, maxItems - items.length));
      nextUrl = this.nextPageUrl(response.headers.get("link"));
    }

    return items;
  }

  async getFile(fileId: CanvasId): Promise<CanvasFile> {
    return this.get<CanvasFile>(`/files/${encodeURIComponent(String(fileId))}`);
  }

  async downloadFile(fileId: CanvasId): Promise<DownloadedCanvasFile> {
    const file = await this.getFile(fileId);
    if (!file.url) throw new Error("Canvas no entregó una URL de descarga para este archivo");

    const downloadUrl = new URL(file.url, this.config.baseUrl);
    if (downloadUrl.protocol !== "https:" && !(downloadUrl.protocol === "http:" && this.isLocal(downloadUrl))) {
      throw new Error("Canvas entregó una URL de descarga que no usa HTTPS");
    }

    const sameOrigin = downloadUrl.origin === this.config.baseUrl.origin;
    const response = await fetch(downloadUrl, {
      ...(sameOrigin ? { headers: { Authorization: `Bearer ${this.config.accessToken}` } } : {}),
      redirect: "follow",
      signal: AbortSignal.timeout(this.config.requestTimeoutMs),
    });

    if (!response.ok) await this.throwResponseError(response, "No se pudo descargar el archivo");
    const declaredSize = Number(response.headers.get("content-length"));
    if (Number.isFinite(declaredSize) && declaredSize > this.config.maxDownloadBytes) {
      throw new Error(
        `El archivo supera el límite local de descarga de ${this.config.maxDownloadBytes} bytes`,
      );
    }
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.byteLength > this.config.maxDownloadBytes) {
      throw new Error(
        `El archivo supera el límite local de descarga de ${this.config.maxDownloadBytes} bytes`,
      );
    }
    const safeName = this.safeFileName(file.display_name || file.filename || `canvas-file-${file.id}`);
    const outputName = `${file.id}-${safeName}`;
    const outputPath = path.join(this.config.downloadDir, outputName);

    await mkdir(this.config.downloadDir, { recursive: true, mode: 0o700 });
    await writeFile(outputPath, bytes, { mode: 0o600 });

    return {
      file,
      path: outputPath,
      bytes: bytes.byteLength,
      contentType: response.headers.get("content-type"),
    };
  }

  private apiUrl(apiPath: string, query: CanvasQuery): URL {
    if (!apiPath.startsWith("/") || apiPath.includes("..")) {
      throw new Error("Ruta de Canvas no válida");
    }

    const basePath = this.config.baseUrl.pathname.replace(/\/$/, "");
    const url = new URL(this.config.baseUrl);
    url.pathname = `${basePath}/api/v1${apiPath}`.replace(/\/{2,}/g, "/");
    url.search = "";

    for (const [key, value] of Object.entries(query)) {
      if (value === undefined || value === null || value === "") continue;
      const values = Array.isArray(value) ? value : [value];
      for (const item of values) url.searchParams.append(key, String(item));
    }

    return url;
  }

  private async fetchCanvas(url: URL): Promise<Response> {
    this.assertCanvasApiUrl(url);
    const response = await fetch(url, {
      headers: {
        Accept: "application/json",
        Authorization: `Bearer ${this.config.accessToken}`,
        "User-Agent": "canvas-lms-mcp/0.2.0",
      },
      redirect: "error",
      signal: AbortSignal.timeout(this.config.requestTimeoutMs),
    });

    if (!response.ok) await this.throwResponseError(response, "Error al consultar Canvas");
    return response;
  }

  private assertCanvasApiUrl(url: URL): void {
    if (url.origin !== this.config.baseUrl.origin) {
      throw new Error("Se rechazó una URL paginada que apunta fuera del dominio de Canvas");
    }

    const expectedPrefix = `${this.config.baseUrl.pathname.replace(/\/$/, "")}/api/v1/`.replace(/\/{2,}/g, "/");
    if (!url.pathname.startsWith(expectedPrefix)) {
      throw new Error("Se rechazó una URL que apunta fuera de la API de Canvas");
    }
  }

  private nextPageUrl(linkHeader: string | null): URL | undefined {
    if (!linkHeader) return undefined;

    for (const part of linkHeader.split(",")) {
      const match = part.match(/^\s*<([^>]+)>\s*;\s*rel="([^"]+)"/);
      if (!match || match[2] !== "next" || !match[1]) continue;
      const url = new URL(match[1]);
      this.assertCanvasApiUrl(url);
      return url;
    }

    return undefined;
  }

  private async throwResponseError(response: Response, prefix: string): Promise<never> {
    const contentType = response.headers.get("content-type") ?? "";
    let details: unknown;

    try {
      details = contentType.includes("json") ? await response.json() : (await response.text()).slice(0, 2_000);
    } catch {
      details = undefined;
    }

    const message = this.extractErrorMessage(details) || response.statusText || "respuesta desconocida";
    throw new CanvasApiError(`${prefix} (${response.status}): ${message}`, response.status, details);
  }

  private extractErrorMessage(details: unknown): string | undefined {
    if (typeof details === "string") return details.slice(0, 500);
    if (!details || typeof details !== "object") return undefined;

    const record = details as Record<string, unknown>;
    if (typeof record.message === "string") return record.message;
    if (Array.isArray(record.errors)) {
      return record.errors
        .map((item) => (typeof item === "string" ? item : JSON.stringify(item)))
        .join("; ")
        .slice(0, 500);
    }
    return undefined;
  }

  private safeFileName(value: string): string {
    const normalized = value
      .normalize("NFKC")
      .replace(/[\u0000-\u001f\u007f/\\:]+/g, "-")
      .replace(/^[-.]+/, "")
      .replace(/-{2,}/g, "-")
      .trim();
    return (normalized || "canvas-file").slice(0, 180);
  }

  private isLocal(url: URL): boolean {
    return url.hostname === "localhost" || url.hostname === "127.0.0.1" || url.hostname === "::1";
  }
}
