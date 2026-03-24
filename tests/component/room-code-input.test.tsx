// @vitest-environment jsdom

import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { TestProviders } from "../helpers/render";
import RoomCodeInput from "../../src/components/RoomCodeInput";

function renderInput(props?: Partial<Parameters<typeof RoomCodeInput>[0]>) {
  const onChange = vi.fn();

  function Harness() {
    const [value, setValue] = useState("");
    return (
      <RoomCodeInput
        value={value}
        onChange={(next) => {
          setValue(next);
          onChange(next);
        }}
        autoFocus
        {...props}
      />
    );
  }

  render(
    <TestProviders>
      <Harness />
    </TestProviders>
  );
  return { onChange };
}

describe("RoomCodeInput", () => {
  it("normalizes values and auto-focuses the first input", () => {
    const { onChange } = renderInput();
    const inputs = screen.getAllByRole("textbox");

    expect(document.activeElement).toBe(inputs[0]);

    fireEvent.change(inputs[0], { target: { value: "a" } });
    expect(onChange).toHaveBeenCalledWith("A");
  });

  it("supports backspace navigation, arrow navigation, and paste spreading", () => {
    const { onChange } = renderInput();
    const inputs = screen.getAllByRole("textbox");

    fireEvent.change(inputs[0], { target: { value: "a" } });
    fireEvent.change(inputs[1], { target: { value: "b" } });
    expect(document.activeElement).toBe(inputs[2]);

    fireEvent.keyDown(inputs[2], { key: "Backspace" });
    expect(onChange).toHaveBeenLastCalledWith("A");
    expect(document.activeElement).toBe(inputs[1]);

    inputs[1].focus();
    fireEvent.keyDown(inputs[1], { key: "ArrowLeft" });
    expect(document.activeElement).toBe(inputs[0]);

    fireEvent.keyDown(inputs[0], { key: "ArrowRight" });
    expect(document.activeElement).toBe(inputs[1]);

    fireEvent.paste(inputs[1], {
      clipboardData: {
        getData: () => "c-d9",
      },
    });
    expect(onChange).toHaveBeenLastCalledWith("ACD9");
    expect(document.activeElement).toBe(inputs[4]);
  });
});
