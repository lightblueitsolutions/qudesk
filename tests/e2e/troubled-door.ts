import http from "node:http";
import type { AddressInfo } from "node:net";
import { E2E } from "./env";

/**
 * A door in front of the app that can go wrong the way a site or a line does: `fail` answers
 * 500 for the desk's page, `hang` never answers for it. The page's own service worker asks
 * through it too, which a request stopped by the test browser would not show.
 */
export async function troubledDoor() {
  const app = new URL(E2E.appUrl);
  const state = { mode: "ok" as "ok" | "fail" | "hang", desk: 0 };
  const server = http.createServer((req, res) => {
    if (req.url!.startsWith("/w/")) {
      state.desk++;
      if (state.mode === "hang") return;
      if (state.mode === "fail") { res.writeHead(500, { "content-type": "text/html" }).end("<p>Trouble</p>"); return; }
    }
    const up = http.request({ host: app.hostname, port: app.port, path: req.url, method: req.method, headers: req.headers }, (r) => { res.writeHead(r.statusCode!, r.headers); r.pipe(res); });
    up.on("error", () => res.destroy());
    req.pipe(up);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { url: `http://localhost:${(server.address() as AddressInfo).port}`, state, close: () => { server.closeAllConnections(); server.close(); } };
}
