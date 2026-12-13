# Anonymous demo performance baseline

Measured 13 December 2026 on generator revision `05817e6`, before optimization.
No private content, hosted pages or external scoring services were used.

## Reproduction

Build and validate `examples/fluids-101` in a fresh temporary directory.
Serve that directory on loopback HTTPS with HTTP/1.1, gzip level 6 for
HTML/CSS/JS/SVG, uncompressed WOFF2, no-store HTML and private max-age=3600
assets. This tests browser cache reuse under a controlled policy. Production
network, compression and cache behavior can differ.

Windows, Intel Core i7-11800H, Chrome 158.0.8127.108 headless, Node 24.11.1
and Playwright 1.62.1. Chrome DevTools Protocol throttling, no service workers.

| Profile | CSS pixels | DPR | CPU slowdown | Latency | Down / up |
|---|---|---:|---:|---:|---:|
| Mobile, touch enabled | 390 × 844 | 3 | 4× | 100 ms | 4 / 1 Mbps |
| Desktop | 1440 × 900 | 1 | 1× | 20 ms | 20 / 5 Mbps |

Run three rounds, mobile then desktop. Open each of `index.html`,
`L3_Study_Report.html`, `L3_Slides.html` and `L1_Exam_Questions.html`
in a fresh browser context. Navigate through about:blank and back to the same
URL in the same tab for warm. Confirm zero repeat asset transfer including
the index. Each median below uses three observations, 48 navigations in all.
Cold means empty browser cache, not a restarted OS or DNS.

Record buffered largest-contentful-paint and layout-shift entries until
650 ms after load and font readiness. Exclude recent input and use the largest
CLS session window (1 s gap, 5 s maximum). Sum Navigation and Resource Timing
transferSize at that cutoff, including Chrome's estimated header overhead.
This excludes later scrolling and interactions. On slides and Q&A click the
first reveal, assert expansion and record click timestamp to second animation
frame as a lab diagnostic. On every view open search, enter `pressure`,
verify results and record index request duration separately.

## Lab medians

Each cell lists cold / warm. Times are milliseconds. Load is loadEventEnd.
Index is fetch duration, excluding result rendering. Reveal is a frame proxy
and cannot establish INP.

| Profile | View | LCP | Load | CLS | Initial KiB | Index | Reveal |
|---|---|---:|---:|---:|---:|---:|---:|
| mobile | hub | 620 / 228 | 1160 / 226 | 0.0734 / 0 | 250.7 / 2.3 | 138.2 / 0 | — |
| mobile | report | 744 / 260 | 1464 / 371 | 0.0096 / 0 | 387.4 / 3.7 | 144 / 0 | — |
| mobile | slides | 524 / 192 | 1247 / 294 | 0.0009 / 0 | 382.9 / 1.9 | 143.3 / 0 | 61 / 21.9 |
| mobile | qa | 608 / 224 | 1317 / 348 | 0 / 0 | 386.5 / 4.9 | 155.5 / 0 | 70 / 32.9 |
| desktop | hub | 148 / 60 | 286 / 47 | 0.0005 / 0 | 250.7 / 2.3 | 48.3 / 0 | — |
| desktop | report | 188 / 92 | 349 / 70 | 0.0543 / 0 | 387.4 / 3.7 | 50.8 / 0 | — |
| desktop | slides | 136 / 72 | 292 / 58 | 0.0014 / 0 | 382.9 / 1.9 | 39.7 / 0 | 11.4 / 10.6 |
| desktop | qa | 164 / 100 | 319 / 78 | 0.0881 / 0 | 386.5 / 4.9 | 48.9 / 0 | 12.1 / 9.1 |

## Proposed regression budgets

Compare the same profiles, fixtures and cache states. Investigate any median
over budget and repeat three pairs before accepting a regression. These are
local review thresholds with headroom, not automated release checks.

- Initial transfer at most 265 KiB for the hub and 410 KiB for each study
  page. Warm at most 6 KiB with zero static asset transfer on this server.
- Cold fonts at most 230 KiB on the hub and 295 KiB elsewhere. Cold CSS at
  most 15 KiB per view. Cold initial JS at most 15 KiB on the hub and 95 KiB
  elsewhere. Search must remain deferred and at most 16 KiB on first use.
- Lab median LCP at most 1,000 / 400 ms on mobile and 300 / 180 ms on desktop
  (cold / warm). Investigate lab CLS above 0.095 or a reveal proxy over
  120 ms mobile or 40 ms desktop.
- Field p75 by device class is **unavailable** for LCP (target ≤2.5 s),
  INP (≤200 ms) and CLS (≤0.1). No field pass or failure can be inferred
  from these runs. Use only approved aggregated field data if available later.

## Largest requests and next experiments

Cold transfer in KiB includes browser overhead. The largest CSS file was
`theme.css` (4.5), followed by `deck.css` (3.8) and `katex.min.css` (3.7).
The deferred `search-index.js` added 14.3 KiB on first use and zero on
repeat. Its decoded size was 54.0 KiB. No index request occurred before search.

Ranked by measured payload available to investigate, without assuming savings:

1. **Newsreader.** `newsreader-latin-standard-normal.woff2` cost 129.2 KiB
   per cold view. Test a smaller local subset or optical-size range and
   metric-matched fallback. Check English and Turkish glyphs. Capture shift
   attribution on desktop Q&A (0.0881 cold) and mobile hub (0.0734 cold)
   before attributing movement to fonts.
2. **Supporting typography.** Four IBM Plex Sans weights cost 92.8 KiB on
   the hub. Study pages used three weights plus 39.8 KiB for
   `jetbrains-mono-latin-wght-normal.woff2`. Test fewer weights and a system
   monospace fallback. Preserve diagram labels and equation alignment.
3. **Math loading.** `katex.min.js` was the largest script at 74.6 KiB
   transferred and 269.0 KiB decoded. Two KaTeX fonts added 42.3 KiB.
   The hub already skips this cost. Test earlier discovery of the needed
   local fonts on math pages against the same throttled baseline. Keep
   visible math available offline and check for bandwidth contention.

No optimization was applied. A resource's size alone does not establish
its effect on LCP. The warm savings apply only under the test cache policy.

## Physical iPad Safari checklist

1. Record model, iPadOS/Safari, orientation, connection and power mode. Use
   an approved HTTPS copy of the exact anonymous build and record cache headers.
2. Clear only test-origin website data before each cold view. Repeat in
   the same tab without a forced reload for warm. Run three pairs per view.
3. Inspect the network timeline with Safari Web Inspector if available.
   Record transfer, loading and layout movement. Mark unsupported metrics
   unavailable. Check formula fonts, figures, touch reveal, navigation,
   keyboard dismissal and search results in both orientations.
4. Keep separate results for device, emulation and offline use. For PC-off
   acceptance repeat on another network with Windows and Tailscale off.
