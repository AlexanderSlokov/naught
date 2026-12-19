import { Module } from "@nestjs/common";
import { NaughtConfigModule } from "../config/naught-config.module.js";
import { LakeModule } from "../lake/lake.module.js";
import { NotificationEvaluator } from "./notification-evaluator.js";
import { FileNotificationLedger } from "./notification-ledger.js";
import {
  NOTIFICATION_CHANNEL,
  NOTIFICATION_LEDGER,
} from "./notification.types.js";
import {
  FetchWebhookHttpSender,
  WEBHOOK_HTTP_SENDER,
  WebhookNotificationChannel,
} from "./webhook-channel.js";

@Module({
  imports: [LakeModule, NaughtConfigModule],
  providers: [
    { provide: NOTIFICATION_LEDGER, useClass: FileNotificationLedger },
    { provide: WEBHOOK_HTTP_SENDER, useClass: FetchWebhookHttpSender },
    { provide: NOTIFICATION_CHANNEL, useClass: WebhookNotificationChannel },
    NotificationEvaluator,
  ],
  exports: [NotificationEvaluator],
})
export class NotificationsModule {}
