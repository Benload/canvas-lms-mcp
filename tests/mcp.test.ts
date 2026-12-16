import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";

const projectDir = process.cwd();

test("exposes the read-only Canvas tools over stdio, including discussion forums", async (t) => {
  let mockPort = 0;
  const mock = createServer((request, response) => {
    assert.equal(request.headers.authorization, "Bearer integration-secret");
    const url = new URL(request.url ?? "/", "http://canvas.test");

    if (url.pathname === "/download/55") {
      response.writeHead(200, { "content-type": "application/pdf" });
      response.end("canvas-bytes");
      return;
    }

    response.setHeader("content-type", "application/json");

    if (url.pathname === "/api/v1/users/self/profile") {
      response.end(JSON.stringify({ id: 42, name: "Canvas Test User" }));
      return;
    }

    if (url.pathname === "/api/v1/courses/99/discussion_topics") {
      assert.equal(url.searchParams.get("filter_by"), "unread");
      assert.equal(url.searchParams.get("only_announcements"), null);
      response.end(JSON.stringify([{ id: 7, title: "Debate semanal", unread_count: 2 }]));
      return;
    }

    if (url.pathname === "/api/v1/courses/99/discussion_topics/7") {
      response.end(JSON.stringify({ id: 7, title: "Debate semanal", message: "<p>Pregunta central</p>" }));
      return;
    }

    if (url.pathname === "/api/v1/courses/99/discussion_topics/7/view") {
      assert.equal(url.searchParams.get("include_new_entries"), "1");
      response.end(
        JSON.stringify({
          participants: [{ id: 4, display_name: "Estudiante" }],
          view: [{ id: 100, user_id: 4, message: "Post", replies: [{ id: 101, user_id: 5, message: "Respuesta" }] }],
        }),
      );
      return;
    }

    if (url.pathname === "/api/v1/courses/99/discussion_topics/7/entries") {
      response.end(JSON.stringify([{ id: 100, user_name: "Estudiante", message: "Post", has_more_replies: true }]));
      return;
    }

    if (url.pathname === "/api/v1/courses/99/discussion_topics/7/entries/100/replies") {
      response.end(JSON.stringify([{ id: 101, user_name: "Docente", message: "Respuesta" }]));
      return;
    }

    if (url.pathname === "/api/v1/files/55") {
      response.end(
        JSON.stringify({
          id: 55,
          display_name: "guia.pdf",
          "content-type": "application/pdf",
          size: 13,
          url: `http://127.0.0.1:${mockPort}/download/55`,
        }),
      );
      return;
    }

    response.statusCode = 404;
    response.end(JSON.stringify({ message: `Unhandled test path: ${url.pathname}` }));
  });
  await new Promise<void>((resolve) => mock.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise<void>((resolve, reject) => mock.close((error) => (error ? reject(error) : resolve()))));

  const address = mock.address();
  if (!address || typeof address === "string") throw new Error("No se pudo iniciar Canvas simulado");
  mockPort = address.port;
  const downloadDir = await mkdtemp(path.join(os.tmpdir(), "canvas-mcp-integration-download-"));
  t.after(() => rm(downloadDir, { recursive: true, force: true }));

  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [path.join(projectDir, "dist/index.js")],
    cwd: downloadDir,
    stderr: "inherit",
    env: {
      CANVAS_BASE_URL: `http://127.0.0.1:${address.port}`,
      CANVAS_ACCESS_TOKEN: "integration-secret",
      CANVAS_DOWNLOAD_DIR: downloadDir,
    },
  });
  const client = new Client({ name: "canvas-mcp-test", version: "1.0.0" });
  t.after(() => client.close());

  await client.connect(transport);
  const { tools } = await client.listTools();
  const names = tools.map((tool) => tool.name);

  assert.equal(tools.length, 18);
  assert.ok(names.includes("canvas_list_courses"));
  assert.ok(names.includes("canvas_list_assignments"));
  assert.ok(names.includes("canvas_list_announcements"));
  assert.ok(names.includes("canvas_list_discussion_topics"));
  assert.ok(names.includes("canvas_get_discussion_view"));
  assert.ok(names.includes("canvas_list_discussion_replies"));
  assert.ok(names.includes("canvas_download_file"));
  assert.equal(tools.find((tool) => tool.name === "canvas_list_courses")?.annotations?.readOnlyHint, true);
  assert.equal(tools.find((tool) => tool.name === "canvas_download_file")?.annotations?.readOnlyHint, false);
  assert.match(tools.find((tool) => tool.name === "canvas_list_files")?.description ?? "", /metadata only/i);
  assert.match(tools.find((tool) => tool.name === "canvas_get_file")?.description ?? "", /DOES NOT download/);
  assert.match(tools.find((tool) => tool.name === "canvas_download_file")?.description ?? "", /ONLY file tool/);

  const result = await client.callTool({ name: "canvas_get_user_profile", arguments: {} });
  assert.equal(result.isError, undefined);
  assert.match(JSON.stringify(result.structuredContent), /Canvas Test User/);

  const missing = await client.callTool({ name: "canvas_get_course", arguments: { course_id: 404 } });
  assert.equal(missing.isError, true);
  assert.match(JSON.stringify(missing.content), /404/);
  assert.doesNotMatch(JSON.stringify(missing.content), /integration-secret/);

  const topics = await client.callTool({
    name: "canvas_list_discussion_topics",
    arguments: { course_id: 99, filter_by: "unread", max_items: 10 },
  });
  assert.equal(topics.isError, undefined);
  assert.match(JSON.stringify(topics.structuredContent), /Debate semanal/);

  const topic = await client.callTool({
    name: "canvas_get_discussion_topic",
    arguments: { course_id: 99, topic_id: 7 },
  });
  assert.match(JSON.stringify(topic.structuredContent), /Pregunta central/);

  const view = await client.callTool({
    name: "canvas_get_discussion_view",
    arguments: { course_id: 99, topic_id: 7, max_entries: 20 },
  });
  assert.match(JSON.stringify(view.structuredContent), /Respuesta/);

  const entries = await client.callTool({
    name: "canvas_list_discussion_entries",
    arguments: { course_id: 99, topic_id: 7, max_items: 20 },
  });
  assert.match(JSON.stringify(entries.structuredContent), /Estudiante/);

  const replies = await client.callTool({
    name: "canvas_list_discussion_replies",
    arguments: { course_id: 99, topic_id: 7, entry_id: 100, max_items: 20 },
  });
  assert.match(JSON.stringify(replies.structuredContent), /Docente/);

  const fileMetadata = await client.callTool({
    name: "canvas_get_file",
    arguments: { file_id: 55 },
  });
  const metadataJson = JSON.stringify(fileMetadata.structuredContent);
  assert.match(metadataJson, /metadata_only/);
  assert.match(metadataJson, /canvas_download_file/);
  assert.doesNotMatch(metadataJson, /\/download\/55/);

  const downloadedFile = await client.callTool({
    name: "canvas_download_file",
    arguments: { file_id: 55 },
  });
  const downloadedJson = JSON.stringify(downloadedFile.structuredContent);
  assert.match(downloadedJson, /"status":"downloaded"/);
  assert.match(downloadedJson, /local_path/);
  assert.match(downloadedJson, new RegExp(downloadDir.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  assert.doesNotMatch(downloadedJson, /\/download\/55/);
});
