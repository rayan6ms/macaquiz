import { performance } from "perf_hooks";

const baseUrl = process.env.SOCKET_URL ?? "http://127.0.0.1:31001";
const iterations = Math.max(5, Number.parseInt(process.env.QUIZ_BENCH_ITERS ?? "30", 10));

function log(message) {
  console.log(`[bench-quiz-api] ${message}`);
}

function percentile(values, p) {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length));
  return sorted[idx];
}

function summarize(label, values) {
  if (values.length === 0) {
    log(`${label}: no samples`);
    return;
  }
  const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
  log(
    `${label}: n=${values.length} mean=${mean.toFixed(1)}ms p50=${percentile(values, 50).toFixed(
      1
    )}ms p95=${percentile(values, 95).toFixed(1)}ms max=${Math.max(...values).toFixed(1)}ms`
  );
}

async function timeFetch(url) {
  const start = performance.now();
  const res = await fetch(url);
  const elapsed = performance.now() - start;
  if (!res.ok) {
    throw new Error(`${url} failed with ${res.status}`);
  }
  const body = await res.json();
  return { elapsedMs: elapsed, body };
}

async function main() {
  try {
    const listUrl = `${baseUrl}/api/quizzes`;
    const coldList = await timeFetch(listUrl);
    const quizzes = coldList.body;
    if (!Array.isArray(quizzes) || quizzes.length === 0) {
      throw new Error("No quizzes returned by /api/quizzes");
    }

    const quizId = quizzes[0].id;
    const previewUrl = `${baseUrl}/api/quizzes/${encodeURIComponent(quizId)}`;
    const coldPreview = await timeFetch(previewUrl);

    const listWarm = [];
    const previewWarm = [];

    for (let i = 0; i < iterations; i += 1) {
      listWarm.push((await timeFetch(listUrl)).elapsedMs);
      previewWarm.push((await timeFetch(previewUrl)).elapsedMs);
    }

    log(`cold /api/quizzes: ${coldList.elapsedMs.toFixed(1)}ms`);
    summarize("warm /api/quizzes", listWarm);
    log(`cold /api/quizzes/:id (${quizId}): ${coldPreview.elapsedMs.toFixed(1)}ms`);
    summarize("warm /api/quizzes/:id", previewWarm);
    process.exit(0);
  } catch (err) {
    log(`FAIL ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  }
}

void main();
