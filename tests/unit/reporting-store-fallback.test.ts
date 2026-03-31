import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(() => {
  vi.doUnmock("../../src/lib/sqlite/driver");
  vi.resetModules();
});

describe("reporting store fallback", () => {
  it("stores normalized reports and incidents in memory when sqlite is unavailable", async () => {
    vi.doMock("../../src/lib/sqlite/driver", () => ({
      getSqliteDriver: () => null,
      getSqliteDriverError: () => new Error("sqlite unavailable"),
    }));

    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const store = await import("../../src/lib/ops/reportingStore");

    store.resetReportingStoreForTests();

    const report = store.createUserReport({
      kind: "feedback",
      message: `  ${"x".repeat(2_100)}  `,
      pagePath: "  /room/ABCD  ",
      locale: "  en-US  ",
      userAgent: "  test-agent  ",
      metadata: {
        error: new Error("boom"),
        nested: {
          one: {
            two: {
              three: {
                four: {
                  five: {
                    six: {
                      seven: true,
                    },
                  },
                },
              },
            },
          },
        },
        tags: Array.from({ length: 35 }, (_, index) => `tag-${index}`),
      },
    });

    const incident = store.recordIncident({
      source: "server",
      event: "  server_failure  ",
      context: {
        error: new Error("Derived failure"),
      },
    });

    const snapshot = store.getReportingDashboardSnapshot({
      reportLimit: 1,
      incidentLimit: 1,
    });

    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(report.message.endsWith("...(truncated)")).toBe(true);
    expect(report.pagePath).toBe("/room/ABCD");
    expect(report.locale).toBe("en-US");
    expect(report.userAgent).toBe("test-agent");
    expect((report.metadata.error as { message: string }).message).toBe("boom");
    expect(JSON.stringify(report.metadata.nested)).toContain("[max-depth]");
    expect(report.metadata.tags).toHaveLength(30);
    expect(incident.message).toBe("Derived failure");
    expect(snapshot.summary.feedbackCount).toBe(1);
    expect(snapshot.summary.incidentCount).toBe(1);
    expect(snapshot.feedback[0]).toMatchObject({
      pagePath: "/room/ABCD",
      locale: "en-US",
    });
    expect(snapshot.incidents[0]).toMatchObject({
      event: "server_failure",
      message: "Derived failure",
    });
  });
});
