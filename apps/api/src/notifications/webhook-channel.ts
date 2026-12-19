import { Inject, Injectable, Optional } from "@nestjs/common";
import { NaughtConfigService } from "../config/naught-config.service.js";
import type {
  DriftNotification,
  NotificationChannel,
} from "./notification.types.js";

export interface WebhookHttpSender {
  postJson(url: string, payload: DriftNotification): Promise<number>;
}

export const WEBHOOK_HTTP_SENDER = Symbol("naught.webhook-http-sender");

@Injectable()
export class FetchWebhookHttpSender implements WebhookHttpSender {
  async postJson(url: string, payload: DriftNotification): Promise<number> {
    const res = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(15_000),
    });
    return res.status;
  }
}

/**
 * Delivers consolidated drift notifications over HTTP POST to the configured
 * operator webhook URL (`NAUGHT_WEBHOOK_URL` or `naught.config.json`).
 */
@Injectable()
export class WebhookNotificationChannel implements NotificationChannel {
  constructor(
    @Inject(NaughtConfigService) private readonly config: NaughtConfigService,
    @Optional()
    @Inject(WEBHOOK_HTTP_SENDER)
    private readonly sender: WebhookHttpSender = new FetchWebhookHttpSender(),
  ) {}

  /**
   * Returns `true` when an operator webhook URL is configured.
   *
   * @example
   * channel.isEnabled();
   */
  isEnabled(): boolean {
    return this.config.webhookUrl() !== null;
  }

  /**
   * Sends `notification` as JSON to the configured webhook endpoint.
   *
   * @example
   * await channel.deliver(notification);
   */
  async deliver(notification: DriftNotification): Promise<void> {
    const url = this.config.webhookUrl();
    if (url === null) return;
    const status = await this.sender.postJson(url, notification);
    if (status < 200 || status >= 300) {
      // Origin only. The path of a Slack or Discord webhook URL is its secret,
      // and this message goes to the log.
      throw new Error(
        `Notification webhook at ${new URL(url).origin} responded with HTTP ${status}; expected 2xx`,
      );
    }
  }
}
