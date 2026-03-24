export const PLAYER_AVATARS = [
  "macaw-red",
  "macaw-blue",
  "macaw-gold",
  "macaw-green",
  "macaw-night",
] as const;

export type PlayerAvatar = (typeof PLAYER_AVATARS)[number];

export const DEFAULT_AVATAR: PlayerAvatar = "macaw-red";

export const PLAYER_AVATAR_OPTIONS: Array<{
  id: PlayerAvatar;
  label: string;
  description: string;
  palette: {
    shell: string;
    face: string;
    wing: string;
    beak: string;
    eye: string;
    ring: string;
  };
}> = [
  {
    id: "macaw-red",
    label: "Scarlet",
    description: "Warm reds with a bright golden beak.",
    palette: {
      shell: "#fff1f2",
      face: "#fecdd3",
      wing: "#ef4444",
      beak: "#f59e0b",
      eye: "#1f2937",
      ring: "#fb7185",
    },
  },
  {
    id: "macaw-blue",
    label: "Azure",
    description: "Ocean blues with a cool silver face.",
    palette: {
      shell: "#eff6ff",
      face: "#bfdbfe",
      wing: "#2563eb",
      beak: "#fbbf24",
      eye: "#0f172a",
      ring: "#60a5fa",
    },
  },
  {
    id: "macaw-gold",
    label: "Sunburst",
    description: "Golden plumage with a coral accent.",
    palette: {
      shell: "#fffbeb",
      face: "#fde68a",
      wing: "#f59e0b",
      beak: "#fb7185",
      eye: "#1f2937",
      ring: "#fbbf24",
    },
  },
  {
    id: "macaw-green",
    label: "Canopy",
    description: "Tropical greens with a mint face.",
    palette: {
      shell: "#ecfdf5",
      face: "#a7f3d0",
      wing: "#10b981",
      beak: "#f59e0b",
      eye: "#0f172a",
      ring: "#34d399",
    },
  },
  {
    id: "macaw-night",
    label: "Midnight",
    description: "Deep indigo tones with a moonlit face.",
    palette: {
      shell: "#eef2ff",
      face: "#c7d2fe",
      wing: "#312e81",
      beak: "#f59e0b",
      eye: "#020617",
      ring: "#818cf8",
    },
  },
];

const avatarOptionMap = new Map(PLAYER_AVATAR_OPTIONS.map((option) => [option.id, option]));

export function getPlayerAvatarOption(avatar: string | null | undefined) {
  return avatarOptionMap.get((avatar ?? DEFAULT_AVATAR) as PlayerAvatar) ?? PLAYER_AVATAR_OPTIONS[0];
}
