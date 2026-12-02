import "server-only";
import { and, desc, eq } from "drizzle-orm";
import type { RunnableConfig } from "@langchain/core/runnables";
import {
  BaseCheckpointSaver,
  type Checkpoint,
  type CheckpointListOptions,
  type CheckpointMetadata,
  type CheckpointTuple,
  type PendingWrite,
  type SerializerProtocol,
} from "@langchain/langgraph-checkpoint";
import { db } from "@/db";
import { deepagentCheckpoints, deepagentCheckpointWrites } from "@/db/schema";

export const MAX_CHECKPOINT_BYTES = 1024 * 1024; // 1 MiB

function encodeTyped(type: string, bytes: Uint8Array): string {
  return JSON.stringify({ type, data: Buffer.from(bytes).toString("base64") });
}

function decodeTyped(raw: string): { type: string; bytes: Uint8Array } {
  const parsed = JSON.parse(raw) as { type: string; data: string };
  return { type: parsed.type, bytes: new Uint8Array(Buffer.from(parsed.data, "base64")) };
}

export class LibSQLCheckpointSaver extends BaseCheckpointSaver {
  constructor(serde?: SerializerProtocol) {
    super(serde);
  }

  async getTuple(config: RunnableConfig): Promise<CheckpointTuple | undefined> {
    const threadId = config.configurable?.thread_id as string | undefined;
    if (!threadId) return undefined;
    const checkpointNs = (config.configurable?.checkpoint_ns as string | undefined) ?? "";
    const checkpointId = config.configurable?.checkpoint_id as string | undefined;

    const rows = checkpointId
      ? await db
          .select()
          .from(deepagentCheckpoints)
          .where(
            and(
              eq(deepagentCheckpoints.threadId, threadId),
              eq(deepagentCheckpoints.checkpointNs, checkpointNs),
              eq(deepagentCheckpoints.checkpointId, checkpointId),
            ),
          )
          .limit(1)
      : await db
          .select()
          .from(deepagentCheckpoints)
          .where(
            and(
              eq(deepagentCheckpoints.threadId, threadId),
              eq(deepagentCheckpoints.checkpointNs, checkpointNs),
            ),
          )
          .orderBy(desc(deepagentCheckpoints.createdAt), desc(deepagentCheckpoints.checkpointId))
          .limit(1);

    const row = rows[0];
    if (!row) return undefined;

    const cpTyped = decodeTyped(row.checkpointJson);
    const metaTyped = decodeTyped(row.metadataJson);
    const checkpoint = (await this.serde.loadsTyped(cpTyped.type, cpTyped.bytes)) as Checkpoint;
    const metadata = (await this.serde.loadsTyped(metaTyped.type, metaTyped.bytes)) as CheckpointMetadata;

    const writeRows = await db
      .select()
      .from(deepagentCheckpointWrites)
      .where(
        and(
          eq(deepagentCheckpointWrites.threadId, threadId),
          eq(deepagentCheckpointWrites.checkpointNs, checkpointNs),
          eq(deepagentCheckpointWrites.checkpointId, row.checkpointId),
        ),
      );

    const pendingWrites = await Promise.all(
      writeRows.map(async (w) => {
        const valTyped = decodeTyped(w.valueJson);
        const value = await this.serde.loadsTyped(valTyped.type, valTyped.bytes);
        return [w.taskId, w.channel, value] as [string, string, unknown];
      }),
    );

    return {
      config: {
        configurable: {
          thread_id: row.threadId,
          checkpoint_ns: row.checkpointNs,
          checkpoint_id: row.checkpointId,
        },
      },
      checkpoint,
      metadata,
      parentConfig: row.parentCheckpointId
        ? {
            configurable: {
              thread_id: row.threadId,
              checkpoint_ns: row.checkpointNs,
              checkpoint_id: row.parentCheckpointId,
            },
          }
        : undefined,
      pendingWrites,
    };
  }

  async *list(config: RunnableConfig, options?: CheckpointListOptions): AsyncGenerator<CheckpointTuple> {
    const threadId = config.configurable?.thread_id as string | undefined;
    if (!threadId) return;
    const checkpointNs = (config.configurable?.checkpoint_ns as string | undefined) ?? "";
    const limit = options?.limit ?? 20;

    const rows = await db
      .select()
      .from(deepagentCheckpoints)
      .where(
        and(
          eq(deepagentCheckpoints.threadId, threadId),
          eq(deepagentCheckpoints.checkpointNs, checkpointNs),
        ),
      )
      .orderBy(desc(deepagentCheckpoints.createdAt), desc(deepagentCheckpoints.checkpointId))
      .limit(limit);

    for (const row of rows) {
      const cpTyped = decodeTyped(row.checkpointJson);
      const metaTyped = decodeTyped(row.metadataJson);
      const checkpoint = (await this.serde.loadsTyped(cpTyped.type, cpTyped.bytes)) as Checkpoint;
      const metadata = (await this.serde.loadsTyped(metaTyped.type, metaTyped.bytes)) as CheckpointMetadata;
      yield {
        config: {
          configurable: {
            thread_id: row.threadId,
            checkpoint_ns: row.checkpointNs,
            checkpoint_id: row.checkpointId,
          },
        },
        checkpoint,
        metadata,
        parentConfig: row.parentCheckpointId
          ? {
              configurable: {
                thread_id: row.threadId,
                checkpoint_ns: row.checkpointNs,
                checkpoint_id: row.parentCheckpointId,
              },
            }
          : undefined,
      };
    }
  }

  async put(
    config: RunnableConfig,
    checkpoint: Checkpoint,
    metadata: CheckpointMetadata,
  ): Promise<RunnableConfig> {
    const threadId = config.configurable?.thread_id as string | undefined;
    if (!threadId) {
      throw new Error("LibSQLCheckpointSaver.put requires configurable.thread_id");
    }
    const checkpointNs = (config.configurable?.checkpoint_ns as string | undefined) ?? "";
    const parentCheckpointId = (config.configurable?.checkpoint_id as string | undefined) ?? null;

    const [cpType, cpBytes] = await this.serde.dumpsTyped(checkpoint);
    const [metaType, metaBytes] = await this.serde.dumpsTyped(metadata);

    const checkpointJson = encodeTyped(cpType, cpBytes);
    const metadataJson = encodeTyped(metaType, metaBytes);

    if (Buffer.byteLength(checkpointJson, "utf8") + Buffer.byteLength(metadataJson, "utf8") > MAX_CHECKPOINT_BYTES) {
      throw new Error(`Checkpoint payload exceeds MAX_CHECKPOINT_BYTES (${MAX_CHECKPOINT_BYTES})`);
    }

    await db
      .insert(deepagentCheckpoints)
      .values({
        threadId,
        checkpointNs,
        checkpointId: checkpoint.id,
        parentCheckpointId,
        type: cpType,
        checkpointJson,
        metadataJson,
      })
      .onConflictDoUpdate({
        target: [deepagentCheckpoints.threadId, deepagentCheckpoints.checkpointNs, deepagentCheckpoints.checkpointId],
        set: {
          parentCheckpointId,
          type: cpType,
          checkpointJson,
          metadataJson,
        },
      });

    return {
      configurable: {
        thread_id: threadId,
        checkpoint_ns: checkpointNs,
        checkpoint_id: checkpoint.id,
      },
    };
  }

  async putWrites(config: RunnableConfig, writes: PendingWrite[], taskId: string): Promise<void> {
    const threadId = config.configurable?.thread_id as string | undefined;
    const checkpointId = config.configurable?.checkpoint_id as string | undefined;
    if (!threadId || !checkpointId) {
      throw new Error("LibSQLCheckpointSaver.putWrites requires thread_id and checkpoint_id");
    }
    const checkpointNs = (config.configurable?.checkpoint_ns as string | undefined) ?? "";

    for (let idx = 0; idx < writes.length; idx++) {
      const [channel, value] = writes[idx];
      const [valType, valBytes] = await this.serde.dumpsTyped(value);
      const valueJson = encodeTyped(valType, valBytes);

      await db
        .insert(deepagentCheckpointWrites)
        .values({
          threadId,
          checkpointNs,
          checkpointId,
          taskId,
          idx,
          channel: String(channel),
          type: valType,
          valueJson,
        })
        .onConflictDoUpdate({
          target: [
            deepagentCheckpointWrites.threadId,
            deepagentCheckpointWrites.checkpointNs,
            deepagentCheckpointWrites.checkpointId,
            deepagentCheckpointWrites.taskId,
            deepagentCheckpointWrites.idx,
          ],
          set: {
            channel: String(channel),
            type: valType,
            valueJson,
          },
        });
    }
  }

  async deleteThread(threadId: string): Promise<void> {
    await db.delete(deepagentCheckpointWrites).where(eq(deepagentCheckpointWrites.threadId, threadId));
    await db.delete(deepagentCheckpoints).where(eq(deepagentCheckpoints.threadId, threadId));
  }
}
