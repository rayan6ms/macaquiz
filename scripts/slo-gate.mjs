const baseUrl = (process.env.SLO_BASE_URL ?? process.env.SOCKET_URL ?? "http://127.0.0.1:31001").replace(
  /\/$/,
  ""
);
const statusUrl = process.env.SLO_STATUS_URL ?? `${baseUrl}/api/debug/status`;
const adminToken = (process.env.OPS_ADMIN_TOKEN ?? "").trim();
const allowInsufficient = process.env.SLO_ALLOW_INSUFFICIENT !== "0";
const requireRedisConnected = process.env.SLO_REQUIRE_REDIS_CONNECTED === "1";

function fail(message) {
  console.error(`[slo-gate] FAIL ${message}`);
  process.exit(1);
}

function log(message) {
  console.log(`[slo-gate] ${message}`);
}

async function fetchStatus() {
  if (!adminToken) {
    fail("OPS_ADMIN_TOKEN is required.");
  }

  const response = await fetch(statusUrl, {
    headers: {
      Authorization: `Bearer ${adminToken}`,
    },
  });
  if (!response.ok) {
    fail(`status endpoint returned ${response.status}`);
  }
  return response.json();
}

async function main() {
  const status = await fetchStatus();
  const slo = status?.slo;
  if (!slo || !Array.isArray(slo.objectives)) {
    fail("status payload missing `slo.objectives`");
  }

  if (requireRedisConnected && status?.redis?.connected !== true) {
    fail("redis.connected is false");
  }

  const failed = [];
  const insufficient = [];

  for (const objective of slo.objectives) {
    const actual = objective.actual === null ? "n/a" : objective.actual;
    log(
      `${objective.id}: status=${objective.status} actual=${actual} target=${objective.comparator}${objective.target}`
    );
    if (objective.status === "fail") {
      failed.push(objective.id);
    }
    if (objective.status === "insufficient_data") {
      insufficient.push(objective.id);
    }
  }

  if (failed.length > 0) {
    fail(`failing objectives: ${failed.join(", ")}`);
  }
  if (!allowInsufficient && insufficient.length > 0) {
    fail(`insufficient-data objectives: ${insufficient.join(", ")}`);
  }

  log(`PASS health=${slo.health} build=${status?.build ?? "unknown"}`);
}

void main();
