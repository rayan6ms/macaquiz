// @vitest-environment jsdom

import { act, createElement } from "react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createRoot, type Root } from "react-dom/client";
import { useDialogFocusTrap } from "../../src/lib/a11y/useDialogFocusTrap";

function Harness({ active }: { active: boolean }) {
  const dialogRef = useDialogFocusTrap(active);

  return createElement(
    "main",
    { id: "app-shell" },
    createElement("button", { id: "before" }, "Before"),
    active
      ? createElement(
          "div",
          { id: "overlay" },
          createElement(
            "div",
            {
              ref: dialogRef,
              id: "dialog",
              tabIndex: -1,
              role: "dialog",
              "aria-modal": "true",
            },
            createElement("button", { id: "first" }, "First"),
            createElement("button", { id: "last" }, "Last")
          )
        )
      : null,
    createElement("button", { id: "after", "aria-hidden": "false" }, "After")
  );
}

describe("useDialogFocusTrap", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    (
      globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }
    ).IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
    document.body.innerHTML = "";
  });

  it("focuses the dialog, traps tab navigation, and restores previous focus", () => {
    act(() => {
      root.render(createElement(Harness, { active: false }));
    });

    const before = document.getElementById("before") as HTMLButtonElement;
    before.focus();
    expect(document.activeElement).toBe(before);

    act(() => {
      root.render(createElement(Harness, { active: true }));
    });

    const first = document.getElementById("first") as HTMLButtonElement;
    const last = document.getElementById("last") as HTMLButtonElement;

    expect(document.activeElement).toBe(first);

    last.focus();
    act(() => {
      document.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Tab", bubbles: true })
      );
    });
    expect(document.activeElement).toBe(first);

    first.focus();
    act(() => {
      document.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Tab",
          shiftKey: true,
          bubbles: true,
        })
      );
    });
    expect(document.activeElement).toBe(last);

    act(() => {
      root.render(createElement(Harness, { active: false }));
    });

    expect(document.activeElement).toBe(before);
  });

  it("hides outside content from assistive tech while the dialog is open and restores it after close", () => {
    act(() => {
      root.render(createElement(Harness, { active: true }));
    });

    const before = document.getElementById("before") as HTMLButtonElement;
    const after = document.getElementById("after") as HTMLButtonElement;

    expect(before.getAttribute("aria-hidden")).toBe("true");
    expect(before.hasAttribute("inert")).toBe(true);
    expect(after.getAttribute("aria-hidden")).toBe("true");
    expect(after.hasAttribute("inert")).toBe(true);

    act(() => {
      root.render(createElement(Harness, { active: false }));
    });

    expect(before.hasAttribute("aria-hidden")).toBe(false);
    expect(before.hasAttribute("inert")).toBe(false);
    expect(after.getAttribute("aria-hidden")).toBe("false");
    expect(after.hasAttribute("inert")).toBe(false);
  });
});
