import { expect, type Locator, type Page } from "@playwright/test";
import path from "path";

export const ADMIN_TOKEN = process.env.ADMIN_ADMIN_TOKEN ?? "phase07-admin-token";
export const QUIZ_FIXTURE_PATH = path.resolve(process.cwd(), "tests/e2e/fixtures/quiz-builder.json");
export const STABLE_PUBLISHED_QUIZ_TITLE = "Racha Cuca - ciencia — Jogo 1";

export function uniqueName(prefix: string) {
  return `${prefix} ${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

export function escapeRegExp(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function slugifyDraft(value: string) {
  return value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export function formatTopicTitleFromDraft(value: string) {
  return slugifyDraft(value)
    .split("-")
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

export async function clickIfVisible(locator: Locator) {
  if (await locator.count()) {
    const first = locator.first();
    if (await first.isVisible()) {
      await first.click();
    }
  }
}

export async function dismissTipsIfVisible(page: Page) {
  await clickIfVisible(page.getByRole("button", { name: "Hide tips" }));
}

export async function signInAsAdmin(page: Page) {
  await page.goto("/");
  const origin = new URL(page.url()).origin;
  const response = await page.request.post("/api/admin/session", {
    headers: {
      Origin: origin,
    },
    data: {
      token: ADMIN_TOKEN,
    },
  });
  expect(response.ok()).toBeTruthy();
  await page.goto("/studio");
  await expect(page.getByText("Add or update a quiz")).toBeVisible();
}

export async function createAndPublishQuiz(page: Page, topicName: string, quizName: string) {
  const persistedTopicTitle = formatTopicTitleFromDraft(topicName);

  await signInAsAdmin(page);

  await page.getByPlaceholder("e.g. General knowledge").fill(topicName);
  await page.getByRole("button", { name: "Next →" }).last().click();

  await page.getByPlaceholder("e.g. Quiz 6").fill(quizName);
  await page.getByPlaceholder("Text shown to players").fill(quizName);
  await page.locator("#quiz-json-file").setInputFiles(QUIZ_FIXTURE_PATH);
  await expect(page.getByText(/Questions:/)).toBeVisible();

  await page.getByRole("button", { name: "Next →" }).last().click();
  await page.getByRole("button", { name: "Save quiz" }).click();
  await expect(page.getByText("Quiz saved successfully.")).toBeVisible();

  await page
    .getByRole("button", { name: new RegExp(`^${escapeRegExp(persistedTopicTitle)}\\b`, "i") })
    .click();
  await page.getByRole("button", { name: "Next →" }).last().click();
  await page
    .getByRole("button", { name: new RegExp(`^${escapeRegExp(quizName)}\\b`) })
    .click();

  await expect(page.getByText(/Current state:\s*Draft/)).toBeVisible();
  await page.getByRole("button", { name: "Send for review" }).click();
  await expect(page.getByText(/Current state:\s*In review/)).toBeVisible();
  await page.getByRole("button", { name: "Publish" }).click();
  await expect(page.getByText(/Current state:\s*Published/)).toBeVisible();
}

export async function fillRoomCode(page: Page, code: string) {
  const normalized = code.toUpperCase();
  for (let index = 0; index < normalized.length; index += 1) {
    await page.getByLabel(`Room code character ${index + 1}`).fill(normalized[index] ?? "");
  }
}

export function roomCodeFromUrl(page: Page) {
  const match = page.url().match(/\/room\/([A-Z0-9]+)/i);
  if (!match) {
    throw new Error(`Unable to extract room code from ${page.url()}`);
  }
  return match[1].toUpperCase();
}

export async function createRoom(page: Page, nickname: string) {
  await page.goto("/create");
  await dismissTipsIfVisible(page);
  await page.getByPlaceholder("e.g. Alex").fill(nickname);
  await page.getByRole("button", { name: "Create room" }).click();
  await expect(page).toHaveURL(/\/room\/[A-Z0-9]+\?host=1/);
  await expect(page.getByRole("button", { name: "Choose quiz" })).toBeVisible();
  return roomCodeFromUrl(page);
}

export async function joinRoom(page: Page, code: string, nickname: string) {
  await page.goto("/join");
  await dismissTipsIfVisible(page);
  await fillRoomCode(page, code);
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByPlaceholder("e.g. Riley").fill(nickname);
  await page.getByRole("button", { name: "Join" }).click();
  await expect(page).toHaveURL(new RegExp(`/room/${code.toUpperCase()}$`));
}

export async function selectQuizByTitle(page: Page, title: string) {
  await page.getByRole("button", { name: "Choose quiz" }).click();
  const dialog = page.getByRole("dialog", { name: "Choose a quiz" });
  await expect(dialog).toBeVisible();
  await dialog.getByPlaceholder("Search by title").fill(title);
  await dialog.getByRole("button", { name: new RegExp(escapeRegExp(title)) }).first().click();
  await dialog.getByRole("button", { name: "Select" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole("heading", { name: title, exact: true })).toBeVisible();
}

export async function startGameAndSkipCountdown(page: Page) {
  await page.getByRole("button", { name: "Start game" }).click();
  await expect(page.getByText("Get ready")).toBeVisible();
  await page.getByRole("button", { name: "Next" }).click();
  await expect(page.getByRole("heading", { name: "Answers", exact: true })).toBeVisible();
}

export async function answerFirstOption(page: Page) {
  await page.getByRole("radio").first().click();
  await expect(page.getByText("Answer saved. You can change it until time runs out.")).toBeVisible();
}
