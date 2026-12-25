# Napredek – progress pane for Claude Code

A side pane for Claude Code that shows what your agents are doing (UI in Slovenian):

- **Semafor** – the last 10 agents: 🟢 done · 🟡 working · 🔴 stopped or failed
- **Progress bar** for the current task and each running agent, with elapsed time and an estimate of the time left (median of recently finished agents)
- **Session status** (optional, 0.4.0) – »Čaka tebe: N« and links to this session's status page and the index of all sessions. Off unless the environment variable `NAPREDEK_KAZALO` points to a JSON index written by your own generator (see below)
- A short toast when an agent finishes: »🟢 Končano« or »🔴 Ni uspelo«

Open it any time with `/napredek`.

## Install

At the prompt of a terminal session:

```
/plugin install napredek --marketplace donat1902/claude-napredek
```

Answer `y` to add the marketplace, then pick a scope (user scope = every session).

From a shell:

```
claude plugin install napredek --marketplace donat1902/claude-napredek
```

In the desktop app, where `/plugin` does not run: click **+** next to the prompt box, then **Plugins**, **Add marketplace** with `donat1902/claude-napredek`, then **Add plugin**.

## Optional: session status

Set `NAPREDEK_KAZALO` (for example in the `env` block of `~/.claude/settings.json`) to the path of a JSON file of this shape:

```json
{
  "cas": "2026-12-25T21:30:00",
  "cas_ms": 1798230600000,
  "kazalo": "C:/path/to/all-sessions.html",
  "po_cli": {
    "<session id>": { "seja": "dev", "ime": "Dev", "caka": 2, "zivo": 4, "agentov": 1, "html": "C:/path/to/dev.html" }
  }
}
```

`caka` is shown as »Čaka tebe«, `zivo` as »v živo danes«; `html` and `kazalo` become links. If `cas_ms` is older than 5 minutes the pane says the generator is not running.
