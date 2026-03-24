// @vitest-environment jsdom

import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { TestProviders } from "../helpers/render";
import { useToast } from "../../src/components/ToastProvider";

describe("ToastProvider", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  it("renders success, error, and info toasts and auto-dismisses them", async () => {
    function Harness() {
      const { pushToast } = useToast();
      return (
        <>
          <button type="button" onClick={() => pushToast("Saved", "success")}>
            Success
          </button>
          <button type="button" onClick={() => pushToast("Failed", "error")}>
            Error
          </button>
          <button type="button" onClick={() => pushToast("Heads up", "info")}>
            Info
          </button>
        </>
      );
    }

    render(
      <TestProviders>
        <Harness />
      </TestProviders>
    );

    fireEvent.click(screen.getByRole("button", { name: "Success" }));
    fireEvent.click(screen.getByRole("button", { name: "Error" }));
    fireEvent.click(screen.getByRole("button", { name: "Info" }));

    expect(screen.getByText("Saved")).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("Failed");
    expect(screen.getByText("Heads up")).toBeInTheDocument();

    act(() => {
      vi.advanceTimersByTime(2600);
    });

    expect(screen.queryByText("Saved")).not.toBeInTheDocument();
    expect(screen.queryByText("Failed")).not.toBeInTheDocument();
    expect(screen.queryByText("Heads up")).not.toBeInTheDocument();
  });

  it("allows manual dismissal before the timeout fires", async () => {
    function Harness() {
      const { pushToast } = useToast();
      return (
        <button type="button" onClick={() => pushToast("Dismiss me", "info")}>
          Push
        </button>
      );
    }

    render(
      <TestProviders>
        <Harness />
      </TestProviders>
    );

    fireEvent.click(screen.getByRole("button", { name: "Push" }));
    fireEvent.click(screen.getByRole("button", { name: "Dismiss notification" }));

    expect(screen.queryByText("Dismiss me")).not.toBeInTheDocument();

    act(() => {
      vi.advanceTimersByTime(2600);
    });
    expect(screen.queryByText("Dismiss me")).not.toBeInTheDocument();
  });
});
