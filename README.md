# Napredek – progress pane for Claude Code

A side pane for Claude Code that shows what your agents are doing (UI in Slovenian):

- **Semafor** – the last 10 agents: 🟢 done · 🟡 working · 🔴 stopped or failed
- **Progress bar** for the current task and each running agent, with elapsed time and an estimate of the time left (median of recently finished agents)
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
