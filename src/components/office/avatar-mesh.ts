import * as THREE from "three";
import { hexToInt, resolveAvatar, resolveBotOutfitColors } from "@/lib/avatar";
import type { AgentDTO } from "@/lib/types";

export type AvatarAgent = Pick<
  AgentDTO,
  "id" | "gender" | "avatar" | "accent" | "isOwner" | "tier"
> & {
  shirtColor?: string;
  hairColor?: string;
};

const uniform = {
  c_level: 0x1f3b33,
  management: 0x3d7c86,
  employee: 0x56c9a0,
  security: 0x26334d,
  concierge: 0xf2faf6,
};
type Box = (
  parent: THREE.Object3D,
  w: number,
  h: number,
  d: number,
  color: number,
  x: number,
  y: number,
  z: number,
) => void;

/** All dimensions are local to the swaying group; +Z faces the nameplate camera. */
export function buildHumanAvatar(
  parent: THREE.Group,
  a: AvatarAgent,
  style: string | undefined,
  box: Box,
) {
  const l = resolveAvatar(a);
  const outfit = resolveBotOutfitColors(a, style);
  const accent = hexToInt(outfit.tie, 0x4fcb9b);
  const cloth = hexToInt(outfit.shirt, uniform[a.tier]);
  const hairHex = hexToInt(outfit.hair, l.hair);

  const body = new THREE.Group();
  parent.add(body);
  body.scale.y =
    l.height / (a.isOwner ? 1.85 : a.tier === "security" ? 1.8 : 1.74);
  const part = (
    w: number,
    h: number,
    d: number,
    c: number,
    x: number,
    y: number,
    z = 0,
  ) => box(body, w, h, d, c, x, y, z);
  const dark = 0x29343b;
  const isFem = a.gender === "feminine";
  const w = l.shoulders;
  for (const side of [-1, 1]) {
    part(0.16, 0.15, 0.27, dark, side * 0.105, 0.075, 0.035); // shoes and trousers
    part(0.16, 0.52, 0.2, isFem ? l.skin : 0x39464d, side * 0.105, 0.4);
    part(0.12, 0.29, 0.2, cloth, side * (w / 2 + 0.055), 1.06);
    part(0.1, 0.19, 0.15, l.skin, side * (w / 2 + 0.055), 0.82);
  }
  part(w, 0.51, 0.28, cloth, 0, 0.975);
  part(
    w + (isFem || l.cut === "tunic" ? 0.08 : 0),
    isFem ? 0.24 : l.cut === "tunic" ? 0.18 : 0.09,
    isFem ? 0.34 : 0.29,
    isFem ? dark : cloth,
    0,
    isFem ? 0.68 : 0.72,
  );
  part(
    isFem ? 0.14 : l.cut === "jacket" ? 0.045 : w,
    0.04,
    isFem || l.cut === "jacket" ? 0.02 : 0.29,
    accent,
    0,
    1.16,
    isFem || l.cut === "jacket" ? 0.15 : 0,
  );
  if (l.cut === "jacket" && !isFem) part(0.026, 0.39, 0.015, accent, 0, 0.95, 0.147);
  part(0.15, 0.14, 0.17, l.skin, 0, 1.26);
  part(l.face, 0.36, 0.32, l.skin, 0, 1.48);
  for (const side of [-1, 1])
    part(0.034, 0.038, 0.018, 0x332c2d, side * 0.085, 1.52, 0.162);
  part(0.084, 0.018, 0.012, 0x925f53, 0, 1.39, 0.164);
  part(l.face + 0.027, 0.12, 0.35, hairHex, 0, 1.68);
  part(l.face + 0.02, isFem ? 0.38 : 0.2, 0.09, hairHex, 0, isFem ? 1.46 : 1.56, -0.13);
  if (l.hairstyle === "bob" || isFem)
    for (const side of [-1, 1])
      part(0.055, isFem ? 0.34 : 0.25, 0.24, hairHex, (side * l.face) / 2, isFem ? 1.46 : 1.51);
  if (l.hairstyle === "sweep")
    part(0.2, 0.08, 0.08, hairHex, -0.065, 1.61, 0.15);
  if (l.hairstyle === "bun" || isFem) part(0.16, 0.16, 0.16, hairHex, 0, 1.65, -0.2);
  if (a.tier === "security") {
    part(0.44, 0.095, 0.36, uniform.security, 0, 1.7525);
    part(0.45, 0.033, 0.19, uniform.security, 0, 1.71, 0.16);
    part(0.08, 0.09, 0.022, 0xe2c15a, 0.13, 1.13, 0.15);
  }
  if (a.tier === "concierge")
    part(l.face + 0.07, 0.052, 0.37, 0x64e3b6, 0, 1.625);
  if (a.isOwner)
    for (const side of [-1, 1]) {
      part(0.35, 0.028, 0.028, 0xe4bb52, 0, 1.836, side * 0.13);
      part(0.028, 0.028, 0.26, 0xe4bb52, side * 0.16, 1.836);
    }
}
