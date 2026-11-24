import { columnOptions, comboOptions, redAreaOptions, twoLineOptions } from "./analytics-charts";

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

  it("keeps the plain tooltip when no unit is given", () => {
    expect(tooltipText(columnOptions(["Oct"], [1200], "#000"), 1200)).toBe("1,200");
  });

  it("tells today and yesterday apart with a legend", () => {
    expect(twoLineOptions(["00"], [1], [2]).legend?.show).toBeTrue();
  });

  it("draws set and room temperature in different colours, with a legend and °C values", () => {
    const options = redAreaOptions(["a"], [22], [24]);
    const colors = options.colors as string[];
    expect(colors[0]).not.toBe(colors[1]);
    expect(options.legend?.show).toBeTrue();
    expect(tooltipText(options, 22)).toBe("22 °C");
  });

  it("lets the temperature axis fit the data instead of forcing 20 to 100 °C", () => {
    const axes = comboOptions(["a"], [5], [31]).yaxis as { opposite?: boolean; min?: number; max?: number }[];
    const temperature = axes.find((axis) => axis.opposite);
    expect(temperature?.min).toBeUndefined();
    expect(temperature?.max).toBeUndefined();
  });
});
