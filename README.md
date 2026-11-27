# Pomo Grid

A Pomodoro timer with Markdown notes and a focus calendar. Each account has its own session history, drafts, active timer, and preferences.

## Run locally

Use Node.js 24 and run this command from the project directory.

```sh
node server.mjs
```

Open [Pomo Grid](http://localhost:4173). Create a username and password to get started. Click **Log out** to end your browser session.

The server stores data in `.data/pomo.sqlite`. Set `POMO_DB` to use a different database path or `PORT` to change the local port. Back up the SQLite database using SQLite’s backup tools, or copy the database directory while the server is stopped. For access through an HTTPS reverse proxy, set `POMO_ORIGIN` to the public HTTPS origin and preserve the original Host header. The server listens on loopback.

If you used the previous browser-only version, open the same address in the same browser and use **Import browser data** after signing in to the account that should receive it. The import keeps existing account sessions and adds browser sessions that are missing. A new account also takes the browser preferences and timer state.

## Timer and notes

- Choose **Edit durations** to change focus, short break, and long break lengths. Editing an active timer keeps its elapsed time. Use **Sound** to toggle completion chimes.
- Start each focus session and break manually. **Focus complete** and **Break complete** appear when the corresponding countdown ends. The fourth focus round leads to a long break.
- Use **End focus** or **Skip break** during a countdown. Confirming an early focus finish records the elapsed focus time and notes and advances to the next break.
- After one minute of focus overtime, **Include overtime** saves the original time plus all overtime. Break overtime is displayed until you complete the break.
- Use **Set a focus task** to label a session. Markdown notes save as you type. Use **Preview** to see formatting.
- Click the **Daily goal** panel to change the target in minutes.

## Calendar

The focus page shows today’s calendar. **Timeline** has day, week, and month views, task filters, and recent sessions. Hourly views shade times outside 09:00–18:00 on weekdays and all day on weekends. Hover or focus a block to read its Markdown notes, or open it to edit. **Add session** records past work on a date you choose. Edit start and end times directly in 24-hour format, for example 09:30 or 0930. Existing session dates are fixed.

Focus totals use active time. Pauses and time outside the selected period are excluded.

Markdown previews use the bundled [markdown-it 15.0.3](https://github.com/markdown-it/markdown-it) parser under its MIT license.
