# Pomo Grid

A local Pomodoro timer with session notes and a focus calendar. No account or installation is required.

## Run

```sh
python3 -m http.server 4173 --bind 127.0.0.1
```

Open [Pomo Grid](http://localhost:4173). Use the same browser profile and URL to keep access to your preferences and history.

## Timer and notes

- Choose **Edit durations** on the focus screen to change focus, short break, and long break lengths. Editing an active timer keeps its elapsed time. Use the **Sound** button next to it to toggle completion chimes.
- When the focus countdown reaches zero, click **Focus complete** to save the original focus time. After one minute, **Include overtime** becomes available and saves the original time plus all overtime. Start each break and focus session manually. A completed break shows its elapsed overtime until you start focusing. After three completed short breaks, the next focus session is followed by a long break.
- Use **Set a focus task** to label a session. Press **Space** to start or pause and **R** to reset while focus is outside an interactive control.
- Write a note and use **Preview** to view its Markdown. Notes save as you type and attach to recorded focus sessions. Notes you write during a break belong to the next Pomodoro. Standard Markdown includes headings, lists, links, code, quotes, and tables. Image references open as links.
- If you end or reset a focus session early, you can save its elapsed time and notes or discard the session.
- Reloading restores the countdown or overtime counter. Overtime uses the time elapsed since the countdown ended.
- Click the **Daily goal** panel to change the target in minutes.

## Calendar

The focus page shows today’s calendar. Open **Timeline** for day, week, and month views, task filters, and recent sessions at the bottom. Hourly views shade times outside 09:00–18:00 on weekdays and all day on weekends. Each block shows the time range and a one-line note. Hover or focus a block to read its full Markdown notes, or click or tap it to edit. **Add session** records past work manually.

Focus totals use active time. Pauses and time outside the selected period are excluded. Sessions, drafts, and settings are stored in this browser. Clearing site data removes them.

Markdown previews use the bundled [markdown-it 15.0.3](https://github.com/markdown-it/markdown-it) parser under its MIT license.
