import { Module } from "@nestjs/common";
import { BullModule } from "@nestjs/bullmq";
import { NaughtConfigModule } from "../config/naught-config.module.js";
import { NaughtConfigService } from "../config/naught-config.service.js";
import { LakeModule } from "../lake/lake.module.js";
import { CollectorsModule } from "../collectors/collectors.module.js";
import { CollectorRegistry } from "../collectors/collector.registry.js";
import { NotificationsModule } from "../notifications/notifications.module.js";
import { BullRunQueue } from "./bull-run-queue.js";
import { CollectionScheduler } from "./collection-scheduler.js";
import { CollectionProcessor } from "./collection.processor.js";
import { CollectionStarter } from "./collection-starter.js";
import { LakeManifestStore } from "./lake-manifest-store.js";
import { RunBroadcaster } from "./run-broadcaster.js";
import { RunsController } from "./runs.controller.js";
import { COLLECTION_QUEUE } from "./run-queue.js";

/**
 * Starting a run from the interface or cron schedule: a producer on the
 * request path, a worker beside it, and a socket telling the operator what
 * happened.
 *
 * `CollectionStarter` is built by a factory rather than decorated, because it
 * holds the refusal logic and has to be constructible in a test without a
 * Redis, a lake, or Nest.
 */
@Module({
  imports: [
    LakeModule,
    CollectorsModule,
    NaughtConfigModule,
    NotificationsModule,
    BullModule.registerQueue({ name: COLLECTION_QUEUE }),
  ],
  controllers: [RunsController],
  providers: [
    BullRunQueue,
    CollectionProcessor,
    CollectionScheduler,
    LakeManifestStore,
    RunBroadcaster,
    {
      provide: CollectionStarter,
      inject: [
        CollectorRegistry,
        LakeManifestStore,
        BullRunQueue,
        NaughtConfigService,
      ],
      useFactory: (
        collectors: CollectorRegistry,
        manifests: LakeManifestStore,
        queue: BullRunQueue,
        scopeConfig: NaughtConfigService,
      ) => new CollectionStarter(collectors, manifests, queue, scopeConfig),
    },
  ],
})
export class RunsModule {}
