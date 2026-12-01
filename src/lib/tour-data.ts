import { asc, eq } from "drizzle-orm";
import { db } from "@/db";
import { agents, assistantSettings } from "@/db/schema";
import { ensureSeed } from "@/db/seed";
import { defaultOfficeLayout, normalizeOfficeLayout, type OfficeLayoutConfig } from "@/lib/office-layout";
import { deriveRank, isRank } from "@/lib/hierarchy";
import type { Tier, TourAgentDTO, Venue } from "@/lib/types";

const TIERS: Tier[] = ["c_level", "management", "employee", "concierge", "security"];

export interface GuestTourProjection {
  /** Roster and schedule fields used by the 3D scene; no model, persona, or skill data. */
  agents: TourAgentDTO[];
  /** Saved floor plan only; projects, finances, contexts and chat history are not loaded. */
  layout: OfficeLayoutConfig;
}

/** Read only the reduced roster and saved office layout required for a guard-approved tour. */
export async function getGuestTourProjection(): Promise<GuestTourProjection> {
  await ensureSeed();
  const [rows, layoutRows] = await Promise.all([
    db.select({
      id: agents.id,
      name: agents.name,
      title: agents.title,
      tier: agents.tier,
      rank: agents.rank,
      department: agents.department,
      room: agents.room,
      deskIndex: agents.deskIndex,
      gender: agents.gender,
      avatar: agents.avatar,
      accent: agents.accent,
      shirtColor: agents.shirtColor,
      hairColor: agents.hairColor,
      isOwner: agents.isOwner,
      shiftStartMin: agents.shiftStartMin,
      breakStartMin: agents.breakStartMin,
      workMinutes: agents.workMinutes,
      breakMinutes: agents.breakMinutes,
      overtimeMinutes: agents.overtimeMinutes,
      lunchVenue: agents.lunchVenue,
      breakfast: agents.breakfast,
      smoker: agents.smoker,
    }).from(agents).where(eq(agents.isRetired, false)).orderBy(asc(agents.sortOrder), asc(agents.id)),
    db.select({ value: assistantSettings.value }).from(assistantSettings)
      .where(eq(assistantSettings.key, "office_layout")).limit(1),
  ]);

  const tourAgents: TourAgentDTO[] = rows.map((row) => ({
    id: row.id,
    name: row.name,
    title: row.title,
    tier: TIERS.includes(row.tier as Tier) ? row.tier as Tier : "employee",
    rank: isRank(row.rank) ? row.rank : deriveRank(row.tier, row.isOwner),
    department: row.department,
    room: row.room,
    deskIndex: row.deskIndex,
    gender: row.gender,
    avatar: row.avatar,
    accent: row.accent,
    shirtColor: row.shirtColor,
    hairColor: row.hairColor,
    isOwner: row.isOwner,
    shiftStartMin: row.shiftStartMin,
    breakStartMin: row.breakStartMin,
    workMinutes: row.workMinutes,
    breakMinutes: row.breakMinutes,
    overtimeMinutes: row.overtimeMinutes,
    lunchVenue: (row.lunchVenue === "restaurant" ? "restaurant" : "cafeteria") as Venue,
    breakfast: row.breakfast,
    smoker: row.smoker,
  }));

  let layout = defaultOfficeLayout();
  try {
    const saved = layoutRows[0]?.value;
    if (saved) layout = normalizeOfficeLayout(JSON.parse(saved));
  } catch {
    // A malformed layout falls back to the safe built-in visitor route without exposing data.
  }
  return { agents: tourAgents, layout };
}
