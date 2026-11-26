import { acTemperatureOptions, columnOptions, comboOptions, groupedOptions, redAreaOptions, twoLineOptions } from "./analytics-charts";

const tooltipText = (options: ReturnType<typeof columnOptions>, value: number): string => {
  const formatter = (options.tooltip?.y as { formatter?: (v: number) => string } | undefined)?.formatter;
  return formatter?.(value) ?? "";
};

describe("analytics chart options", () => {
  it("names the energy series and shows its unit in the tooltip", () => {
    const options = columnOptions(["Oct"], [1200], "#000", 190, "kWh");
    expect((options.series as { name: string }[])[0]?.name).toBe("kWh");
    expect(tooltipText(options, 1200)).toBe("1,200 kWh");
  });

  it("shows whole numbers on a column chart's value axis", () => {
    const axis = columnOptions(["Oct"], [1200], "#000").yaxis as { labels?: { formatter?: (value: number) => string } };
    expect(axis.labels?.formatter?.(80)).toBe("80");
    expect(axis.labels?.formatter?.(14760)).toBe("14,760");
  });

  it("keeps the plain tooltip when no unit is given", () => {
    expect(tooltipText(columnOptions(["Oct"], [1200], "#000"), 1200)).toBe("1,200");
  });

  it("draws set and room temperature in different colours, with a legend and °C values", () => {
    const options = redAreaOptions(["a"], [22], [24]);
    const colors = options.colors as string[];
    expect(colors[0]).not.toBe(colors[1]);
    expect(options.legend?.show).toBeTrue();
    expect(tooltipText(options, 22)).toBe("22 °C");
  });

  it("names the two compared stores in the grouped chart", () => {
    const options = groupedOptions(["a"], [1], [2], 360, ["Pune Office", "Mumbai Mall"]);
    expect((options.series as { name: string }[]).map((series) => series.name)).toEqual(["Pune Office", "Mumbai Mall"]);
  });

  it("shows whole numbers on the comparison's kWh axis", () => {
    const axis = groupedOptions(["a"], [1], [2]).yaxis as { labels?: { formatter?: (value: number) => string } };
    expect(axis.labels?.formatter?.(80)).toBe("80");
    expect(axis.labels?.formatter?.(1250)).toBe("1,250");
  });

  it("falls back to Store 1 and Store 2 when no names are given", () => {
    expect((groupedOptions(["a"], [1], [2]).series as { name: string }[]).map((series) => series.name)).toEqual(["Store 1", "Store 2"]);
  });

  it("lets the temperature axis fit the data instead of forcing 20 to 100 °C", () => {
    const axes = comboOptions(["a"], [5], [31]).yaxis as { opposite?: boolean; min?: number; max?: number }[];
    const temperature = axes.find((axis) => axis.opposite);
    expect(temperature?.min).toBeUndefined();
    expect(temperature?.max).toBeUndefined();
  });

  it("draws an AC's set and room temperature as two smooth areas and keeps gaps where it did not report", () => {
    const options = acTemperatureOptions(["10:00", "11:00"], [24, null], [26.5, null]);
    expect(options.chart?.type).toBe("area");
    expect(options.series).toEqual([
      { name: "Set temperature", data: [24, null] },
      { name: "Room temperature", data: [26.5, null] }
    ]);
    expect(options.colors).toEqual(["#ef3b4f", "#a21ad6"]);
    expect(options.stroke?.curve).toBe("smooth");
  });

  it("draws the today-versus-yesterday lines without a legend, as in the design", () => {
    expect(twoLineOptions(["00"], [1], [2]).legend?.show).toBe(false);
    expect((twoLineOptions(["00"], [1], [2]).series as Array<{ name: string }>).map((entry) => entry.name)).toEqual(["Today", "Yesterday"]);
    expect((twoLineOptions(["00"], [1], [2], 190, "Same Day Last Week").series as Array<{ name: string }>).map((entry) => entry.name)).toEqual(["Today", "Same Day Last Week"]);
  });
});
