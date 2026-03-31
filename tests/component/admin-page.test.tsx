// @vitest-environment jsdom

import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import AdminDashboardPage from "../../src/app/admin/page";
import { renderWithProviders } from "../helpers/render";

describe("AdminDashboardPage", () => {
  it("authenticates and renders separate feedback, issues, and incidents sections", async () => {
    const dashboardPayload = {
      summary: {
        feedbackCount: 1,
        issueCount: 1,
        incidentCount: 1,
        latestReportAt: "2026-03-31T12:00:00.000Z",
        latestIncidentAt: "2026-03-31T12:10:00.000Z",
      },
      feedback: [
        {
          id: "feedback-1",
          kind: "feedback",
          message: "The home page feels smooth.",
          pagePath: "/",
          locale: "en",
          userAgent: "vitest",
          createdAt: "2026-03-31T12:00:00.000Z",
          metadata: {},
        },
      ],
      issues: [
        {
          id: "issue-1",
          kind: "issue",
          message: "Quiz picker did not open.",
          pagePath: "/room/ABCD",
          locale: "en",
          userAgent: "vitest",
          createdAt: "2026-03-31T12:05:00.000Z",
          metadata: {},
        },
      ],
      incidents: [
        {
          id: "incident-1",
          source: "server",
          event: "socket_handler_failed",
          message: "Socket exploded",
          pagePath: "/room/ABCD",
          userAgent: "vitest",
          createdAt: "2026-03-31T12:10:00.000Z",
          context: { room: "ABCD" },
        },
      ],
    };

    let loggedIn = false;

    vi.mocked(globalThis.fetch).mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof Request ? input.url : "";
      const method = init?.method ?? (input instanceof Request ? input.method : "GET");

      if (url === "/api/admin/session" && method === "GET") {
        return loggedIn
          ? new Response(
              JSON.stringify({
                ok: true,
                session: { actor: "ops-admin", role: "admin", capabilities: ["ops:read"] },
              }),
              {
                status: 200,
                headers: { "Content-Type": "application/json" },
              }
            )
          : new Response(JSON.stringify({ ok: false, error: "No active admin session." }), {
              status: 401,
              headers: { "Content-Type": "application/json" },
            });
      }

      if (url === "/api/admin/session" && method === "POST") {
        loggedIn = true;
        return new Response(
          JSON.stringify({
            ok: true,
            session: { actor: "ops-admin", role: "admin", capabilities: ["ops:read"] },
          }),
          {
            status: 200,
            headers: { "Content-Type": "application/json" },
          }
        );
      }

      if (url === "/api/admin/reports" && method === "GET") {
        return new Response(JSON.stringify(dashboardPayload), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }

      return new Response(null, { status: 404 });
    });

    renderWithProviders(<AdminDashboardPage />);
    const user = userEvent.setup();

    expect(await screen.findByText("Admin access required")).toBeInTheDocument();

    await user.type(screen.getByPlaceholderText("Paste your admin token here"), "admin-token");
    await user.click(screen.getByRole("button", { name: "Sign in" }));

    expect(await screen.findByText("The home page feels smooth.")).toBeInTheDocument();
    expect(screen.getByText("Quiz picker did not open.")).toBeInTheDocument();
    expect(screen.getByText("Socket exploded")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Automatic incidents" })).toBeInTheDocument();
  });
});
