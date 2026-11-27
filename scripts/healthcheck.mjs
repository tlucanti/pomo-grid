const port = process.env.PORT ?? 4173;
const host = process.env.POMO_ORIGIN ? new URL(process.env.POMO_ORIGIN).host : `localhost:${port}`;
const response = await fetch(`http://127.0.0.1:${port}/healthz`, {
  headers: { Host: host },
  signal: AbortSignal.timeout(2500),
});
if ((await response.json()).status !== "ok" || !response.ok) {
  throw new Error(`Pomo Grid health check failed with HTTP ${response.status}.`);
}
