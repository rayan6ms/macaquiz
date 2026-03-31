import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  createUserReport,
  getReportingDashboardSnapshot,
  recordIncident,
  resetReportingStoreForTests,
} from "../../src/lib/ops/reportingStore";
import { logStructured } from "../../src/lib/ops/logger";

describe("reporting store", () => {
  beforeEach(() => {
    resetReportingStoreForTests();
  });

  it("separates feedback, reported issues, and incidents in the dashboard snapshot", () => {
    createUserReport({
      kind: "feedback",
      message: "Please add better filters.",
      pagePath: "/",
      metadata: { locale: "en" },
    });
    createUserReport({
      kind: "issue",
      message: "Join button stops responding.",
      pagePath: "/join",
      metadata: { roomCode: "ABCD" },
    });
    recordIncident({
      source: "client",
      event: "client_runtime_error",
      message: "Cannot read properties of undefined",
      pagePath: "/room/ABCD",
      context: { stack: "stack-trace" },
    });

    const snapshot = getReportingDashboardSnapshot();

    expect(snapshot.summary.feedbackCount).toBe(1);
    expect(snapshot.summary.issueCount).toBe(1);
    expect(snapshot.summary.incidentCount).toBe(1);
    expect(snapshot.feedback[0]).toMatchObject({
      kind: "feedback",
      message: "Please add better filters.",
    });
    expect(snapshot.issues[0]).toMatchObject({
      kind: "issue",
      message: "Join button stops responding.",
    });
    expect(snapshot.incidents[0]).toMatchObject({
      source: "client",
      event: "client_runtime_error",
    });
  });

  it("persists ops logger errors as automatic incidents", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});

    logStructured("error", "socket_handler_failed", {
      error: new Error("Socket exploded"),
      room: "ABCD",
    });

    const snapshot = getReportingDashboardSnapshot();

    expect(snapshot.summary.incidentCount).toBe(1);
    expect(snapshot.incidents[0]).toMatchObject({
      source: "server",
      event: "socket_handler_failed",
      message: "Socket exploded",
    });
    expect(snapshot.incidents[0]?.context.room).toBe("ABCD");
  });
});
