import Image from "next/image";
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
        background: `radial-gradient(circle at 30% 25%, ${option.palette.shell}, ${option.palette.glow})`,
        boxShadow: `0 0 0 1px ${option.palette.ring}40 inset`,
      }}
      title={name ? `${name} avatar` : option.label}
      aria-hidden="true"
    >
      <div className="relative h-full w-full">
        <Image
          src={option.imagePath}
          alt=""
          fill
          sizes="(max-width: 640px) 48px, 96px"
          className="object-contain object-center p-[4%]"
        />
      </div>
    </div>
  );
}
