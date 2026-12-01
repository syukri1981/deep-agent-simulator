import "server-only";
import { desc } from "drizzle-orm";
import { db } from "@/db";
import { visitors } from "@/db/schema";
import { ensureSeed } from "@/db/seed";
import { toVisitor } from "@/lib/data";

/** Server-only front-desk record; access codes are never part of the shared VisitorDTO. */
export interface VisitorLogRecord {
  visitor: ReturnType<typeof toVisitor>;
  accessCode: string | null;
  accessExpiresAt: Date | null;
  accessExpired: boolean;
}

export async function getVisitorLog(): Promise<VisitorLogRecord[]> {
  await ensureSeed();
  const now = Date.now();
  const rows = await db.select().from(visitors).orderBy(desc(visitors.checkedInAt), desc(visitors.id)).limit(500);
  return rows.map((row) => ({
    visitor: toVisitor(row),
    accessCode: row.checkedOutAt ? null : row.accessCode,
    accessExpiresAt: row.checkedOutAt ? null : row.accessExpiresAt,
    accessExpired: !row.checkedOutAt && row.accessExpiresAt !== null && row.accessExpiresAt.getTime() <= now,
  }));
}
