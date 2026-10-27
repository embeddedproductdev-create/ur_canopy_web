export type ErrorSource = "GATEWAY" | "NODE";

export interface PacketBase {
  JsonPacketID: number;
  GwySerNo?: string;
  NodeSerNo?: string;
  SlaveAddr?: number | string;
  MsgSeqNo?: number | string;
  [key: string]: unknown;
}

export interface RegisterDefinition {
  ParamIdx: number;
  Available: number | boolean;
  ModbusAddr: number;
  DataType: string;
  [key: string]: unknown;
}

export interface EnergyMeterCommandPacket extends PacketBase {
  JsonPacketID: 151;
  Action: "ADD" | "UPDATE" | "REMOVE";
  Label: string;
  RegCount: number;
  RegisterMap: RegisterDefinition[];
}

export interface EnergyMeterAckPacket extends PacketBase {
  JsonPacketID: 160;
  GwySerNo: string;
  NodeSerNo: string;
  SlaveAddr: number | string;
  MsgSeqNo: number | string;
  ErrorSource: ErrorSource;
  ErrorCode: number | string;
  ErrorMsg: string;
  Rssi: number;
}

export interface MeterReading {
  Idx?: number;
  Available?: number | boolean;
  Raw?: unknown;
  [key: string]: unknown;
}

export interface EnergyMeterReadingsPacket extends PacketBase {
  JsonPacketID: 152 | 153;
  GwySerNo: string;
  NodeSerNo: string;
  SlaveAddr: number | string;
  MsgSeqNo: number | string;
  Readings: MeterReading[];
  ErrorCode: number | string;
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

export type AcPacket =
  | AcCommandPacket
  | AcCommandAckPacket
  | AcManualRemoteEventPacket
  | GroupCommandAckPacket;

export type DevicePacket =
  | EnergyMeterCommandPacket
  | EnergyMeterAckPacket
  | EnergyMeterReadingsPacket
  | AcPacket;

export type PacketHandlerName =
  | "energyMeterCommand"
  | "energyMeterCommandAck"
  | "energyMeterReadings"
  | "acCommand"
  | "acCommandAck"
  | "acManualRemoteEvent"
  | "groupCommandAck";

export interface ParameterCatalogEntry {
  ParamIdx: number;
  key: string;
  unit: string;
  group: string;
  rollupType: string;
  [key: string]: unknown;
}

export interface MeterIdentity {
  GwySerNo: string;
  NodeSerNo: string;
  SlaveAddr: number | string;
}
