"use client";

import type { HTMLAttributes } from "react";
import clsx from "clsx";

type CardProps = HTMLAttributes<HTMLDivElement>;

export default function Card({ className, ...props }: CardProps) {
  return (
    <div
      className={clsx(
        "rounded-[28px] border border-white/60 bg-white/85 p-6 shadow-xl shadow-slate-900/10 backdrop-blur",
        className
      )}
      {...props}
    />
  );
}
