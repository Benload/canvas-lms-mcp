import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";

const course = { id: 1, course_code: "SKY101", name: "Designing a Planetarium" };
const assignments = [
  { id: 2, name: "Map the night sky", due_at: "2030-04-01T18:00:00Z", submission: { workflow_state: "submitted" } },
  { id: 3, name: "Plan a lunar tour", due_at: "2030-04-08T18:00:00Z", submission: { workflow_state: "unsubmitted" } },
];
const brief = "Choose three lunar landmarks and explain how they formed.";
const file = { id: 4, display_name: "lunar-tour.txt", "content-type": "text/plain", size: Buffer.byteLength(brief) };

// Serve only the routes used in the walkthrough. There is no upstream Canvas connection.
function mockCanvas(nonce) {
  return createServer((request, response) => {
    if (request.method !== "GET" || request.headers.authorization !== `Bearer ${nonce}`) {
      response.writeHead(403).end();
      return;
    }

    const { pathname } = new URL(request.url, "http://127.0.0.1");
    const json = (data) => response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(data));
    switch (pathname) {
      case "/api/v1/courses":
        return json([course]);
      case "/api/v1/courses/1/assignments":
        return json(assignments);
      case "/api/v1/courses/1/files":
        return json([file]);
      case "/api/v1/files/4":
        return json({ ...file, url: "/download/4" });
      case "/download/4":
        return response.writeHead(200, { "content-type": "text/plain" }).end(brief);
      default:
        response.writeHead(404).end();
    }
  });
}

async function walkthrough(client) {
  async function call(name, args = {}) {
    const result = await client.callTool({ name, arguments: args });
    if (result.isError) throw new Error(`${name} failed: ${JSON.stringify(result.content)}`);
    return result.structuredContent.data;
  }

  const { courses } = await call("canvas_list_courses");
  const [current] = courses;
  console.log(`Course     ${current.course_code} · ${current.name}`);

  const courseArgs = { course_id: current.id };
  const tasks = await call("canvas_list_assignments", { ...courseArgs, order_by: "due_at" });
  const pending = tasks.assignments.filter((task) => task.submission.workflow_state === "unsubmitted");
  assert.equal(pending.length, 1);
  console.log(`Pending    ${pending[0].name} · due ${pending[0].due_at}`);

  const { files } = await call("canvas_list_files", courseArgs);
  const fileArgs = { file_id: files[0].id };
  const metadata = await call("canvas_get_file", fileArgs);
  assert.equal(metadata.contents_downloaded, false);
  assert.equal(metadata.url, undefined);
  console.log(`File       ${metadata.display_name} · metadata only`);

  const download = await call("canvas_download_file", fileArgs);
  const contents = await readFile(download.local_path, "utf8");
  assert.equal(contents, brief);
  console.log(`Brief      ${contents}`);
}

const nonce = randomUUID();
const mock = mockCanvas(nonce);
const client = new Client({ name: "canvas-mcp-demo", version: "1.0.0" });
const sandbox = await mkdtemp(path.join(tmpdir(), "canvas-mcp-demo-"));
try {
  mock.listen(0, "127.0.0.1");
  await once(mock, "listening");
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [fileURLToPath(new URL("../dist/index.js", import.meta.url))],
    cwd: sandbox, // Keep dotenv and downloaded files isolated from the user's project.
    env: {
      CANVAS_BASE_URL: `http://127.0.0.1:${mock.address().port}`,
      CANVAS_ACCESS_TOKEN: nonce,
      CANVAS_DOWNLOAD_DIR: sandbox,
    },
  });
  await client.connect(transport);
  await walkthrough(client);
} finally {
  await client.close();
  mock.close();
  await rm(sandbox, { recursive: true, force: true });
}
