import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeHttp from "node:http";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
import * as NodeEvents from "node:events";

// Production Electron removes Origin on the main window's loopback preflight.
// Only the exact desktop origin may read a reply. The session capability is required even without Origin.
const desktop = "t3code://app";
const credential = /^t3c\.c-[a-f0-9]{16}\.[\w-]{43}$/;
const routes = new Map([
  ["/v1/projects", "GET"],
  ["/v1/overview", "GET"],
  ["/v1/thread-digests", "POST"],
  ["/v1/project-snoozes", "POST"],
  ["/v1/quota-snapshots/dashboard", "PUT"],
]);

export async function startAdapter({ dashboard, quota, port = 4317 }) {
  if (
    !credential.test(dashboard) ||
    !credential.test(quota) ||
    dashboard === quota ||
    !Number.isInteger(port) ||
    port < 1024 ||
    port > 65535
  )
    throw new Error("Invalid Core configuration");
  const session = NodeCrypto.randomBytes(32).toString("base64url");
  const expected = Buffer.from("Bearer " + session);
  const server = NodeHttp.createServer({ requestTimeout: 10000 }, async (req, res) => {
    const end = (status) => res.writeHead(status).end();
    const origin = req.headers.origin;
    if (
      req.headers.host !== "127.0.0.1:" + req.socket.localPort ||
      (origin !== undefined && origin !== desktop)
    )
      return end(403);
    const method = routes.get(req.url);
    if (!method) return end(404);
    res.setHeader("Access-Control-Allow-Origin", desktop);
    res.setHeader("Cache-Control", "no-store");
    if (req.method === "OPTIONS") {
      res.setHeader("Access-Control-Allow-Methods", method);
      res.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type");
      return end(204);
    }
    if (req.method !== method) return end(405);
    const auth = Buffer.from(req.headers.authorization ?? "");
    if (auth.length !== expected.length || !NodeCrypto.timingSafeEqual(auth, expected))
      return end(401);
    try {
      const bytes = Number(req.headers["content-length"] ?? 0);
      if (req.headers["transfer-encoding"] || bytes > 65536) return end(413);
      if (method !== "GET" && req.headers["content-type"] !== "application/json") return end(415);
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const result = await fetch("http://127.0.0.1:" + port + req.url, {
        method,
        redirect: "error",
        signal: AbortSignal.timeout(4500),
        headers: {
          authorization: "Bearer " + (method === "PUT" ? quota : dashboard),
          "content-type": "application/json",
        },
        body: method === "GET" ? undefined : Buffer.concat(chunks),
      });
      if (!result.headers.get("content-type")?.startsWith("application/json")) return end(502);
      const body = await result.text();
      res
        .writeHead(result.status, {
          "Content-Type": "application/json",
          "X-Content-Type-Options": "nosniff",
        })
        .end(body);
    } catch {
      end(502);
    }
  });
  server.listen(0, "127.0.0.1");
  await NodeEvents.once(server, "listening");
  return { connection: { port: server.address().port, session }, close: () => server.close() };
}

if (process.argv[1] && import.meta.url === NodeURL.pathToFileURL(process.argv[1]).href) {
  if (process.stdin.isTTY)
    throw new Error("Pipe the two Core credentials on separate lines (dashboard, then quota).");
  let raw = "";
  for await (const part of process.stdin) {
    raw += part;
    if (raw.length > 1024) throw new Error("Invalid input");
  }
  const [dashboard, quota] = raw.trim().split(/\r?\n/);
  const adapter = await startAdapter({
    dashboard,
    quota,
    port: Number(process.env.T3_CORE_PORT ?? 4317),
  });
  const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-dashboard-"));
  const file = NodePath.join(dir, "Dashboard.t3core");
  const cleanup = () => NodeFS.rmSync(dir, { recursive: true, force: true });
  process.once("exit", cleanup);
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"])
    process.once(signal, () => {
      adapter.close();
      cleanup();
    });
  NodeFS.writeFileSync(file, JSON.stringify(adapter.connection), { mode: 0o600, flag: "wx" });
  process.stdout.write("Open this temporary session file in T3 Dashboard: " + file + "\n");
}
