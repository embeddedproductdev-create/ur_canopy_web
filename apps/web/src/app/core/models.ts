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
  /** Street address the map searches. Absent on sites created before addresses existed. */
  readonly address?: string;
  readonly lat?: number | null;
  readonly lng?: number | null;
}

/** What the Sites form sends. Coordinates are both set or both null. */
export interface SiteInput {
  readonly name: string;
  readonly state: string;
  readonly city: string;
  readonly zone: string;
  readonly address: string;
  readonly lat: number | null;
  readonly lng: number | null;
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
  /** Site name. */
  readonly name: string;
  readonly city: string;
  readonly state: string;
  /** Street address the map searches; empty when the site has none. */
  readonly address?: string;
  readonly meters: { readonly total: number; readonly online: number; readonly offline: number };
  readonly todayKwh: number;
  readonly openAlerts: number;
  /** Newest packet from any active meter at the site (ISO time), or null when none has reported. */
  readonly lastSeenAt: string | null;
  readonly acs: { readonly total: number; readonly online: number };
}

/** AC units in scope. online = heard from recently; on = online and switched on. */
export interface AcSummary {
  readonly total: number;
  readonly on: number;
  readonly online: number;
  readonly offline: number;
}

export interface AcLocation {
  readonly label: string;
  readonly lat: number | null;
  readonly lng: number | null;
}

export const AC_TYPES = ["Split", "Window", "Ductable", "Cassette", "VRF"] as const;
export type AcType = (typeof AC_TYPES)[number];

/** Facts an administrator records about an AC unit. None of them is sent to the device. */
export interface AcDetails {
  readonly make: string | null;
  readonly type: AcType | null;
  /** Cooling capacity in tons. */
  readonly tonnage: number | null;
  readonly deviceType: string | null;
  readonly hazardMinTemp: number | null;
  readonly hazardMaxTemp: number | null;
  readonly tempLock: boolean;
  /** Last filter cleaning, YYYY-MM-DD. */
  readonly filterCleaningDate: string | null;
  /** Days between cleanings for this AC; null means the default of config/app-settings.json (30). */
  readonly filterCleaningIntervalDays: number | null;
}

/** Where an AC's filter cleaning stands (client answer C1). */
export type FilterCleaningStatus = "completed" | "upcoming" | "due_today" | "delayed" | "missed";

export interface FilterCleaningSchedule {
  readonly intervalDays: number;
  /** Next due date, YYYY-MM-DD; null until a cleaning is recorded. */
  readonly nextDue: string | null;
  readonly status: FilterCleaningStatus | null;
  readonly daysUntilDue: number | null;
  readonly daysLate: number;
}

/** One recorded filter cleaning. */
export interface FilterCleaning {
  readonly cleanedOn: string;
  readonly technician: string;
  readonly remarks: string;
  readonly recordedAt: string;
}

/** What is entered when a cleaning is recorded. */
export interface FilterCleaningInput {
  readonly cleanedOn: string;
  readonly technician: string;
  readonly remarks: string;
}

/** Last state an AC unit reported. A value the API could not read is null. */
export interface AcState {
  readonly power: string | null;
  readonly mode: string | null;
  readonly setTemperature: number | null;
  readonly roomTemperature: number | null;
  readonly fanSpeed: string | null;
  readonly ambientTemperature: number | null;
}

export interface AcUnit {
  readonly id: string;
  readonly name: string;
  readonly siteId: string;
  readonly siteName: string;
  readonly gatewaySerial: string;
  /** Null for an AC attached to the gateway itself (the node serial is optional). */
  readonly nodeSerial: string | null;
  readonly slaveAddress: number;
  readonly location: AcLocation;
  /** Absent in older API answers. */
  readonly details?: AcDetails;
  /** The cleaning schedule; absent in older API answers. */
  readonly filterCleaning?: FilterCleaningSchedule;
  readonly online: boolean;
  readonly lastSeenAt: string | null;
  readonly state: AcState | null;
}

/** A provisioned AC node no AC unit uses yet: one entry of the Serial No dropdown. */
export interface AcNodeOption {
  readonly gatewaySerial: string;
  /** Null for "the gateway itself": an AC with no node serial. */
  readonly nodeSerial: string | null;
  readonly elementAddress: number | null;
  /** 0 = IR AC node (no slave address), 1 = RS485 node (a Suman controller is told apart by slave address). */
  readonly nodeType: 0 | 1;
  readonly siteId: string;
  readonly siteName: string;
}

/** One AC's report page: trend, running hours and alerts for a period (proposal M4 item 3). */
export interface AcReport {
  readonly period: TrendPeriod;
  readonly unit: {
    readonly id: string;
    readonly name: string;
    readonly siteName: string;
    readonly installedAt: string;
    readonly make: string | null;
    readonly type: string | null;
    readonly deviceType: string | null;
    readonly tonnage: number | null;
  };
  /** Average per bucket; null where the AC did not report. */
  readonly temperature: {
    readonly labels: readonly string[];
    readonly set: readonly (number | null)[];
    readonly room: readonly (number | null)[];
  };
  readonly runningHours: { readonly labels: readonly string[]; readonly hours: readonly number[] };
  readonly alerts: readonly AcReportAlert[];
  readonly alertCount: { readonly open: number; readonly total: number };
}

export interface AcReportAlert {
  readonly date: string;
  readonly ac: string;
  readonly error: string;
  readonly type: string;
  readonly location: string;
  readonly fixed: boolean;
}

/** What an administrator enters. Only name, location and details can change after registration. */
export interface AcUnitInput {
  readonly name: string;
  readonly siteId: string;
  readonly gatewaySerial: string;
  readonly nodeSerial: string | null;
  /** Real AC packets have no slave address; left out, the API stores 1. */
  readonly slaveAddress?: number;
  readonly location: AcLocation;
  readonly details: AcDetails;
}

export interface DashboardOverview {
  readonly sites: number;
  readonly meters: number;
  readonly acs: AcSummary;
  readonly severe: number;
  readonly moderate: number;
  readonly low: number;
  /** Newest packet from any active meter in scope (ISO time), or null. */
  readonly lastSeenAt: string | null;
  readonly locations: readonly LocationSummary[];
}

/** What GET /health reports. "unreachable" means the API itself did not answer. */
export interface SystemHealth {
  readonly status: "ok" | "degraded" | "unreachable";
  readonly mongo: "up" | "down" | "unknown";
  readonly mqtt: "connected" | "disconnected" | "unknown";
  readonly time: string;
}

export type TrendPeriod = "1d" | "1w" | "1m" | "3m" | "6m" | "1y";

/** The periods of one site's Energy Consumption page: the trend periods plus two and three years. */
export type SiteEnergyPeriod = TrendPeriod | "2y" | "3y";

export interface AnalyticsFilters {
  readonly startDate: string;
  readonly endDate: string;
  readonly state: string;
  readonly city: string;
  /** Site id; "" means all sites that match state and city. */
  readonly siteId: string;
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

/** Two stores' energy over one period, as the API returns it. */
export interface ComparisonResult extends ComparisonSeries {
  readonly period: TrendPeriod;
  readonly storeA: { readonly id: string; readonly name: string };
  readonly storeB: { readonly id: string; readonly name: string };
}

/** One site's energy page: trend for a period and the latest electrical values of its meters. */
export interface SiteEnergy {
  readonly site: { readonly id: string; readonly name: string };
  readonly period: SiteEnergyPeriod;
  readonly labels: readonly string[];
  readonly kwh: readonly number[];
  /** Energy of the site's active meters today, yesterday and so far this month. */
  readonly totals: { readonly todayKwh: number; readonly yesterdayKwh: number; readonly monthKwh: number };
  readonly powerFactor: number | null;
  readonly frequencyHz: number | null;
  readonly voltages: readonly { readonly meterId: string; readonly label: string; readonly voltage: number | null }[];
}

export interface SummaryRow {
  readonly location: string;
  readonly consumptionKwh: number;
  readonly efficiencyPct: number | null;
}

type PeriodSeries<T> = Readonly<Record<TrendPeriod, T>>;

export interface SustainabilityRow {
  readonly label: string;
  readonly co2Tons: number;
  readonly savedInr: number;
}

/**
 * Analytics report. Sections are `null` when no data source exists for them yet
 * (savings, CO2, temperatures, weather, running hours, filter cleaning); the UI says so
 * instead of showing numbers.
 */
export interface AnalyticsData {
  readonly totals: {
    readonly consumptionKwh: number;
    readonly energySavedKwh: number | null;
    readonly moneySavedInr: number | null;
    readonly co2KgMitigated: number | null;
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
    /** The same weekday one week ago, hour by hour; absent in older API answers. */
    readonly lastWeek?: readonly number[];
    /** Today's total minus that day's total. */
    readonly deltaLastWeekKwh?: number;
  };
  readonly energySaved: {
    readonly inr: readonly number[];
    readonly kwh: readonly number[];
    readonly inrTotal: number;
    readonly kwhTotal: number;
  } | null;
  readonly co2: { readonly values: readonly number[]; readonly totalMt: number } | null;
  readonly temperature: {
    readonly labels: readonly string[];
    readonly set: readonly number[];
    readonly room: readonly number[];
  } | null;
  readonly efficacyRatioPct: number | null;
  readonly siteBreakdown: readonly { readonly name: string; readonly value: number }[];
  readonly assetHealth: {
    readonly highEnergySites: readonly RankedRow[];
    readonly highUtilization: readonly RankedRow[] | null;
    readonly filterCleaned: readonly RankedRow[] | null;
    readonly filterStatus: { readonly onTime: number; readonly delayed: number; readonly missed: number } | null;
  };
  readonly roomVsOutside: PeriodSeries<TrendSeries> | null;
  readonly kwhWeather: PeriodSeries<TrendSeries> | null;
  readonly comparison: PeriodSeries<ComparisonSeries> | null;
  readonly consumptionSummary: readonly SummaryRow[];
  readonly sustainability: readonly SustainabilityRow[] | null;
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
  /** The rule that raised the alert (alert engine). */
  readonly ruleKey?: string;
  readonly acknowledgedAt?: string;
  readonly resolvedAt?: string;
}

export interface AlertNotificationFeed {
  readonly count: number;
  readonly items: readonly EnergyAlert[];
}

export type MeterStatus = "online" | "offline" | "maintenance";
export type MeterCommandAction = "ADD" | "UPDATE" | "REMOVE";
export type MeterCommandStatus = "pending" | "success" | "error" | "timeout";
export type RegisterDataType = "FLOAT" | "LONG_INVERSE" | "UINT16" | "UINT32";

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
