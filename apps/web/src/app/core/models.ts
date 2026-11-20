export type UserRole =
  | "platform_admin"
  | "company_admin"
  | "site_manager"
  | "viewer";

export interface UserClaims {
  readonly sub: string;
  readonly name: string;
  readonly email: string;
  readonly tenantId: string;
  readonly role: UserRole;
  readonly siteIds: readonly string[];
}

export interface Site {
  readonly id: string;
  readonly tenantId: string;
  readonly name: string;
  readonly state: string;
  readonly city: string;
  readonly zone: string;
}

export interface DataScope {
  readonly tenantId: string;
  readonly role: UserRole;
  readonly siteIds: readonly string[];
}

export interface DashboardFilters {
  readonly startDate: string;
  readonly endDate: string;
  readonly state: string;
  readonly city: string;
  readonly zone: string;
}

export interface KpiValue {
  readonly label: string;
  readonly value: string;
  readonly unit: string;
  readonly detail: string;
  readonly trend: "up" | "down" | "neutral";
}

export interface EnergyPoint {
  readonly period: string;
  readonly monthly: number;
  readonly today: number;
}

export interface TemperaturePoint {
  readonly time: string;
  readonly setTemperature: number;
  readonly roomTemperature: number;
}

export interface DashboardData {
  readonly kpis: readonly KpiValue[];
  readonly energy: readonly EnergyPoint[];
  readonly temperature: readonly TemperaturePoint[];
}

export interface LocationSummary {
  readonly id: string;
  readonly name: string;
  readonly team: string;
  readonly totalAcs: number;
}

export interface DashboardOverview {
  readonly sites: number;
  readonly acs: number;
  readonly severe: number;
  readonly moderate: number;
  readonly low: number;
  readonly locations: readonly LocationSummary[];
}

export type TrendPeriod = "1d" | "1w" | "1m" | "3m" | "6m" | "1y";

export interface AnalyticsFilters {
  readonly startDate: string;
  readonly endDate: string;
  readonly state: string;
  readonly city: string;
  readonly store: string;
}

export interface RankedRow {
  readonly name: string;
  readonly value: string;
}

export interface TrendSeries {
  readonly labels: readonly string[];
  readonly kwh: readonly number[];
  readonly temperature: readonly number[];
}

export interface ComparisonSeries {
  readonly labels: readonly string[];
  readonly store1: readonly number[];
  readonly store2: readonly number[];
}

export interface SummaryRow {
  readonly location: string;
  readonly consumptionKwh: number;
  readonly efficiencyPct: number;
}

export interface SustainabilityRow {
  readonly label: string;
  readonly co2Tons: number;
  readonly savedInr: number;
}

export interface AnalyticsData {
  readonly totals: {
    readonly consumptionKwh: number;
    readonly energySavedKwh: number;
    readonly moneySavedInr: number;
    readonly co2KgMitigated: number;
  };
  readonly months: readonly string[];
  readonly monthly: {
    readonly storeLabel: string;
    readonly totalKw: number;
    readonly changeKwh: number;
    readonly values: readonly number[];
  };
  readonly today: {
    readonly hours: readonly string[];
    readonly totalKw: number;
    readonly deltaKwh: number;
    readonly today: readonly number[];
    readonly yesterday: readonly number[];
  };
  readonly energySaved: {
    readonly inr: readonly number[];
    readonly kwh: readonly number[];
    readonly inrTotal: number;
    readonly kwhTotal: number;
  };
  readonly co2: { readonly values: readonly number[]; readonly totalMt: number };
  readonly temperature: {
    readonly labels: readonly string[];
    readonly set: readonly number[];
    readonly room: readonly number[];
  };
  readonly efficacyRatioPct: number;
  readonly siteBreakdown: readonly { readonly name: string; readonly value: number }[];
  readonly assetHealth: {
    readonly highEnergySites: readonly RankedRow[];
    readonly highUtilization: readonly RankedRow[];
    readonly filterCleaned: readonly RankedRow[];
    readonly filterStatus: { readonly onTime: number; readonly delayed: number; readonly missed: number };
  };
  readonly roomVsOutside: Readonly<Record<TrendPeriod, TrendSeries>>;
  readonly kwhWeather: Readonly<Record<TrendPeriod, TrendSeries>>;
  readonly comparison: Readonly<Record<TrendPeriod, ComparisonSeries>>;
  readonly consumptionSummary: readonly SummaryRow[];
  readonly sustainability: readonly SustainabilityRow[];
}

export type AlertSeverity = "critical" | "warning" | "info";
export type AlertStatus = "open" | "acknowledged" | "resolved";

export interface EnergyAlert {
  readonly id: string;
  readonly tenantId: string;
  readonly siteId: string;
  readonly siteName: string;
  readonly deviceName: string;
  readonly deviceType: string;
  readonly category: string;
  readonly message: string;
  readonly severity: AlertSeverity;
  readonly status: AlertStatus;
  readonly createdAt: string;
}

export type MeterStatus = "online" | "offline" | "maintenance";
export type MeterCommandAction = "ADD" | "UPDATE" | "REMOVE";
export type MeterCommandStatus = "pending" | "success" | "error" | "timeout";
export type RegisterDataType = "UINT16" | "INT16" | "UINT32" | "INT32" | "FLOAT32";

export interface MeterRegister {
  readonly ParamIdx: number;
  readonly Available: 0 | 1;
  readonly ModbusAddr: number;
  readonly DataType: RegisterDataType;
}

export interface Meter {
  readonly id: string;
  readonly tenantId: string;
  readonly siteId: string;
  readonly siteName: string;
  readonly gatewaySerial: string;
  readonly nodeSerial: string;
  readonly slaveAddress: number;
  readonly label: string;
  readonly status: MeterStatus;
  readonly lastSeen: string;
  readonly registers: readonly MeterRegister[];
}

export interface MeterInput {
  readonly siteId: string;
  readonly label: string;
  readonly gatewaySerial: string;
  readonly nodeSerial: string;
  readonly slaveAddress: number;
  readonly registers: readonly MeterRegister[];
}

export interface MeterCommandResult {
  readonly meter: Meter | null;
  readonly action: MeterCommandAction;
  readonly status: MeterCommandStatus;
  readonly message?: string;
}

export interface MeterCommandRecord {
  readonly id: string;
  readonly meterId: string;
  readonly action: MeterCommandAction;
  readonly status: MeterCommandStatus;
  readonly message: string | null;
  readonly msgSeqNo: number;
  readonly createdAt: string;
  readonly acknowledgedAt: string | null;
  readonly errorSource: string | null;
  readonly errorCode: number | string | null;
}

export const ROLE_LABELS: Readonly<Record<UserRole, string>> = {
  platform_admin: "Platform admin",
  company_admin: "Company admin",
  site_manager: "Site manager",
  viewer: "Viewer"
};

export const DEMO_USERS: readonly UserClaims[] = [
  {
    sub: "demo-platform",
    name: "Aarav Sharma",
    email: "platform@example.test",
    tenantId: "platform",
    role: "platform_admin",
    siteIds: ["site-pune", "site-mumbai", "site-bengaluru"]
  },
  {
    sub: "demo-company",
    name: "Meera Patel",
    email: "company@example.test",
    tenantId: "tenant-northstar",
    role: "company_admin",
    siteIds: ["site-pune", "site-mumbai"]
  },
  {
    sub: "demo-manager",
    name: "Kabir Rao",
    email: "manager@example.test",
    tenantId: "tenant-northstar",
    role: "site_manager",
    siteIds: ["site-pune"]
  },
  {
    sub: "demo-viewer",
    name: "Ananya Iyer",
    email: "viewer@example.test",
    tenantId: "tenant-northstar",
    role: "viewer",
    siteIds: ["site-pune"]
  }
];

export const SAMPLE_SITES: readonly Site[] = [
  {
    id: "site-pune",
    tenantId: "tenant-northstar",
    name: "Pune Technology Park",
    state: "Maharashtra",
    city: "Pune",
    zone: "West"
  },
  {
    id: "site-mumbai",
    tenantId: "tenant-northstar",
    name: "Mumbai Central Office",
    state: "Maharashtra",
    city: "Mumbai",
    zone: "West"
  },
  {
    id: "site-bengaluru",
    tenantId: "tenant-solaris",
    name: "Bengaluru Innovation Campus",
    state: "Karnataka",
    city: "Bengaluru",
    zone: "South"
  }
];

export function toDataScope(claims: UserClaims): DataScope {
  return { tenantId: claims.tenantId, role: claims.role, siteIds: claims.siteIds };
}
