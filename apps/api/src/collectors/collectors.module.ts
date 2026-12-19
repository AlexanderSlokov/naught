import { Module } from "@nestjs/common";
import { DepsOsvCollector } from "./deps-osv.collector.js";
import { CollectorRegistry } from "./collector.registry.js";
import { HttpOsvClient, OSV_CLIENT } from "./osv-client.js";
import { ImageRegistryCollector } from "./image-registry.collector.js";
import {
  FetchRegistryHttpTransport,
  HttpOciRegistryClient,
  OCI_REGISTRY_CLIENT,
  REGISTRY_HTTP_TRANSPORT,
} from "./oci-registry-client.js";

/**
 * One module, one provider per collector. Adding an axis means adding a file
 * here and nothing anywhere else — the reason this stack has dependency
 * injection at all.
 */
@Module({
  providers: [
    { provide: OSV_CLIENT, useClass: HttpOsvClient },
    { provide: REGISTRY_HTTP_TRANSPORT, useClass: FetchRegistryHttpTransport },
    { provide: OCI_REGISTRY_CLIENT, useClass: HttpOciRegistryClient },
    DepsOsvCollector,
    ImageRegistryCollector,
    CollectorRegistry,
  ],
  exports: [CollectorRegistry],
})
export class CollectorsModule {}
