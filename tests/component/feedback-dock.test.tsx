// @vitest-environment jsdom

import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import FeedbackDock from "../../src/components/FeedbackDock";
import { mockNextNavigation } from "../helpers/nextNavigation";
import { renderWithProviders } from "../helpers/render";

describe("FeedbackDock", () => {
  it("submits issue reports with the current pathname", async () => {
    mockNextNavigation({ pathname: "/join" });

    const fetchMock = vi.mocked(globalThis.fetch);
    fetchMock.mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof Request ? input.url : "";
      const method = init?.method ?? (input instanceof Request ? input.method : "GET");

      if (url === "/api/reports" && method === "POST") {
        return new Response(
          JSON.stringify({
            ok: true,
            report: { id: "report-1", kind: "issue", createdAt: new Date().toISOString() },
          }),
          {
            status: 200,
            headers: { "Content-Type": "application/json" },
          }
        );
      }

      return new Response(null, { status: 404 });
    });

    renderWithProviders(<FeedbackDock />);
    const user = userEvent.setup();

    await user.click(screen.getByRole("button", { name: "Feedback / Issues" }));
    await user.click(screen.getByRole("button", { name: /^Issue\b/i }));
    await user.type(
      screen.getByPlaceholderText("What happened, and what were you trying to do?"),
      "The join screen froze after entering a room code."
    );
    await user.click(screen.getByRole("button", { name: "Send report" }));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/reports",
        expect.objectContaining({
          method: "POST",
        })
      );
    });

    const reportRequest = fetchMock.mock.calls.find(([input]) => input === "/api/reports");
    expect(reportRequest).toBeTruthy();
    expect(JSON.parse(String(reportRequest?.[1]?.body))).toMatchObject({
      kind: "issue",
      pagePath: "/join",
      message: "The join screen froze after entering a room code.",
    });

    expect(await screen.findByText("Issue reported.")).toBeInTheDocument();
  });

  it("blocks submission when the message is empty", async () => {
    mockNextNavigation({ pathname: "/join" });

    const fetchMock = vi.mocked(globalThis.fetch);

    renderWithProviders(<FeedbackDock />);
    const user = userEvent.setup();

    await user.click(screen.getByRole("button", { name: "Feedback / Issues" }));
    await user.click(screen.getByRole("button", { name: "Send report" }));

    expect(await screen.findByText("Write a message before sending.")).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalledWith(
      "/api/reports",
      expect.objectContaining({ method: "POST" })
    );
  });
});
