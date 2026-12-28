import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** A worker serves one run. Only the worker supplies the destination and identity. */
export async function startWorkerSocket(env: NodeJS.ProcessEnv) {
  const url = env.SYMPHONY_ORCHESTRATOR_URL;
  const runId = env.SYMPHONY_RUN_ID;
  const token = env.SYMPHONY_ORCHESTRATOR_TOKEN;
  if (!url || !runId || !token) return undefined;

  const server = createServer(async (request, response) => {
    const path = request.url;
    if (
      request.method !== "POST" ||
      (path !== "/api/v1/tracker-state" &&
        path !== "/api/v1/assigned-branch/publish")
    ) {
      response.writeHead(404).end();
      return;
    }
    try {
      const chunks: Buffer[] = [];
      let bytes = 0;
      for await (const chunk of request) {
        bytes += chunk.length;
        if (bytes > 64 * 1024) {
          response.writeHead(413).end();
          return;
        }
        chunks.push(chunk);
      }
      const result = await fetch(url + path, {
        method: "POST",
        redirect: "error",
        signal: AbortSignal.timeout(120_000),
        headers: {
          "content-type": "application/json",
          "x-symphony-run-id": runId,
          "x-symphony-orchestrator-token": token,
        },
        body: Buffer.concat(chunks),
      });
      const body = await result.text();
      response
        .writeHead(result.status, { "content-type": "application/json" })
        .end(body);
    } catch {
      response.writeHead(502).end();
    }
  });

  // A private short path avoids the Unix socket length limit in deep worktrees.
  const directory = mkdtempSync(join(tmpdir(), "ghs-"));
  const socket = join(directory, "api");
  const cleanup = () => rmSync(directory, { recursive: true, force: true });
  try {
    server.listen(socket);
    await once(server, "listening");
  } catch (error) {
    cleanup();
    throw error;
  }
  server.unref();
  return {
    socket,
    close() {
      server.close();
      cleanup();
    },
  };
}
