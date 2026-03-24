import { expect, test } from "@playwright/test";
import {
  STABLE_PUBLISHED_QUIZ_TITLE,
  answerFirstOption,
  createAndPublishQuiz,
  createRoom,
  joinRoom,
  selectQuizByTitle,
  startGameAndSkipCountdown,
  uniqueName,
} from "./helpers";

test.describe("browser release gates", () => {
  test("admin can publish a quiz and gameplay can run through the finished phase", async ({
    browser,
    page,
  }) => {
    const topicName = uniqueName("Browser topic");
    const quizName = uniqueName("Phase 07 browser quiz");

    await createAndPublishQuiz(page, topicName, quizName);

    const playerContext = await browser.newContext();
    const playerPage = await playerContext.newPage();

    const roomCode = await createRoom(page, "Host Browser");
    await joinRoom(playerPage, roomCode, "Player Browser");

    await expect(page.getByText("Player Browser")).toBeVisible();

    await selectQuizByTitle(page, quizName);
    await expect(playerPage.getByRole("heading", { name: quizName, exact: true })).toBeVisible();

    await startGameAndSkipCountdown(page);
    await expect(
      playerPage.getByRole("heading", { name: "Answers", exact: true })
    ).toBeVisible();

    await answerFirstOption(page);
    await answerFirstOption(playerPage);

    await expect(page.getByText("2/2 answers received")).toBeVisible();

    await page.getByRole("button", { name: "Next" }).click();
    await expect(page.getByRole("heading", { name: "Reveal", exact: true })).toBeVisible();
    await expect(
      playerPage.getByRole("heading", { name: "Reveal", exact: true })
    ).toBeVisible();

    await page.getByRole("button", { name: "Next" }).click();
    await expect(
      page.getByRole("heading", { name: "Leaderboard", exact: true })
    ).toBeVisible();
    await expect(
      playerPage.getByRole("heading", { name: "Leaderboard", exact: true })
    ).toBeVisible();

    await page.getByRole("button", { name: "Next" }).click();
    await expect(page.getByRole("heading", { name: "Game over", exact: true })).toBeVisible();
    await expect(
      playerPage.getByRole("heading", { name: "Game over", exact: true })
    ).toBeVisible();

    await playerContext.close();
  });

  test("an active player can refresh and recover an in-progress round", async ({ browser }) => {
    const hostContext = await browser.newContext();
    const playerContext = await browser.newContext();
    const hostPage = await hostContext.newPage();
    const playerPage = await playerContext.newPage();

    const roomCode = await createRoom(hostPage, "Reconnect Host");
    await joinRoom(playerPage, roomCode, "Reconnect Player");

    await selectQuizByTitle(hostPage, STABLE_PUBLISHED_QUIZ_TITLE);
    await startGameAndSkipCountdown(hostPage);
    await expect(
      playerPage.getByRole("heading", { name: "Answers", exact: true })
    ).toBeVisible();

    await answerFirstOption(playerPage);
    await playerPage.reload();

    await expect(
      playerPage.getByRole("heading", { name: "Answers", exact: true })
    ).toBeVisible();
    await expect(playerPage.getByText("Answer saved. You can change it until time runs out.")).toBeVisible();
    await expect(playerPage.getByRole("radio").first()).toHaveAttribute("aria-checked", "true");

    await hostContext.close();
    await playerContext.close();
  });

  test("identity changes persist after registration, profile update, and reload", async ({
    page,
  }) => {
    const email = `${uniqueName("player").replace(/\s+/g, "-").toLowerCase()}@example.com`;

    await page.goto("/account");
    await page.getByPlaceholder("you@example.com").fill(email);
    await page.getByPlaceholder("Minimum 8 characters").fill("supersecret");
    await page.getByPlaceholder("How you appear in the game").fill("Browser Riley");
    await page.getByRole("button", { name: "Create account" }).click();

    await expect(page.getByText("Account created.")).toBeVisible();
    await expect(page.getByText(`Signed in as ${email}`)).toBeVisible();

    await page.getByRole("link", { name: "Open profile" }).click();
    await expect(page).toHaveURL(/\/profile$/);

    await page.getByLabel("Display name").fill("Browser Sky");
    await page.getByLabel("Avatar").selectOption("macaw-green");
    await page.getByLabel("Language").selectOption("pt-BR");
    await page.getByRole("button", { name: "Save profile" }).click();

    await expect(page.getByText("Profile updated.")).toBeVisible();

    await page.reload();

    await expect(page.getByLabel("Display name")).toHaveValue("Browser Sky");
    await expect(page.getByLabel("Avatar")).toHaveValue("macaw-green");
    await expect(page.getByLabel("Language")).toHaveValue("pt-BR");
    await expect(page.locator("html")).toHaveAttribute("lang", /pt-BR|pt/);
  });

  test("legacy room routes redirect to the canonical destinations", async ({ page }) => {
    await page.goto("/room/new");
    await expect(page).toHaveURL(/\/create$/);

    await page.goto("/room/join");
    await expect(page).toHaveURL(/\/join$/);

    await page.goto("/room/ab12/play");
    await expect(page).toHaveURL(/\/room\/AB12$/);
  });
});
