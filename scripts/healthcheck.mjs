import { get } from "node:http";
import { json } from "node:stream/consumers";

const port = process.env.PORT ?? 4173;
const host = process.env.POMO_ORIGIN ? new URL(process.env.POMO_ORIGIN).host : `localhost:${port}`;
const response = await new Promise((resolve, reject) => {
  get(`http://127.0.0.1:${port}/healthz`, {
    headers: { Host: host },
    signal: AbortSignal.timeout(2500),
  }, resolve).on("error", reject);
});
if (response.statusCode !== 200 || (await json(response)).status !== "ok") {
  throw new Error(`Pomo Grid health check failed with HTTP ${response.statusCode}.`);
}
