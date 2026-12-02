import type { RegisterDefinition } from "@energy/contracts";

export type MeterAction = "ADD" | "UPDATE" | "REMOVE";
export type UserRole = "platform_admin" | "company_admin" | "site_manager" | "viewer";

export interface Claims {
  tenantId: string;
  role: UserRole;
  siteIds: readonly string[];
}

export type AlertSeverity = "critical" | "warning" | "info";
export type AlertStatus = "open" | "acknowledged" | "resolved";

export interface AlertRecord {
  id: string;
  tenantId: string;
  siteId: string;
  siteName: string;
  deviceName: string;
  deviceType: string;
  category: string;
  message: string;
  severity: AlertSeverity;
  status: AlertStatus;
  createdAt: Date;
  /** The rule that raised it (alert engine); absent on alerts that came from elsewhere. */
  ruleKey?: AlertRuleKey;
  /** The AC unit id or meter id the alert is about. */
  deviceId?: string;
  acknowledgedAt?: Date;
  resolvedAt?: Date;
}

export type AlertRuleKey =
  | "device_offline"
  | "meter_communication_lost"
  | "hazard_temperature"
  | "filter_cleaning_upcoming"
  | "filter_cleaning_due_today"
  | "filter_cleaning_delayed"
  | "filter_cleaning_missed"
  | "command_failed";

/** One recorded filter cleaning of an AC (collection `filter_cleanings`). */
export interface FilterCleaningRecord {
  tenantId: string;
  siteId: string;
  acId: string;
  /** The day the filter was cleaned, `YYYY-MM-DD`. */
  cleanedOn: string;
  technician: string;
  remarks: string;
  createdAt: Date;
}

export interface AlertListQuery {
  search: string;
  status: AlertStatus | "all";
  limit?: number;
}

export interface MeterInput {
  GwySerNo: string;
  NodeSerNo: string;
  SlaveAddr: number;
  Label: string;
  RegCount: number;
  RegisterMap: RegisterDefinition[];
}

export type CommandStatus = "pending" | "acknowledged" | "failed" | "timeout";

export interface CommandRecord {
  commandId: string;
  tenantId: string;
  siteId: string;
  meterId: string;
  Action: MeterAction;
  GwySerNo: string;
  NodeSerNo: string;
  ElementAddr: number;
  NodeType: 1;
  SlaveAddr: number;
  MsgSeqNo: number;
  Label: string;
  RegCount: number;
  RegisterMap: RegisterDefinition[];
  status: CommandStatus;
  createdAt: Date;
  acknowledgedAt?: Date;
  errorSource?: "GATEWAY" | "NODE";
  errorCode?: number | string;
  errorMsg?: string;
  /** The alert raised for this command's failure. */
  alertId?: string;
}

/** Where an AC unit is installed. Coordinates are optional but come as a pair. */
export interface AcLocation {
  label: string;
  lat: number | null;
  lng: number | null;
}

export const AC_TYPES = ["Split", "Window", "Ductable", "Cassette", "VRF"] as const;

/** Facts about an AC unit that the administrator enters; none of them is sent to the device. */
export interface AcDetails {
  make: string | null;
  type: (typeof AC_TYPES)[number] | null;
  /** Cooling capacity in tons. */
  tonnage: number | null;
  deviceType: string | null;
  hazardMinTemp: number | null;
  hazardMaxTemp: number | null;
  tempLock: boolean;
  /** Last filter cleaning, `YYYY-MM-DD`. */
  filterCleaningDate: string | null;
  /** Days between cleanings for this AC; null means the default of config/app-settings.json (30). */
  filterCleaningIntervalDays: number | null;
}

export const NO_AC_DETAILS: AcDetails = {
  make: null,
  type: null,
  tonnage: null,
  deviceType: null,
  hazardMinTemp: null,
  hazardMaxTemp: null,
  tempLock: false,
  filterCleaningDate: null,
  filterCleaningIntervalDays: null,
};

/** An AC unit an administrator registered (collection `ac_units`). `state` is the last `currACState` it reported. */
export interface AcUnitRecord {
  acId: string;
  tenantId: string;
  siteId: string;
  name: string;
  GwySerNo: string;
  /** Absent for an AC attached to the gateway itself (firmware answer F3: the node serial is optional). */
  NodeSerNo?: string;
  SlaveAddr: number;
  location: AcLocation;
  /** Absent on units registered before details existed. */
  details?: Partial<AcDetails>;
  enabled: boolean;
  state: Record<string, unknown> | null;
  lastSeenAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface MeterRecord {
  meterId: string;
  tenantId: string;
  siteId: string;
  siteName?: string;
  GwySerNo: string;
  NodeSerNo: string;
  ElementAddr?: number;
  NodeType?: 1;
  SlaveAddr: number;
  label?: string;
  registerTemplate: RegisterDefinition[];
  enabled: boolean;
  configStatus?: "ok" | "pending" | "failed";
  updatedAt: Date;
}
