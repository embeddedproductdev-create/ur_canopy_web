import type { RegisterDefinition } from "@energy/contracts";

export type MeterAction = "ADD" | "UPDATE" | "REMOVE";
export type UserRole = "platform_admin" | "company_admin" | "site_manager" | "viewer";

export interface Claims {
  tenantId: string;
  role: UserRole;
  siteIds: readonly string[];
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
}

export interface MeterRecord {
  meterId: string;
  tenantId: string;
  siteId: string;
  siteName?: string;
  GwySerNo: string;
  NodeSerNo: string;
  SlaveAddr: number;
  label?: string;
  registerTemplate: RegisterDefinition[];
  enabled: boolean;
  configStatus?: "ok" | "pending" | "failed";
  updatedAt: Date;
}
