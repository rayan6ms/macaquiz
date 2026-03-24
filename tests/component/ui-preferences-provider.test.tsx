// @vitest-environment jsdom

import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { setReducedMotionPreference } from "../helpers/browser";

async function loadProvider() {
  vi.resetModules();
  return import("../../src/lib/preferences/provider");
}

describe("UiPreferencesProvider", () => {
  beforeEach(() => {
    setReducedMotionPreference(false);
  });

  it("reads stored prefs safely and falls back on corrupt json", async () => {
    window.localStorage.setItem(
      "mq_ui_prefs_v1",
      JSON.stringify({
        motionPreference: "off",
        audioEnabled: false,
        clickAudioEnabled: false,
        hostTipsDismissed: true,
        playerTipsDismissed: true,
      })
    );

    const { UiPreferencesProvider, useUiPreferences } = await loadProvider();

    function Harness() {
      const prefs = useUiPreferences();
      return (
        <div>
          {prefs.effectiveMotion}:{String(prefs.audioEnabled)}:{String(
            prefs.clickAudioEnabled
          )}
          :{String(prefs.hostTipsDismissed)}:{String(prefs.playerTipsDismissed)}
        </div>
      );
    }

    render(
      <UiPreferencesProvider>
        <Harness />
      </UiPreferencesProvider>
    );

    expect(screen.getByText("off:false:false:true:true")).toBeInTheDocument();

    window.localStorage.setItem("mq_ui_prefs_v1", "{bad json");
    render(
      <UiPreferencesProvider>
        <Harness />
      </UiPreferencesProvider>
    );
    expect(screen.getByText("full:true:true:false:false")).toBeInTheDocument();
  });

  it("tracks effective motion and reacts to matchMedia changes", async () => {
    const { UiPreferencesProvider, useUiPreferences } = await loadProvider();

    function Harness() {
      const { effectiveMotion, setMotionPreference } = useUiPreferences();
      return (
        <>
          <div>{effectiveMotion}</div>
          <button type="button" onClick={() => setMotionPreference("system")}>
            System
          </button>
          <button type="button" onClick={() => setMotionPreference("off")}>
            Off
          </button>
        </>
      );
    }

    render(
      <UiPreferencesProvider>
        <Harness />
      </UiPreferencesProvider>
    );

    expect(screen.getByText("full")).toBeInTheDocument();
    expect(document.documentElement.dataset.motion).toBe("full");

    setReducedMotionPreference(true);
    fireEvent.click(screen.getByRole("button", { name: "System" }));

    await waitFor(() => {
      expect(screen.getByText("reduced")).toBeInTheDocument();
    });
    expect(document.documentElement.dataset.motion).toBe("reduced");

    fireEvent.click(screen.getByRole("button", { name: "Off" }));
    expect(document.documentElement.dataset.motion).toBe("off");
  });

  it("plays click audio only when enabled and outside opt-out containers", async () => {
    const playSpy = vi.fn().mockResolvedValue(undefined);
    class TestAudio {
      currentTime = 0;
      play = playSpy;
      pause = vi.fn();
      constructor(_src = "") {}
    }

    Object.defineProperty(globalThis, "Audio", {
      configurable: true,
      writable: true,
      value: TestAudio,
    });
    Object.defineProperty(window, "Audio", {
      configurable: true,
      writable: true,
      value: TestAudio,
    });

    const { UiPreferencesProvider, useUiPreferences } = await loadProvider();

    function Harness() {
      const { setAudioEnabled, setClickAudioEnabled } = useUiPreferences();
      return (
        <>
          <button type="button">Normal</button>
          <div data-click-sfx="off">
            <button type="button">Muted Area</button>
          </div>
          <button type="button" onClick={() => setAudioEnabled(false)}>
            Disable Audio
          </button>
          <button type="button" onClick={() => setClickAudioEnabled(false)}>
            Disable Click
          </button>
        </>
      );
    }

    render(
      <UiPreferencesProvider>
        <Harness />
      </UiPreferencesProvider>
    );

    fireEvent.click(screen.getByRole("button", { name: "Normal" }));
    expect(playSpy).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: "Muted Area" }));
    expect(playSpy).toHaveBeenCalledTimes(1);

    const countBeforeDisable = playSpy.mock.calls.length;
    fireEvent.click(screen.getByRole("button", { name: "Disable Audio" }));
    expect(playSpy).toHaveBeenCalledTimes(countBeforeDisable + 1);

    const countAfterDisable = playSpy.mock.calls.length;
    fireEvent.click(screen.getByRole("button", { name: "Normal" }));
    expect(playSpy).toHaveBeenCalledTimes(countAfterDisable);

    fireEvent.click(screen.getByRole("button", { name: "Disable Click" }));
    expect(JSON.parse(window.localStorage.getItem("mq_ui_prefs_v1") ?? "{}")).toMatchObject({
      audioEnabled: false,
      clickAudioEnabled: false,
    });
  });

  it("playSfx no-ops safely without web audio and tip dismissals persist", async () => {
    Object.defineProperty(globalThis, "AudioContext", {
      configurable: true,
      writable: true,
      value: undefined,
    });
    Object.defineProperty(window, "AudioContext", {
      configurable: true,
      writable: true,
      value: undefined,
    });
    Object.defineProperty(window, "webkitAudioContext", {
      configurable: true,
      writable: true,
      value: undefined,
    });

    const { UiPreferencesProvider, useUiPreferences } = await loadProvider();

    function Harness() {
      const { dismissHostTips, dismissPlayerTips, hostTipsDismissed, playerTipsDismissed, playSfx } =
        useUiPreferences();
      return (
        <>
          <div>
            {String(hostTipsDismissed)}:{String(playerTipsDismissed)}
          </div>
          <button type="button" onClick={() => playSfx("success")}>
            Play
          </button>
          <button type="button" onClick={dismissHostTips}>
            Dismiss Host
          </button>
          <button type="button" onClick={dismissPlayerTips}>
            Dismiss Player
          </button>
        </>
      );
    }

    render(
      <UiPreferencesProvider>
        <Harness />
      </UiPreferencesProvider>
    );

    fireEvent.click(screen.getByRole("button", { name: "Play" }));
    fireEvent.click(screen.getByRole("button", { name: "Dismiss Host" }));
    fireEvent.click(screen.getByRole("button", { name: "Dismiss Player" }));

    expect(screen.getByText("true:true")).toBeInTheDocument();
    expect(JSON.parse(window.localStorage.getItem("mq_ui_prefs_v1") ?? "{}")).toMatchObject({
      hostTipsDismissed: true,
      playerTipsDismissed: true,
    });
  });
});
