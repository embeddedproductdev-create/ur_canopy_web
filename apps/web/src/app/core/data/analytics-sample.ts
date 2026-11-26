import type {
  AnalyticsData,
  ComparisonSeries,
  TrendPeriod,
  TrendSeries
} from "../models";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MONTHLY_PATTERN = [1400, 950, 3550, 2100, 600, 280, 4150, 2000, 1400, 3550, 950, 3550];

const PERIOD_LABELS: Readonly<Record<TrendPeriod, readonly string[]>> = {
  "1d": ["06", "07", "08", "09", "10", "11", "12", "13", "14", "15", "16", "17"],
  "1w": ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"],
  "1m": ["1", "4", "7", "10", "13", "16", "19", "22", "25", "28"],
  "3m": ["W1", "W2", "W3", "W4", "W5", "W6", "W7", "W8", "W9", "W10", "W11", "W12"],
  "6m": ["Jan", "Feb", "Mar", "Apr", "May", "Jun"],
  "1y": MONTHS
};

const PERIODS = Object.keys(PERIOD_LABELS) as TrendPeriod[];

function pick(pattern: readonly number[], length: number, scale: number): number[] {
  return Array.from({ length }, (_, index) => Math.round((pattern[index % pattern.length] ?? 0) * scale));
}

function trendFor(period: TrendPeriod): TrendSeries {
  const labels = PERIOD_LABELS[period];
  return {
    labels,
    kwh: pick(MONTHLY_PATTERN, labels.length, 1),
    temperature: Array.from({ length: labels.length }, (_, index) => 22 + ((index * 7) % 9) * 6)
  };
}

function comparisonFor(period: TrendPeriod): ComparisonSeries {
  const labels = PERIOD_LABELS[period];
  return {
    labels,
    store1: pick([410, 390, 210, 150, 950, 730, 30], labels.length, 1),
    store2: pick([420, 810, 130, 480, 230, 340, 130], labels.length, 1)
  };
}

function byPeriod<T>(build: (period: TrendPeriod) => T): Record<TrendPeriod, T> {
  return Object.fromEntries(PERIODS.map((period) => [period, build(period)])) as Record<TrendPeriod, T>;
}

/** Sample values only; shaped like the Analytical Report screens. */
export const ANALYTICS_SAMPLE: AnalyticsData = {
  totals: { consumptionKwh: 209.94, energySavedKwh: 107.68, moneySavedInr: 209.94, co2KgMitigated: 97.99 },
  months: MONTHS,
  monthly: { storeLabel: "Bangalore All Stores : 20", totalKw: 14760, changeKwh: 1400, values: MONTHLY_PATTERN },
  today: {
    hours: ["00", "02", "04", "06", "08", "10", "12", "14", "16", "18", "20", "22"],
    totalKw: 2147,
    deltaKwh: -140,
    today: [1450, 2600, 3300, 2400, 3500, 2500, 3150, 2300, 2900, 2500, 3050, 2800],
    yesterday: [900, 1300, 2100, 3400, 3250, 2900, 2200, 3300, 2100, 2750, 2650, 3000],
    lastWeek: [1100, 1800, 2700, 2900, 3000, 2600, 2750, 2100, 2500, 2300, 2800, 2600],
    deltaLastWeekKwh: 215
  },
  energySaved: {
    inr: MONTHLY_PATTERN,
    kwh: pick(MONTHLY_PATTERN, 12, 0.5),
    inrTotal: 505120,
    kwhTotal: 107680
  },
  co2: { values: MONTHLY_PATTERN, totalMt: 5200 },
  temperature: {
    labels: ["1", "5", "10", "15", "20", "25", "30"],
    set: [3600, 2900, 3400, 2600, 3500, 2200, 4100],
    room: [1400, 2100, 600, 600, 1200, 1100, 1900]
  },
  efficacyRatioPct: 63,
  siteBreakdown: [
    { name: "Adyar", value: 35 },
    { name: "Poonamalle", value: 24 },
    { name: "Indira Nagar", value: 89 },
    { name: "T Nagar", value: 52 },
    { name: "Velachery", value: 15 },
    { name: "Guindy", value: 7 }
  ],
  assetHealth: {
    highEnergySites: [
      { name: "Poonamalle", value: "91500 kWh" },
      { name: "Indira Nagar", value: "65000 kWh" },
      { name: "Adyar", value: "54000 kWh" },
      { name: "Adyar", value: "54000 kWh" },
      { name: "T Nagar", value: "49800 kWh" },
      { name: "Velachery", value: "41200 kWh" }
    ],
    highUtilization: [
      { name: "Mens Trialroom - Indira Nagar", value: "10,000 Hrs" },
      { name: "Entrance hall fir - Adyar", value: "9801 Hrs" },
      { name: "Womens Trial ro - Poonamalle", value: "8640 Hrs" },
      { name: "Mens Trialroom - Indira Nagar", value: "10,000 Hrs" },
      { name: "Stock room - Guindy", value: "7210 Hrs" }
    ],
    filterCleaned: [
      { name: "Entrance hall fir - Adyar", value: "220 days" },
      { name: "Womens Trial ro - Poonamalle", value: "220 days" },
      { name: "Womens Trial ro - Poonamalle", value: "220 days" },
      { name: "Stock room - Guindy", value: "198 days" }
    ],
    filterStatus: { onTime: 65, delayed: 25, missed: 10 }
  },
  roomVsOutside: byPeriod(trendFor),
  kwhWeather: byPeriod(trendFor),
  comparison: byPeriod(comparisonFor),
  consumptionSummary: [
    { location: "Poonamalle", consumptionKwh: 45200, efficiencyPct: 86.5 },
    { location: "Indira Nagar", consumptionKwh: 45200, efficiencyPct: 86.5 },
    { location: "Adyar", consumptionKwh: 45200, efficiencyPct: 86.5 },
    { location: "Adyar", consumptionKwh: 45200, efficiencyPct: 86.5 }
  ],
  sustainability: [
    { label: "Energy Efficiency Upgrades", co2Tons: 12.5, savedInr: 1200 },
    { label: "Energy Efficiency Upgrades", co2Tons: 12.5, savedInr: 1200 },
    { label: "Energy Efficiency Upgrades", co2Tons: 12.5, savedInr: 1200 },
    { label: "Energy Efficiency Upgrades", co2Tons: 12.5, savedInr: 1200 }
  ]
};

/** What the report shows when the filters match no site. */
export const ANALYTICS_EMPTY: AnalyticsData = {
  ...ANALYTICS_SAMPLE,
  totals: { consumptionKwh: 0, energySavedKwh: 0, moneySavedInr: 0, co2KgMitigated: 0 }
};
