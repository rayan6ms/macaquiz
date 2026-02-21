#!/usr/bin/env node
import fs from "fs/promises";
import path from "path";

const repoRoot = process.cwd();
const legacyRoot = path.join(repoRoot, "src", "app", "lib", "data", "games");
const canonicalRoot = path.join(repoRoot, "data", "quizzes");

const OPTION_LETTERS = ["A", "B", "C", "D", "E", "F", "G", "H"];

function isObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

async function walk(dir) {
  let entries;
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch {
    return [];
  }

  const files = [];
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await walk(fullPath)));
      continue;
    }
    if (entry.isFile() && entry.name.endsWith(".json")) {
      files.push(fullPath);
    }
  }

  return files;
}

function normalizeOptions(optionsValue) {
  if (Array.isArray(optionsValue)) {
    return optionsValue.map((value, index) => {
      if (isObject(value)) {
        return {
          id: String(value.id ?? OPTION_LETTERS[index] ?? `opt-${index + 1}`).trim(),
          text: String(value.text ?? "").trim(),
        };
      }
      return {
        id: OPTION_LETTERS[index] ?? `opt-${index + 1}`,
        text: String(value ?? "").trim(),
      };
    });
  }

  if (isObject(optionsValue)) {
    return Object.entries(optionsValue).map(([id, text], index) => ({
      id: id.trim() || OPTION_LETTERS[index] || `opt-${index + 1}`,
      text: String(text ?? "").trim(),
    }));
  }

  return [];
}

function normalizeCorrectOptionId(correctValue, options) {
  if (typeof correctValue !== "string") return null;
  const normalized = correctValue.trim();
  if (!normalized) return null;

  const exact = options.find((option) => option.id === normalized);
  if (exact) return exact.id;

  const insensitive = options.find(
    (option) => option.id.toUpperCase() === normalized.toUpperCase()
  );
  if (insensitive) return insensitive.id;

  return normalized;
}

function canonicalIdFromLegacyFile(filePath, data) {
  const relative = path.relative(legacyRoot, filePath).split(path.sep);
  const topicId = relative[0] ?? "";
  const fallbackId = path.basename(filePath, ".json");
  const rawId = typeof data?.id === "string" && data.id.trim() ? data.id.trim() : fallbackId;

  if (!topicId || rawId.startsWith(`${topicId}-`)) {
    return rawId;
  }

  return `${topicId}-${rawId}`;
}

function normalizeQuestion(rawQuestion, index) {
  const source = isObject(rawQuestion) ? rawQuestion : {};
  const id = String(source.id ?? `q${index + 1}`).trim() || `q${index + 1}`;
  const prompt = String(source.prompt ?? source.title ?? "").trim();
  const options = normalizeOptions(source.options);
  const correctOptionId = normalizeCorrectOptionId(
    source.correctOptionId ?? source.correct,
    options
  );

  return {
    id,
    prompt,
    options,
    correctOptionId,
  };
}

function normalizeLegacyQuiz(filePath, data) {
  const canonicalQuizId = canonicalIdFromLegacyFile(filePath, data);

  return {
    id: canonicalQuizId,
    title:
      typeof data?.title === "string" && data.title.trim() ? data.title.trim() : canonicalQuizId,
    version: 2,
    questions: Array.isArray(data?.questions)
      ? data.questions.map((question, index) => normalizeQuestion(question, index))
      : [],
  };
}

function normalizeCanonicalQuiz(data) {
  const canonicalQuizId = String(data?.id ?? "").trim();
  return {
    id: canonicalQuizId,
    title:
      typeof data?.title === "string" && data.title.trim() ? data.title.trim() : canonicalQuizId,
    version: 2,
    questions: Array.isArray(data?.questions)
      ? data.questions.map((question, index) => normalizeQuestion(question, index))
      : [],
  };
}

async function loadJson(filePath) {
  const raw = await fs.readFile(filePath, "utf8");
  return JSON.parse(raw);
}

async function run() {
  const legacyFiles = (await walk(legacyRoot)).sort();
  const issues = [];

  for (const legacyFile of legacyFiles) {
    let legacyRaw;
    try {
      legacyRaw = await loadJson(legacyFile);
    } catch (error) {
      issues.push({
        file: legacyFile,
        reason: `Legacy JSON parse/read failed: ${error.message}`,
      });
      continue;
    }

    const expected = normalizeLegacyQuiz(legacyFile, legacyRaw);
    const canonicalPath = path.join(canonicalRoot, `${expected.id}.json`);

    let canonicalRaw;
    try {
      canonicalRaw = await loadJson(canonicalPath);
    } catch (error) {
      issues.push({
        file: legacyFile,
        reason: `Missing or invalid canonical file: ${canonicalPath} (${error.message})`,
      });
      continue;
    }

    const actual = normalizeCanonicalQuiz(canonicalRaw);
    const expectedSerialized = JSON.stringify(expected);
    const actualSerialized = JSON.stringify(actual);

    if (expectedSerialized !== actualSerialized) {
      issues.push({
        file: legacyFile,
        reason: `Canonical mismatch for quiz id ${expected.id}`,
      });
    }
  }

  if (issues.length > 0) {
    console.error("[check-content-drift] failed");
    for (const issue of issues) {
      console.error(`- file=${issue.file} reason=${issue.reason}`);
    }
    process.exitCode = 1;
    return;
  }

  console.log(
    `[check-content-drift] ok (${legacyFiles.length} legacy quizzes matched canonical content)`
  );
}

run().catch((error) => {
  console.error("[check-content-drift] unexpected failure", error);
  process.exitCode = 1;
});
