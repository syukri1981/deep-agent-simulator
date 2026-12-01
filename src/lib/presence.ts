import "server-only";
import { and, eq, gt } from "drizzle-orm";
import { db } from "@/db";
import { agents, employeeAccounts, employeePresence } from "@/db/schema";

/** Heartbeats older than this are ignored, so a closed tab disappears on its own. */
export const PRESENCE_TTL_MS = 15_000;
/** World bounds shared with the scene clamps; slightly wider to tolerate drift. */
export const PRESENCE_BOUNDS = { x: 30, zMin: -25, zMax: 30 } as const;
const round3 = (value: number) => Math.round(value * 1000) / 1000;

/** Normalize any finite angle into (-180°, 180°]. */
export function normalizeYaw(yaw: number): number {
  const tau = Math.PI * 2;
  let value = yaw % tau;
  if (value > Math.PI) value -= tau;
  if (value <= -Math.PI) value += tau;
  return value;
}

export interface PresenceSample {
  /** World x of the human avatar. */
  x: number;
  z: number;
  yaw: number;
  moving: boolean;
  /** World position of the employee's assistant bot, which accompanies them. */
  botX: number;
  botZ: number;
  botYaw: number;
}

export interface RemotePresence extends PresenceSample {
  /** Opaque numeric key for rendering (the employee_accounts row id). Not the employee uuid. */
  key: number;
  fullName: string;
  gender: string;
  department: string;
  title: string;
  shirtColor: string;
  hairColor: string;
  accent: string;
  /** The linked assistant bot, which the scene repositions to match the employee. */
  botId: number;
  botName: string;
}

/** Coerce an untrusted JSON payload into a clamped sample, or null when it is not usable. */
export function parsePresenceSample(body: unknown): PresenceSample | null {
  if (!body || typeof body !== "object") return null;
  const input = body as Record<string, unknown>;
  const num = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : null);
  const x = num(input.x);
  const z = num(input.z);
  const yaw = num(input.yaw);
  const botX = num(input.botX);
  const botZ = num(input.botZ);
  const botYaw = num(input.botYaw);
  if ([x, z, yaw, botX, botZ, botYaw].some((value) => value === null)) return null;
  const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));
  return {
    x: clamp(round3(x!), -PRESENCE_BOUNDS.x, PRESENCE_BOUNDS.x),
    z: clamp(round3(z!), PRESENCE_BOUNDS.zMin, PRESENCE_BOUNDS.zMax),
    yaw: round3(normalizeYaw(yaw!)),
    moving: input.moving === true,
    botX: clamp(round3(botX!), -PRESENCE_BOUNDS.x, PRESENCE_BOUNDS.x),
    botZ: clamp(round3(botZ!), PRESENCE_BOUNDS.zMin, PRESENCE_BOUNDS.zMax),
    botYaw: round3(normalizeYaw(botYaw!)),
  };
}

/** Upsert the caller's presence row (callers are authenticated employee sessions). */
export async function upsertPresence(accountId: number, sample: PresenceSample): Promise<void> {
  const now = new Date();
  await db
    .insert(employeePresence)
    .values({ employeeAccountId: accountId, ...sample, updatedAt: now })
    .onConflictDoUpdate({ target: employeePresence.employeeAccountId, set: { ...sample, updatedAt: now } });
}

/** Remove the caller's presence row (sign-out / tab close). */
export async function clearPresence(accountId: number): Promise<void> {
  await db.delete(employeePresence).where(eq(employeePresence.employeeAccountId, accountId));
}

/**
 * Live presences joined with the display fields the scene needs. Deactivated or deleted accounts
 * never appear (inner join on is_active = 1); rows older than the TTL are ignored.
 */
export async function getActivePresences({ excludeAccountId }: { excludeAccountId?: number } = {}): Promise<RemotePresence[]> {
  const cutoff = new Date(Date.now() - PRESENCE_TTL_MS);
  const rows = await db
    .select({
      key: employeePresence.employeeAccountId,
      fullName: employeeAccounts.fullName,
      gender: employeeAccounts.gender,
      department: employeeAccounts.department,
      title: employeeAccounts.title,
      shirtColor: employeeAccounts.shirtColor,
      hairColor: employeeAccounts.hairColor,
      accent: employeeAccounts.accent,
      botId: agents.id,
      botName: agents.name,
      x: employeePresence.x,
      z: employeePresence.z,
      yaw: employeePresence.yaw,
      moving: employeePresence.moving,
      botX: employeePresence.botX,
      botZ: employeePresence.botZ,
      botYaw: employeePresence.botYaw,
    })
    .from(employeePresence)
    .innerJoin(employeeAccounts, and(eq(employeeAccounts.id, employeePresence.employeeAccountId), eq(employeeAccounts.isActive, true)))
    .innerJoin(agents, eq(agents.id, employeeAccounts.agentId))
    .where(gt(employeePresence.updatedAt, cutoff));
  return excludeAccountId === undefined ? rows : rows.filter((row) => row.key !== excludeAccountId);
}
