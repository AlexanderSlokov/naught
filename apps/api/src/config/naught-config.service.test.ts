import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ConfigService } from "@nestjs/config";
import { NaughtConfigService } from "./naught-config.service.js";

class FakeConfigEnv {
  constructor(private readonly values: Record<string, string>) {}

  get(key: string): string | undefined {
    return this.values[key];
  }
}

describe("NaughtConfigService", () => {
  let dir: string;
  let configPath: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "naught-config-"));
    configPath = join(dir, "naught.config.json");
    const axes = {
      deps: { targets: ["pnpm-lock.yaml"], cron: "0 6 * * *" },
      image: { enabled: false, targets: ["node:22", "a.image.json"] },
    };
    await writeFile(configPath, JSON.stringify({ version: 1, axes }));
  });

  afterEach(() => rm(dir, { recursive: true, force: true }));

  function load(env: Record<string, string> = {}): NaughtConfigService {
    const values = { NAUGHT_CONFIG_PATH: configPath, ...env };
    return new NaughtConfigService(
      new FakeConfigEnv(values) as unknown as ConfigService,
    );
  }

  it("resolves a relative lockfile against the config file, not the process directory", () => {
    expect(load().configuredScope("deps")?.targets).toEqual([
      join(dir, "pnpm-lock.yaml"),
    ]);
  });

  it("leaves registry references alone and resolves image descriptor files", async () => {
    const axes = { image: { targets: ["node:22", "a.image.json"] } };
    await writeFile(configPath, JSON.stringify({ version: 1, axes }));
    expect(load().configuredScope("image")?.targets).toEqual([
      "node:22",
      join(dir, "a.image.json"),
    ]);
  });

  it("lets NAUGHT_SCHEDULE_CRON override the file but not a disabled axis", () => {
    expect(load().cronFor("deps")).toBe("0 6 * * *");
    const overridden = load({ NAUGHT_SCHEDULE_CRON: "*/5 * * * *" });
    expect(overridden.cronFor("deps")).toBe("*/5 * * * *");
    expect(overridden.cronFor("image")).toBeNull();
    expect(overridden.isDisabled("image")).toBe(true);
  });

  it("refuses an explicit path that does not exist", () => {
    expect(() =>
      load({ NAUGHT_CONFIG_PATH: join(dir, "absent.json") }),
    ).toThrow(/absent\.json" does not exist/);
  });
});
