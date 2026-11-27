import { readFile } from "node:fs/promises";
import { get as httpGet } from "node:http";
import { get as httpsGet } from "node:https";
import { resolve } from "node:path";
import { json } from "node:stream/consumers";
import { checkServerIdentity } from "node:tls";

const port = process.env.PORT ?? 4173;
const publicOrigin = process.env.POMO_ORIGIN ? new URL(process.env.POMO_ORIGIN) : null;
const tlsDirectory = process.env.POMO_TLS_DIR;
const options = {
  headers: { Host: publicOrigin?.host ?? `localhost:${port}` },
};
if (tlsDirectory) {
  if (!publicOrigin) throw new Error("POMO_ORIGIN is required when POMO_TLS_DIR is set.");
  const hostname = publicOrigin.hostname.replace(/^\[(.*)\]$/, "$1");
  options.ca = await readFile(resolve(tlsDirectory, "fullchain.pem"));
  options.allowPartialTrustChain = true;
  options.checkServerIdentity = (_, certificate) => checkServerIdentity(hostname, certificate);
}
options.signal = AbortSignal.timeout(2500);
const protocol = tlsDirectory ? "https" : "http";
const get = tlsDirectory ? httpsGet : httpGet;
const response = await new Promise((resolve, reject) => {
  get(`${protocol}://127.0.0.1:${port}/healthz`, options, resolve).on("error", reject);
});
if (response.statusCode !== 200 || (await json(response)).status !== "ok") {
  throw new Error(`Pomo Grid health check failed with HTTP ${response.statusCode}.`);
}
