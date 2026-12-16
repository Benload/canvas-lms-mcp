# Canvas LMS MCP

A local TypeScript server that lets an MCP client answer questions about Canvas coursework. Its 18 tools can find a course, check deadlines and submission status, read discussions, and retrieve assignment materials. All Canvas requests use GET. The download tool also writes a local file.

## Try it without a Canvas account

Use Node.js 24 and npm. Install the locked dependencies once, then run the demo.

```sh
npm ci
npm run demo
```

The [walkthrough](demo/index.mjs) launches the real MCP server over stdio and a small HTTP fixture on `127.0.0.1`. It needs no Canvas credentials or internet connection after installation. Its working directory is temporary, so it runs independently of any project `.env` and removes the sample download on exit.

```text
Course     SKY101 · Designing a Planetarium
Pending    Plan a lunar tour · due 2030-04-08T18:00:00Z
File       lunar-tour.txt · metadata only
Brief      Choose three lunar landmarks and explain how they formed.
```

The client resolves a course ID, checks each assignment's submission state, locates a file, and verifies its downloaded contents. All course material in the demo is fictional.

## Connect Codex to your Canvas account

1. Run `npm run build` after installing dependencies.
2. Create a private `.env` in the project root. Set `CANVAS_BASE_URL` to your institution's HTTPS Canvas origin and `CANVAS_ACCESS_TOKEN` to an authorized personal access token. Keep both values out of chat and version control.
3. Run `npm run doctor` to check access. This sends a profile request to your configured Canvas instance and prints a status message.
4. In `~/.codex/config.toml`, set `cwd` to the absolute path of this checkout.

```toml
[mcp_servers.canvas]
command = "node"
args = ["dist/index.js"]
cwd = "/absolute/path/to/canvas-mcp"
```

Try asking Codex the following question in a new session.

> Which assignments are due in the next seven days? Group them by course, show my submission status, and flag any missing due dates or unclear time zones. Ask me before downloading course files.

The real server uses the permissions of your account. Results can include grades, student names and discussion content. Choose an MCP client that you trust with this information. The demo is a scripted session and exits when it finishes.

## How it works

- **Transport.** [The entry point](src/index.ts) communicates with a single client over standard input and output. Startup messages go to stderr so they stay separate from MCP traffic.
- **Tool contracts.** [The tool registry](src/server.ts) validates arguments with Zod and returns structured data alongside text. Listing tools summarize records, and detail tools retrieve the full assignment, page, or thread when needed.
- **Pagination.** [The HTTP client](src/canvas-client.ts) follows Canvas Link headers only within the configured API origin and path. Paginated lists default to 100 records and accept up to 500 per call.
- **Files.** `canvas_list_files` finds IDs and `canvas_get_file` returns metadata. Only `canvas_download_file` saves contents and returns a local path. Its MCP annotation signals the local write. File results omit the direct download URL.

| Optional setting | Default | Purpose |
| --- | --- | --- |
| `CANVAS_DOWNLOAD_DIR` | `./canvas-downloads` | Destination for files, relative to the server working directory unless absolute |
| `CANVAS_MAX_DOWNLOAD_BYTES` | `104857600` | Maximum accepted file size in bytes (100 MiB) |
| `CANVAS_REQUEST_TIMEOUT_MS` | `30000` | Timeout for each HTTP request |

Use a private download directory. The default directory is ignored by Git. Repeated downloads with the same file ID and name replace the existing local copy.

## Development

```sh
npm run check
npm test
npm run demo
```

The [tests](tests) use Node's test runner and local HTTP fixtures. They cover configuration, pagination, authorization boundaries, file handling, and tool calls through the MCP client. [GitHub Actions](.github/workflows/ci.yml) runs type checking, compilation, tests and the demo on pushes and pull requests without Canvas secrets.
