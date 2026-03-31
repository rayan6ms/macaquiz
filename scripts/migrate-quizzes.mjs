#!/usr/bin/env node
/**
 * Migrate legacy quizzes into v2 format and images into public/images/quizzes/<quizId>/<questionId>.<ext>
 *
 * Usage:
 *   node scripts/migrate-quizzes.mjs --dry-run
 *   node scripts/migrate-quizzes.mjs
 *   node scripts/migrate-quizzes.mjs --move
 */
import fs from "fs/promises";
import path from "path";
import crypto from "crypto";
import { DatabaseSync } from "node:sqlite";

const args = new Set(process.argv.slice(2));
const isDryRun = args.has("--dry-run");
const isMove = args.has("--move") && !isDryRun;

const repoRoot = process.cwd();
const legacyDataRoot = path.join(repoRoot, "src", "app", "lib", "data", "games");
const publicRoot = path.join(repoRoot, "public");
const canonicalImageRoot = path.join(publicRoot, "images", "quizzes");
const configuredDbPath = process.env.QUIZ_DB_PATH?.trim();
const quizDbPath = path.resolve(
  configuredDbPath
    ? path.isAbsolute(configuredDbPath)
      ? configuredDbPath
      : path.join(repoRoot, configuredDbPath)
    : path.join(repoRoot, "data", "quizzes.sqlite")
);

const optionLetters = ["A", "B", "C", "D", "E", "F", "G", "H"]; // allow extra
const commonImageExts = [".jpg", ".jpeg", ".png", ".webp", ".gif", ".svg"];

const summary = {
  totalScanned: 0,
  migrated: 0,
  skipped: 0,
  errors: 0,
  idCollisions: 0,
  imagesMoved: 0,
  imagesAlreadyInPlace: 0,
  imagesMissing: 0,
  invalidCorrect: 0,
};

const warnings = [];
const migratedIdOwners = new Map();
const idCollisionCounters = new Map();
let db = null;

function deriveGroup(quizId) {
  if (quizId.includes("-quiz-")) {
    return quizId.split("-quiz-")[0] || null;
  }
  return null;
}

function getDatabase() {
  if (db) return db;

  db = new DatabaseSync(quizDbPath);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = NORMAL;
    PRAGMA busy_timeout = 5000;
    CREATE TABLE IF NOT EXISTS quizzes (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      version INTEGER NOT NULL,
      payload TEXT NOT NULL,
      question_count INTEGER NOT NULL,
      has_images INTEGER NOT NULL,
      group_id TEXT,
      source_provider TEXT,
      source_url TEXT,
      origin TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
  `);
  return db;
}

function logWarning(entry) {
  warnings.push(entry);
  summary.errors += 1;
}

function isObject(value) {
  return value && typeof value === "object" && !Array.isArray(value);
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
    if (entry.isFile()) {
      files.push(fullPath);
    }
  }
  return files;
}

function isQuizFile(filePath) {
  const base = path.basename(filePath);
  return base === "quiz.json" || (base.startsWith("quiz-") && base.endsWith(".json"));
}

function deriveQuizId(filePath, data) {
  const base = path.basename(filePath, ".json");
  const relative = path.relative(legacyDataRoot, filePath);
  const [topicId] = relative.split(path.sep);
  const legacyId =
    typeof data?.id === "string" && data.id.trim()
      ? data.id.trim()
      : base || "quiz";
  if (!topicId || topicId === "." || topicId === base) {
    return legacyId;
  }
  if (legacyId.startsWith(`${topicId}-`)) {
    return legacyId;
  }
  return `${topicId}-${legacyId}`;
}

function normalizeOptions(optionsValue) {
  if (Array.isArray(optionsValue)) {
    return optionsValue.map((text, index) => ({
      id: optionLetters[index] ?? String(index + 1),
      text: String(text ?? "").trim(),
    }));
  }

  if (isObject(optionsValue)) {
    const keys = Object.keys(optionsValue);
    const allLetterKeys =
      keys.length > 0 && keys.every((k) => optionLetters.includes(k.toUpperCase()));

    if (allLetterKeys) {
      return optionLetters
        .filter((letter) => keys.some((k) => k.toUpperCase() === letter))
        .map((letter) => {
          const key = keys.find((k) => k.toUpperCase() === letter);
          return { id: letter, text: String(optionsValue[key] ?? "").trim() };
        });
    }

    return keys.map((key) => ({
      id: key.trim() || `opt-${keys.indexOf(key) + 1}`,
      text: String(optionsValue[key] ?? "").trim(),
    }));
  }

  return [];
}

async function fileExists(filePath) {
  try {
    const stat = await fs.stat(filePath);
    return stat.isFile();
  } catch {
    return false;
  }
}

async function resolveImageSource(imageValue, quizDir) {
  if (!imageValue || typeof imageValue !== "string") return null;
  if (/^https?:\/\//i.test(imageValue)) return null;

  const candidates = [];
  const trimmed = imageValue.replace(/^[.\/]+/, "");

  if (imageValue.startsWith("/")) {
    candidates.push(path.join(publicRoot, imageValue.replace(/^\/+/, "")));
  }
  if (imageValue.startsWith("public/") || imageValue.startsWith("public\\")) {
    candidates.push(path.join(repoRoot, imageValue));
  }
  if (imageValue.startsWith("images/") || imageValue.startsWith("images\\")) {
    candidates.push(path.join(publicRoot, imageValue));
  }

  if (path.isAbsolute(imageValue)) {
    candidates.push(imageValue);
  }

  candidates.push(path.resolve(quizDir, imageValue));
  if (trimmed && trimmed !== imageValue) {
    candidates.push(path.resolve(quizDir, trimmed));
  }

  const withExt = path.extname(imageValue);
  if (withExt) {
    for (const candidate of candidates) {
      if (await fileExists(candidate)) {
        return { path: candidate, ext: withExt };
      }
    }
  } else {
    for (const candidate of candidates) {
      for (const ext of commonImageExts) {
        const probe = `${candidate}${ext}`;
        if (await fileExists(probe)) {
          return { path: probe, ext };
        }
      }
      if (await fileExists(candidate)) {
        const ext = path.extname(candidate);
        if (ext) {
          return { path: candidate, ext };
        }
      }
    }
  }

  return null;
}

async function hashFile(filePath) {
  const hash = crypto.createHash("sha256");
  const data = await fs.readFile(filePath);
  hash.update(data);
  return hash.digest("hex");
}

async function sameFile(src, dest) {
  const [srcStat, destStat] = await Promise.all([fs.stat(src), fs.stat(dest)]);
  if (srcStat.size !== destStat.size) return false;
  const [srcHash, destHash] = await Promise.all([hashFile(src), hashFile(dest)]);
  return srcHash === destHash;
}

async function ensureDir(dir) {
  if (isDryRun) return;
  await fs.mkdir(dir, { recursive: true });
}

async function resolveExistingCanonicalImage(quizId, questionId) {
  for (const ext of commonImageExts) {
    const fileName = `${questionId}${ext}`;
    const filePath = path.join(canonicalImageRoot, quizId, fileName);
    if (await fileExists(filePath)) {
      return {
        path: filePath,
        ext,
        webPath: `/images/quizzes/${quizId}/${fileName}`,
      };
    }
  }
  return null;
}

function allocateCanonicalQuizId(requestedQuizId, filePath) {
  const existingOwner = migratedIdOwners.get(requestedQuizId);
  if (!existingOwner) {
    migratedIdOwners.set(requestedQuizId, filePath);
    return requestedQuizId;
  }

  if (existingOwner === filePath) {
    return requestedQuizId;
  }

  let suffix = idCollisionCounters.get(requestedQuizId) ?? 1;
  while (true) {
    const candidateQuizId = `${requestedQuizId}-dup-${suffix}`;
    const owner = migratedIdOwners.get(candidateQuizId);
    if (!owner) {
      idCollisionCounters.set(requestedQuizId, suffix + 1);
      migratedIdOwners.set(candidateQuizId, filePath);
      summary.idCollisions += 1;
      logWarning({
        file: filePath,
        quizId: requestedQuizId,
        questionId: null,
        image: null,
        reason: `Quiz id collision resolved as ${candidateQuizId}`,
      });
      return candidateQuizId;
    }
    if (owner === filePath) {
      return candidateQuizId;
    }
    suffix += 1;
  }
}

async function migrateQuizFile(filePath) {
  summary.totalScanned += 1;
  let raw;
  try {
    raw = await fs.readFile(filePath, "utf8");
  } catch (error) {
    summary.skipped += 1;
    logWarning({
      file: filePath,
      quizId: null,
      questionId: null,
      image: null,
      reason: `Failed to read file: ${error.message}`,
    });
    return;
  }

  let data;
  try {
    data = JSON.parse(raw);
  } catch (error) {
    summary.skipped += 1;
    logWarning({
      file: filePath,
      quizId: null,
      questionId: null,
      image: null,
      reason: `Invalid JSON: ${error.message}`,
    });
    return;
  }

  if (!isObject(data) || !Array.isArray(data.questions)) {
    summary.skipped += 1;
    logWarning({
      file: filePath,
      quizId: data?.id ?? null,
      questionId: null,
      image: null,
      reason: "Quiz JSON missing questions array",
    });
    return;
  }

  const requestedQuizId = deriveQuizId(filePath, data);
  const quizId = allocateCanonicalQuizId(requestedQuizId, filePath);
  const quizTitle =
    typeof data.title === "string" && data.title.trim() ? data.title.trim() : quizId;

  const quizDir = path.dirname(filePath);
  const normalizedQuestions = [];

  for (let i = 0; i < data.questions.length; i += 1) {
    const originalQuestion = isObject(data.questions[i]) ? data.questions[i] : {};
    const questionId =
      typeof originalQuestion.id === "string" && originalQuestion.id.trim()
        ? originalQuestion.id.trim()
        : `q${i + 1}`;
    const prompt =
      typeof originalQuestion.prompt === "string" && originalQuestion.prompt.trim()
        ? originalQuestion.prompt.trim()
        : typeof originalQuestion.title === "string" && originalQuestion.title.trim()
          ? originalQuestion.title.trim()
          : `Pergunta ${i + 1}`;

    const options = normalizeOptions(originalQuestion.options);

    const correctRaw =
      typeof originalQuestion.correctOptionId === "string"
        ? originalQuestion.correctOptionId
        : typeof originalQuestion.correct === "string"
          ? originalQuestion.correct
          : null;
    const correctNormalized = correctRaw ? correctRaw.trim() : null;
    const correctMatch =
      correctNormalized &&
      options.find((opt) => opt.id.toUpperCase() === correctNormalized.toUpperCase());
    const correctOptionId = correctMatch ? correctMatch.id : null;

    if (correctNormalized && !correctOptionId) {
      summary.invalidCorrect += 1;
      logWarning({
        file: filePath,
        quizId,
        questionId,
        image: originalQuestion.image ?? null,
        reason: "Invalid or missing correct option",
      });
    }

    let image =
      typeof originalQuestion.image === "string" && originalQuestion.image.trim()
        ? originalQuestion.image.trim()
        : null;
    if (image) {
      const resolved = await resolveImageSource(image, quizDir);
      if (!resolved) {
        const canonicalResolved = await resolveExistingCanonicalImage(quizId, questionId);
        if (canonicalResolved) {
          summary.imagesAlreadyInPlace += 1;
          image = canonicalResolved.webPath;
        } else {
          summary.imagesMissing += 1;
          logWarning({
            file: filePath,
            quizId,
            questionId,
            image,
            reason: "Image file not found",
          });
          image = null;
        }
      } else {
        const destDir = path.join(canonicalImageRoot, quizId);
        const destName = `${questionId}${resolved.ext}`;
        const destPath = path.join(destDir, destName);
        const destWebPath = `/images/quizzes/${quizId}/${destName}`;

        if (path.resolve(resolved.path) === path.resolve(destPath)) {
          summary.imagesAlreadyInPlace += 1;
          image = destWebPath;
        } else if (await fileExists(destPath)) {
          const isSame = await sameFile(resolved.path, destPath);
          if (isSame) {
            summary.imagesAlreadyInPlace += 1;
            image = destWebPath;
            if (isMove && !isDryRun) {
              await fs.unlink(resolved.path);
            }
          } else {
            logWarning({
              file: filePath,
              quizId,
              questionId,
              image,
              reason: "Destination image exists and differs; skipping overwrite",
            });
            image = null;
          }
        } else {
          await ensureDir(destDir);
          if (!isDryRun) {
            await fs.copyFile(resolved.path, destPath);
            if (isMove) {
              const matches = await sameFile(resolved.path, destPath);
              if (matches) {
                await fs.unlink(resolved.path);
              } else {
                logWarning({
                  file: filePath,
                  quizId,
                  questionId,
                  image,
                  reason: "Move requested but destination did not match source after copy",
                });
              }
            }
          }
          summary.imagesMoved += 1;
          image = destWebPath;
        }
      }
    }

    normalizedQuestions.push({
      id: questionId,
      prompt,
      options,
      correctOptionId,
      ...(image ? { image } : {}),
    });
  }

  const output = {
    id: quizId,
    title: quizTitle,
    version: 2,
    questions: normalizedQuestions,
  };

  if (!isDryRun) {
    const database = getDatabase();
    const timestamp = new Date().toISOString();
    database.prepare(
      `
        INSERT INTO quizzes (
          id, title, version, payload, question_count, has_images,
          group_id, source_provider, source_url, origin, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          title = excluded.title,
          version = excluded.version,
          payload = excluded.payload,
          question_count = excluded.question_count,
          has_images = excluded.has_images,
          group_id = excluded.group_id,
          source_provider = excluded.source_provider,
          source_url = excluded.source_url,
          origin = excluded.origin,
          updated_at = excluded.updated_at
      `
    ).run(
      output.id,
      output.title,
      output.version,
      JSON.stringify(output),
      output.questions.length,
      output.questions.some((question) => Boolean(question.image)) ? 1 : 0,
      deriveGroup(output.id),
      null,
      null,
      "legacy-json",
      timestamp,
      timestamp
    );
  }
  summary.migrated += 1;
}

async function run() {
  const files = await walk(legacyDataRoot);
  const quizFiles = files.filter(isQuizFile).sort();
  for (const filePath of quizFiles) {
    await migrateQuizFile(filePath);
  }

  console.log("");
  console.log("Quiz Migration Summary");
  console.log(`Total quiz files scanned: ${summary.totalScanned}`);
  console.log(`Migrated successfully: ${summary.migrated}`);
  console.log(`Skipped due to errors: ${summary.skipped}`);
  console.log(`Errors (warnings + skipped): ${summary.errors}`);
  console.log(`ID collisions resolved: ${summary.idCollisions}`);
  console.log(`Images moved: ${summary.imagesMoved}`);
  console.log(`Images already in place: ${summary.imagesAlreadyInPlace}`);
  console.log(`Images missing: ${summary.imagesMissing}`);
  console.log(`Questions with invalid/missing correct: ${summary.invalidCorrect}`);

  if (warnings.length > 0) {
    console.log("");
    console.log("Warnings");
    for (const warning of warnings) {
      console.log(
        `- file=${warning.file} quizId=${warning.quizId ?? "?"} questionId=${
          warning.questionId ?? "?"
        } image=${warning.image ?? "?"} reason=${warning.reason}`
      );
    }
  }

  if (db) {
    db.close();
  }
}

run().catch((error) => {
  console.error("Migration failed:", error);
  process.exitCode = 1;
});
