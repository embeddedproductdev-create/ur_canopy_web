import {
  buildAcPacket,
  buildEnergyMeterAckPacket,
  describeDeviceError,
  fromWireDataType,
  validatePacket,
  type AcCommandPacket,
  type EnergyMeterCommandPacket,
} from "@energy/contracts";
import { config, isSiteType } from "./config.js";
import type { SimulatorMeter } from "./fleet.js";
import { seededRandom } from "./random.js";

export type SimulatorPublish = (
  topic: string,
  payload: string,
) => Promise<void>;

export interface CommandResponderOptions {
  meters: readonly SimulatorMeter[];
  publish: SimulatorPublish;
  timeoutMeterIds?: ReadonlySet<string>;
  simClockEnabled?: boolean;
  now?: () => Date;
  random?: () => number;
  wait?: (milliseconds: number) => Promise<void>;
}

function commandIdentityKey(
  gateway: string,
  node: string,
  slave: number | string,
): string {
  return `${gateway}|${node}|${String(slave)}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function delay(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

export class CommandResponder {
  private readonly random: () => number;
  private readonly wait: (milliseconds: number) => Promise<void>;
  private readonly registry = new Map<string, SimulatorMeter>();

  constructor(private readonly options: CommandResponderOptions) {
    this.random = options.random ?? seededRandom(config.simulation.randomSeed + 1);
    this.wait = options.wait ?? delay;
    for (const meter of options.meters) {
      this.registry.set(
        commandIdentityKey(meter.GwySerNo, meter.NodeSerNo, meter.SlaveAddr),
        meter,
      );
    }
  }

  async handle(topic: string, payload: Uint8Array): Promise<boolean> {
    const topicMatch = /^([^/]+)\/command$/.exec(topic);
    if (!topicMatch) return false;
    const topicGateway = topicMatch[1];
    if (!topicGateway) return false;

    let parsed: unknown;
    try {
      parsed = JSON.parse(Buffer.from(payload).toString("utf8")) as unknown;
    } catch {
      return false;
    }
    if (
      isRecord(parsed) &&
      parsed.JsonPacketID === 151 &&
      !Object.hasOwn(parsed, "Label")
    ) {
      parsed = { ...parsed, Label: "" };
    }
    const validation = validatePacket(parsed);
    if (!validation.valid || !validation.packet) return false;

    if (validation.packet.JsonPacketID === 151) {
      await this.respondToMeterCommand(
        topicGateway,
        validation.packet as EnergyMeterCommandPacket,
      );
      return true;
    }
    if (
      validation.packet.JsonPacketID === 3 ||
      validation.packet.JsonPacketID === 103
    ) {
      await this.respondToAcCommand(
        topicGateway,
        validation.packet as AcCommandPacket,
      );
      return true;
    }
    return false;
  }

  private async respondToMeterCommand(
    topicGateway: string,
    packet: EnergyMeterCommandPacket,
  ): Promise<void> {
    if (
      typeof packet.NodeSerNo !== "string" ||
      (typeof packet.SlaveAddr !== "number" &&
        typeof packet.SlaveAddr !== "string") ||
      (typeof packet.MsgSeqNo !== "number" &&
        typeof packet.MsgSeqNo !== "string")
    ) {
      return;
    }
    if (this.random() < config.commandResponder.failureRate) return;

    const key = commandIdentityKey(
      topicGateway,
      packet.NodeSerNo,
      packet.SlaveAddr,
    );
    const existing = this.registry.get(key);
    if (existing && existing.ElementAddr !== packet.ElementAddr) return;
    if (
      existing &&
      this.options.timeoutMeterIds?.has(existing.meterId)
    ) {
      return;
    }
    const countForGateway = [...this.registry.values()].filter(
      (meter) => meter.GwySerNo === topicGateway,
    ).length;
    let errorCode = config.commandResponder.errorCodes.success;

    if (packet.Action !== 2 && packet.Label.trim().length === 0) {
      errorCode = config.commandResponder.errorCodes.MISSING_LABEL;
    } else if (packet.Action === 0 && existing) {
      errorCode =
        config.commandResponder.errorCodes.MODBUS_DEVICE_ALREADY_EXISTS;
    } else if (packet.Action === 0 && countForGateway >= config.commandResponder.maxDevicesPerGateway) {
      errorCode = config.commandResponder.errorCodes.REGISTRY_FULL;
    } else if (
      packet.Action !== 0 &&
      packet.Action !== 1 &&
      packet.Action !== 2
    ) {
      errorCode = -1;
    } else if (
      (packet.Action === 1 || packet.Action === 2) &&
      !existing
    ) {
      errorCode = config.commandResponder.errorCodes.MODBUS_DEVICE_NOT_FOUND;
    } else if (packet.Action === 0 || packet.Action === 1) {
      const gatewayMeter = this.options.meters.find(
        (meter) => meter.GwySerNo === topicGateway,
      );
      const gatewayConfig = config.gateways.find(
        (gateway) => gateway.GwySerNo === topicGateway,
      );
      const siteId = existing?.siteId ?? gatewayMeter?.siteId ?? gatewayConfig?.siteId;
      const site = config.sites.find((entry) => entry.siteId === siteId);
      if (!site || !isSiteType(site.siteType)) return;
      const meter: SimulatorMeter = {
        meterId:
          existing?.meterId ??
          `${config.commandResponder.newMeterIdPrefix}${topicGateway}-${packet.NodeSerNo}`,
        tenantId: existing?.tenantId ?? site.tenantId,
        siteId: existing?.siteId ?? site.siteId,
        siteType: existing?.siteType ?? site.siteType,
        GwySerNo: topicGateway,
        NodeSerNo: packet.NodeSerNo,
        ElementAddr: packet.ElementAddr,
        NodeType: 1,
        readingPacketId: existing?.readingPacketId ?? 152,
        label: packet.Label,
        SlaveAddr: packet.SlaveAddr,
        registerTemplate: packet.RegisterMap.map((register) => ({
          ...register,
          DataType: fromWireDataType(register.DataType),
        })),
      };
      this.registry.set(key, meter);
    } else if (packet.Action === 2 && existing) {
      this.registry.delete(key);
    }

    const latency =
      config.commandResponder.minimumLatencyMs +
      Math.floor(
        this.random() *
          (config.commandResponder.maximumLatencyMs -
            config.commandResponder.minimumLatencyMs +
            1),
      );
    await this.wait(latency);
    const ack = buildEnergyMeterAckPacket({
      JsonPacketID: 160,
      GwySerNo: topicGateway,
      NodeSerNo: packet.NodeSerNo,
      ElementAddr: packet.ElementAddr,
      NodeType: 1,
      MsgSeqNo: packet.MsgSeqNo,
      ErrorCode: errorCode,
      ErrorMsg: describeDeviceError("NODE", errorCode),
      ...(this.options.simClockEnabled
        ? { _simTs: (this.options.now ?? (() => new Date()))().toISOString() }
        : {}),
    });
    await this.options.publish(
      `${topicGateway}/message`,
      JSON.stringify(ack),
    );
  }

  private async respondToAcCommand(
    topicGateway: string,
    packet: AcCommandPacket,
  ): Promise<void> {
    const response = buildAcPacket({
      ...packet,
      ...(this.options.simClockEnabled && !Object.hasOwn(packet, "_simTs")
        ? { _simTs: (this.options.now ?? (() => new Date()))().toISOString() }
        : {}),
      JsonPacketID: packet.JsonPacketID === 3 ? 13 : 113,
    });
    await this.options.publish(
      `${topicGateway}/message`,
      JSON.stringify(response),
    );
  }
}
