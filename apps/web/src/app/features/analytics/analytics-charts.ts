import type { ApexOptions } from "ng-apexcharts";

export const CHART_COLORS = {
  orange: "#e8751a",
  teal: "#0db592",
  blue: "#2b87f0",
  sky: "#4bbdec",
  red: "#ee3f55",
  amber: "#eba51a"
} as const;

const AXIS_LABEL = { colors: "#7d858d", fontSize: "11px" } as const;

const baseChart = (height: number) => ({
  height,
  toolbar: { show: false },
  zoom: { enabled: false },
  fontFamily: "inherit",
  animations: { enabled: false }
});

const quietGrid = {
  borderColor: "#eef1f2",
  strokeDashArray: 0,
  xaxis: { lines: { show: false } },
  yaxis: { lines: { show: false } }
};

/** Single-series column chart used for the monthly, saved and CO2 cards. */
export function columnOptions(
  labels: readonly string[],
  values: readonly number[],
  color: string,
  height = 190,
  unit = ""
): ApexOptions {
  const suffix = unit === "" ? "" : ` ${unit}`;
  return {
    chart: { ...baseChart(height), type: "bar" },
    series: [{ name: unit === "" ? "Value" : unit, data: [...values] }],
    colors: [color],
    plotOptions: { bar: { columnWidth: "26%", borderRadius: 2 } },
    dataLabels: { enabled: false },
    xaxis: { categories: [...labels], labels: { style: AXIS_LABEL }, axisBorder: { show: true, color: "#d9dee1" }, axisTicks: { show: false } },
    yaxis: { labels: { style: AXIS_LABEL, formatter: (value: number) => Math.round(value).toLocaleString("en-IN") } },
    grid: quietGrid,
    legend: { show: false },
    tooltip: { y: { formatter: (value: number) => `${value.toLocaleString("en-IN")}${suffix}` } }
  };
}

/** Two smooth lines: today and the day it is compared with (yesterday, or the same day last week). */
export function twoLineOptions(
  labels: readonly string[],
  today: readonly number[],
  yesterday: readonly number[],
  height = 190,
  otherName = "Yesterday"
): ApexOptions {
  return {
    chart: { ...baseChart(height), type: "area" },
    series: [
      { name: "Today", data: [...today] },
      { name: otherName, data: [...yesterday] }
    ],
    colors: [CHART_COLORS.blue, CHART_COLORS.orange],
    stroke: { curve: "smooth", width: 2 },
    fill: { type: "gradient", gradient: { opacityFrom: 0.18, opacityTo: 0.02 } },
    dataLabels: { enabled: false },
    markers: { size: 0, hover: { size: 5 } },
    xaxis: { categories: [...labels], labels: { style: AXIS_LABEL }, axisBorder: { show: false }, axisTicks: { show: false } },
    yaxis: { labels: { style: AXIS_LABEL } },
    grid: quietGrid,
    legend: { show: false },
    tooltip: { y: { formatter: (value: number) => `${value.toLocaleString("en-IN")} kWh` } }
  };
}

/** Red filled lines with point markers (set vs room temperature). */
export function redAreaOptions(
  labels: readonly string[],
  set: readonly number[],
  room: readonly number[],
  height = 210
): ApexOptions {
  return {
    chart: { ...baseChart(height), type: "area" },
    series: [
      { name: "Set temperature", data: [...set] },
      { name: "Room temperature", data: [...room] }
    ],
    colors: [CHART_COLORS.red, CHART_COLORS.blue],
    stroke: { curve: "smooth", width: 2 },
    fill: { type: "gradient", gradient: { opacityFrom: 0.3, opacityTo: 0.02 } },
    dataLabels: { enabled: false },
    markers: { size: 4, strokeWidth: 0 },
    xaxis: { categories: [...labels], labels: { show: false }, axisBorder: { show: false }, axisTicks: { show: false } },
    yaxis: { show: false },
    grid: { ...quietGrid, show: false },
    legend: { show: true, position: "top", horizontalAlign: "right", fontSize: "12px" },
    tooltip: { y: { formatter: (value: number) => `${value.toLocaleString("en-IN")} °C` } }
  };
}

/** One AC's set and room temperature as two smooth gradient areas (the report page); gaps stay gaps. */
export function acTemperatureOptions(
  labels: readonly string[],
  set: readonly (number | null)[],
  room: readonly (number | null)[],
  height = 250
): ApexOptions {
  return {
    chart: { ...baseChart(height), type: "area" },
    series: [
      { name: "Set temperature", data: [...set] as number[] },
      { name: "Room temperature", data: [...room] as number[] }
    ],
    colors: ["#ef3b4f", "#a21ad6"],
    stroke: { curve: "smooth", width: 2 },
    fill: { type: "gradient", gradient: { opacityFrom: 0.3, opacityTo: 0.02 } },
    dataLabels: { enabled: false },
    markers: { size: 5, strokeWidth: 0 },
    xaxis: { categories: [...labels], labels: { show: false }, axisBorder: { show: false }, axisTicks: { show: false } },
    yaxis: { title: { text: "°C", style: { color: CHART_COLORS.orange, fontWeight: 500 } }, labels: { show: false } },
    grid: { ...quietGrid, show: false },
    legend: { show: false },
    tooltip: { y: { formatter: (value: number) => `${value} °C` } }
  };
}

/** Half-circle efficiency gauge. */
export function gaugeOptions(percent: number, height = 250): ApexOptions {
  return {
    chart: { ...baseChart(height), type: "radialBar", sparkline: { enabled: true } },
    series: [percent],
    colors: [CHART_COLORS.orange],
    plotOptions: {
      radialBar: {
        startAngle: -120,
        endAngle: 120,
        hollow: { size: "62%" },
        track: { background: "#f1f3f4", strokeWidth: "100%" },
        dataLabels: { show: false }
      }
    },
    fill: { type: "gradient", gradient: { shade: "light", type: "horizontal", gradientToColors: ["#f59a3d"], stops: [0, 100] } },
    stroke: { lineCap: "round" },
    labels: ["Efficacy"]
  };
}

/** Full ring with a value in the middle (power factor). */
export function ringOptions(percent: number, height = 260): ApexOptions {
  return {
    chart: { ...baseChart(height), type: "radialBar", sparkline: { enabled: true } },
    series: [percent],
    colors: [CHART_COLORS.blue],
    plotOptions: {
      radialBar: { hollow: { size: "68%" }, track: { background: "#d6e8fb", strokeWidth: "100%" }, dataLabels: { show: false } }
    },
    stroke: { lineCap: "round" },
    labels: ["Power factor"]
  };
}

/** On-time / delayed / missed donut. */
export function donutOptions(onTime: number, delayed: number, missed: number, height = 210): ApexOptions {
  return {
    chart: { ...baseChart(height), type: "donut" },
    series: [onTime, delayed, missed],
    labels: ["On-Time", "Delayed", "Missed"],
    colors: [CHART_COLORS.sky, CHART_COLORS.amber, CHART_COLORS.blue],
    plotOptions: { pie: { donut: { size: "68%" } } },
    dataLabels: { enabled: false },
    stroke: { width: 0 },
    legend: { show: false },
    tooltip: { y: { formatter: (value: number) => `${value}%` } }
  };
}

/** Bars (kWh) with a line on the right-hand axis (temperature). */
export function comboOptions(
  labels: readonly string[],
  kwh: readonly number[],
  temperature: readonly number[],
  height = 250
): ApexOptions {
  return {
    chart: { ...baseChart(height), type: "line" },
    series: [
      { name: "kWh", type: "column", data: [...kwh] },
      { name: "Temperature", type: "line", data: [...temperature] }
    ],
    colors: [CHART_COLORS.teal, CHART_COLORS.blue],
    plotOptions: { bar: { columnWidth: "36%", borderRadius: 2 } },
    stroke: { width: [0, 1.5], curve: "straight" },
    markers: { size: [0, 4], strokeWidth: 0 },
    dataLabels: { enabled: false },
    xaxis: { categories: [...labels], labels: { style: AXIS_LABEL }, axisBorder: { show: true, color: "#d9dee1" }, axisTicks: { show: false } },
    yaxis: [
      { labels: { style: AXIS_LABEL } },
      { opposite: true, labels: { style: AXIS_LABEL, formatter: (value: number) => `${Math.round(value)}°C` } }
    ],
    grid: { ...quietGrid, yaxis: { lines: { show: true } } },
    legend: { show: false }
  };
}

/** Store 1 vs store 2 grouped columns. */
export function groupedOptions(
  labels: readonly string[],
  store1: readonly number[],
  store2: readonly number[],
  height = 360,
  names: readonly [string, string] = ["Store 1", "Store 2"]
): ApexOptions {
  return {
    chart: { ...baseChart(height), type: "bar" },
    series: [
      { name: names[0], data: [...store1] },
      { name: names[1], data: [...store2] }
    ],
    colors: [CHART_COLORS.blue, CHART_COLORS.amber],
    plotOptions: { bar: { columnWidth: "42%", borderRadius: 2 } },
    dataLabels: { enabled: false },
    xaxis: { categories: [...labels], labels: { style: AXIS_LABEL }, axisBorder: { show: true, color: "#d9dee1" }, axisTicks: { show: false } },
    yaxis: { labels: { style: AXIS_LABEL, formatter: (value: number) => Math.round(value).toLocaleString("en-IN") } },
    grid: { ...quietGrid, yaxis: { lines: { show: true } }, xaxis: { lines: { show: true } } },
    legend: { show: false }
  };
}
