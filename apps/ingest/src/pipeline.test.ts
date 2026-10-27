import { describe, expect, it } from "vitest";
import type {
  EnergyMeterAckPacket,
  MeterIdentity,
  ParameterCatalogEntry,
} from "@energy/contracts";
import {
  meterCommandAcknowledgementUpdate,
  matchesPendingMeterCommand,
  pendingMeterCommandFilter,
  type PendingMeterCommand,
} from "./command-ack.js";
import { UnorderedBatchWriter } from "./batch-writer.js";
import { decodeRegisterValue } from "./decode.js";
import { isDuplicateWithinWindow } from "./duplicate.js";
import { handlePacket } from "./handlers.js";
import { processIncomingMessage } from "./pipeline.js";
import type {
  DuplicatePacket,
  EnergyMeterRecord,
  IngestStore,
  ReadingDocument,
  TenantSiteScope,
} from "./store.js";

const receivedAt = new Date("2026-01-01T00:00:00.000Z");
const identity = {
  GwySerNo: "GWY00013",
  NodeSerNo: "NODE00001",
  SlaveAddr: 1,
};
const floatWord0 = 0x3f80;

class MemoryStore implements IngestStore {
  rawPackets: Record<string, unknown>[] = [];
  deadLetters: Record<string, unknown>[] = [];
  readings: ReadingDocument[] = [];
  duplicates = new Map<string, Date>();
  acknowledged: EnergyMeterAckPacket[] = [];
  command: PendingMeterCommand = {
    ...identity,
    MsgSeqNo: 22,
    status: "pending",
  };

  meter: EnergyMeterRecord = {
    tenantId: "tenant-001",
    siteId: "site-001",
    meterId: "meter-00001",
    ...identity,
    registerTemplate: [
      { ParamIdx: 1, Available: 1, ModbusAddr: 0, DataType: "float32" },
      { ParamIdx: 2, Available: 1, ModbusAddr: 2, DataType: "int16" },
    ],
  };
  parameters: ParameterCatalogEntry[] = [
    {
      ParamIdx: 1,
      key: "placeholder_voltage",
      unit: "V",
      group: "placeholder",
      rollupType: "last",
    },
    {
      ParamIdx: 2,
      key: "placeholder_current",
      unit: "A",
      group: "placeholder",
      rollupType: "last",
    },
  ];

  async findGatewayScope(GwySerNo: string): Promise<TenantSiteScope | null> {
    return GwySerNo === identity.GwySerNo
      ? { tenantId: "tenant-001", siteId: "site-001" }
      : null;
  }
  async insertRawPacket(document: Record<string, unknown>): Promise<void> {
    this.rawPackets.push(document);
  }
  async insertDeadLetter(document: Record<string, unknown>): Promise<void> {
    this.deadLetters.push(document);
  }
  async findMeter(value: MeterIdentity): Promise<EnergyMeterRecord | null> {
    return this.meter.GwySerNo === value.GwySerNo &&
      this.meter.NodeSerNo === value.NodeSerNo &&
      this.meter.SlaveAddr === value.SlaveAddr
      ? this.meter
      : null;
  }
  async findParameterCatalog(): Promise<ParameterCatalogEntry[]> {
    return this.parameters;
  }
  async acknowledgeMeterCommand(
    packet: EnergyMeterAckPacket,
  ): Promise<boolean> {
    if (!matchesPendingMeterCommand(this.command, packet)) return false;
    this.command.status = Number(packet.ErrorCode) === 0 ? "acknowledged" : "failed";
    this.command.errorCode = packet.ErrorCode;
    this.command.errorMsg = packet.ErrorMsg ?? null;
    this.acknowledged.push(packet);
    return true;
  }
  async claimDuplicate(packet: DuplicatePacket): Promise<boolean> {
    const key = [
      packet.GwySerNo,
      packet.NodeSerNo,
      packet.SlaveAddr,
      packet.MsgSeqNo,
      packet.payloadHash,
    ].join("|");
    const firstSeen = this.duplicates.get(key);
    if (firstSeen && isDuplicateWithinWindow(firstSeen, packet.firstSeenAt)) {
      return false;
    }
    this.duplicates.set(key, packet.firstSeenAt);
    return true;
  }
  async releaseDuplicate(packet: DuplicatePacket): Promise<void> {
    const key = [
      packet.GwySerNo,
      packet.NodeSerNo,
      packet.SlaveAddr,
      packet.MsgSeqNo,
      packet.payloadHash,
    ].join("|");
    this.duplicates.delete(key);
  }
  async insertReadings(documents: ReadingDocument[]): Promise<void> {
    this.readings.push(...documents);
  }
  async close(): Promise<void> {}
}

function packet(values: unknown[]): Record<string, unknown> {
  return {
    JsonPacketID: 152,
    ...identity,
    MsgSeqNo: 22,
    ErrorCode: 0,
    ErrorMsg: "",
    Readings: values,
  };
}

describe("ingest foundation", () => {
  it("decodes float32 and signed integer registers", () => {
    expect(decodeRegisterValue([floatWord0, 0], "float32")).toBe(1);
    expect(decodeRegisterValue([0x3f, 0x80, 0, 0], "float32")).toBe(1);
    expect(decodeRegisterValue(0xfffe, "int16")).toBe(-2);
    expect(decodeRegisterValue([0xff, 0xfe], "int16")).toBe(-2);
  });

  it("flushes inserts in unordered batches", async () => {
    const writes: { documents: number[]; ordered: boolean }[] = [];
    const writer = new UnorderedBatchWriter<number>(
      async (documents, options) => {
        writes.push({ documents, ordered: options.ordered });
      },
      10,
      60_000,
    );

    const first = writer.enqueue([1, 2]);
    const second = writer.enqueue([3]);
    await writer.flush();
    await Promise.all([first, second]);

    expect(writes).toEqual([{ documents: [1, 2, 3], ordered: false }]);
  });

  it("detects duplicates only for identical values inside 24 hours", () => {
    expect(isDuplicateWithinWindow(receivedAt, new Date(receivedAt.getTime() + 86_399_999))).toBe(true);
    expect(isDuplicateWithinWindow(receivedAt, new Date(receivedAt.getTime() + 86_400_001))).toBe(false);
    expect(isDuplicateWithinWindow(new Date(receivedAt.getTime() + 1), receivedAt)).toBe(false);
  });

  it("routes a meter acknowledgement to its pending device command", async () => {
    const store = new MemoryStore();
    const acknowledgement: EnergyMeterAckPacket = {
      JsonPacketID: 160,
      ...identity,
      MsgSeqNo: 22,
      ErrorSource: "NODE",
      ErrorCode: 0,
      ErrorMsg: "",
      Rssi: -70,
    };
    const routed = await handlePacket(acknowledgement, { store, receivedAt });
    expect(routed).toBe(true);
    expect(store.command.status).toBe("acknowledged");
    expect(store.command.errorCode).toBe(0);
    expect(store.acknowledged).toHaveLength(1);
    expect(pendingMeterCommandFilter(acknowledgement)).toEqual({
      ...identity,
      MsgSeqNo: 22,
      status: "pending",
    });
    expect(meterCommandAcknowledgementUpdate(acknowledgement, receivedAt)).toMatchObject({
      status: "acknowledged",
      acknowledgedAt: receivedAt,
      errorSource: "NODE",
      errorCode: 0,
      errorMsg: "",
      rssi: -70,
    });

    expect(
      matchesPendingMeterCommand(
        { ...store.command, status: "pending", NodeSerNo: "OTHER" },
        acknowledgement,
      ),
    ).toBe(false);
  });

  it("dead-letters an acknowledgement that has no matching pending command", async () => {
    const store = new MemoryStore();
    const result = await processIncomingMessage(
      "GWY00013/message",
      Buffer.from(
        JSON.stringify({
          JsonPacketID: 160,
          ...identity,
          MsgSeqNo: 999,
          ErrorSource: "GATEWAY",
          ErrorCode: 12,
          ErrorMsg: "unknown command",
          Rssi: -71,
        }),
      ),
      { store, clock: { now: () => receivedAt } },
    );

    expect(result.status).toBe("rejected");
    expect(store.deadLetters[0]?.reason).toContain("No pending meter command");
  });

  it("stores named values, nulls unavailable values, and ignores a duplicate reading", async () => {
    const store = new MemoryStore();
    const message = packet([
      { Idx: 1, Available: 1, Raw: [floatWord0, 0] },
      { Idx: 2, Available: 1, Raw: 0xfffe },
      { Idx: 1, Available: 0, Raw: [floatWord0, 0] },
    ]);
    const body = Buffer.from(JSON.stringify(message));
    const first = await processIncomingMessage("GWY00013/message", body, {
      store,
      clock: { now: () => receivedAt },
      environment: { NODE_ENV: "production", SIM_CLOCK: "true" },
    });
    const second = await processIncomingMessage("GWY00013/message", body, {
      store,
      clock: { now: () => new Date(receivedAt.getTime() + 1_000) },
      environment: { NODE_ENV: "production", SIM_CLOCK: "true" },
    });

    expect(first.status).toBe("processed");
    expect(second.status).toBe("duplicate");
    expect(store.readings).toHaveLength(1);
    expect(store.readings[0]?.values).toEqual({
      placeholder_voltage: null,
      placeholder_current: -2,
    });

    const changedValues = packet([
      { Idx: 1, Available: 1, Raw: [0x4000, 0] },
      { Idx: 2, Available: 1, Raw: 0xfffd },
    ]);
    const changedReadings = changedValues.Readings;
    if (!Array.isArray(changedReadings)) {
      throw new Error("Test packet readings must be an array");
    }
    const changedResult = await processIncomingMessage(
      "GWY00013/message",
      Buffer.from(JSON.stringify(changedValues)),
      {
        store,
        clock: { now: () => new Date(receivedAt.getTime() + 2_000) },
        environment: { NODE_ENV: "production" },
      },
    );
    const reorderedResult = await processIncomingMessage(
      "GWY00013/message",
      Buffer.from(
        JSON.stringify({
          ...changedValues,
          Readings: [...changedReadings].reverse(),
        }),
      ),
      {
        store,
        clock: { now: () => new Date(receivedAt.getTime() + 3_000) },
        environment: { NODE_ENV: "production" },
      },
    );
    expect(changedResult.status).toBe("processed");
    expect(reorderedResult.status).toBe("duplicate");
    expect(store.readings).toHaveLength(2);
  });

  it("sends malformed messages to dead letters with a reason", async () => {
    const store = new MemoryStore();
    const result = await processIncomingMessage(
      "GWY00013/message",
      Buffer.from('{"JsonPacketID":152,"Readings":[]}'),
      {
        store,
        clock: { now: () => receivedAt },
      },
    );

    expect(result.status).toBe("rejected");
    expect(store.rawPackets).toHaveLength(1);
    expect(store.deadLetters).toHaveLength(1);
    expect(store.deadLetters[0]?.reason).toEqual(expect.stringContaining("required"));
  });

  it("uses simulated timestamps only when explicitly enabled in development", async () => {
    const store = new MemoryStore();
    const message = { ...packet([]), _simTs: "2025-12-31T23:00:00.000Z" };
    await processIncomingMessage(
      "GWY00013/message",
      Buffer.from(JSON.stringify(message)),
      {
        store,
        clock: { now: () => receivedAt },
        environment: { NODE_ENV: "development", SIM_CLOCK: "true" },
      },
    );
    expect(store.readings[0]?.receivedAt.toISOString()).toBe("2025-12-31T23:00:00.000Z");
    const duplicate = await processIncomingMessage(
      "GWY00013/message",
      Buffer.from(JSON.stringify(message)),
      {
        store,
        clock: { now: () => new Date(receivedAt.getTime() + 1_000) },
        environment: { NODE_ENV: "development", SIM_CLOCK: "true" },
      },
    );
    expect(duplicate.status).toBe("duplicate");

    const productionStore = new MemoryStore();
    await processIncomingMessage(
      "GWY00013/message",
      Buffer.from(JSON.stringify(message)),
      {
        store: productionStore,
        clock: { now: () => receivedAt },
        environment: { NODE_ENV: "production", SIM_CLOCK: "true" },
      },
    );
    expect(productionStore.readings[0]?.receivedAt).toEqual(receivedAt);
  });
});
