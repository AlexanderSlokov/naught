import { describe, expect, it } from "vitest";
import { EMPTY_NAUGHT_CONFIG, parseNaughtConfigText } from "./config.js";

describe("parseNaughtConfigText", () => {
  it("parses valid axis scopes, schedules, and webhook configuration", () => {
    const parsed = parseNaughtConfigText(
      JSON.stringify({
        version: 1,
        axes: {
          deps: {
            targets: ["/app/pnpm-lock.yaml"],
            cron: "0 6 * * *",
            driftThreshold: 2,
          },
          image: {
            enabled: false,
            targets: ["ghcr.io/naught/api:0.2.0"],
          },
        },
        notifications: {
          webhookUrl: "https://hooks.example.com/naught",
        },
      }),
      "/etc/naught.config.json",
    );

    expect(parsed.axes.deps?.enabled).toBe(true);
    expect(parsed.axes.deps?.targets).toEqual(["/app/pnpm-lock.yaml"]);
    expect(parsed.axes.deps?.cron).toBe("0 6 * * *");
    expect(parsed.axes.deps?.driftThreshold).toBe(2);
    expect(parsed.axes.image?.enabled).toBe(false);
    expect(parsed.notifications.webhookUrl).toBe(
      "https://hooks.example.com/naught",
    );
  });

  it("rejects superseded operational axes with a descriptive error", () => {
    expect(() =>
      parseNaughtConfigText(
        JSON.stringify({
          version: 1,
          axes: { placement: { targets: ["cluster-a"] } },
        }),
        "naught.config.json",
      ),
    ).toThrow(/Invalid NaughtConfig in naught\.config\.json/);
  });

  it("rejects a misspelled key instead of ignoring it", () => {
    const misspelled = {
      version: 1,
      notifications: { webhookURL: "https://hooks.example.com/naught" },
    };
    expect(() =>
      parseNaughtConfigText(JSON.stringify(misspelled), "naught.config.json"),
    ).toThrow(/webhookURL/);
  });

  it("rejects malformed JSON and names the source path", () => {
    expect(() => parseNaughtConfigText("{not-json", "bad.json")).toThrow(
      /Cannot parse JSON in bad\.json/,
    );
  });

  it("provides an empty default configuration with version 1", () => {
    expect(EMPTY_NAUGHT_CONFIG).toEqual({
      version: 1,
      axes: {},
      notifications: { webhookUrl: null },
    });
  });
});
