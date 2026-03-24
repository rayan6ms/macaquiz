"use client";

import type { KeyboardEvent } from "react";
import { useEffect, useMemo, useRef } from "react";
import { useI18n } from "../lib/i18n/provider";

type RoomCodeInputProps = {
  value: string;
  onChange: (value: string) => void;
  length?: number;
  disabled?: boolean;
  autoFocus?: boolean;
  label?: string;
};

function normalize(value: string) {
  return value.replace(/[^a-zA-Z0-9]/g, "").toUpperCase();
}

export default function RoomCodeInput({
  value,
  onChange,
  length = 6,
  disabled,
  autoFocus,
  label,
}: RoomCodeInputProps) {
  const { t } = useI18n();
  const inputsRef = useRef<Array<HTMLInputElement | null>>([]);
  const resolvedLabel = label ?? t("room.codeInput.label");

  const slots = useMemo(() => {
    const normalized = normalize(value).slice(0, length);
    const chars = normalized.split("");
    return Array.from({ length }, (_, index) => chars[index] ?? "");
  }, [value, length]);

  useEffect(() => {
    if (!autoFocus) return;
    inputsRef.current[0]?.focus();
  }, [autoFocus]);

  function setAtIndex(index: number, nextChar: string) {
    const normalized = normalize(value).slice(0, length).split("");
    normalized[index] = nextChar;
    const nextValue = normalized.join("").trimEnd();
    onChange(nextValue);
  }

  function handleChange(index: number, nextValue: string) {
    const cleaned = normalize(nextValue);
    if (!cleaned) {
      setAtIndex(index, "");
      return;
    }
    const char = cleaned[cleaned.length - 1];
    setAtIndex(index, char);
    if (index < length - 1) {
      inputsRef.current[index + 1]?.focus();
    }
  }

  function handleKeyDown(index: number, event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Backspace" && !slots[index]) {
      if (index > 0) {
        setAtIndex(index - 1, "");
        inputsRef.current[index - 1]?.focus();
        event.preventDefault();
      }
    }
    if (event.key === "ArrowLeft" && index > 0) {
      inputsRef.current[index - 1]?.focus();
      event.preventDefault();
    }
    if (event.key === "ArrowRight" && index < length - 1) {
      inputsRef.current[index + 1]?.focus();
      event.preventDefault();
    }
  }

  function handlePaste(index: number, event: React.ClipboardEvent<HTMLInputElement>) {
    const text = event.clipboardData.getData("text");
    const cleaned = normalize(text);
    if (!cleaned) return;
    event.preventDefault();
    const normalized = normalize(value).slice(0, length).split("");
    const chars = cleaned.split("");
    for (let offset = 0; offset < chars.length; offset += 1) {
      const targetIndex = index + offset;
      if (targetIndex >= length) break;
      normalized[targetIndex] = chars[offset];
    }
    const nextValue = normalized.join("").trimEnd();
    onChange(nextValue);
    const nextFocus = Math.min(index + chars.length, length - 1);
    inputsRef.current[nextFocus]?.focus();
  }

  return (
    <div className="grid gap-2">
      <span className="text-sm font-semibold text-slate-700">{resolvedLabel}</span>
      <div className="grid grid-cols-6 gap-1.5 sm:gap-2">
        {slots.map((slot, index) => (
          <input
            key={`code-${index}`}
            ref={(el) => {
              inputsRef.current[index] = el;
            }}
            value={slot}
            onChange={(event) => handleChange(index, event.target.value)}
            onKeyDown={(event) => handleKeyDown(index, event)}
            onPaste={(event) => handlePaste(index, event)}
            disabled={disabled}
            autoComplete="off"
            autoCapitalize="characters"
            inputMode="text"
            maxLength={1}
            aria-label={t("room.codeInput.character", { index: index + 1 })}
            className="h-12 w-full min-w-0 rounded-2xl border border-slate-200 bg-white px-0 text-center text-base font-semibold uppercase tracking-[0.2em] text-slate-900 shadow-sm outline-none transition focus:border-slate-400 focus:ring-2 focus:ring-slate-200 disabled:opacity-60 sm:h-14 sm:text-lg sm:tracking-[0.3em]"
          />
        ))}
      </div>
    </div>
  );
}
