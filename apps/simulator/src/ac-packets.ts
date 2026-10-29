import {
  buildAcPacket,
  type AcPacket,
  type GroupCommandAckPacket,
} from "@energy/contracts";
import { config } from "./config.js";
import type { SimulatorMeter } from "./fleet.js";

export type SimulatorAcPacketId = 13 | 113 | 4 | 104 | 119 | 120 | 20 | 21;

export function isAcPacketId(value: number): value is SimulatorAcPacketId {
  return [13, 113, 4, 104, 119, 120, 20, 21].includes(value);
}

export function createAcPacket(
  meter: SimulatorMeter,
  packetId: SimulatorAcPacketId,
  sequence: number,
  simulatedAt: Date,
  includeSimClock: boolean,
): AcPacket {
  const identity = {
    GwySerNo: meter.GwySerNo,
    NodeSerNo: meter.NodeSerNo,
    SlaveAddr: meter.SlaveAddr,
  };
  if (packetId === 119 || packetId === 120 || packetId === 20 || packetId === 21) {
    const packet: GroupCommandAckPacket = {
      JsonPacketID: packetId,
      Seq: sequence,
      ...identity,
      ...(includeSimClock ? { _simTs: simulatedAt.toISOString() } : {}),
    };
    return buildAcPacket(packet);
  }

  const packet = {
    JsonPacketID: packetId,
    currACState: { ...config.simulation.acState },
    ...identity,
    ...(includeSimClock ? { _simTs: simulatedAt.toISOString() } : {}),
  };
  return buildAcPacket(packet);
}
