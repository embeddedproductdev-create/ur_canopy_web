import type {
  EnergyMeterAckPacket,
  MeterIdentity,
  ParameterCatalogEntry,
  RegisterDefinition,
} from "@energy/contracts";

export interface TenantSiteScope {
  tenantId: string | null;
  siteId: string | null;
}

export interface EnergyMeterRecord extends MeterIdentity, TenantSiteScope {
  meterId: string;
  registerTemplate: RegisterDefinition[];
}

export interface ReadingDocument extends TenantSiteScope, MeterIdentity {
  meterId: string;
  JsonPacketID: number;
  MsgSeqNo?: number | string;
  receivedAt: Date;
  values: Record<string, number | null>;
  [key: string]: unknown;
}

export interface DuplicatePacket extends TenantSiteScope, MeterIdentity {
  MsgSeqNo: number | string;
  payloadHash: string;
  receivedAt: Date;
  firstSeenAt: Date;
}

export interface IngestStore {
  findGatewayScope(GwySerNo: string): Promise<TenantSiteScope | null>;
  insertRawPacket(document: Record<string, unknown>): Promise<void>;
  insertDeadLetter(document: Record<string, unknown>): Promise<void>;
  findMeter(identity: MeterIdentity): Promise<EnergyMeterRecord | null>;
  findParameterCatalog(
    scope: TenantSiteScope,
  ): Promise<ParameterCatalogEntry[]>;
  acknowledgeMeterCommand(
    packet: EnergyMeterAckPacket,
    receivedAt: Date,
  ): Promise<boolean>;
  claimDuplicate(packet: DuplicatePacket): Promise<boolean>;
  releaseDuplicate(packet: DuplicatePacket): Promise<void>;
  insertReadings(documents: ReadingDocument[]): Promise<void>;
  close(): Promise<void>;
}
