#!/usr/bin/env node
import fs from "fs/promises";
import path from "path";
import { DatabaseSync } from "node:sqlite";

const repoRoot = process.cwd();
const legacyRoot = path.resolve(
  process.env.LEGACY_QUIZ_ROOT ?? path.join(repoRoot, "src", "app", "lib", "data", "games")
);
const canonicalDbPath = path.resolve(
  process.env.CANONICAL_QUIZ_DB_PATH ??
    process.env.QUIZ_DB_PATH ??
    path.join(repoRoot, "data", "quizzes.sqlite")
);
const legacyImageRoot = path.resolve(
  process.env.LEGACY_IMAGE_ROOT ?? path.join(repoRoot, "public", "images", "games")
);
const canonicalImageRoot = path.resolve(
  process.env.CANONICAL_IMAGE_ROOT ?? path.join(repoRoot, "public", "images", "quizzes")
);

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

async function pathExists(filePath) {
  try {
    await fs.access(filePath);
    return true;
  } catch {
    return false;
  }
}

function imagePathFromWebRoot(imageValue, webPrefix, fsRoot) {
  if (!imageValue.startsWith(webPrefix)) return null;
  const relative = imageValue.slice(webPrefix.length).replace(/^\/+/, "");
  return path.join(fsRoot, relative);
}

function resolveLegacyImagePath(imageValue, quizFilePath) {
  if (!imageValue || typeof imageValue !== "string") return null;

  if (imageValue.startsWith("/images/games/")) {
    return imagePathFromWebRoot(imageValue, "/images/games/", legacyImageRoot);
  }
  if (imageValue.startsWith("/images/quizzes/")) {
    return imagePathFromWebRoot(imageValue, "/images/quizzes/", canonicalImageRoot);
  }
  if (imageValue.startsWith("images/games/")) {
    return path.join(legacyImageRoot, imageValue.slice("images/games/".length));
  }
  if (imageValue.startsWith("images/quizzes/")) {
    return path.join(canonicalImageRoot, imageValue.slice("images/quizzes/".length));
  }
  return path.resolve(path.dirname(quizFilePath), imageValue);
}

function resolveCanonicalImagePath(imageValue) {
  if (!imageValue || typeof imageValue !== "string") return null;
  if (!imageValue.startsWith("/images/quizzes/")) return null;
  return imagePathFromWebRoot(imageValue, "/images/quizzes/", canonicalImageRoot);
}

function openCanonicalDb() {
  const db = new DatabaseSync(canonicalDbPath);
  db.exec("PRAGMA busy_timeout = 5000;");
  return db;
}

function loadCanonicalQuizFromDb(db, quizId) {
  const row = db
    .prepare("SELECT payload FROM quizzes WHERE id = ?")
    .get(quizId);

  if (!row?.payload) {
    return null;
  }

  return JSON.parse(row.payload);
}

async function run() {
  const legacyFiles = (await walk(legacyRoot)).sort();
  const issues = [];
  const db = openCanonicalDb();

  try {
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

      let canonicalRaw;
      try {
        canonicalRaw = loadCanonicalQuizFromDb(db, expected.id);
      } catch (error) {
        issues.push({
          file: legacyFile,
          reason: `Canonical DB read failed for quiz id ${expected.id}: ${error.message}`,
        });
        continue;
      }

      if (!canonicalRaw) {
        issues.push({
          file: legacyFile,
          reason: `Missing canonical quiz in database: ${expected.id}`,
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

      const legacyQuestions = Array.isArray(legacyRaw?.questions) ? legacyRaw.questions : [];
      const canonicalQuestions = Array.isArray(canonicalRaw?.questions) ? canonicalRaw.questions : [];

      for (
        let index = 0;
        index < Math.max(legacyQuestions.length, canonicalQuestions.length);
        index += 1
      ) {
        const legacyQuestion = isObject(legacyQuestions[index]) ? legacyQuestions[index] : null;
        const canonicalQuestion = isObject(canonicalQuestions[index]) ? canonicalQuestions[index] : null;

        const legacyImage =
          legacyQuestion && typeof legacyQuestion.image === "string" && legacyQuestion.image.trim()
            ? legacyQuestion.image.trim()
            : null;
        const canonicalImage =
          canonicalQuestion &&
          typeof canonicalQuestion.image === "string" &&
          canonicalQuestion.image.trim()
            ? canonicalQuestion.image.trim()
            : null;

        if (!legacyImage && !canonicalImage) continue;

        const questionId = String(
          canonicalQuestion?.id ?? legacyQuestion?.id ?? `q${index + 1}`
        ).trim() || `q${index + 1}`;
        const legacyImagePath = legacyImage ? resolveLegacyImagePath(legacyImage, legacyFile) : null;
        const legacyImageExists = legacyImagePath ? await pathExists(legacyImagePath) : false;

        if (canonicalImage) {
          if (canonicalImage.startsWith("/images/games/")) {
            issues.push({
              file: expected.id,
              reason: `Canonical quiz ${expected.id} question ${questionId} still references legacy image path`,
            });
          } else if (!canonicalImage.startsWith(`/images/quizzes/${expected.id}/`)) {
            issues.push({
              file: expected.id,
              reason: `Canonical quiz ${expected.id} question ${questionId} image is outside canonical namespace`,
            });
          } else {
            const canonicalImagePath = resolveCanonicalImagePath(canonicalImage);
            if (!canonicalImagePath || !(await pathExists(canonicalImagePath))) {
              issues.push({
                file: expected.id,
                reason: `Canonical quiz ${expected.id} question ${questionId} image file is missing`,
              });
            }
          }
        }

        if (legacyImageExists && !canonicalImage) {
          issues.push({
            file: expected.id,
            reason: `Canonical quiz ${expected.id} question ${questionId} is missing an image present in legacy content`,
          });
        }
      }
    }
  } finally {
    db.close();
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
