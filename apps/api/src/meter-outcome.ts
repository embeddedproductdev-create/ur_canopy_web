import type { CommandRecord, MeterRecord } from "./types.js";

/** Pure rule for how an acknowledged command changes the stored meter. */
export function applyAcknowledgedToMeter(
  existing: MeterRecord | undefined,
  command: CommandRecord,
  siteName?: string,
): MeterRecord {
  const now = command.acknowledgedAt ?? new Date();
  const base: MeterRecord = existing ?? {
    meterId: command.meterId,
    tenantId: command.tenantId,
    siteId: command.siteId,
    GwySerNo: command.GwySerNo,
    NodeSerNo: command.NodeSerNo,
    ElementAddr: command.ElementAddr,
    NodeType: command.NodeType,
    SlaveAddr: command.SlaveAddr,
    registerTemplate: [],
    enabled: true,
    updatedAt: now,
    ...(siteName === undefined ? {} : { siteName }),
  };
  if (command.Action === "REMOVE") {
    return { ...base, enabled: false, configStatus: "ok", updatedAt: now };
  }
  return {
    ...base,
    label: command.Label,
    registerTemplate: command.RegisterMap,
    enabled: true,
    configStatus: "ok",
    updatedAt: now,
  };
}
