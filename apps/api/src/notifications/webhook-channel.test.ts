import { describe, expect, it } from "vitest";
import type { ConfigService } from "@nestjs/config";
import { NaughtConfigService } from "../config/naught-config.service.js";
import type { DriftNotification } from "./notification.types.js";
import {
  WebhookNotificationChannel,
  type WebhookHttpSender,
} from "./webhook-channel.js";

class FakeWebhookEnv {
  get(key: string): string | undefined {
    return key === "NAUGHT_WEBHOOK_URL"
      ? "https://hooks.example.com/services/T0/secret-part"
      : undefined;
  }
}

class RefusingWebhookSender implements WebhookHttpSender {
  async postJson(): Promise<number> {
    return 500;
  }
}

const NOTIFICATION: DriftNotification = {
  axis: "deps",
  runId: "66666666-6666-4666-8666-000000000001",
  observedAt: "2026-12-19T10:00:00.000Z",
  coverage: { observed: 1, expected: 1, coverage: 1 },
  threshold: 1,
  openFindings: 1,
  affectedContainerCount: 1,
  events: [],
  decisionRequested: "Review.",
};

describe("WebhookNotificationChannel", () => {
  it("names the host and not the secret path when a delivery fails", async () => {
    const config = new NaughtConfigService(
      new FakeWebhookEnv() as unknown as ConfigService,
    );
    const channel = new WebhookNotificationChannel(
      config,
      new RefusingWebhookSender(),
    );
    const failure = await channel.deliver(NOTIFICATION).catch(String);
    expect(failure).toContain("https://hooks.example.com responded");
    expect(failure).not.toContain("secret-part");
  });
});
