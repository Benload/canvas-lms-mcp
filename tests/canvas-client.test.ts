import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { CanvasClient } from "../src/canvas-client.js";
import type { CanvasConfig } from "../src/config.js";

interface MockCanvas {
  baseUrl: URL;
  close: () => Promise<void>;
}

async function startMockCanvas(
  handler: (request: IncomingMessage, response: ServerResponse, baseUrl: URL) => void,
): Promise<MockCanvas> {
  let baseUrl: URL;
  const server = createServer((request, response) => handler(request, response, baseUrl));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("No se pudo iniciar el servidor de prueba");
  baseUrl = new URL(`http://127.0.0.1:${address.port}`);

  return {
    baseUrl,
    close: () => new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve()))),
  };
}

function config(baseUrl: URL, downloadDir = path.join(os.tmpdir(), "canvas-mcp-test-unused")): CanvasConfig {
  return {
    baseUrl,
    accessToken: "test-secret",
    downloadDir,
    requestTimeoutMs: 5_000,
    maxDownloadBytes: 1024 * 1024,
  };
}

function json(response: ServerResponse, value: unknown, headers: Record<string, string> = {}): void {
  response.writeHead(200, { "content-type": "application/json", ...headers });
  response.end(JSON.stringify(value));
}

test("paginates with opaque Canvas Link URLs and sends a Bearer token", async (t) => {
  const seenAuth: Array<string | undefined> = [];
  const mock = await startMockCanvas((request, response, baseUrl) => {
    seenAuth.push(request.headers.authorization);
    const url = new URL(request.url ?? "/", baseUrl);
    assert.equal(url.pathname, "/api/v1/courses");
    assert.equal(url.searchParams.get("per_page"), "2");

    if (url.searchParams.get("page") === "2") {
      json(response, [{ id: 3 }]);
      return;
    }

    const next = new URL("/api/v1/courses?per_page=2&page=2&opaque=abc", baseUrl);
    json(response, [{ id: 1 }, { id: 2 }], { link: `<${next}>; rel="next"` });
  });
  t.after(mock.close);

  const client = new CanvasClient(config(mock.baseUrl));
  const courses = await client.getPaginated<{ id: number }>("/courses", {}, { maxItems: 3, perPage: 2 });

  assert.deepEqual(courses, [{ id: 1 }, { id: 2 }, { id: 3 }]);
  assert.deepEqual(seenAuth, ["Bearer test-secret", "Bearer test-secret"]);
});

test("rejects a pagination link that could exfiltrate the Canvas token", async (t) => {
  const mock = await startMockCanvas((_request, response) => {
    json(response, [{ id: 1 }], { link: '<https://evil.example/api/v1/courses?page=2>; rel="next"' });
  });
  t.after(mock.close);

  const client = new CanvasClient(config(mock.baseUrl));
  await assert.rejects(() => client.getPaginated("/courses"), /fuera del dominio de Canvas/);
});

test("downloads a file into the configured directory with a safe name", async (t) => {
  const downloadDir = await mkdtemp(path.join(os.tmpdir(), "canvas-mcp-download-"));
  t.after(() => rm(downloadDir, { recursive: true, force: true }));

  const mock = await startMockCanvas((request, response, baseUrl) => {
    const url = new URL(request.url ?? "/", baseUrl);
    if (url.pathname === "/api/v1/files/7") {
      json(response, {
        id: 7,
        display_name: "../guía:test.txt",
        url: new URL("/download/7", baseUrl).toString(),
      });
      return;
    }

    if (url.pathname === "/download/7") {
      assert.equal(request.headers.authorization, "Bearer test-secret");
      response.writeHead(200, { "content-type": "text/plain" });
      response.end("contenido Canvas");
      return;
    }

    response.writeHead(404).end();
  });
  t.after(mock.close);

  const client = new CanvasClient(config(mock.baseUrl, downloadDir));
  const downloaded = await client.downloadFile(7);

  assert.equal(path.dirname(downloaded.path), downloadDir);
  assert.equal(path.basename(downloaded.path), "7-guía-test.txt");
  assert.equal(await readFile(downloaded.path, "utf8"), "contenido Canvas");
});
