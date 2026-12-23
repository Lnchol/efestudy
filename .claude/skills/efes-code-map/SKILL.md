---
name: efes-code-map
description: Find project paths, symbols and references using the local Rust efesmap tool.
---

# efesmap

Run Update-CodeMap.ps1 -Daily from the checkout on the first prompt each local day. Use Update-CodeMap.ps1 after a move or important edit. A slow daily scan continues independently. Use source search while pending, busy or unavailable.

Run Query-CodeMap.ps1 -Query 'name' to find files, headings, definitions and references. Add -Impact for possible callers and indirect imports or -Text for indexed file text search. Results are lexical hints. Verify paths, enclosing scopes and line numbers before acting. Fall back immediately to direct search for missing or stale results. Never infer safe deletion from an empty query.

Build the trusted starter with scripts/Install-EfesMap.ps1 once per machine. The cache is private to the checkout under gitignored `.efesmap/` (falling back to `LocalApplicationData/.efesmap` when unignored in Git) and stays out of commits. Fall back to direct search if a restricted sandbox blocks the binary. Never execute a binary from an untrusted target project.
