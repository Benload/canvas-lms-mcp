#!/usr/bin/env node
import { config as loadEnv } from "dotenv";

import { CanvasApiError, CanvasClient } from "./canvas-client.js";
import { loadConfig } from "./config.js";
import type { CanvasUserProfile } from "./types.js";

loadEnv({ quiet: true });

async function main(): Promise<void> {
  const client = new CanvasClient(loadConfig());
  await client.get<CanvasUserProfile>("/users/self/profile");
  console.log("Canvas profile request succeeded.");
}

main().catch((error) => {
  const message = error instanceof CanvasApiError ? `HTTP ${error.status}` : "Check your configuration and connection.";
  console.error(`Canvas profile request failed. ${message}`);
  process.exitCode = 1;
});
