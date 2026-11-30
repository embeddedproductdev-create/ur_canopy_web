// Test support only (excluded from the build by the *.test-support.ts pattern in tsconfig.json):
// a fake gateway that answers meter commands (packet 151) with acknowledgements (packet 160), and the
// sample meters of infra/mongo/fleet.json. It replaces the old simulator in the API tests.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  buildEnergyMeterAckPacket,
  describeDeviceError,
  normalizeRegisterDataType,
  validatePacket,
  type EnergyMeterCommandPacket,
  type RegisterDataType,
} from "@energy/contracts";

export interface SampleMeter {
  meterId: string;
  tenantId: string;
  siteId: string;
  GwySerNo: string;
  NodeSerNo: string;
  ElementAddr: number;
  NodeType: 1;
  SlaveAddr: number;
  label: string;
  registerTemplate: Array<{ ParamIdx: number; Available: 0 | 1; ModbusAddr: number; DataType: RegisterDataType }>;
}

interface SeedFile {
  gateways: Array<{ tenantId: string; siteId: string; GwySerNo: string }>;
  nodes: Array<{ meterId: string; GwySerNo: string; NodeSerNo: string; ElementAddr: number; SlaveAddr: number }>;
  meterDefaults: {
    labelPrefix: string;
    registerTemplate: Array<{ ParamIdx: number; Available: number; ModbusAddr: number; DataType: string }>;
  };
}

/** The meters the database seed creates (infra/mongo/fleet.json). */
export function sampleMeters(): SampleMeter[] {
  const seed = JSON.parse(
    readFileSync(fileURLToPath(new URL("../../../infra/mongo/fleet.json", import.meta.url)), "utf8"),
  ) as SeedFile;
  return seed.nodes.map((node) => {
    const gateway = seed.gateways.find((candidate) => candidate.GwySerNo === node.GwySerNo);
    if (!gateway) throw new Error(`No gateway ${node.GwySerNo} in the seed`);
    return {
      meterId: node.meterId,
      tenantId: gateway.tenantId,
      siteId: gateway.siteId,
      GwySerNo: node.GwySerNo,
      NodeSerNo: node.NodeSerNo,
      ElementAddr: node.ElementAddr,
      NodeType: 1,
      SlaveAddr: node.SlaveAddr,
      label: `${seed.meterDefaults.labelPrefix} ${node.meterId.slice(-5)}`.slice(0, 19),
      registerTemplate: seed.meterDefaults.registerTemplate.map((register) => {
        const DataType = normalizeRegisterDataType(register.DataType);
        if (DataType === null) throw new Error(`Unsupported DataType ${register.DataType}`);
        return { ParamIdx: register.ParamIdx, Available: register.Available === 0 ? 0 : 1, ModbusAddr: register.ModbusAddr, DataType };
      }),
    };
  });
}

/** Error codes the fake gateway answers with (RS485 document v2, section 11). */
export const RESPONDER_ERRORS = {
  alreadyExists: 36,
  notFound: 34,
  full: -1,
  missingLabel: -1,
} as const;

export interface GatewayResponderOptions {
  meters: readonly Pick<SampleMeter, "meterId" | "GwySerNo" | "NodeSerNo" | "ElementAddr" | "SlaveAddr">[];
  publish: (topic: string, payload: string) => Promise<void>;
  /** Meters whose commands get no answer at all (the API then times out). */
  timeoutMeterIds?: ReadonlySet<string>;
  /** Meters a gateway accepts before it answers "full". */
  maxDevicesPerGateway?: number;
  latencyMs?: number;
}

const key = (gateway: string, node: string, slave: number | string) => `${gateway}|${node}|${String(slave)}`;

export class GatewayResponder {
  private readonly registry = new Map<string, { meterId: string; GwySerNo: string; ElementAddr: number }>();

  constructor(private readonly options: GatewayResponderOptions) {
    for (const meter of options.meters) {
      this.registry.set(key(meter.GwySerNo, meter.NodeSerNo, meter.SlaveAddr), meter);
    }
  }

  async handle(topic: string, payload: Uint8Array): Promise<boolean> {
    const gateway = /^([^/]+)\/command$/.exec(topic)?.[1];
    if (!gateway) return false;
    let parsed: unknown;
    try {
      parsed = JSON.parse(Buffer.from(payload).toString("utf8"));
    } catch {
      return false;
    }
    const validation = validatePacket(parsed);
    if (!validation.valid || validation.packet?.JsonPacketID !== 151) return false;
    const packet = validation.packet as EnergyMeterCommandPacket;
    const action = packet.Action === "ADD" ? 0 : packet.Action === "UPDATE" ? 1 : packet.Action === "REMOVE" ? 2 : packet.Action;
    const id = key(gateway, packet.NodeSerNo, packet.SlaveAddr);
    const existing = this.registry.get(id);
    if (existing && existing.ElementAddr !== packet.ElementAddr) return true;
    if (existing && this.options.timeoutMeterIds?.has(existing.meterId)) return true;

    const onGateway = [...this.registry.values()].filter((meter) => meter.GwySerNo === gateway).length;
    let errorCode = 0;
    if (action !== 2 && packet.Label.trim().length === 0) errorCode = RESPONDER_ERRORS.missingLabel;
    else if (action === 0 && existing) errorCode = RESPONDER_ERRORS.alreadyExists;
    else if (action === 0 && onGateway >= (this.options.maxDevicesPerGateway ?? 256)) errorCode = RESPONDER_ERRORS.full;
    else if ((action === 1 || action === 2) && !existing) errorCode = RESPONDER_ERRORS.notFound;
    else if (action === 0 || action === 1) {
      this.registry.set(id, { meterId: existing?.meterId ?? `command-${gateway}-${packet.NodeSerNo}`, GwySerNo: gateway, ElementAddr: packet.ElementAddr });
    } else if (action === 2) {
      this.registry.delete(id);
    }

    if (this.options.latencyMs) await new Promise((resolve) => setTimeout(resolve, this.options.latencyMs));
    const ack = buildEnergyMeterAckPacket({
      JsonPacketID: 160,
      GwySerNo: gateway,
      NodeSerNo: packet.NodeSerNo,
      ElementAddr: packet.ElementAddr,
      NodeType: 1,
      MsgSeqNo: packet.MsgSeqNo,
      ErrorCode: errorCode,
      ErrorMsg: describeDeviceError("NODE", errorCode),
    });
    await this.options.publish(`${gateway}/message`, JSON.stringify(ack));
    return true;
  }
}
