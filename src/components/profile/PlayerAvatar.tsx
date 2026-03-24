"use client";

import clsx from "clsx";
import { DEFAULT_AVATAR, getPlayerAvatarOption } from "../../lib/identity/avatars";

type PlayerAvatarProps = {
  avatar?: string | null;
  name?: string;
  size?: "sm" | "md" | "lg" | "xl";
  className?: string;
};

const sizeClasses = {
  sm: "h-9 w-9",
  md: "h-11 w-11",
  lg: "h-16 w-16",
  xl: "h-24 w-24",
};

export default function PlayerAvatar({
  avatar = DEFAULT_AVATAR,
  name,
  size = "md",
  className,
}: PlayerAvatarProps) {
  const option = getPlayerAvatarOption(avatar);

  return (
    <div
      className={clsx(
        "relative inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full border border-white/70 shadow-sm",
        sizeClasses[size],
        className
      )}
      style={{
        background: `radial-gradient(circle at 30% 25%, ${option.palette.shell}, ${option.palette.face})`,
        boxShadow: `0 0 0 1px ${option.palette.ring}40 inset`,
      }}
      title={name ? `${name} avatar` : option.label}
      aria-hidden="true"
    >
      <svg viewBox="0 0 64 64" className="h-[88%] w-[88%]" fill="none">
        <circle cx="32" cy="32" r="30" fill={option.palette.shell} />
        <path
          d="M16 42C16 27.641 27.641 16 42 16H48V48H22C18.686 48 16 45.314 16 42Z"
          fill={option.palette.wing}
        />
        <path
          d="M17 40C17 27.85 26.85 18 39 18H44V46H23C19.686 46 17 43.314 17 40Z"
          fill={option.palette.face}
          fillOpacity="0.92"
        />
        <path
          d="M39 26C46.18 26 52 31.82 52 39V45H39C31.82 45 26 39.18 26 32C26 28.686 28.686 26 32 26H39Z"
          fill={option.palette.wing}
        />
        <path
          d="M41 28C46.523 28 51 32.477 51 38V43H41C35.477 43 31 38.523 31 33C31 30.239 33.239 28 36 28H41Z"
          fill="white"
          fillOpacity="0.86"
        />
        <circle cx="38" cy="31" r="3.6" fill={option.palette.eye} />
        <circle cx="36.8" cy="29.9" r="1" fill="white" />
        <path
          d="M48 36C54.627 36 60 39.134 60 43C60 46.866 54.627 50 48 50C44.134 50 41 46.866 41 43C41 39.134 44.134 36 48 36Z"
          fill={option.palette.beak}
        />
        <path d="M41 40.5C44.2 40.5 46.8 43.1 46.8 46.3V48H38V43.5C38 41.843 39.343 40.5 41 40.5Z" fill={option.palette.wing} fillOpacity="0.92" />
      </svg>
    </div>
  );
}
