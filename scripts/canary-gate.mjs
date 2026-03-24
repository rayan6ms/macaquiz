import fs from "fs/promises";
import path from "path";
import { spawn } from "child_process";

const baseUrl = (process.env.CANARY_BASE_URL ?? process.env.SOCKET_URL ?? "http://127.0.0.1:31001").replace(
  /\/$/,
  ""
);
const statusUrl = process.env.CANARY_STATUS_URL ?? `${baseUrl}/api/debug/status`;
const adminToken = (process.env.OPS_ADMIN_TOKEN ?? "").trim();
const durationMs = Math.max(
  1_000,
  Number.parseInt(process.env.CANARY_DURATION_MS ?? "120000", 10)
);
const pollIntervalMs = Math.max(
  1_000,
  Number.parseInt(process.env.CANARY_POLL_INTERVAL_MS ?? "15000", 10)
);
const runSmoke = process.env.CANARY_RUN_SMOKE === "1";
const requireRedisConnected = process.env.CANARY_REQUIRE_REDIS_CONNECTED !== "0";
const reportPath = (process.env.CANARY_REPORT_PATH ?? "").trim();

function log(message) {
  console.log(`[canary-gate] ${message}`);
}

function fail(message) {
  console.error(`[canary-gate] FAIL ${message}`);
  process.exit(1);
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function runCommand(command) {
  await new Promise((resolve, reject) => {
    const child = spawn(command, {
      stdio: "inherit",
      shell: true,
      env: process.env,
    });
    child.on("exit", (code) => {
      if (code === 0) {
        resolve(undefined);
        return;
      }
      reject(new Error(`${command} exited with code ${code ?? "unknown"}`));
    });
  });
}

async function fetchStatus(token) {
  const response = await fetch(statusUrl, {
    headers: {
      Authorization: `Bearer ${token}`,
    },
  });
  if (!response.ok) {
    throw new Error(`status endpoint returned ${response.status}`);
  }
  return response.json();
}

function eventErrorRate(status, eventName) {
  const row = status?.metrics?.socketEvents?.byEvent?.find?.((entry) => entry.event === eventName);
  return {
    attempts: Number(row?.attemptsWindow ?? 0),
    errorRate: Number(row?.errorRateWindow ?? 0),
  };
}

function evaluateSample(status) {
  const failures = [];
  if (requireRedisConnected && status?.redis?.connected !== true) {
    failures.push("redis_disconnected");
  }

  const objectives = Array.isArray(status?.slo?.objectives) ? status.slo.objectives : [];
  for (const objective of objectives) {
    if (objective?.status === "fail") {
      failures.push(`slo:${objective.id}`);
    }
  }

  const join = eventErrorRate(status, "room:join");
  const answer = eventErrorRate(status, "answer:submit");
  if (join.attempts >= 10 && join.errorRate > 0.05) {
    failures.push("event_error_rate:room:join");
  }
  if (answer.attempts >= 10 && answer.errorRate > 0.05) {
    failures.push("event_error_rate:answer:submit");
  }

  const reconnectAttempts = Number(status?.metrics?.reconnects?.attemptsWindow ?? 0);
  const reconnectRestore = Number(status?.metrics?.reconnects?.restoreRateWindow ?? 0);
  if (reconnectAttempts >= 10 && reconnectRestore < 0.9) {
    failures.push("reconnect_restore_rate");
  }

  return {
    failures,
    summary: {
      health: status?.slo?.health ?? "unknown",
      activeRooms: status?.activeRooms ?? 0,
      connectedPlayers: status?.connectedPlayers ?? 0,
      redisConnected: Boolean(status?.redis?.connected),
      joinErrorRate: join.errorRate,
      answerErrorRate: answer.errorRate,
      reconnectRestoreRate: reconnectRestore,
      reconnectAttempts,
    },
  };
}

async function maybeWriteReport(report) {
  if (!reportPath) return;
  const target = path.resolve(reportPath);
  await fs.mkdir(path.dirname(target), { recursive: true });
  await fs.writeFile(target, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  log(`wrote report ${target}`);
}

async function main() {
  if (!adminToken) {
    fail("OPS_ADMIN_TOKEN is required.");
  }

  await fetch(`${baseUrl}/api/socket`);

  const unauthorized = await fetch(statusUrl);
  if (unauthorized.status !== 404) {
    fail(`expected unauthorized status endpoint to return 404, got ${unauthorized.status}`);
  }

  if (runSmoke) {
    log("running smoke checks before canary decision window");
    await runCommand("npm run smoke:socket");
    await runCommand("npm run smoke:multiplayer");
  }

  const startedAt = Date.now();
  const samples = [];
  const sampleFailures = [];

  while (Date.now() - startedAt < durationMs) {
    const status = await fetchStatus(adminToken);
    const evaluation = evaluateSample(status);
    const at = new Date().toISOString();
    samples.push({
      at,
      ...evaluation.summary,
      failingSignals: evaluation.failures,
      build: status?.build ?? null,
    });
    if (evaluation.failures.length > 0) {
      sampleFailures.push({ at, failures: evaluation.failures });
    }
    log(
      `${at} health=${evaluation.summary.health} rooms=${evaluation.summary.activeRooms} redis=${evaluation.summary.redisConnected ? "up" : "down"}`
    );

    if (Date.now() - startedAt + pollIntervalMs < durationMs) {
      await sleep(pollIntervalMs);
    } else {
      break;
    }
  }

  const report = {
    generatedAt: new Date().toISOString(),
    baseUrl,
    statusUrl,
    durationMs,
    pollIntervalMs,
    requireRedisConnected,
    decision: sampleFailures.length === 0 ? "promote" : "rollback",
    samples,
    failures: sampleFailures,
  };
  await maybeWriteReport(report);

  if (sampleFailures.length > 0) {
    fail(
      `rollback recommended. failing signals observed in ${sampleFailures.length}/${samples.length} samples`
    );
  }

  log(`PASS promote (${samples.length} samples)`);
}

void main();
