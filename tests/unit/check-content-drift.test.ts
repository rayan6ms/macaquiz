import { execFile } from "child_process";
import { randomUUID } from "crypto";
import fs from "fs/promises";
import { DatabaseSync } from "node:sqlite";
import os from "os";
import path from "path";
import { promisify } from "util";
import { afterEach, describe, expect, it } from "vitest";

const execFileAsync = promisify(execFile);
const createdDirs: string[] = [];

async function makeFixture() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "mq-drift-"));
  createdDirs.push(root);

  const legacyQuizRoot = path.join(root, "legacy-quizzes");
  const canonicalQuizDbPath = path.join(root, "canonical-quizzes.sqlite");
  const legacyImageRoot = path.join(root, "legacy-images");
  const canonicalImageRoot = path.join(root, "canonical-images");

  await Promise.all([
    fs.mkdir(legacyQuizRoot, { recursive: true }),
    fs.mkdir(legacyImageRoot, { recursive: true }),
    fs.mkdir(canonicalImageRoot, { recursive: true }),
  ]);

  const nonce = randomUUID().slice(0, 8);
  const topicId = `topic-${nonce}`;
  const localQuizId = `quiz-${nonce}`;
  const canonicalQuizId = `${topicId}-${localQuizId}`;

  const legacyTopicDir = path.join(legacyQuizRoot, topicId);
  const legacyImageDir = path.join(legacyImageRoot, topicId, localQuizId);
  const canonicalImageDir = path.join(canonicalImageRoot, canonicalQuizId);

  await Promise.all([
    fs.mkdir(legacyTopicDir, { recursive: true }),
    fs.mkdir(legacyImageDir, { recursive: true }),
    fs.mkdir(canonicalImageDir, { recursive: true }),
  ]);

  const legacyQuizPath = path.join(legacyTopicDir, `${localQuizId}.json`);

  await fs.writeFile(path.join(legacyImageDir, "q1.jpg"), "legacy-image", "utf8");
  await fs.writeFile(path.join(canonicalImageDir, "q1.jpg"), "canonical-image", "utf8");

  const legacyQuiz = {
    id: localQuizId,
    title: "Legacy quiz",
    questions: [
      {
        id: "q1",
        title: "Pergunta 1",
        options: { A: "A", B: "B" },
        correct: "A",
        image: `/images/games/${topicId}/${localQuizId}/q1.jpg`,
      },
    ],
  };

  const canonicalQuiz = {
    id: canonicalQuizId,
    title: "Legacy quiz",
    version: 2,
    questions: [
      {
        id: "q1",
        prompt: "Pergunta 1",
        options: [
          { id: "A", text: "A" },
          { id: "B", text: "B" },
        ],
        correctOptionId: "A",
        image: `/images/quizzes/${canonicalQuizId}/q1.jpg`,
      },
    ],
  };

  const db = new DatabaseSync(canonicalQuizDbPath);
  db.exec(`
    CREATE TABLE quizzes (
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
  db.prepare(
    `
      INSERT INTO quizzes (
        id, title, version, payload, question_count, has_images,
        group_id, source_provider, source_url, origin, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `
  ).run(
    canonicalQuiz.id,
    canonicalQuiz.title,
    canonicalQuiz.version,
    JSON.stringify(canonicalQuiz),
    canonicalQuiz.questions.length,
    1,
    topicId,
    null,
    null,
    "sqlite",
    "2026-01-01T00:00:00.000Z",
    "2026-01-01T00:00:00.000Z"
  );
  db.close();

  await fs.writeFile(legacyQuizPath, JSON.stringify(legacyQuiz, null, 2), "utf8");

  return {
    root,
    legacyQuizRoot,
    canonicalQuizDbPath,
    legacyImageRoot,
    canonicalImageRoot,
    canonicalQuizId,
  };
}

async function runDriftCheck(env: Record<string, string>) {
  const scriptPath = path.join(process.cwd(), "scripts", "check-content-drift.mjs");
  try {
    const result = await execFileAsync(process.execPath, [scriptPath], {
      env: {
        ...process.env,
        ...env,
      },
    });
    return {
      code: 0,
      stdout: result.stdout,
      stderr: result.stderr,
    };
  } catch (error) {
    const failed = error as {
      code?: number;
      stdout?: string;
      stderr?: string;
    };
    return {
      code: failed.code ?? 1,
      stdout: failed.stdout ?? "",
      stderr: failed.stderr ?? "",
    };
  }
}

afterEach(async () => {
  for (const dirPath of createdDirs.splice(0)) {
    await fs.rm(dirPath, { recursive: true, force: true });
  }
});

describe("check-content-drift", () => {
  it("passes when canonical content and canonical images match legacy content", async () => {
    const fixture = await makeFixture();

    const result = await runDriftCheck({
      LEGACY_QUIZ_ROOT: fixture.legacyQuizRoot,
      CANONICAL_QUIZ_DB_PATH: fixture.canonicalQuizDbPath,
      LEGACY_IMAGE_ROOT: fixture.legacyImageRoot,
      CANONICAL_IMAGE_ROOT: fixture.canonicalImageRoot,
    });

    expect(result.code).toBe(0);
    expect(result.stdout).toContain("[check-content-drift] ok");
  });

  it("fails when canonical quiz image file is missing", async () => {
    const fixture = await makeFixture();
    await fs.rm(path.join(fixture.canonicalImageRoot, fixture.canonicalQuizId, "q1.jpg"));

    const result = await runDriftCheck({
      LEGACY_QUIZ_ROOT: fixture.legacyQuizRoot,
      CANONICAL_QUIZ_DB_PATH: fixture.canonicalQuizDbPath,
      LEGACY_IMAGE_ROOT: fixture.legacyImageRoot,
      CANONICAL_IMAGE_ROOT: fixture.canonicalImageRoot,
    });

    expect(result.code).not.toBe(0);
    expect(result.stderr).toContain("image file is missing");
  });

  it("does not fail only because the legacy image file is already missing", async () => {
    const fixture = await makeFixture();
    await fs.rm(path.join(fixture.legacyImageRoot, fixture.canonicalQuizId.replace(/-quiz-/, "/quiz-"), "q1.jpg"), {
      force: true,
    });
    const db = new DatabaseSync(fixture.canonicalQuizDbPath);
    db.prepare("UPDATE quizzes SET payload = ? WHERE id = ?").run(
      JSON.stringify({
        id: fixture.canonicalQuizId,
        title: "Legacy quiz",
        version: 2,
        questions: [
          {
            id: "q1",
            prompt: "Pergunta 1",
            options: [
              { id: "A", text: "A" },
              { id: "B", text: "B" },
            ],
            correctOptionId: "A",
            image: null,
          },
        ],
      }),
      fixture.canonicalQuizId
    );
    db.close();

    const result = await runDriftCheck({
      LEGACY_QUIZ_ROOT: fixture.legacyQuizRoot,
      CANONICAL_QUIZ_DB_PATH: fixture.canonicalQuizDbPath,
      LEGACY_IMAGE_ROOT: fixture.legacyImageRoot,
      CANONICAL_IMAGE_ROOT: fixture.canonicalImageRoot,
    });

    expect(result.code).toBe(0);
  });
});
