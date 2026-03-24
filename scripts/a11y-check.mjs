#!/usr/bin/env node
import axe from "axe-core";
import { JSDOM } from "jsdom";

const baseUrl = process.env.A11Y_BASE_URL ?? "http://127.0.0.1:31001";
const routes = (process.env.A11Y_ROUTES
  ? process.env.A11Y_ROUTES.split(",").map((value) => value.trim())
  : ["/", "/join", "/create", "/account", "/profile", "/add", "/room/ABCD"]
).filter(Boolean);

if (routes.length === 0) {
  console.error("No routes configured for accessibility checks.");
  process.exit(1);
}

const summary = [];
let hasViolation = false;

for (const route of routes) {
  const target = new URL(route, baseUrl).toString();
  const response = await fetch(target, {
    headers: {
      "user-agent": "macaquiz-a11y-check/1.0",
      accept: "text/html",
    },
  });

  if (!response.ok) {
    console.error(`A11y check failed to fetch ${target} (${response.status})`);
    process.exit(1);
  }

  const html = await response.text();
  const dom = new JSDOM(html, {
    url: target,
    runScripts: "outside-only",
    pretendToBeVisual: true,
  });

  dom.window.eval(axe.source);

  const result = await dom.window.axe.run(dom.window.document, {
    runOnly: {
      type: "tag",
      values: ["wcag2a", "wcag2aa", "wcag22aa"],
    },
    rules: {
      "color-contrast": { enabled: false },
    },
  });

  const violations = result.violations.map((violation) => ({
    id: violation.id,
    impact: violation.impact ?? "unknown",
    description: violation.description,
    nodes: violation.nodes.length,
  }));

  summary.push({ route, violations });

  if (violations.length > 0) {
    hasViolation = true;
    console.error(`\nAccessibility violations on ${route}:`);
    for (const violation of violations) {
      console.error(
        `- [${violation.impact}] ${violation.id}: ${violation.description} (${violation.nodes} node(s))`
      );
    }
  } else {
    console.log(`A11y pass: ${route}`);
  }

  dom.window.close();
}

if (hasViolation) {
  console.error("\nAccessibility check failed.");
  process.exit(1);
}

console.log("\nAccessibility check passed for all configured routes.");
console.log(JSON.stringify(summary));
