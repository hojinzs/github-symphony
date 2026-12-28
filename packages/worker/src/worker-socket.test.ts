import { once } from "node:events";
import { createServer, request } from "node:http";
import { text } from "node:stream/consumers";
import { expect, it } from "vitest";
import { startWorkerSocket } from "./worker-socket.js";

it("authenticates only tracker and publication requests with the worker's identity", async () => {
  const calls: unknown[] = [];
  const host = createServer(async (req, res) => {
    calls.push([
      req.url,
      req.headers["x-symphony-run-id"],
      req.headers["x-symphony-orchestrator-token"],
      await text(req),
    ]);
    res.writeHead(202).end('{"ok":true}');
  });
  host.listen(0, "127.0.0.1");
  await once(host, "listening");
  const address = host.address();
  if (!address || typeof address === "string") throw new Error("Missing port");
  const worker = await startWorkerSocket({
    SYMPHONY_ORCHESTRATOR_URL: `http://127.0.0.1:${address.port}`,
    SYMPHONY_ORCHESTRATOR_TOKEN: "worker-token",
    SYMPHONY_RUN_ID: "worker-run",
  });
  try {
    expect(worker).toBeDefined();
    const post = async (path: string, body = "") => {
      const req = request({
        socketPath: worker!.socket,
        path,
        method: "POST",
        headers: {
          "x-symphony-run-id": "other-run",
          "x-symphony-orchestrator-token": "other-token",
        },
      });
      const response = once(req, "response");
      req.end(body);
      const [res] = await response;
      return [res.statusCode, await text(res)];
    };
    const read = '{"type":"state-read"}';
    expect(await post("/api/v1/tracker-state", read)).toEqual([
      202,
      '{"ok":true}',
    ]);
    expect(await post("/api/v1/assigned-branch/publish")).toEqual([
      202,
      '{"ok":true}',
    ]);
    expect(await post("/api/v1/worker-turn-lease")).toEqual([404, ""]);
    expect(calls).toEqual([
      ["/api/v1/tracker-state", "worker-run", "worker-token", read],
      ["/api/v1/assigned-branch/publish", "worker-run", "worker-token", ""],
    ]);
  } finally {
    worker?.close();
    host.close();
  }
});
