#!/usr/bin/env node
import { copyFile, mkdir, rm } from "fs/promises";
import path from "path";

const repoRoot = process.cwd();
const sourceDb = path.join(repoRoot, "data", "quizzes.sqlite");
const targetDb = process.env.QUIZ_DB_PATH
  ? path.resolve(process.env.QUIZ_DB_PATH)
  : path.join(repoRoot, "artifacts", "e2e", "quizzes.sqlite");

async function copyIfPresent(from, to) {
  try {
    await copyFile(from, to);
  } catch (error) {
    if (error && typeof error === "object" && "code" in error && error.code === "ENOENT") {
      return;
    }
    throw error;
  }
}

await mkdir(path.dirname(targetDb), { recursive: true });

for (const suffix of ["", "-shm", "-wal"]) {
  await rm(`${targetDb}${suffix}`, { force: true });
}

await copyIfPresent(sourceDb, targetDb);
await copyIfPresent(`${sourceDb}-shm`, `${targetDb}-shm`);
await copyIfPresent(`${sourceDb}-wal`, `${targetDb}-wal`);

console.log(`Prepared E2E quiz database at ${targetDb}`);
