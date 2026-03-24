// @vitest-environment jsdom

import { waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import LegacyJoinRedirect from "../../src/app/room/join/page";
import LegacyCreateRedirect from "../../src/app/room/new/page";
import RoomPlayRedirect from "../../src/app/room/[code]/play/page";
import { mockNextNavigation } from "../helpers/nextNavigation";
import { renderWithProviders } from "../helpers/render";

describe("legacy room redirects", () => {
  beforeEach(() => {
    mockNextNavigation();
  });

  it("/room/new redirects to /create", async () => {
    const { router } = mockNextNavigation();

    renderWithProviders(<LegacyCreateRedirect />);

    await waitFor(() => {
      expect(router.replace).toHaveBeenCalledWith("/create");
    });
  });

  it("/room/join redirects to /join", async () => {
    const { router } = mockNextNavigation();

    renderWithProviders(<LegacyJoinRedirect />);

    await waitFor(() => {
      expect(router.replace).toHaveBeenCalledWith("/join");
    });
  });

  it("/room/[code]/play redirects to the canonical room route", async () => {
    const { router } = mockNextNavigation({ params: { code: "ab12" } });

    renderWithProviders(<RoomPlayRedirect />);

    await waitFor(() => {
      expect(router.replace).toHaveBeenCalledWith("/room/AB12");
    });
  });
});
