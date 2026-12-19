# Course notes UI verification

Working directory is `C:\Users\efeko\efestudy`. All browser fixtures use synthetic notes, courses and pairing codes hosted locally. The browser test uses installed Chrome through Playwright and serves the production JavaScript and CSS assets directly.

| Scenario | Invocation | Passing observable | Artifact |
| --- | --- | --- | --- |
| JavaScript syntax | `node --check templates/assets/annotations.js` | Exit code 0 | annotations-tests.log |
| Existing lesson annotations and Pencil ink | `node --test tests/annotations.test.cjs` | 13 passed, 0 failed | annotations-tests.log |
| HTTP Device | `node .omo/evidence/course-notes-ui/browser.cjs` | Create, update and delete on two lesson pages, cross-tab reload, literal markup and no API calls without opt-in | browser.log |
| HTTP Account | Same browser invocation | Pair, store remotely, keep note scopes separate, retain draft for revision conflict, clear old data when the session expires or signs out | browser.log |
| HTTP QR and tab privacy | Same browser invocation | Real 1700px PNG decoded via lazily loaded jsQR, file selection cleared, prior note and draft removed from another tab after logout | browser.log |
| HTTP denied localStorage | Same browser invocation | Storage denial appears visibly, editor controls stay unavailable | browser.log |
| File URL | Same browser invocation | Lesson links open canonical hub, persisted note survives round trip, Account controls hidden, panel fits 820×1180 and 390×844 | browser.log |

Browser invocation uses `EFESTUDY_QA_PLAYWRIGHT` for the installed Playwright module, `EFESTUDY_QA_QRCODE` for the fixture PNG generator, and `EFESTUDY_QA_JSQR` for the bundled jsQR decoder. A physical iPad and native Apple Scribble were outside this check.
