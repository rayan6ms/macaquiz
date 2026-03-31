#!/usr/bin/env node
import fs from "fs/promises";
import path from "path";
import { DatabaseSync } from "node:sqlite";

const repoRoot = process.cwd();
const args = new Set(process.argv.slice(2));
const shouldDeleteJson = args.has("--delete-json");
const canonicalQuizRoot = path.join(repoRoot, "data", "quizzes");
const governanceRoot = path.join(repoRoot, "data", "quiz-governance");
const configuredDbPath = process.env.QUIZ_DB_PATH?.trim();
const quizDbPath = path.resolve(
  configuredDbPath
    ? path.isAbsolute(configuredDbPath)
      ? configuredDbPath
      : path.join(repoRoot, configuredDbPath)
    : path.join(repoRoot, "data", "quizzes.sqlite")
);

const summary = {
  quizzesImported: 0,
  governanceRecordsImported: 0,
  governanceVersionsImported: 0,
  skipped: 0,
  deletedJsonFiles: 0,
};

function deriveGroup(quizId) {
  if (quizId.includes("-quiz-")) {
    return quizId.split("-quiz-")[0] || null;
  }
  return null;
}

async function pathExists(targetPath) {
  try {
    await fs.access(targetPath);
    return true;
  } catch {
    return false;
  }
}

async function readJson(filePath) {
  const raw = await fs.readFile(filePath, "utf8");
  return JSON.parse(raw);
}

async function listFiles(dir, matcher) {
  let entries = [];
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch {
    return [];
  }

  const files = [];
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await listFiles(fullPath, matcher)));
      continue;
    }
    if (entry.isFile() && matcher(entry.name, fullPath)) {
      files.push(fullPath);
    }
  }
  return files;
}

function ensureSchema(db) {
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
    CREATE TABLE IF NOT EXISTS quiz_governance_records (
      quiz_id TEXT PRIMARY KEY,
      state TEXT NOT NULL,
      current_version_id TEXT,
      published_version_id TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      payload TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS quiz_governance_versions (
      quiz_id TEXT NOT NULL,
      version_id TEXT NOT NULL,
      created_at TEXT NOT NULL,
      payload TEXT NOT NULL,
      PRIMARY KEY (quiz_id, version_id)
    );
  `);
}

async function importCanonicalQuizzes(db) {
  const quizFiles = await listFiles(canonicalQuizRoot, (name) => name.endsWith(".json"));
  for (const filePath of quizFiles.sort()) {
    const quiz = await readJson(filePath);
    const timestamp = new Date((await fs.stat(filePath)).mtimeMs).toISOString();
    db.prepare(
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
      quiz.id,
      quiz.title,
      quiz.version,
      JSON.stringify(quiz),
      Array.isArray(quiz.questions) ? quiz.questions.length : 0,
      Array.isArray(quiz.questions) && quiz.questions.some((question) => Boolean(question.image)) ? 1 : 0,
      deriveGroup(quiz.id),
      quiz.source?.provider ?? null,
      quiz.source?.url ?? null,
      "migrated-json",
      timestamp,
      timestamp
    );
    summary.quizzesImported += 1;
  }
}

async function importGovernanceRecords(db) {
  const recordsRoot = path.join(governanceRoot, "records");
  const recordFiles = await listFiles(recordsRoot, (name) => name.endsWith(".json"));
  for (const filePath of recordFiles.sort()) {
    const record = await readJson(filePath);
    db.prepare(
      `
        INSERT INTO quiz_governance_records (
          quiz_id, state, current_version_id, published_version_id,
          created_at, updated_at, payload
        ) VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(quiz_id) DO UPDATE SET
          state = excluded.state,
          current_version_id = excluded.current_version_id,
          published_version_id = excluded.published_version_id,
          created_at = excluded.created_at,
          updated_at = excluded.updated_at,
          payload = excluded.payload
      `
    ).run(
      record.quizId,
      record.state,
      record.currentVersionId ?? null,
      record.publishedVersionId ?? null,
      record.createdAt,
      record.updatedAt,
      JSON.stringify(record)
    );
    summary.governanceRecordsImported += 1;
  }
}

async function importGovernanceVersions(db) {
  const versionsRoot = path.join(governanceRoot, "versions");
  const versionFiles = await listFiles(versionsRoot, (name) => name.endsWith(".json"));
  for (const filePath of versionFiles.sort()) {
    const snapshot = await readJson(filePath);
    db.prepare(
      `
        INSERT INTO quiz_governance_versions (quiz_id, version_id, created_at, payload)
        VALUES (?, ?, ?, ?)
        ON CONFLICT(quiz_id, version_id) DO UPDATE SET
          created_at = excluded.created_at,
          payload = excluded.payload
      `
    ).run(
      snapshot.quizId,
      snapshot.versionId,
      snapshot.createdAt,
      JSON.stringify(snapshot)
    );
    summary.governanceVersionsImported += 1;
  }
}

async function deleteImportedJson() {
  const targets = [canonicalQuizRoot, governanceRoot];
  for (const target of targets) {
    if (!(await pathExists(target))) continue;
    const files = await listFiles(target, (name) => name.endsWith(".json"));
    for (const filePath of files) {
      await fs.rm(filePath, { force: true });
      summary.deletedJsonFiles += 1;
    }
  }

  await fs.rm(path.join(governanceRoot, "versions"), { recursive: true, force: true });
  await fs.rm(path.join(governanceRoot, "records"), { recursive: true, force: true });
}

async function run() {
  await fs.mkdir(path.dirname(quizDbPath), { recursive: true });
  const db = new DatabaseSync(quizDbPath);

  try {
    ensureSchema(db);
    await importCanonicalQuizzes(db);
    await importGovernanceRecords(db);
    await importGovernanceVersions(db);
  } finally {
    db.close();
  }

  if (shouldDeleteJson) {
    await deleteImportedJson();
  }

  console.log("");
  console.log("Quiz Storage Migration Summary");
  console.log(`Database: ${quizDbPath}`);
  console.log(`Canonical quizzes imported: ${summary.quizzesImported}`);
  console.log(`Governance records imported: ${summary.governanceRecordsImported}`);
  console.log(`Governance versions imported: ${summary.governanceVersionsImported}`);
  console.log(`JSON files deleted: ${summary.deletedJsonFiles}`);
}

run().catch((error) => {
  console.error("Quiz storage migration failed:", error);
  process.exitCode = 1;
});
