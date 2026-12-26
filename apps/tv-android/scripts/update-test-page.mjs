// Stands in for the page /tv in the update test: it keeps the device secret the same way (local
// storage, components/tv/tv-screen.tsx) and writes down who opened it, one line for each opening.
import fs from "node:fs";
import http from "node:http";

const PAGE = `<!doctype html><title>TV</title><script>
let s = localStorage.getItem("qd_tv_device");
if (!s) { s = Array.from(crypto.getRandomValues(new Uint8Array(32)), (b) => b.toString(16).padStart(2, "0")).join(""); localStorage.setItem("qd_tv_device", s); }
fetch("/seen", { method: "POST", body: s });
</script>`;
http.createServer((req, res) => {
  if (req.method === "POST") {
    let body = "";
    req.on("data", (d) => { body += d; });
    req.on("end", () => { fs.appendFileSync(process.argv[2], `${body}\n`); res.end(); });
  } else res.writeHead(200, { "Content-Type": "text/html" }).end(PAGE);
}).listen(8099);
