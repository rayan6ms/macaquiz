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
  imagePath: string;
  palette: {
    shell: string;
    glow: string;
    ring: string;
  };
}> = [
  {
    id: "macaw-red",
    label: "Golden Curl",
    description: "A classic banana arc with a warm ripe glow.",
    imagePath: "/avatars/banana-golden-curl.svg",
    palette: {
      shell: "#fff8db",
      glow: "#fde68a",
      ring: "#f59e0b",
    },
  },
  {
    id: "macaw-blue",
    label: "Split Pop",
    description: "A cool-toned split banana with a crisp studio finish.",
    imagePath: "/avatars/banana-split-pop.svg",
    palette: {
      shell: "#eef6ff",
      glow: "#bfdbfe",
      ring: "#60a5fa",
    },
  },
  {
    id: "macaw-gold",
    label: "Crown Bunch",
    description: "A stacked bunch that reads like a tiny winner's crown.",
    imagePath: "/avatars/banana-crown-bunch.svg",
    palette: {
      shell: "#fff7ed",
      glow: "#fdba74",
      ring: "#f59e0b",
    },
  },
  {
    id: "macaw-green",
    label: "Plantain",
    description: "A greener plantain silhouette with a sharper tropical edge.",
    imagePath: "/avatars/banana-plantain.svg",
    palette: {
      shell: "#effdf3",
      glow: "#bbf7d0",
      ring: "#34d399",
    },
  },
  {
    id: "macaw-night",
    label: "Moon Dip",
    description: "A banana with a dark dipped tip for the late-night table.",
    imagePath: "/avatars/banana-moon-dip.svg",
    palette: {
      shell: "#eef2ff",
      glow: "#c7d2fe",
      ring: "#818cf8",
    },
  },
];

const avatarOptionMap = new Map(PLAYER_AVATAR_OPTIONS.map((option) => [option.id, option]));

export function getPlayerAvatarOption(avatar: string | null | undefined) {
  return avatarOptionMap.get((avatar ?? DEFAULT_AVATAR) as PlayerAvatar) ?? PLAYER_AVATAR_OPTIONS[0];
}
