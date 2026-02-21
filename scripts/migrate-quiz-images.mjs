#!/usr/bin/env node
/**
 * Migrate quiz images into public/images/quizzes/<quizId>/<questionId>.<ext>
 * and normalize quiz JSON to v2 schema.
 *
 * Usage:
 *   node scripts/migrate-quiz-images.mjs --from public/images/games --to public/images/quizzes
 *   node scripts/migrate-quiz-images.mjs --from public/images/games --to public/images/quizzes --delete-old
 */
import fs from "fs/promises";
import path from "path";
import crypto from "crypto";

const args = process.argv.slice(2);
const argMap = new Map();
for (let i = 0; i < args.length; i += 1) {
  const key = args[i];
  if (!key.startsWith("--")) continue;
  const value = args[i + 1];
  if (value && !value.startsWith("--")) {
    argMap.set(key, value);
    i += 1;
  } else {
    argMap.set(key, true);
  }
}

const repoRoot = process.cwd();
const fromRootRaw = argMap.get("--from");
const toRootRaw = argMap.get("--to");
const deleteOld = argMap.get("--delete-old") === true;
const dryRun = argMap.get("--dry-run") === true;

if (!fromRootRaw || !toRootRaw) {
  console.error("Usage: node scripts/migrate-quiz-images.mjs --from <oldRoot> --to <newRoot>");
  process.exit(1);
}

const fromRoot = path.resolve(repoRoot, String(fromRootRaw));
const toRoot = path.resolve(repoRoot, String(toRootRaw));
const publicRoot = path.join(repoRoot, "public");

const quizRoots = [path.join(repoRoot, "data", "quizzes"), path.join(repoRoot, "src", "app", "lib", "data", "games")];

const optionLetters = ["A", "B", "C", "D", "E", "F", "G", "H"]; // allow extra
const imageExts = [".jpg", ".jpeg", ".png", ".webp"];

const summary = {
  quizzesUpdated: 0,
  imagesMoved: 0,
  imagesMissing: 0,
  collisions: 0,
  imagesAlready: 0,
};

const warnings = [];

function logWarning(entry) {
  warnings.push(entry);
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
    if (entry.isFile() && fullPath.endsWith(".json")) {
      files.push(fullPath);
    }
  }
  return files;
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

    return keys.map((key, index) => ({
      id: key.trim() || `opt-${index + 1}`,
      text: String(optionsValue[key] ?? "").trim(),
    }));
  }

  return [];
}

function deriveQuizId(filePath, data) {
  const base = path.basename(filePath, ".json");
  const root = quizRoots.find((rootPath) => filePath.startsWith(rootPath));
  const relative = root ? path.relative(root, filePath) : base;
  const [topicId] = String(relative).split(path.sep);
  const legacyId =
    typeof data?.id === "string" && data.id.trim() ? data.id.trim() : base || "quiz";

  if (!topicId || topicId === "." || topicId === base) return legacyId;
  if (legacyId.startsWith(`${topicId}-`)) return legacyId;
  return `${topicId}-${legacyId}`;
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
  if (/^https?:\/\//i.test(imageValue)) return { external: true };

  const candidates = [];
  const trimmed = imageValue.replace(/^[.\/]+/, "");

  if (imageValue.startsWith("/")) {
    candidates.push(path.join(publicRoot, imageValue.replace(/^\/+/, "")));
  }
  if (imageValue.startsWith("public/")) {
    candidates.push(path.join(repoRoot, imageValue));
  }
  if (imageValue.startsWith("images/")) {
    candidates.push(path.join(publicRoot, imageValue));
  }

  if (path.isAbsolute(imageValue)) {
    candidates.push(imageValue);
  }

  candidates.push(path.resolve(quizDir, imageValue));
  if (trimmed && trimmed !== imageValue) {
    candidates.push(path.resolve(quizDir, trimmed));
  }

  if (fromRoot) {
    candidates.push(path.join(fromRoot, imageValue));
    if (trimmed) {
      candidates.push(path.join(fromRoot, trimmed));
    }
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
      for (const ext of imageExts) {
        const probe = `${candidate}${ext}`;
        if (await fileExists(probe)) {
          return { path: probe, ext };
        }
      }
      if (await fileExists(candidate)) {
        const ext = path.extname(candidate);
        if (ext) return { path: candidate, ext };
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
  if (dryRun) return;
  await fs.mkdir(dir, { recursive: true });
}

async function moveImage(resolved, quizId, questionId, originalImage, filePath) {
  if (!resolved || resolved.external) return { image: null, moved: false };

  const destDir = path.join(toRoot, quizId);
  const baseName = `${questionId}${resolved.ext}`;
  const destPath = path.join(destDir, baseName);
  const destWebPath = `/images/quizzes/${quizId}/${baseName}`;

  if (path.resolve(resolved.path) === path.resolve(destPath)) {
    summary.imagesAlready += 1;
    return { image: destWebPath, moved: false };
  }

  if (await fileExists(destPath)) {
    const isSame = await sameFile(resolved.path, destPath);
    if (isSame) {
      summary.imagesAlready += 1;
      if (deleteOld && !dryRun) {
        await fs.unlink(resolved.path);
      }
      return { image: destWebPath, moved: false };
    }

    const hash = (await hashFile(resolved.path)).slice(0, 8);
    const collisionName = `${questionId}-${hash}${resolved.ext}`;
    const collisionPath = path.join(destDir, collisionName);
    const collisionWebPath = `/images/quizzes/${quizId}/${collisionName}`;
    summary.collisions += 1;

    if (!(await fileExists(collisionPath))) {
      await ensureDir(destDir);
      if (!dryRun) {
        await fs.copyFile(resolved.path, collisionPath);
      }
      summary.imagesMoved += 1;
    }

    if (deleteOld && !dryRun) {
      const matches = await sameFile(resolved.path, collisionPath);
      if (matches) await fs.unlink(resolved.path);
    }

    logWarning({
      file: filePath,
      quizId,
      questionId,
      image: originalImage,
      reason: "Collision handled with hashed filename",
    });

    return { image: collisionWebPath, moved: true };
  }

  await ensureDir(destDir);
  if (!dryRun) {
    await fs.copyFile(resolved.path, destPath);
  }
  summary.imagesMoved += 1;

  if (deleteOld && !dryRun) {
    const matches = await sameFile(resolved.path, destPath);
    if (matches) {
      await fs.unlink(resolved.path);
    }
  }

  return { image: destWebPath, moved: true };
}

async function migrateQuizFile(filePath) {
  let raw;
  try {
    raw = await fs.readFile(filePath, "utf8");
  } catch (error) {
    logWarning({ file: filePath, reason: `Failed to read: ${error.message}` });
    return;
  }

  let data;
  try {
    data = JSON.parse(raw);
  } catch (error) {
    logWarning({ file: filePath, reason: `Invalid JSON: ${error.message}` });
    return;
  }

  if (!isObject(data) || !Array.isArray(data.questions)) {
    logWarning({ file: filePath, reason: "Missing questions array" });
    return;
  }

  const quizId = deriveQuizId(filePath, data);
  const quizTitle =
    typeof data.title === "string" && data.title.trim() ? data.title.trim() : quizId;
  const quizDir = path.dirname(filePath);

  const seenQuestionIds = new Set();
  const normalizedQuestions = [];

  for (let i = 0; i < data.questions.length; i += 1) {
    const originalQuestion = isObject(data.questions[i]) ? data.questions[i] : {};
    const baseId =
      typeof originalQuestion.id === "string" && originalQuestion.id.trim()
        ? originalQuestion.id.trim()
        : `q${i + 1}`;
    let questionId = baseId;
    let suffix = 1;
    while (seenQuestionIds.has(questionId)) {
      questionId = `${baseId}-${suffix}`;
      suffix += 1;
    }
    seenQuestionIds.add(questionId);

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

    let image =
      typeof originalQuestion.image === "string" && originalQuestion.image.trim()
        ? originalQuestion.image.trim()
        : null;

    if (image) {
      if (image.startsWith("/images/quizzes/")) {
        const absolute = path.join(publicRoot, image.replace(/^\/+/, ""));
        if (await fileExists(absolute)) {
          summary.imagesAlready += 1;
        } else {
          summary.imagesMissing += 1;
          logWarning({
            file: filePath,
            quizId,
            questionId,
            image,
            reason: "Image not found in canonical folder",
          });
          image = null;
        }
      } else {
        const resolved = await resolveImageSource(image, quizDir);
        if (!resolved || resolved.external) {
          summary.imagesMissing += 1;
          logWarning({
            file: filePath,
            quizId,
            questionId,
            image,
            reason: resolved?.external ? "External image not supported" : "Image file not found",
          });
          image = null;
        } else {
          const moveResult = await moveImage(resolved, quizId, questionId, image, filePath);
          image = moveResult.image;
        }
      }
    }

    normalizedQuestions.push({
      id: questionId,
      prompt,
      options,
      correctOptionId,
      image: image ?? null,
    });
  }

  const output = {
    id: quizId,
    title: quizTitle,
    version: 2,
    questions: normalizedQuestions,
  };

  const outputRaw = `${JSON.stringify(output, null, 2)}\n`;
  if (outputRaw !== raw) {
    if (!dryRun) {
      await fs.writeFile(filePath, outputRaw, "utf8");
    }
    summary.quizzesUpdated += 1;
  }
}

async function run() {
  const files = [];
  for (const root of quizRoots) {
    files.push(...(await walk(root)));
  }

  if (files.length === 0) {
    console.log("No quiz JSON files found to migrate.");
    return;
  }

  for (const filePath of files) {
    await migrateQuizFile(filePath);
  }

  console.log("");
  console.log("Quiz Image Migration Summary");
  console.log(`Quizzes updated: ${summary.quizzesUpdated}`);
  console.log(`Images moved: ${summary.imagesMoved}`);
  console.log(`Missing image references: ${summary.imagesMissing}`);
  console.log(`Collisions handled: ${summary.collisions}`);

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
}

run().catch((error) => {
  console.error("Migration failed:", error);
  process.exitCode = 1;
});
