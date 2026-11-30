/**
 * Names of the meter parameters the application reads, as written in "Energy Meter Parameter List.docx".
 * The stored reading `values` use the same names. Voltage is reported per phase.
 */
export const METER_PARAMETER = {
  /** Cumulative imported energy, kWh. */
  energy: "active_energy",
  powerFactor: "total_power_factor",
  frequency: "frequency",
  voltagePhases: ["voltage_L1", "voltage_L2", "voltage_L3"],
} as const;
