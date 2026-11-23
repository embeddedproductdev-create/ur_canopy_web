import {
  normalizeRegisterDataType,
  type RegisterDefinition,
} from "@energy/contracts";
import type { MeterInput } from "./types.js";

export const MAX_LABEL_LENGTH = 19;
export const MAX_REGISTERS = 26;
export const MAX_PARAM_IDX = 25;
const MSG_SEQ_MODULUS = 65536;

export type ValidationResult =
  | { ok: true; value: MeterInput }
  | { ok: false; errors: string[] };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function nonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

export function validateMeterInput(input: unknown): ValidationResult {
  const errors: string[] = [];
  if (!isRecord(input)) return { ok: false, errors: ["Request body must be an object."] };

  if (!nonEmptyString(input.GwySerNo)) errors.push("GwySerNo is required.");
  if (!nonEmptyString(input.NodeSerNo)) errors.push("NodeSerNo is required.");
  const slave = input.SlaveAddr;
  if (typeof slave !== "number" || !Number.isInteger(slave) || slave < 1 || slave > 247) {
    errors.push("SlaveAddr must be an integer from 1 to 247.");
  }
  const label = typeof input.Label === "string" ? input.Label.trim() : "";
  if (label.length < 1 || label.length > MAX_LABEL_LENGTH) {
    errors.push(`Label must be 1 to ${MAX_LABEL_LENGTH} characters.`);
  }

  const map = input.RegisterMap;
  const registers: RegisterDefinition[] = [];
  if (!Array.isArray(map)) {
    errors.push("RegisterMap must be an array.");
  } else {
    const seen = new Set<number>();
    for (const entry of map) {
      if (
        !isRecord(entry) ||
        typeof entry.ParamIdx !== "number" ||
        !Number.isInteger(entry.ParamIdx) ||
        entry.ParamIdx < 0 ||
        entry.ParamIdx > MAX_PARAM_IDX ||
        typeof entry.ModbusAddr !== "number" ||
        !Number.isInteger(entry.ModbusAddr) ||
        entry.ModbusAddr < 0 ||
        entry.ModbusAddr > 65535 ||
        typeof entry.DataType !== "string" ||
        normalizeRegisterDataType(entry.DataType) === null ||
        (entry.Available !== 0 && entry.Available !== 1 && typeof entry.Available !== "boolean")
      ) {
        errors.push("Each register needs ParamIdx, Available, ModbusAddr and DataType.");
        break;
      }
      if (seen.has(entry.ParamIdx)) {
        errors.push(`Duplicate ParamIdx ${entry.ParamIdx}; ParamIdx values must be unique.`);
        break;
      }
      seen.add(entry.ParamIdx);
      registers.push({
        ParamIdx: entry.ParamIdx,
        Available: entry.Available === true ? 1 : entry.Available === false ? 0 : entry.Available,
        ModbusAddr: entry.ModbusAddr,
        DataType: normalizeRegisterDataType(entry.DataType)!,
      });
    }
    if (map.length < 1 || map.length > MAX_REGISTERS) {
      errors.push(`RegisterMap must have 1 to ${MAX_REGISTERS} entries.`);
    }
  }
  const count = input.RegCount;
  if (typeof count !== "number" || !Number.isInteger(count) || count < 1 || count > MAX_REGISTERS) {
    errors.push(`RegCount must be an integer from 1 to ${MAX_REGISTERS}.`);
  } else if (Array.isArray(map) && count !== map.length) {
    errors.push("RegCount must equal the RegisterMap length.");
  }

  if (errors.length > 0) return { ok: false, errors };
  return {
    ok: true,
    value: {
      GwySerNo: input.GwySerNo as string,
      NodeSerNo: input.NodeSerNo as string,
      SlaveAddr: slave as number,
      Label: label,
      RegCount: count as number,
      RegisterMap: registers,
    },
  };
}

export function nextMsgSeqNo(current: number | undefined): number {
  return current === undefined ? 0 : (current + 1) % MSG_SEQ_MODULUS;
}
