import fs from "fs/promises";
import path from "path";

const reportPath = path.resolve(
  process.env.PERF_REPORT_PATH ?? process.env.LOAD_REPORT_PATH ?? "artifacts/perf/load-report.json"
);

const budgets = {
  joinAckP95Ms: intEnv("PERF_BUDGET_JOIN_ACK_P95_MS", 200),
  joinAckP99Ms: intEnv("PERF_BUDGET_JOIN_ACK_P99_MS", 300),
  answerAckP95Ms: intEnv("PERF_BUDGET_ANSWER_ACK_P95_MS", 150),
  answerAckP99Ms: intEnv("PERF_BUDGET_ANSWER_ACK_P99_MS", 250),
  phaseLagP95Ms: intEnv("PERF_BUDGET_PHASE_LAG_P95_MS", 500),
  phaseLagP99Ms: intEnv("PERF_BUDGET_PHASE_LAG_P99_MS", 650),
};

function intEnv(key, fallback) {
  const parsed = Number.parseInt(process.env[key] ?? `${fallback}`, 10);
  return Number.isNaN(parsed) ? fallback : Math.max(1, parsed);
}

function fail(message) {
  console.error(`[perf-gate] FAIL ${message}`);
  process.exit(1);
}

function log(message) {
  console.log(`[perf-gate] ${message}`);
}

function metric(report, pathParts) {
  let current = report;
  for (const key of pathParts) {
    current = current?.[key];
  }
  const value = Number(current);
  return Number.isFinite(value) ? value : null;
}

async function main() {
  let raw;
  try {
    raw = await fs.readFile(reportPath, "utf8");
  } catch {
    fail(`missing report at ${reportPath}`);
  }

  let report;
  try {
    report = JSON.parse(raw);
  } catch {
    fail(`invalid JSON report at ${reportPath}`);
  }

  const checks = [
    {
      label: "aggregate.joinAck.p95Ms",
      actual: metric(report, ["aggregate", "joinAck", "p95Ms"]),
      budget: budgets.joinAckP95Ms,
    },
    {
      label: "aggregate.joinAck.p99Ms",
      actual: metric(report, ["aggregate", "joinAck", "p99Ms"]),
      budget: budgets.joinAckP99Ms,
    },
    {
      label: "aggregate.answerAck.p95Ms",
      actual: metric(report, ["aggregate", "answerAck", "p95Ms"]),
      budget: budgets.answerAckP95Ms,
    },
    {
      label: "aggregate.answerAck.p99Ms",
      actual: metric(report, ["aggregate", "answerAck", "p99Ms"]),
      budget: budgets.answerAckP99Ms,
    },
    {
      label: "aggregate.phaseLag.p95Ms",
      actual: metric(report, ["aggregate", "phaseLag", "p95Ms"]),
      budget: budgets.phaseLagP95Ms,
    },
    {
      label: "aggregate.phaseLag.p99Ms",
      actual: metric(report, ["aggregate", "phaseLag", "p99Ms"]),
      budget: budgets.phaseLagP99Ms,
    },
  ];

  const missing = checks.filter((check) => check.actual === null);
  if (missing.length > 0) {
    fail(`missing metrics: ${missing.map((check) => check.label).join(", ")}`);
  }

  const violations = checks.filter((check) => check.actual > check.budget);

  for (const check of checks) {
    log(`${check.label}=${check.actual}ms budget<=${check.budget}ms`);
  }

  if (violations.length > 0) {
    fail(
      `budget exceeded: ${violations
        .map((violation) => `${violation.label}=${violation.actual}ms > ${violation.budget}ms`)
        .join("; ")}`
    );
  }

  const profileNames = Array.isArray(report.profiles)
    ? report.profiles.map((entry) => entry?.name).filter(Boolean)
    : [];
  if (profileNames.length > 0) {
    log(`profiles=${profileNames.join(",")}`);
  }

  log("PASS");
}

void main();
