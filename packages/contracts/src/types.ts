export type ErrorSource = "GATEWAY" | "NODE";
export type NodeType = 0 | 1 | 2;
/** RS485 nodes: 1 in the RS485 document v2, 2 in the Addendum v1.1 samples (open question F12): both are accepted. */
export type Rs485NodeType = 1 | 2;
export type RegisterDataType = "FLOAT" | "LONG_INVERSE" | "UINT16" | "UINT32";
export type WireDataType = 0 | 1 | 2 | 3;
export type WireAction = 0 | 1 | 2 | "ADD" | "UPDATE" | "REMOVE";

export interface PacketBase {
  JsonPacketID: number;
  GwySerNo?: string;
  NodeSerNo?: string;
  ElementAddr?: number;
  NodeType?: NodeType;
  SlaveAddr?: number | string;
  MsgSeqNo?: number | string;
  [key: string]: unknown;
}

export interface RegisterDefinition {
  ParamIdx: number;
  Available: number | boolean;
  ModbusAddr: number;
  DataType: RegisterDataType;
  [key: string]: unknown;
}

export interface NodeProvisionPacket extends PacketBase {
  JsonPacketID: 100;
  GwySerNo: string;
  NodeSerNo: string;
  ElementAddr: number;
  NodeType: NodeType;
  MsgSeqNo: number;
  ErrorCode: number;
  ErrorMsg: string;
}

export interface NodeHeartbeatPacket extends PacketBase {
  JsonPacketID: 106;
  GwySerNo: string;
  NodeSerNo: string;
  ElementAddr: number;
  NodeType: Rs485NodeType;
  MsgSeqNo: number;
  MajVersion: number;
  MinVersion: number;
  PatchVersion: number;
  UptimeHrs: number;
  PublishPeriodSec: number;
  Provisioned: 0 | 1;
  ErrorCode: number;
  ErrorMsg: string;
}

export interface PublishPeriodConfigCommandPacket extends PacketBase {
  JsonPacketID: 107;
  GwySerNo: string;
  NodeSerNo: string;
  ElementAddr: number;
  NodeType: Rs485NodeType;
  MsgSeqNo: number;
  PublishPeriodSec: number;
}

export interface PublishPeriodConfigAckPacket
  extends PublishPeriodConfigCommandPacket {
  ErrorCode: number;
  ErrorMsg: string;
}

export interface WireRegisterDefinition {
  ParamIdx: number;
  Available: 0 | 1;
  ModbusAddr: number;
  DataType: WireDataType;
}

export interface EnergyMeterCommandPacket extends PacketBase {
  JsonPacketID: 151;
  GwySerNo: string;
  NodeSerNo: string;
  ElementAddr: number;
  NodeType: Rs485NodeType;
  SlaveAddr: number;
  MsgSeqNo: number;
  Action: WireAction;
  Label: string;
  RegCount: number;
  RegisterMap: WireRegisterDefinition[];
}

export interface EnergyMeterAckPacket extends PacketBase {
  JsonPacketID: 160;
  GwySerNo: string;
  NodeSerNo: string;
  ElementAddr: number;
  NodeType: Rs485NodeType;
  MsgSeqNo: number;
  ErrorCode: number;
  ErrorMsg: string;
  ErrorSource?: ErrorSource;
  /** Addendum v1.1: real dBm for a node, -128 when the gateway answers. */
  Rssi?: number;
}

/** Gateway-side rejection or 20 s timeout, published as packet 151 (RS485 v2 section 11). */
export interface EnergyMeterCommandErrorPacket extends PacketBase {
  JsonPacketID: 151;
  GwySerNo: string;
  NodeSerNo: string;
  ElementAddr: number;
  NodeType: Rs485NodeType;
  MsgSeqNo: number;
  ErrorSource?: ErrorSource;
  ErrorCode: number;
  ErrorMsg: string;
}

export type MeterCommandAcknowledgement = EnergyMeterAckPacket | EnergyMeterCommandErrorPacket;

export interface MeterReading {
  /** The v2 document names the register index ParamIdx; the Addendum v1.1 names it Idx. One of them is sent. */
  ParamIdx?: number;
  Idx?: number;
  Available: 0 | 1;
  ModbusAddr?: number;
  Raw: number;
  [key: string]: unknown;
}

export interface EnergyMeterReadingsPacket extends PacketBase {
  JsonPacketID: 152 | 153;
  GwySerNo: string;
  NodeSerNo: string;
  ElementAddr: number;
  NodeType: Rs485NodeType;
  SlaveAddr: number;
  MsgSeqNo: number;
  Label: string;
  ReadingCount?: number;
  Readings: MeterReading[];
  ErrorCode: number;
  ErrorMsg: string;
}

export interface AcCommandPacket extends PacketBase {
  JsonPacketID: 3 | 103;
  currACState: Record<string, unknown>;
}

export interface AcCommandAckPacket extends PacketBase {
  JsonPacketID: 13 | 113;
  currACState: Record<string, unknown>;
}

export interface AcManualRemoteEventPacket extends PacketBase {
  JsonPacketID: 4 | 104;
  currACState: Record<string, unknown>;
}

export interface GroupCommandAckPacket extends PacketBase {
  JsonPacketID: 20 | 21 | 119 | 120;
  Seq: number | string;
}

/**
 * Periodic status of a Suman AC controller on an RS485 node (RS485 document, section 9.5). The controller is
 * identified by gateway, node and Modbus slave address. Temperatures are in the controller's own unit.
 */
export interface SumanAcStatusPacket extends PacketBase {
  JsonPacketID: 157;
  NodeType: 1;
  SlaveAddr: number;
  Label?: string;
  IsEventDriven?: boolean;
  [field: string]: unknown;
}

export type AcPacket =
  | AcCommandPacket
  | AcCommandAckPacket
  | AcManualRemoteEventPacket
  | GroupCommandAckPacket
  | SumanAcStatusPacket;

export type DevicePacket =
  | NodeProvisionPacket
  | NodeHeartbeatPacket
  | PublishPeriodConfigCommandPacket
  | PublishPeriodConfigAckPacket
  | EnergyMeterCommandPacket
  | EnergyMeterAckPacket
  | EnergyMeterCommandErrorPacket
  | EnergyMeterReadingsPacket
  | AcPacket;

export type PacketHandlerName =
  | "nodeProvision"
  | "nodeHeartbeat"
  | "publishPeriodConfigAck"
  | "energyMeterCommand"
  | "energyMeterCommandAck"
  | "energyMeterReadings"
  | "acCommand"
  | "acCommandAck"
  | "acManualRemoteEvent"
  | "groupCommandAck"
  | "sumanAcStatus";

/** One row of the meter parameter catalog, as in "Energy Meter Parameter List.docx". */
export interface ParameterCatalogEntry {
  ParamIdx: number;
  key: string;
  unit: string;
  description?: string;
  [key: string]: unknown;
}

export interface MeterIdentity {
  GwySerNo: string;
  NodeSerNo: string;
  SlaveAddr: number | string;
}
