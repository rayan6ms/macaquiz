import { spawn } from "child_process";

const baseUrl = (process.env.CHAOS_BASE_URL ?? process.env.SOCKET_URL ?? "http://127.0.0.1:31001").replace(
  /\/$/,
  ""
);
const statusUrl = process.env.CHAOS_STATUS_URL ?? `${baseUrl}/api/debug/status`;
const adminToken = (process.env.OPS_ADMIN_TOKEN ?? "").trim();
const redisFaultCommand = (process.env.CHAOS_REDIS_FAULT_CMD ?? "").trim();
const redisRecoverCommand = (process.env.CHAOS_REDIS_RECOVER_CMD ?? "").trim();
const failFast = process.env.CHAOS_FAIL_FAST !== "0";

function log(message) {
  console.log(`[chaos-suite] ${message}`);
}

function runCommand(command, env = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, {
      stdio: "inherit",
      shell: true,
      env: { ...process.env, ...env },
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

async function fetchStatusSummary() {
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
  const payload = await response.json();
  return {
    redisConnected: Boolean(payload?.redis?.connected),
    sloHealth: payload?.slo?.health ?? "unknown",
    reconnectRestoreRate: payload?.metrics?.reconnects?.restoreRateWindow ?? 0,
    backpressureDrops: payload?.metrics?.backpressure?.dropsWindow ?? 0,
  };
}

async function runScenario(name, run) {
  const startedAt = Date.now();
  log(`scenario=${name} start`);
  await run();
  const elapsedMs = Date.now() - startedAt;
  log(`scenario=${name} pass elapsed=${elapsedMs}ms`);
  return { name, pass: true, elapsedMs };
}

async function main() {
  const results = [];
  const failures = [];

  const scenarios = [
    {
      name: "disconnect-storm",
      run: () =>
        runCommand("npm run load:rooms", {
          LOAD_PROFILE: "reconnect-burst",
          LOAD_RECONNECT_ROOMS: process.env.CHAOS_RECONNECT_ROOMS ?? "2",
          LOAD_RECONNECT_PLAYERS_PER_ROOM: process.env.CHAOS_RECONNECT_PLAYERS_PER_ROOM ?? "5",
          LOAD_RECONNECT_BURST_SIZE: process.env.CHAOS_RECONNECT_BURST_SIZE ?? "3",
          LOAD_QUESTION_SEC: process.env.CHAOS_QUESTION_SEC ?? "4",
          LOAD_REVEAL_SEC: process.env.CHAOS_REVEAL_SEC ?? "2",
        }),
    },
    {
      name: "network-jitter",
      run: () =>
        runCommand("npm run load:rooms", {
          LOAD_PROFILE: "many-rooms",
          LOAD_MANY_ROOMS: process.env.CHAOS_JITTER_ROOMS ?? "3",
          LOAD_MANY_PLAYERS_PER_ROOM: process.env.CHAOS_JITTER_PLAYERS ?? "4",
          LOAD_STAGGER_MS: process.env.CHAOS_JITTER_STAGGER_MS ?? "300",
          LOAD_QUESTION_SEC: process.env.CHAOS_QUESTION_SEC ?? "4",
          LOAD_REVEAL_SEC: process.env.CHAOS_REVEAL_SEC ?? "2",
        }),
    },
    {
      name: "redis-degradation",
      run: async () => {
        if (redisFaultCommand) {
          log(`injecting redis fault: ${redisFaultCommand}`);
          await runCommand(redisFaultCommand);
        } else {
          log("redis fault command not provided, running simulation mode");
        }
        try {
          await runCommand("npm run smoke:socket");
          await runCommand("npm run load:rooms", {
            LOAD_PROFILE: "many-rooms",
            LOAD_MANY_ROOMS: process.env.CHAOS_REDIS_ROOMS ?? "2",
            LOAD_MANY_PLAYERS_PER_ROOM: process.env.CHAOS_REDIS_PLAYERS ?? "3",
            LOAD_QUESTION_SEC: process.env.CHAOS_QUESTION_SEC ?? "4",
            LOAD_REVEAL_SEC: process.env.CHAOS_REVEAL_SEC ?? "2",
          });
        } finally {
          if (redisRecoverCommand) {
            log(`recovering redis fault: ${redisRecoverCommand}`);
            await runCommand(redisRecoverCommand);
          }
        }
      },
    },
  ];

  for (const scenario of scenarios) {
    try {
      results.push(await runScenario(scenario.name, scenario.run));
      const summary = await fetchStatusSummary();
      if (summary) {
        log(
          `status after ${scenario.name}: slo=${summary.sloHealth} redis=${summary.redisConnected ? "up" : "down"} reconnectRestoreRate=${summary.reconnectRestoreRate} backpressureDrops=${summary.backpressureDrops}`
        );
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      failures.push({ name: scenario.name, error: message });
      results.push({ name: scenario.name, pass: false, error: message });
      log(`scenario=${scenario.name} fail error=${message}`);
      if (failFast) {
        break;
      }
    }
  }

  if (failures.length > 0) {
    console.error(
      `[chaos-suite] FAIL ${failures.length} scenario(s): ${failures
        .map((entry) => `${entry.name} (${entry.error})`)
        .join(", ")}`
    );
    process.exit(1);
  }

  log(`PASS scenarios=${results.length}`);
}

void main();
