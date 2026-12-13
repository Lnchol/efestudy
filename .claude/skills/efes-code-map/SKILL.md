---
name: efes-code-map
description: Use to set up, incrementally refresh, rebuild, or troubleshoot the local Graphify code map.
---

# Efes code map

Start with a file name or symbol from the task. Run the bundled command from the project root with PowerShell, using the directory that contains this skill.

```powershell
& '<skill directory>/Query-CodeMap.ps1' -Query '<file name or symbol>'
```

- Make one focused query before opening source when the map covers the current checkout. If the client denies the command, use targeted search for the rest of the session. Use graph hits to pick which files or lines to read. Confirm important paths and relationships in source. Keep the full graph and report out of the model context.
- If the map is absent, incomplete, a query misses, or the answer cannot narrow the work, use targeted source search. When freshness is unknown or sources were added, moved, deleted, or changed, refresh with the bundled incremental updater or use targeted search.
- For a new map use the Efes setup helper. To refresh incrementally (content-hash tracked, atomic swap, automatic fallback to clean rebuild on version/ignore changes or stale-node checks), run:

```powershell
& '<skill directory>/Update-CodeMap.ps1'
# Force a clean full rebuild when needed:
& '<skill directory>/Update-CodeMap.ps1' -Rebuild
```

- `Update-CodeMap.ps1` verifies Git ignore rules for `graphify-out/`, excludes secrets and generated/vendor directories, recovers from interrupted updates, skips unchanged files (`Mode = 'noop'` when nothing changed), and falls back to a clean rebuild if deleted/renamed symbols remain.
- Pass source-confirmed file and symbol references to workers. Reuse them for the same task unless the scope changes.

Keep progress and decisions in `docs/memory/`. If setup reports Graphify missing, offer to install it through Efes. [Graphify CLI reference](https://docs.graphify.com/open-source/configuration/cli)
