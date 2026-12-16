import assert from "node:assert/strict";
import test from "node:test";

import { loadConfig, normalizeCanvasBaseUrl } from "../src/config.js";

test("normalizes a Canvas URL and removes a trailing API path", () => {
  assert.equal(normalizeCanvasBaseUrl("https://canvas.example.edu/api/v1/").toString(), "https://canvas.example.edu/");
});

test("rejects insecure remote Canvas URLs", () => {
  assert.throws(() => normalizeCanvasBaseUrl("http://canvas.example.edu"), /HTTPS/);
});

test("allows HTTP only for local integration tests", () => {
  assert.equal(normalizeCanvasBaseUrl("http://127.0.0.1:3000").origin, "http://127.0.0.1:3000");
});

test("ignores unrelated credentials in the host environment", () => {
  const env = { CANVAS_BASE_URL: "https://canvas.example.edu", TOKEN: "unrelated" };
  assert.throws(() => loadConfig(env), /CANVAS_ACCESS_TOKEN/);
  assert.equal(loadConfig({ ...env, CANVAS_ACCESS_TOKEN: "fixture" }).accessToken, "fixture");
});
