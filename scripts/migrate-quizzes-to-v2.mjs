import fs from "fs/promises";
import path from "path";

const SRC_ROOT = path.join(process.cwd(), "src", "app", "lib", "data", "games");
const DST_QUIZ_ROOT = path.join(process.cwd(), "data", "quizzes");

const PUBLIC_ROOT = path.join(process.cwd(), "public");
const OLD_IMG_PREFIX = "/images/games/";
const NEW_IMG_PREFIX = "/images/quizzes/";

async function walkJsonFiles(dir) {
  const out = [];
  const entries = await fs.readdir(dir, { withFileTypes: true });
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...(await walkJsonFiles(p)));
    else if (e.isFile() && e.name.endsWith(".json")) out.push(p);
  }
  return out;
}

function normalizeOptions(optionsObj) {
  const entries = Object.entries(optionsObj ?? {});
  // Preserve A,B,C order
  return entries.map(([id, text]) => ({ id, text: String(text ?? "") }));
}

function toV2Id(group, oldId) {
  return `${group}-${oldId}`; // ciencia-quiz-1
}

function migrateImagePath(oldPath, v2QuizId) {
  if (!oldPath || typeof oldPath !== "string") return null;
  if (!oldPath.startsWith(OLD_IMG_PREFIX)) return null;

  // oldPath: /images/games/ciencia/quiz-1/q1.jpg
  const tail = oldPath.slice(OLD_IMG_PREFIX.length); // ciencia/quiz-1/q1.jpg
  const parts = tail.split("/");
  const filename = parts[parts.length - 1] || null;
  if (!filename) return null;

  return `${NEW_IMG_PREFIX}${v2QuizId}/${filename}`;
}

async function copyImage(oldWebPath, newWebPath) {
  const src = path.join(PUBLIC_ROOT, oldWebPath);
  const dst = path.join(PUBLIC_ROOT, newWebPath);

  await fs.mkdir(path.dirname(dst), { recursive: true });

  try {
    await fs.copyFile(src, dst);
  } catch {
    console.warn("[migrate] missing image:", src);
  }
}

async function main() {
  await fs.mkdir(DST_QUIZ_ROOT, { recursive: true });

  const files = await walkJsonFiles(SRC_ROOT);
  let ok = 0;

  for (const file of files) {
    // .../games/<group>/quiz-1.json
    const group = path.basename(path.dirname(file));

    let v1;
    try {
      v1 = JSON.parse(await fs.readFile(file, "utf8"));
    } catch {
      console.warn("[migrate] invalid json:", file);
      continue;
    }

    if (!v1?.id || !v1?.title || !Array.isArray(v1?.questions)) {
      console.warn("[migrate] unexpected shape:", file);
      continue;
    }

    const v2Id = toV2Id(group, v1.id);

    const questions = v1.questions.map((q, idx) => {
      const qid = (q?.id && String(q.id)) || `q${idx + 1}`;
      const prompt = String(q?.title ?? q?.prompt ?? "");
      const options = normalizeOptions(q?.options);
      const correctOptionId = q?.correct ? String(q.correct) : null;

      const image = migrateImagePath(q?.image ?? null, v2Id);

      return {
        id: qid,
        prompt,
        options,
        correctOptionId,
        image,
      };
    });

    // copy images
    for (const q of v1.questions) {
      const oldImg = q?.image;
      const newImg = migrateImagePath(oldImg, v2Id);
      if (oldImg && newImg) await copyImage(oldImg, newImg);
    }

    const v2 = {
      id: v2Id,
      title: String(v1.title),
      version: 2,
      source: v1.source,
      questions,
    };

    const outPath = path.join(DST_QUIZ_ROOT, `${v2Id}.json`);
    await fs.writeFile(outPath, JSON.stringify(v2, null, 2), "utf8");

    ok += 1;
  }

  console.log(`[migrate] wrote ${ok} quizzes into data/quizzes`);
  console.log(`[migrate] copied images into public/images/quizzes/<quizId>/...`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
