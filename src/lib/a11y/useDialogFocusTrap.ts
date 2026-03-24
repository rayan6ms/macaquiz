"use client";

import { useEffect, useRef } from "react";

type HiddenElementState = {
  count: number;
  hadAriaHidden: boolean;
  ariaHiddenValue: string | null;
  hadInert: boolean;
};

const hiddenOutsideDialog = new Map<HTMLElement, HiddenElementState>();

function queryFocusable(root: HTMLElement) {
  return Array.from(
    root.querySelectorAll<HTMLElement>(
      'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])'
    )
  ).filter((el) => !el.hasAttribute("disabled") && !el.getAttribute("aria-hidden"));
}

function collectOutsideSiblings(dialog: HTMLElement) {
  const outside = new Set<HTMLElement>();
  let current: HTMLElement | null = dialog;

  while (current) {
    const parentElement = current.parentElement as HTMLElement | null;
    if (!parentElement) break;
    for (const sibling of Array.from(parentElement.children)) {
      if (sibling !== current && sibling instanceof HTMLElement) {
        outside.add(sibling);
      }
    }
    if (parentElement === document.body) break;
    current = parentElement;
  }

  return Array.from(outside);
}

function hideElementFromAssistiveTech(element: HTMLElement) {
  const existing = hiddenOutsideDialog.get(element);
  if (existing) {
    existing.count += 1;
    return;
  }

  hiddenOutsideDialog.set(element, {
    count: 1,
    hadAriaHidden: element.hasAttribute("aria-hidden"),
    ariaHiddenValue: element.getAttribute("aria-hidden"),
    hadInert: element.hasAttribute("inert"),
  });

  element.setAttribute("aria-hidden", "true");
  element.setAttribute("inert", "");
}

function restoreElementVisibility(element: HTMLElement) {
  const existing = hiddenOutsideDialog.get(element);
  if (!existing) return;

  existing.count -= 1;
  if (existing.count > 0) return;

  if (existing.hadAriaHidden) {
    if (existing.ariaHiddenValue === null) {
      element.setAttribute("aria-hidden", "");
    } else {
      element.setAttribute("aria-hidden", existing.ariaHiddenValue);
    }
  } else {
    element.removeAttribute("aria-hidden");
  }

  if (existing.hadInert) {
    element.setAttribute("inert", "");
  } else {
    element.removeAttribute("inert");
  }

  hiddenOutsideDialog.delete(element);
}

export function useDialogFocusTrap(active: boolean) {
  const dialogRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!active) return;
    const dialog = dialogRef.current;
    if (!dialog) return;

    const previouslyFocused = document.activeElement as HTMLElement | null;
    const focusable = queryFocusable(dialog);
    const hiddenElements = collectOutsideSiblings(dialog);

    hiddenElements.forEach(hideElementFromAssistiveTech);
    (focusable[0] ?? dialog).focus();

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Tab") return;
      const targets = queryFocusable(dialog);
      if (targets.length === 0) {
        event.preventDefault();
        dialog.focus();
        return;
      }

      const first = targets[0];
      const last = targets[targets.length - 1];
      const current = document.activeElement as HTMLElement | null;

      if (!current || !dialog.contains(current)) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
      } else if (event.shiftKey && (current === first || current === dialog)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (current === last || current === dialog)) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      hiddenElements.forEach(restoreElementVisibility);
      previouslyFocused?.focus();
    };
  }, [active]);

  return dialogRef;
}
