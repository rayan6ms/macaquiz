import { spawn } from "child_process";

const baseUrl = (process.env.SOAK_BASE_URL ?? process.env.SOCKET_URL ?? "http://127.0.0.1:31001").replace(
  /\/$/,
  ""
);
const statusUrl = process.env.SOAK_STATUS_URL ?? `${baseUrl}/api/debug/status`;
const adminToken = (process.env.OPS_ADMIN_TOKEN ?? "").trim();
const durationMs = Math.max(
  30_000,
  Number.parseInt(process.env.SOAK_DURATION_MS ?? "600000", 10)
);
const delayMs = Math.max(0, Number.parseInt(process.env.SOAK_ITERATION_DELAY_MS ?? "2000", 10));
const failOnSloBreaches = process.env.SOAK_FAIL_ON_SLO_BREACH !== "0";

function log(message) {
  console.log(`[soak-rooms] ${message}`);
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function runLoadIteration() {
  return new Promise((resolve, reject) => {
    const child = spawn("npm run load:rooms", {
      stdio: "inherit",
      shell: true,
      env: {
        ...process.env,
        LOAD_PROFILE: process.env.SOAK_LOAD_PROFILE ?? "many-rooms",
        LOAD_MANY_ROOMS: process.env.SOAK_ROOMS ?? "3",
        LOAD_MANY_PLAYERS_PER_ROOM: process.env.SOAK_PLAYERS_PER_ROOM ?? "4",
        LOAD_QUESTION_SEC: process.env.SOAK_QUESTION_SEC ?? "4",
        LOAD_REVEAL_SEC: process.env.SOAK_REVEAL_SEC ?? "2",
      },
    });
    child.on("exit", (code) => {
      if (code === 0) {
        resolve(undefined);
        return;
      }
      reject(new Error(`load iteration exited with code ${code ?? "unknown"}`));
    });
  });
}

async function fetchStatus() {
  if (!adminToken) {
    return null;
  }
  const response = await fetch(statusUrl, {
    headers: {
      Authorization: `Bearer ${adminToken}`,
    },
  });
  if (!response.ok) {
    throw new Error(`status endpoint returned ${response.status}`);
  }
  return response.json();
}

function hasSloFailure(payload) {
  const objectives = Array.isArray(payload?.slo?.objectives) ? payload.slo.objectives : [];
  return objectives.some((entry) => entry.status === "fail");
}

async function main() {
  const startedAt = Date.now();
  const deadline = startedAt + durationMs;
  let iterations = 0;
  let statusSamples = 0;

  while (Date.now() < deadline) {
    iterations += 1;
    log(`iteration=${iterations} start`);
    await runLoadIteration();
    log(`iteration=${iterations} load pass`);

    const status = await fetchStatus();
    if (status) {
      statusSamples += 1;
      log(
        `iteration=${iterations} status health=${status?.slo?.health ?? "unknown"} redis=${status?.redis?.connected ? "up" : "down"} activeRooms=${status?.activeRooms ?? 0}`
      );
      if (failOnSloBreaches && hasSloFailure(status)) {
        throw new Error(`SLO breach observed during iteration ${iterations}`);
      }
    }

    if (Date.now() + delayMs < deadline) {
      await sleep(delayMs);
    }
  }

  log(
    `PASS durationMs=${Date.now() - startedAt} iterations=${iterations} statusSamples=${statusSamples}`
  );
}

void main().catch((error) => {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`[soak-rooms] FAIL ${message}`);
  process.exit(1);
});
