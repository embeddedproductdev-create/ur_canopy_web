import type {
  MeterCommandAcknowledgement,
  MeterIdentity,
  NodeType,
  Rs485NodeType,
  NodeHeartbeatPacket,
  PublishPeriodConfigAckPacket,
  ParameterCatalogEntry,
  RegisterDefinition,
} from "@energy/contracts";

export interface TenantSiteScope {
  tenantId: string | null;
  siteId: string | null;
}

export interface NodeProvisionUpdate extends TenantSiteScope {
  GwySerNo: string;
  NodeSerNo: string;
  ElementAddr: number;
  NodeType: NodeType;
  receivedAt: Date;
  ErrorCode: number;
  ErrorMsg: string;
}

export interface NodeHeartbeatUpdate extends TenantSiteScope {
  heartbeat: NodeHeartbeatPacket;
  receivedAt: Date;
}

export interface NodePublishPeriodAckUpdate extends TenantSiteScope {
  packet: PublishPeriodConfigAckPacket;
  receivedAt: Date;
}

export interface EnergyMeterRecord extends MeterIdentity, TenantSiteScope {
  meterId: string;
  ElementAddr?: number;
  NodeType?: Rs485NodeType;
  registerTemplate: RegisterDefinition[];
}

export interface ReadingDocument extends TenantSiteScope, MeterIdentity {
  meterId: string;
  ElementAddr: number;
  NodeType: Rs485NodeType;
  Label: string;
  JsonPacketID: number;
  MsgSeqNo?: number | string;
  receivedAt: Date;
  values: Record<string, number | null>;
  [key: string]: unknown;
}

export interface MeterCommunicationUpdate extends TenantSiteScope, MeterIdentity {
  meterId: string;
  ElementAddr: number;
  NodeType: Rs485NodeType;
  status: "online" | "communication_lost";
  receivedAt: Date;
  ErrorCode: number;
  ErrorMsg: string;
}

export interface DuplicatePacket extends TenantSiteScope, MeterIdentity {
  MsgSeqNo: number | string;
  payloadHash: string;
  receivedAt: Date;
  firstSeenAt: Date;
}

/**
 * How an AC packet names its unit. The MQTT AC control PDF identifies an AC by gateway serial (an AC on
 * the gateway itself) or by gateway and node serial; it has no slave address. A slave address is used
 * only when a packet carries one.
 */
export interface AcUnitIdentity {
  GwySerNo: string;
  /** Absent for an AC attached to the gateway itself. */
  NodeSerNo?: string;
  SlaveAddr?: number | string;
}

/** An AC unit an administrator registered (collection `ac_units`). */
export interface AcUnitRecord extends AcUnitIdentity {
  tenantId: string;
  siteId: string;
  acId: string;
  SlaveAddr: number | string;
}

export interface AcStateUpdate {
  unit: AcUnitRecord;
  JsonPacketID: number;
  /**
   * "command_ack": reply to a command (13/113). "manual_remote": changed at the unit or remote (4/104).
   * "periodic": the status a Suman AC controller pushes every publish period (157).
   */
  source: "command_ack" | "manual_remote" | "periodic";
  currACState: Record<string, unknown>;
  receivedAt: Date;
}

export interface IngestStore {
  findGatewayScope(GwySerNo: string): Promise<TenantSiteScope | null>;
  insertDeadLetter(document: Record<string, unknown>): Promise<void>;
  findMeter(identity: MeterIdentity): Promise<EnergyMeterRecord | null>;
  provisionNode(node: NodeProvisionUpdate): Promise<void>;
  updateNodeHeartbeat(update: NodeHeartbeatUpdate): Promise<void>;
  acknowledgeNodePublishPeriod(
    update: NodePublishPeriodAckUpdate,
  ): Promise<void>;
  findParameterCatalog(
    scope: TenantSiteScope,
  ): Promise<ParameterCatalogEntry[]>;
  acknowledgeMeterCommand(
    packet: MeterCommandAcknowledgement,
    receivedAt: Date,
  ): Promise<boolean>;
  claimDuplicate(packet: DuplicatePacket): Promise<boolean>;
  releaseDuplicate(packet: DuplicatePacket): Promise<void>;
  insertReadings(documents: ReadingDocument[]): Promise<void>;
  updateMeterCommunication(update: MeterCommunicationUpdate): Promise<void>;
  /** The enabled, registered AC unit this identity names; null when there is none. */
  findAcUnit(identity: AcUnitIdentity): Promise<AcUnitRecord | null>;
  /** Appends the state to the AC history and makes it the unit's current state. */
  recordAcState(update: AcStateUpdate): Promise<void>;
  close(): Promise<void>;
}
