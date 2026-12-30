import { useEffect, useState } from "react";
import { convertFileSrc } from "@tauri-apps/api/core";
import dafeiyuImg from "../assets/mascots/dafeiyu.png";
import hajimiImg from "../assets/mascots/hajimi.png";
import xiaozhanImg from "../assets/mascots/xiaozhan.png";
import type { Mascot } from "../types";

const BUILTIN_MAP: Record<string, string> = {
  "builtin:dafeiyu": dafeiyuImg,
  "builtin:hajimi": hajimiImg,
  "builtin:xiaozhan": xiaozhanImg,
};

export function mascotTheme(id: string): string {
  return BUILTIN_MAP[`builtin:${id}`] ? id : "custom";
}

export function resolveMascotImageSrc(mascot: Mascot | undefined): string {
  if (!mascot) return dafeiyuImg;
  const builtin = BUILTIN_MAP[mascot.image_source];
  if (builtin) return builtin;
  if (!mascot.image_source) return dafeiyuImg;
  try {
    return convertFileSrc(mascot.image_source);
  } catch {
    return dafeiyuImg;
  }
}

interface MascotAvatarProps {
  mascot?: Mascot;
  size: number;
  className?: string;
  alt?: string;
}

export function MascotAvatar({ mascot, size, className = "", alt }: MascotAvatarProps) {
  const resolved = resolveMascotImageSrc(mascot);
  const [src, setSrc] = useState(resolved);

  useEffect(() => {
    setSrc(resolved);
  }, [resolved]);

  return (
    <img
      src={src}
      width={size}
      height={size}
      alt={alt ?? mascot?.name ?? "角色立绘"}
      className={className}
      style={{ objectFit: "contain" }}
      draggable={false}
      onError={() => {
        if (src !== dafeiyuImg) {
          setSrc(dafeiyuImg);
        }
      }}
    />
  );
}
