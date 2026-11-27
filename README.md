# Pomo Grid

A local Pomodoro timer with session notes and a focus calendar. No account or installation is required.

## Run

```sh
python3 -m http.server 4173 --bind 127.0.0.1
```

Open [Pomo Grid](http://localhost:4173). Use the same browser profile and URL to keep access to your preferences and history.

## Timer and notes

- Choose **Edit durations** on the focus screen to change focus, short break, and long break lengths. Editing an active timer keeps its elapsed time. Use the **Sound** button next to it to toggle completion chimes.
- The timer follows **Start focus → Focus complete → Start break → Break complete**. Completing a focus session saves its elapsed focus time and advances the round, even if you finish early. The fourth round leads to a long break.
- After one minute of focus overtime, **Include overtime** becomes available and saves the original time plus all overtime. Break overtime is displayed until you click **Break complete**.
- Use **Set a focus task** to label a session. The pause control can pause or resume either timer.
- Write a note and use **Preview** to view its Markdown. Notes save as you type and attach to recorded focus sessions. Notes you write during a break belong to the next Pomodoro. Standard Markdown includes headings, lists, links, code, quotes, and tables. Image references open as links.
- Reloading restores the countdown or overtime counter. Overtime uses the time elapsed since the countdown ended.
- Click the **Daily goal** panel to change the target in minutes.

## Calendar

The focus page shows today’s calendar. Open **Timeline** for day, week, and month views, task filters, and recent sessions at the bottom. Hourly views shade times outside 09:00–18:00 on weekdays and all day on weekends. Each block shows the time range and a one-line note. Hover or focus a block to read its full Markdown notes, or click or tap it to edit. **Add session** records past work on a date you choose. Edit a session’s start and end times directly in 24-hour format, for example 09:30 or 0930. Existing session dates are fixed.

Focus totals use active time. Pauses and time outside the selected period are excluded. Sessions, drafts, and settings are stored in this browser. Clearing site data removes them.

Markdown previews use the bundled [markdown-it 15.0.3](https://github.com/markdown-it/markdown-it) parser under its MIT license.
