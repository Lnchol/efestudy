---
name: starter-check
description: Use when asked to verify or troubleshoot an Efes project's setup, native skill discovery, or handoff.
---

# Starter check

1. Check the project's rules, `docs/memory/`, and the native skill folder of the active client. Confirm the client actually discovers the expected skill names when that check is available.
2. Review the latest Efes result for preserved files, conflicts, and the map status. Use the Efes checkout's `./tests/Test-Efes.ps1` to reproduce a suspected installer issue in fixtures.
3. Report what was verified, the first blocker, and one next action. Keep machine settings and existing project files intact.
