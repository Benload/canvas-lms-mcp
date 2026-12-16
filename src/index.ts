#!/usr/bin/env node
import { config as loadEnv } from "dotenv";
import { serveStdio } from "@modelcontextprotocol/server/stdio";

import { createCanvasMcpServer } from "./server.js";

loadEnv({ quiet: true });

try {
  void serveStdio(() => createCanvasMcpServer());
  console.error("Canvas LMS MCP running on stdio");
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`Canvas LMS MCP failed to start: ${message}`);
  process.exitCode = 1;
}
