// Only the dedicated NetBird gateway holds the client key. Pin its certificate
// in addition to TLS verification and construct fresh upstream headers.
import { createServer } from "node:https";
import { request } from "node:http";
import { readFileSync } from "node:fs";
import { X509Certificate } from "node:crypto";
import { join } from "node:path";
const {
  GENNY_OWNER: owner,
  GENNY_SOCKET: socketPath,
  GENNY_TLS: tls,
  GENNY_BIND: host,
  GENNY_ORIGIN: origin,
} = process.env;
if (!host || !socketPath || !owner || !origin)
  throw new Error("Missing gateway config");
const read = (name) => readFileSync(join(tls, name));
const ca = read("client.crt");
const pin = new X509Certificate(ca).raw;
const server = createServer(
  {
    cert: read("server.crt"),
    key: read("server.key"),
    ca,
    requestCert: true,
    rejectUnauthorized: true,
    minVersion: "TLSv1.2",
  },
  (req, res) => {
    const peer = req.socket.getPeerCertificate();
    if (
      !peer.raw?.equals(pin) ||
      req.headers.host !== new URL(origin).host ||
      !req.url.startsWith("/") ||
      req.url.startsWith("//")
    ) {
      res.writeHead(403).end();
      return;
    }
    const headers = { "x-genny-owner": owner };
    for (const field of [
      "origin",
      "sec-fetch-site",
      "content-type",
      "content-length",
      "idempotency-key",
      "accept",
    ])
      if (req.headers[field] !== undefined) headers[field] = req.headers[field];
    const upstream = request(
      { socketPath, method: req.method, path: req.url, headers, agent: false },
      (response) => {
        res.writeHead(response.statusCode, response.headers);
        res.flushHeaders();
        response.on("error", () => res.destroy());
        response.pipe(res);
      },
    );
    upstream.on("error", () => {
      if (!res.headersSent) res.writeHead(503, { "cache-control": "no-store" });
      res.end();
    });
    res.on("close", () => upstream.destroy());
    req.on("error", () => upstream.destroy());
    req.pipe(upstream);
  },
);
server.listen(19443, host);
