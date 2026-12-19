import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { Inject, Injectable } from "@nestjs/common";
import type { Axis } from "@naught/shared";
import { LakeService } from "../lake/lake.service.js";

export interface NotificationLedger {
  readAxisState(axis: Axis): Promise<ReadonlyMap<string, number>>;
  writeAxisState(
    axis: Axis,
    notifiedDrifts: ReadonlyMap<string, number>,
  ): Promise<void>;
}

type StoredLedgerJson = Record<string, Record<string, number>>;

/**
 * Persists the last notified drift per `(axis, subject)` outside `runs/` so
 * unchanged findings never fire a second notification across restarts, while
 * keeping Parquet evidence strictly immutable.
 */
@Injectable()
export class FileNotificationLedger implements NotificationLedger {
  private readonly ledgerPath: string;

  constructor(@Inject(LakeService) lake: LakeService) {
    this.ledgerPath = join(
      dirname(lake.runsDir),
      "notifications",
      "ledger.json",
    );
  }

  /**
   * Reads the map of `subject -> lastNotifiedDrift` for `axis`.
   *
   * @example
   * await ledger.readAxisState('deps');
   */
  async readAxisState(axis: Axis): Promise<ReadonlyMap<string, number>> {
    const all = await this.readAll();
    const entries = Object.entries(all[axis] ?? {}).filter(
      ([, v]) => typeof v === "number",
    );
    return new Map(entries);
  }

  /**
   * Replaces the stored `subject -> lastNotifiedDrift` map for `axis`.
   *
   * @example
   * await ledger.writeAxisState('deps', new Map([['pkg:npm/a@1.0.0', 2]]));
   */
  async writeAxisState(
    axis: Axis,
    notifiedDrifts: ReadonlyMap<string, number>,
  ): Promise<void> {
    const all = await this.readAll();
    all[axis] = Object.fromEntries(notifiedDrifts.entries());
    await mkdir(dirname(this.ledgerPath), { recursive: true });
    await writeFile(this.ledgerPath, `${JSON.stringify(all, null, 2)}\n`);
  }

  private async readAll(): Promise<StoredLedgerJson> {
    try {
      const raw = await readFile(this.ledgerPath, "utf8");
      const parsed: unknown = JSON.parse(raw);
      if (typeof parsed === "object" && parsed !== null) {
        return parsed as StoredLedgerJson;
      }
      return {};
    } catch {
      return {};
    }
  }
}
