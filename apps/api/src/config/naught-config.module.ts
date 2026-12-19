import { Module } from "@nestjs/common";
import { ConfigModule } from "@nestjs/config";
import { NaughtConfigService } from "./naught-config.service.js";

@Module({
  imports: [ConfigModule],
  providers: [NaughtConfigService],
  exports: [NaughtConfigService],
})
export class NaughtConfigModule {}
