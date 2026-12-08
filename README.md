# Pomo Grid

![screenshot](./img/screenshot.png)

A Pomodoro timer with Markdown notes and a focus calendar. Each account has its own session history, drafts, active timer, and preferences.

## Run locally

From a fresh clone, use Node.js 24 and start the server.

```sh
node --run start
```

Open [Pomo Grid](http://localhost:4173) and create an account. The Markdown renderer is included, and there are no packages to install. Run `node --run check` to check the JavaScript files.

## Deploy with Docker Compose

On a Linux host with Docker Engine and the Compose plugin, run the deployment script from the checkout.

```sh
./deploy.sh
```

The script builds the image, starts the app on `127.0.0.1:4173` by default using host networking, and waits for the health check. Set the deployment port with `POMO_PORT` in an optional `.env` file based on `.env.example`. If you use an HTTPS reverse proxy, point it at that port, preserve the original Host header, and set `POMO_ORIGIN` to the public HTTPS origin.

The container uses the checkout’s `.data/pomo.sqlite`, the same default database as a direct Node.js run. Stop the direct server before deploying to the same port. Start and rebuild with `./deploy.sh` after updating the checkout. Use `./deploy.sh --check` to validate the Compose configuration, `docker compose logs app` to inspect logs, and `docker compose stop` to stop the app. Back up the database with SQLite’s backup tools or copy the `.data` directory while the server is stopped.

When running directly with Node.js, use `PORT` for a different local port or `POMO_DB` for a different database path.

### Access the VPS by IP over HTTP

Set these values in the checkout’s `.env`, using the VPS’s public IP address.

```dotenv
POMO_PORT=4173
POMO_ORIGIN=http://203.0.113.10:4173
POMO_TLS_DIR=
```

Run `./deploy.sh`. Allow inbound TCP port `4173` in your VPS firewall and open the URL in `POMO_ORIGIN`. HTTP sends passwords and session cookies unencrypted. Restrict the firewall rule to your own IP if the app is just for you, and use a unique password.

### Serve HTTPS directly

Place your TLS certificate and chain in `.data/tls/fullchain.pem` and its private key in `.data/tls/privkey.pem`. The certificate needs to cover the public IP or hostname and be trusted by the devices you use. Keep both files readable by the account running the deployment and keep the key private.

Set these values in the VPS checkout’s `.env`, using your actual public IP.

```dotenv
POMO_PORT=4173
POMO_ORIGIN=https://203.0.113.10:4173
POMO_TLS_DIR=/data/tls
```

Run `./deploy.sh` and allow inbound TCP `4173` in your VPS firewall. Open the URL you set in `POMO_ORIGIN`. After replacing the certificate files, run `docker compose restart app` to load them.

## Timer and notes

- Choose **Edit durations** to change focus, short break, and long break lengths. Editing an active timer keeps its elapsed time. Use **Sound** to toggle completion chimes.
- Start each focus session and break manually. **Focus complete** and **Break complete** appear when the corresponding countdown ends. The fourth focus round leads to a long break.
- Use **End focus** or **Skip break** during a countdown. Confirming an early focus finish records the elapsed focus time and notes and advances to the next break.
- After one minute of focus overtime, **Include overtime** saves the original time plus all overtime. Break overtime is displayed until you complete the break.
- Use **Set a focus task** to label a session. Markdown notes save as you type. Use **Preview** to see formatting.
- Click the **Daily goal** panel to change the target in minutes.

## Calendar

The focus page shows today’s calendar. **Timeline** has day, week, and month views, task filters, and recent sessions. On phones, use the bottom navigation and tap a date in Week or Month to see the hourly calendar for that day. Hourly views shade times outside 09:00–18:00 on weekdays and all day on weekends. Hover or focus a block to read its Markdown notes, or open it to edit. **Add session** records past work on a date you choose. Edit start and end times directly in 24-hour format, for example 09:30 or 0930. Existing session dates are fixed.

Focus totals use active time. Pauses and time outside the selected period are excluded.

Markdown previews use the bundled [markdown-it 15.0.3](https://github.com/markdown-it/markdown-it) parser under its MIT license.

## Tasks

Open **Tasks** to capture work in Inbox or organize it into folders, lists, and sections. Open a task to add Markdown notes, tags, priority, or nested subtasks. Use Today, Tomorrow, Next 7 days, and Completed, or save a filter combining text, date, tag, status, priority, and list. The in-view search narrows the current collection.

Switch between **List**, **Board**, and **Calendar**. A list’s board uses its sections as columns. Move a task by dragging it between columns or by changing its section in the task editor. Calendar shows dated tasks and lets you schedule work for a selected day.

A task can have a start date and time, an end date and time, multiple reminders, and a daily, weekly, monthly, or yearly repeat interval. Completing a recurring task creates its next occurrence, including its subtasks. Reminders use the browser’s local time, with 09:00 for all-day tasks. Keep Pomo Grid open for in-app reminders or enable browser notifications under **Reminders**.

Choose **Use in focus timer** from a task to select it for your next focus session. Saved sessions are linked to that task and contribute to the focus totals shown in its details.

The Tasks workspace has no subscription or count quotas for accounts. Data is saved to the same SQLite database as focus sessions.
