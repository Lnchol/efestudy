# Browser QA guidance

Adapted by Efes from Anthropic's [webapp-testing skill](https://github.com/anthropics/skills/blob/e4bb5d960d87126ff3b3a8af1a104b7db67560ba/skills/webapp-testing/SKILL.md#L65-L95) under [Apache License 2.0](../LICENSE.txt). This adaptation uses the project's normal server and browser tooling and app-specific readiness checks. The upstream file is Git blob `4726215301db64a0cc4d41fc3219c61f37a30f4a`.

- Reuse the running app or start it with the project's documented command. Check a meaningful ready condition, such as a visible heading or an enabled control, before inspecting or interacting with the page.
- Inspect the rendered DOM or browser accessibility tree before choosing locators. Use roles and accessible names or the project's stable test IDs. Scope a locator to a region when labels recur.
- Walk the assigned flow and assert the resulting state. Capture screenshots for visual assertions and console or page errors when relevant. Record the steps and location of any supporting artifacts.
- Close a browser session or server process you started when finished. Keep the report specific about checks that were unavailable.
