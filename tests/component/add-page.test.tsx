// @vitest-environment jsdom

import { fireEvent, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import AddPage from "../../src/app/add/page";
import { renderWithProviders } from "../helpers/render";

type AdminSession = {
  actor: string;
  role: "viewer" | "editor" | "admin";
  capabilities: string[];
};

type TopicSummary = {
  id: string;
  title: string;
  quizzes: Array<{
    id: string;
    title: string;
    questionCount: number;
    missingImages: number;
    catalogKind: "system" | "community";
    authoredBy: string | null;
    updatedAt: string | null;
    startsWindow: number;
    startsAllTime: number;
    state: "draft" | "in_review" | "published" | "archived";
    currentVersionId: string | null;
    publishedVersionId: string | null;
    openFlags: number;
    commentsCount: number;
  }>;
};

type LifecycleRecord = {
  quizId: string;
  state: "draft" | "in_review" | "published" | "archived";
  currentVersionId: string | null;
  publishedVersionId: string | null;
  versions: Array<{
    versionId: string;
    createdAt: string;
    actor: string;
    role: "viewer" | "editor" | "admin";
    action: string;
    note?: string;
    validationErrors: string[];
  }>;
  comments: Array<{
    id: string;
    createdAt: string;
    actor: string;
    role: "viewer" | "editor" | "admin";
    message: string;
  }>;
  flags: Array<{
    id: string;
    reason: string;
    createdAt: string;
    createdBy: string;
    createdByRole: "viewer" | "editor" | "admin";
    status: "open" | "resolved";
    resolvedAt?: string;
    resolvedBy?: string;
    resolutionNote?: string;
  }>;
  audit: Array<{
    id: string;
    createdAt: string;
    action: string;
    actor: string;
    role: "viewer" | "editor" | "admin";
  }>;
};

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json",
    },
  });
}

function makeSession(role: "viewer" | "editor" | "admin"): AdminSession {
  return {
    actor: `${role}-1`,
    role,
    capabilities: role === "viewer" ? ["quiz:read"] : ["quiz:read", "quiz:mutate"],
  };
}

function makeTopics(): TopicSummary[] {
  return [
    {
      id: "science",
      title: "Science",
      quizzes: [
        {
          id: "quiz-1",
          title: "Science Quiz",
          questionCount: 2,
          missingImages: 0,
          catalogKind: "system",
          authoredBy: "account:editor@example.com",
          updatedAt: "2026-03-30T10:00:00.000Z",
          startsWindow: 4,
          startsAllTime: 22,
          state: "in_review",
          currentVersionId: "version-2",
          publishedVersionId: "version-1",
          openFlags: 1,
          commentsCount: 2,
        },
      ],
    },
  ];
}

function makeLifecycle(overrides?: Partial<LifecycleRecord>): LifecycleRecord {
  return {
    quizId: "science-quiz-1",
    state: "in_review",
    currentVersionId: "version-2",
    publishedVersionId: "version-1",
    versions: [
      {
        versionId: "version-1",
        createdAt: "2026-03-24T10:00:00.000Z",
        actor: "editor-1",
        role: "editor",
        action: "quiz_update",
        note: "Saved draft",
        validationErrors: [],
      },
    ],
    comments: [],
    flags: [
      {
        id: "flag-1",
        reason: "Needs verification",
        createdAt: "2026-03-24T10:00:00.000Z",
        createdBy: "editor-1",
        createdByRole: "editor",
        status: "open",
      },
    ],
    audit: [
      {
        id: "audit-1",
        createdAt: "2026-03-24T10:00:00.000Z",
        action: "quiz_update",
        actor: "editor-1",
        role: "editor",
      },
    ],
    ...overrides,
  };
}

function makeQuizPayload() {
  return {
    title: "Science Quiz",
    catalogKind: "system",
    questions: [
      {
        id: "q1",
        title: "Which planet is red?",
        options: { A: "Mars", B: "Venus" },
        correct: "A",
        image: "/images/quizzes/science-quiz-1/q1.jpg",
      },
      {
        id: "q2",
        title: "Which star is closest?",
        options: { A: "Sun", B: "Sirius" },
        correct: "A",
      },
    ],
  };
}

function makeImageFile(name: string, type: string) {
  return new File(["binary"], name, { type });
}

function installFetchMock(
  handler: (request: {
    url: string;
    method: string;
    body: BodyInit | null | undefined;
  }) => Promise<Response> | Response
) {
  vi.mocked(globalThis.fetch).mockImplementation(async (input, init) => {
    const url =
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.toString()
          : input.url;
    const method =
      (init?.method ??
        (input instanceof Request ? input.method : "GET"))?.toUpperCase() ?? "GET";
    const body = init?.body;
    return handler({ url, method, body });
  });
}

async function waitForAuthorizedShell() {
  expect(await screen.findByText("Create and manage quizzes")).toBeInTheDocument();
}

async function fillDraftQuiz(user: ReturnType<typeof userEvent.setup>) {
  await user.type(
    screen.getByPlaceholderText("e.g. Space, world history, cinema"),
    "Animals"
  );
  await user.click(screen.getByRole("button", { name: /Continue/ }));
  await user.type(
    screen.getByPlaceholderText("e.g. Solar System Basics"),
    "Animal Facts"
  );
  await user.type(
    screen.getByPlaceholderText("Ask the question players will answer."),
    "Which animal is the tallest?"
  );
  await user.type(screen.getByPlaceholderText("Option A"), "Giraffe");
  await user.type(screen.getByPlaceholderText("Option B"), "Tiger");
  await user.type(screen.getByPlaceholderText("Option C"), "Whale");
  await user.type(screen.getByPlaceholderText("Option D"), "Wolf");
}

async function goToImageStepForNewQuiz(user: ReturnType<typeof userEvent.setup>) {
  await waitForAuthorizedShell();
  await fillDraftQuiz(user);
  await user.click(screen.getByRole("button", { name: /Continue/ }));
  expect(await screen.findByText("Images and final review")).toBeInTheDocument();
}

async function goToExistingQuizGovernance(user: ReturnType<typeof userEvent.setup>) {
  await waitForAuthorizedShell();
  await user.click(screen.getByRole("button", { name: /^Science\b/ }));
  await user.click(screen.getByRole("button", { name: /Continue/ }));
  await user.click(screen.getByRole("button", { name: "Existing quiz" }));
  await user.click(screen.getByRole("button", { name: /^Science Quiz\b/ }));
  expect(await screen.findByText("Quiz governance")).toBeInTheDocument();
}

describe("AddPage", () => {
  beforeEach(() => {
    vi.spyOn(URL, "revokeObjectURL");
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it("shows the restricted-access studio shell when no admin session is available", async () => {
    installFetchMock(({ url, method }) => {
      if (url === "/api/admin/session" && method === "GET") {
        return jsonResponse({ code: "NOT_AUTHENTICATED" }, 401);
      }
      return jsonResponse({ error: "Unexpected" }, 500);
    });

    renderWithProviders(<AddPage />);

    expect(await screen.findByText("Studio access required")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Go to account" })).toBeInTheDocument();
  });

  it.each([
    ["viewer", "Viewer", true],
    ["editor", "Editor", false],
    ["admin", "Admin", false],
  ] as const)(
    "bootstraps an authorized %s studio session",
    async (role, roleLabel, readOnly) => {
      installFetchMock(({ url, method }) => {
        if (url === "/api/admin/session" && method === "GET") {
          return jsonResponse({ session: makeSession(role) });
        }
        if (url === "/api/quiz-builder" && method === "GET") {
          return jsonResponse({ topics: makeTopics() });
        }
        return jsonResponse({ error: "Unexpected" }, 500);
      });

      renderWithProviders(<AddPage />);

      await waitForAuthorizedShell();
      expect(screen.getByText(roleLabel)).toBeInTheDocument();
      if (readOnly) {
        expect(
          screen.getByText(
            "This session is read-only. Use an editor or admin account to save changes."
          )
        ).toBeInTheDocument();
      } else {
        expect(
          screen.queryByText(
            "This session is read-only. Use an editor or admin account to save changes."
          )
        ).not.toBeInTheDocument();
      }
    }
  );

  it("validates topic slugs, detects duplicates, and loads existing quiz governance", async () => {
    installFetchMock(({ url, method }) => {
      if (url === "/api/admin/session" && method === "GET") {
        return jsonResponse({ session: makeSession("editor") });
      }
      if (url === "/api/quiz-builder" && method === "GET") {
        return jsonResponse({ topics: makeTopics() });
      }
      if (url === "/api/quiz-builder?topicId=science&quizId=quiz-1" && method === "GET") {
        return jsonResponse({
          quiz: makeQuizPayload(),
          lifecycle: makeLifecycle(),
        });
      }
      return jsonResponse({ error: "Unexpected" }, 500);
    });

    const user = userEvent.setup();
    renderWithProviders(<AddPage />);

    await waitForAuthorizedShell();
    await user.type(screen.getByPlaceholderText("e.g. Space, world history, cinema"), "!!!");
    expect(
      await screen.findByText("The slug must contain only letters, numbers, and hyphens.")
    ).toBeInTheDocument();

    await user.clear(screen.getByPlaceholderText("e.g. Space, world history, cinema"));
    await user.type(screen.getByPlaceholderText("e.g. Space, world history, cinema"), "Science");
    expect(await screen.findByText("A topic with this slug already exists.")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /^Science\b/ }));
    await user.click(screen.getByRole("button", { name: /Continue/ }));

    await user.click(screen.getByRole("button", { name: "New quiz" }));
    await user.type(screen.getByPlaceholderText("e.g. Solar System Basics"), "Quiz 1");
    expect(
      await screen.findByText("A quiz with this name already exists in this topic.")
    ).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Existing quiz" }));
    await user.click(screen.getByRole("button", { name: /^Science Quiz\b/ }));

    expect(await screen.findByText("Quiz governance")).toBeInTheDocument();
    expect(screen.getByText("Current version: version-2 • Published: version-1")).toBeInTheDocument();
  });

  it("builds a new quiz from scratch and validates image uploads", async () => {
    installFetchMock(({ url, method }) => {
      if (url === "/api/admin/session" && method === "GET") {
        return jsonResponse({ session: makeSession("editor") });
      }
      if (url === "/api/quiz-builder" && method === "GET") {
        return jsonResponse({ topics: [] });
      }
      return jsonResponse({ error: "Unexpected" }, 500);
    });

    const user = userEvent.setup();
    renderWithProviders(<AddPage />);

    await goToImageStepForNewQuiz(user);

    fireEvent.change(screen.getAllByLabelText("Choose image")[0], {
      target: {
        files: [makeImageFile("bad.png", "image/png")],
      },
    });
    expect(await screen.findByText("Question 1 image must be a JPG file.")).toBeInTheDocument();

    fireEvent.change(screen.getAllByLabelText("Choose image")[0], {
      target: {
        files: [makeImageFile("giraffe.jpg", "image/jpeg")],
      },
    });
    expect(await screen.findByText("Remove image")).toBeInTheDocument();
    expect(URL.createObjectURL).toHaveBeenCalled();
  });

  it("saves successfully, sends structured quiz data, resets the builder, and reloads topics", async () => {
    const calls: Array<{ url: string; method: string; body: BodyInit | null | undefined }> = [];

    installFetchMock(({ url, method, body }) => {
      calls.push({ url, method, body });
      if (url === "/api/admin/session" && method === "GET") {
        return jsonResponse({ session: makeSession("editor") });
      }
      if (url === "/api/quiz-builder" && method === "GET") {
        return jsonResponse({ topics: [] });
      }
      if (url === "/api/quiz-builder" && method === "POST") {
        return jsonResponse({ ok: true });
      }
      return jsonResponse({ error: "Unexpected" }, 500);
    });

    const user = userEvent.setup();
    renderWithProviders(<AddPage />);

    await goToImageStepForNewQuiz(user);
    await user.upload(
      screen.getAllByLabelText("Choose image")[0],
      makeImageFile("giraffe.jpg", "image/jpeg")
    );
    await user.click(screen.getByRole("button", { name: "Save quiz" }));

    expect(await screen.findByText("Quiz saved successfully.")).toBeInTheDocument();
    expect(screen.getByText("Select a topic to continue.")).toBeInTheDocument();

    const saveCall = calls.find((call) => call.url === "/api/quiz-builder" && call.method === "POST");
    expect(saveCall?.body).toBeInstanceOf(FormData);
    const form = saveCall?.body as FormData;
    expect(form.get("quizData")).toEqual(
      JSON.stringify({
        title: "Animal Facts",
        questions: [
          {
            id: "q1",
            title: "Which animal is the tallest?",
            options: {
              A: "Giraffe",
              B: "Tiger",
              C: "Whale",
              D: "Wolf",
            },
            correct: "A",
          },
        ],
      })
    );
    expect(form.get("quizId")).toBe("animal-facts");
    expect(calls.filter((call) => call.url === "/api/quiz-builder" && call.method === "GET")).toHaveLength(2);
  });

  it("surfaces server save failures", async () => {
    installFetchMock(({ url, method }) => {
      if (url === "/api/admin/session" && method === "GET") {
        return jsonResponse({ session: makeSession("editor") });
      }
      if (url === "/api/quiz-builder" && method === "GET") {
        return jsonResponse({ topics: [] });
      }
      if (url === "/api/quiz-builder" && method === "POST") {
        return jsonResponse({ error: "Server failed." }, 500);
      }
      return jsonResponse({ error: "Unexpected" }, 500);
    });

    const user = userEvent.setup();
    renderWithProviders(<AddPage />);

    await goToImageStepForNewQuiz(user);
    await user.click(screen.getByRole("button", { name: "Save quiz" }));

    expect(await screen.findByText("Server failed.")).toBeInTheDocument();
  });

  it("submits comment, flag, resolve-flag, and rollback lifecycle actions with the correct payloads", async () => {
    const patchBodies: Array<Record<string, unknown>> = [];

    installFetchMock(({ url, method, body }) => {
      if (url === "/api/admin/session" && method === "GET") {
        return jsonResponse({ session: makeSession("admin") });
      }
      if (url === "/api/quiz-builder" && method === "GET") {
        return jsonResponse({ topics: makeTopics() });
      }
      if (url === "/api/quiz-builder?topicId=science&quizId=quiz-1" && method === "GET") {
        return jsonResponse({
          quiz: makeQuizPayload(),
          lifecycle: makeLifecycle(),
        });
      }
      if (url === "/api/quiz-builder" && method === "PATCH") {
        patchBodies.push(JSON.parse(String(body)));
        return jsonResponse({ lifecycle: makeLifecycle() });
      }
      return jsonResponse({ error: "Unexpected" }, 500);
    });

    const user = userEvent.setup();
    renderWithProviders(<AddPage />);

    await goToExistingQuizGovernance(user);

    await user.type(
      screen.getByPlaceholderText("e.g. align answer consistency on question 3"),
      "Needs cleanup"
    );
    await user.click(screen.getByRole("button", { name: "Add comment" }));

    await user.type(screen.getByPlaceholderText("Reason for the flag"), "Incorrect source");
    await user.click(screen.getByRole("button", { name: "Create flag" }));

    await user.click(screen.getByRole("button", { name: "Resolve flag" }));
    await user.click(screen.getByRole("button", { name: "Rollback to this version" }));

    await waitFor(() => {
      expect(patchBodies.map((body) => body.action)).toEqual([
        "comment",
        "flag",
        "resolve_flag",
        "rollback",
      ]);
    });
  });

  it("submits request-changes, publish, and archive lifecycle actions with the correct payloads", async () => {
    const patchBodies: Array<Record<string, unknown>> = [];
    let lifecycleState: "in_review" | "published" = "in_review";

    installFetchMock(({ url, method, body }) => {
      if (url === "/api/admin/session" && method === "GET") {
        return jsonResponse({ session: makeSession("admin") });
      }
      if (url === "/api/quiz-builder" && method === "GET") {
        return jsonResponse({
          topics: [
            {
              ...makeTopics()[0],
              quizzes: [
                {
                  ...makeTopics()[0].quizzes[0],
                  state: lifecycleState === "in_review" ? "in_review" : "published",
                },
              ],
            },
          ],
        });
      }
      if (url === "/api/quiz-builder?topicId=science&quizId=quiz-1" && method === "GET") {
        return jsonResponse({
          quiz: makeQuizPayload(),
          lifecycle: makeLifecycle({ state: lifecycleState }),
        });
      }
      if (url === "/api/quiz-builder" && method === "PATCH") {
        const payload = JSON.parse(String(body));
        patchBodies.push(payload);
        if (payload.action === "publish") {
          lifecycleState = "published";
          return jsonResponse({ lifecycle: makeLifecycle({ state: "published" }) });
        }
        if (payload.action === "archive") {
          return jsonResponse({ lifecycle: makeLifecycle({ state: "archived" }) });
        }
        return jsonResponse({ lifecycle: makeLifecycle({ state: "draft" }) });
      }
      return jsonResponse({ error: "Unexpected" }, 500);
    });

    const user = userEvent.setup();
    renderWithProviders(<AddPage />);

    await goToExistingQuizGovernance(user);

    await user.type(
      screen.getByPlaceholderText("e.g. align answer consistency on question 3"),
      "Lifecycle note"
    );
    await user.click(screen.getByRole("button", { name: "Move back to draft" }));

    await waitFor(() => {
      expect(patchBodies[0]).toMatchObject({ action: "request_changes" });
    });

    await user.click(screen.getByRole("button", { name: /^Science Quiz\b/ }));
    expect(await screen.findByText("Quiz governance")).toBeInTheDocument();

    await user.type(
      screen.getByPlaceholderText("e.g. align answer consistency on question 3"),
      "Publish note"
    );
    await user.click(screen.getByRole("button", { name: "Publish" }));

    await waitFor(() => {
      expect(patchBodies[1]).toMatchObject({ action: "publish" });
    });

    await user.click(screen.getByRole("button", { name: "Archive" }));
    await waitFor(() => {
      expect(patchBodies[2]).toMatchObject({ action: "archive" });
    });
  });

  it("revokes object URLs when previews are replaced and when the page unmounts", async () => {
    installFetchMock(({ url, method }) => {
      if (url === "/api/admin/session" && method === "GET") {
        return jsonResponse({ session: makeSession("editor") });
      }
      if (url === "/api/quiz-builder" && method === "GET") {
        return jsonResponse({ topics: [] });
      }
      return jsonResponse({ error: "Unexpected" }, 500);
    });

    const user = userEvent.setup();
    const { unmount } = renderWithProviders(<AddPage />);

    await goToImageStepForNewQuiz(user);

    await user.upload(
      screen.getAllByLabelText("Choose image")[0],
      makeImageFile("animal-1.jpg", "image/jpeg")
    );
    await user.upload(
      screen.getAllByLabelText("Choose image")[0],
      makeImageFile("animal-2.jpg", "image/jpeg")
    );

    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:mock-1");

    unmount();

    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:mock-2");
  });

  it("keeps the editor paged one question at a time and stops at the maximum question count", async () => {
    installFetchMock(({ url, method }) => {
      if (url === "/api/admin/session" && method === "GET") {
        return jsonResponse({ session: makeSession("editor") });
      }
      if (url === "/api/quiz-builder" && method === "GET") {
        return jsonResponse({ topics: [] });
      }
      return jsonResponse({ error: "Unexpected" }, 500);
    });

    const user = userEvent.setup();
    renderWithProviders(<AddPage />);

    await waitForAuthorizedShell();
    await user.type(
      screen.getByPlaceholderText("e.g. Space, world history, cinema"),
      "Animals"
    );
    await user.click(screen.getByRole("button", { name: /Continue/ }));

    expect(await screen.findByText("Question 1 of 1")).toBeInTheDocument();

    for (let index = 0; index < 19; index += 1) {
      await user.click(screen.getByRole("button", { name: "Add question" }));
    }

    expect(await screen.findByText("Question 20 of 20")).toBeInTheDocument();
    expect(screen.getByText("20 / 20 questions")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add question" })).toBeDisabled();
  });
});
