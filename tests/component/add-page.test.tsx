// @vitest-environment jsdom

import { fireEvent, screen, waitFor, within } from "@testing-library/react";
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

function makeLifecycle(
  overrides?: Partial<LifecycleRecord>
): LifecycleRecord {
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

function makeValidQuizFile() {
  const file = new File(
    [
      JSON.stringify({
        title: "Fresh Quiz",
        questions: [
          {
            id: "q1",
            title: "Which planet is red?",
            options: { A: "Mars", B: "Venus" },
            correct: "A",
          },
        ],
      }),
    ],
    "quiz.json",
    { type: "application/json" }
  );
  Object.defineProperty(file, "text", {
    value: vi.fn(async () =>
      JSON.stringify({
        title: "Fresh Quiz",
        questions: [
          {
            id: "q1",
            title: "Which planet is red?",
            options: { A: "Mars", B: "Venus" },
            correct: "A",
          },
        ],
      })
    ),
  });
  return file;
}

function makeInvalidQuizFile() {
  const file = new File(['{"title":"Broken"'], "broken.json", {
    type: "application/json",
  });
  Object.defineProperty(file, "text", {
    value: vi.fn(async () => '{"title":"Broken"'),
  });
  return file;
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
  expect(await screen.findByText("Add or update a quiz")).toBeInTheDocument();
}

async function goToImageStepForNewQuiz(user: ReturnType<typeof userEvent.setup>) {
  await waitForAuthorizedShell();
  await user.type(screen.getByPlaceholderText("e.g. General knowledge"), "Animals");
  await user.click(screen.getByRole("button", { name: /Next/ }));
  await user.type(screen.getByPlaceholderText("e.g. Quiz 6"), "Quiz 2");
  await user.upload(screen.getByLabelText("Choose file"), makeValidQuizFile());
  expect(await screen.findByText(/Questions:/)).toBeInTheDocument();
  await user.click(screen.getByRole("button", { name: /Next/ }));
  expect(await screen.findByText("Choose question images")).toBeInTheDocument();
}

async function goToExistingQuizGovernance(
  user: ReturnType<typeof userEvent.setup>
) {
  await waitForAuthorizedShell();
  await user.click(screen.getByRole("button", { name: /^Science\b/ }));
  await user.click(screen.getByRole("button", { name: /Next/ }));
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

  it("shows the unauthorized auth form when no admin session is available", async () => {
    installFetchMock(({ url, method }) => {
      if (url === "/api/admin/session" && method === "GET") {
        return jsonResponse({ code: "NOT_AUTHENTICATED" }, 401);
      }
      return jsonResponse({ error: "Unexpected" }, 500);
    });

    renderWithProviders(<AddPage />);

    expect(await screen.findByText("Quiz builder access")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Sign in" })).toBeInTheDocument();
  });

  it.each([
    ["viewer", "Viewer", true],
    ["editor", "Editor", false],
    ["admin", "Admin", false],
  ] as const)(
    "bootstraps an authorized %s session state",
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
          screen.getByText("This session is read-only. Use an editor/admin token to save changes.")
        ).toBeInTheDocument();
      } else {
        expect(
          screen.queryByText("This session is read-only. Use an editor/admin token to save changes.")
        ).not.toBeInTheDocument();
      }
    }
  );

  it("shows auth errors for invalid tokens and loads session + topics on success", async () => {
    let loginAttempts = 0;

    installFetchMock(({ url, method }) => {
      if (url === "/api/admin/session" && method === "GET") {
        return jsonResponse({ code: "NOT_AUTHENTICATED" }, 401);
      }
      if (url === "/api/admin/session" && method === "POST") {
        loginAttempts += 1;
        return loginAttempts === 1
          ? jsonResponse({ error: "Invalid token." }, 401)
          : jsonResponse({ ok: true, session: makeSession("editor") });
      }
      if (url === "/api/quiz-builder" && method === "GET") {
        return jsonResponse({ topics: makeTopics() });
      }
      return jsonResponse({ error: "Unexpected" }, 500);
    });

    const user = userEvent.setup();
    renderWithProviders(<AddPage />);

    expect(await screen.findByText("Quiz builder access")).toBeInTheDocument();

    await user.type(screen.getByPlaceholderText("Paste your admin token here"), "wrong");
    await user.click(screen.getByRole("button", { name: "Sign in" }));
    expect(await screen.findByText("Invalid token.")).toBeInTheDocument();

    await user.clear(screen.getByPlaceholderText("Paste your admin token here"));
    await user.type(screen.getByPlaceholderText("Paste your admin token here"), "editor-token");
    await user.click(screen.getByRole("button", { name: "Sign in" }));

    await waitForAuthorizedShell();
    expect(screen.getByText("Science")).toBeInTheDocument();
  });

  it("validates topic slugs, detects duplicates, and loads existing quizzes", async () => {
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

    const user = userEvent.setup({ applyAccept: false });
    renderWithProviders(<AddPage />);

    await waitForAuthorizedShell();
    await user.type(screen.getByPlaceholderText("e.g. General knowledge"), "!!!");
    expect(
      await screen.findByText("The slug must contain only letters, numbers, and hyphens.")
    ).toBeInTheDocument();

    await user.clear(screen.getByPlaceholderText("e.g. General knowledge"));
    await user.type(screen.getByPlaceholderText("e.g. General knowledge"), "Science");
    expect(await screen.findByText("A topic with this slug already exists.")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /^Science\b/ }));
    await user.click(screen.getByRole("button", { name: /Next/ }));

    await user.click(screen.getByRole("button", { name: "New quiz" }));
    await user.type(screen.getByPlaceholderText("e.g. Quiz 6"), "Quiz 1");
    expect(
      await screen.findByText("A quiz with this name already exists in this topic.")
    ).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Existing quiz" }));
    await user.click(screen.getByRole("button", { name: /^Science Quiz\b/ }));

    expect(await screen.findByText("Quiz governance")).toBeInTheDocument();
    expect(screen.getByText("Current version: version-2 • Published: version-1")).toBeInTheDocument();
  });

  it("handles malformed JSON, parses valid quiz files, and validates image uploads", async () => {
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
    await user.type(screen.getByPlaceholderText("e.g. General knowledge"), "Animals");
    await user.click(screen.getByRole("button", { name: /Next/ }));
    await user.type(screen.getByPlaceholderText("e.g. Quiz 6"), "Quiz 2");

    await user.upload(screen.getByLabelText("Choose file"), makeInvalidQuizFile());
    expect(await screen.findByText("Invalid or incomplete JSON.")).toBeInTheDocument();

    await user.upload(screen.getByLabelText("Choose file"), makeValidQuizFile());
    expect(await screen.findByText("Fresh Quiz")).toBeInTheDocument();
    expect(screen.getByText(/Questions:/)).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /Next/ }));
    expect(await screen.findByText("Choose question images")).toBeInTheDocument();

    fireEvent.change(screen.getAllByLabelText("Choose image")[0], {
      target: {
        files: [makeImageFile("bad.png", "image/png")],
      },
    });
    expect(await screen.findByText("Question 1 image must be a JPG file.")).toBeInTheDocument();

    fireEvent.change(screen.getAllByLabelText("Choose image")[0], {
      target: {
        files: [makeImageFile("planet.jpg", "image/jpeg")],
      },
    });
    expect(await screen.findByText("Remove image")).toBeInTheDocument();
    expect(URL.createObjectURL).toHaveBeenCalled();
  });

  it("saves successfully, resets builder state, and reloads topics", async () => {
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
      makeImageFile("planet.jpg", "image/jpeg")
    );
    await user.click(screen.getByRole("button", { name: "Save quiz" }));

    expect(await screen.findByText("Quiz saved successfully.")).toBeInTheDocument();
    expect(screen.getByText("Select a topic to continue.")).toBeInTheDocument();
    expect(calls.filter((call) => call.url === "/api/quiz-builder" && call.method === "GET")).toHaveLength(2);
    const saveCall = calls.find((call) => call.url === "/api/quiz-builder" && call.method === "POST");
    expect(saveCall?.body).toBeInstanceOf(FormData);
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

    expect(patchBodies[0]).toMatchObject({ comment: "Needs cleanup", topicId: "science", quizId: "quiz-1" });
    expect(patchBodies[1]).toMatchObject({ reason: "Incorrect source" });
    expect(patchBodies[2]).toMatchObject({ flagId: "flag-1" });
    expect(patchBodies[3]).toMatchObject({ versionId: "version-1" });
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
      makeImageFile("planet-1.jpg", "image/jpeg")
    );
    await user.upload(
      screen.getAllByLabelText("Choose image")[0],
      makeImageFile("planet-2.jpg", "image/jpeg")
    );

    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:mock-1");

    unmount();

    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:mock-2");
  });
});
