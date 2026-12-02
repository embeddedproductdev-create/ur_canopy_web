import { describe, expect, it } from "vitest";
import type {
  EnergyMeterAckPacket,
  MeterCommandAcknowledgement,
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
  AcStateUpdate,
  AcUnitIdentity,
  AcUnitRecord,
  DuplicatePacket,
  EnergyMeterRecord,
  IngestStore,
  ReadingDocument,
  MeterCommunicationUpdate,
  NodeProvisionUpdate,
  NodeHeartbeatUpdate,
  NodePublishPeriodAckUpdate,
  TenantSiteScope,
} from "./store.js";

const receivedAt = new Date("2026-01-01T00:00:00.000Z");
const identity = {
  GwySerNo: "GWY00013",
  NodeSerNo: "NODE00001",
  ElementAddr: 5,
  NodeType: 1 as const,
  SlaveAddr: 1,
};
const floatOne = 0x3f80_0000;

class MemoryStore implements IngestStore {
  rawPackets: Record<string, unknown>[] = [];
  deadLetters: Record<string, unknown>[] = [];
  readings: ReadingDocument[] = [];
  communicationUpdates: MeterCommunicationUpdate[] = [];
  provisionedNodes: NodeProvisionUpdate[] = [];
  heartbeats: NodeHeartbeatUpdate[] = [];
  publishPeriodAcks: NodePublishPeriodAckUpdate[] = [];
  duplicates = new Map<string, Date>();
  acknowledged: MeterCommandAcknowledgement[] = [];
  command: PendingMeterCommand = {
    GwySerNo: identity.GwySerNo,
    NodeSerNo: identity.NodeSerNo,
    ElementAddr: identity.ElementAddr,
    NodeType: identity.NodeType,
    MsgSeqNo: 22,
    status: "pending",
  };

  meter: EnergyMeterRecord = {
    tenantId: "tenant-001",
    siteId: "site-001",
    meterId: "meter-00001",
    ...identity,
    ElementAddr: identity.ElementAddr,
    NodeType: identity.NodeType,
    registerTemplate: [
      { ParamIdx: 0, Available: 1, ModbusAddr: 4000, DataType: "FLOAT" },
      { ParamIdx: 1, Available: 1, ModbusAddr: 4002, DataType: "UINT16" },
    ],
  };
  parameters: ParameterCatalogEntry[] = [
    {
      ParamIdx: 0,
      key: "placeholder_voltage",
      unit: "V",
      group: "placeholder",
      rollupType: "last",
    },
    {
      ParamIdx: 1,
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
  async provisionNode(node: NodeProvisionUpdate): Promise<void> {
    this.provisionedNodes.push(node);
  }
  async updateNodeHeartbeat(update: NodeHeartbeatUpdate): Promise<void> {
    this.heartbeats.push(update);
  }
  async acknowledgeNodePublishPeriod(
    update: NodePublishPeriodAckUpdate,
  ): Promise<void> {
    this.publishPeriodAcks.push(update);
  }
  async acknowledgeMeterCommand(
    packet: MeterCommandAcknowledgement,
  ): Promise<boolean> {
    if (!matchesPendingMeterCommand(this.command, packet)) return false;
    const update = meterCommandAcknowledgementUpdate(packet, receivedAt);
    this.command.status = update.status as string;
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
  async updateMeterCommunication(update: MeterCommunicationUpdate): Promise<void> {
    this.communicationUpdates.push(update);
  }
  acUnits: AcUnitRecord[] = [
    {
      tenantId: "tenant-001",
      siteId: "site-001",
      acId: "ac-GWY00013-NODE00001-3",
      GwySerNo: identity.GwySerNo,
      NodeSerNo: identity.NodeSerNo,
      SlaveAddr: 3,
    },
  ];
  acStates: AcStateUpdate[] = [];
  async findAcUnit(value: AcUnitIdentity): Promise<AcUnitRecord | null> {
    this.acLookups.push(value);
    return (
      this.acUnits.find(
        (unit) =>
          unit.GwySerNo === value.GwySerNo &&
          unit.NodeSerNo === value.NodeSerNo &&
          (value.SlaveAddr === undefined || unit.SlaveAddr === value.SlaveAddr),
      ) ?? null
    );
  }
  acLookups: AcUnitIdentity[] = [];
  async recordAcState(update: AcStateUpdate): Promise<void> {
    this.acStates.push(update);
  }
  async close(): Promise<void> {}
}

function packet(
  values: unknown[],
  JsonPacketID: 152 | 153 = 152,
): Record<string, unknown> {
  return {
    JsonPacketID,
    ...identity,
    MsgSeqNo: 22,
    Label: "Main incomer",
    ReadingCount: values.length,
    ErrorCode: 0,
    ErrorMsg: "SUCCESS",
    Readings: values,
  };
}

describe("ingest foundation", () => {
  it("persists a successful v2 node provisioning packet", async () => {
    const store = new MemoryStore();
    const provision = {
      JsonPacketID: 100,
      GwySerNo: identity.GwySerNo,
      NodeSerNo: "NODE-NEW",
      ElementAddr: 6,
      NodeType: 1,
      MsgSeqNo: 1,
      ErrorCode: 0,
      ErrorMsg: "SUCCESS",
    };
    const result = await processIncomingMessage(
      `${identity.GwySerNo}/message`,
      Buffer.from(JSON.stringify(provision)),
      { store, clock: { now: () => receivedAt } },
    );

    expect(result.status).toBe("processed");
    expect(store.provisionedNodes).toEqual([
      {
        tenantId: "tenant-001",
        siteId: "site-001",
        GwySerNo: identity.GwySerNo,
        NodeSerNo: "NODE-NEW",
        ElementAddr: 6,
        NodeType: 1,
        receivedAt,
        ErrorCode: 0,
        ErrorMsg: "SUCCESS",
      },
    ]);
  });

  it("persists failed node provisioning outcomes", async () => {
    const store = new MemoryStore();
    const result = await processIncomingMessage(
      `${identity.GwySerNo}/message`,
      Buffer.from(JSON.stringify({
        JsonPacketID: 100,
        GwySerNo: identity.GwySerNo,
        NodeSerNo: "NODE-FAILED",
        ElementAddr: 7,
        NodeType: 1,
        MsgSeqNo: 2,
        ErrorCode: 35,
        ErrorMsg: "CAPACITY_EXCEEDED",
      })),
      { store, clock: { now: () => receivedAt } },
    );

    expect(result.status).toBe("processed");
    expect(store.provisionedNodes[0]).toMatchObject({
      NodeSerNo: "NODE-FAILED",
      ErrorCode: 35,
      ErrorMsg: "CAPACITY_EXCEEDED",
    });
  });

  it("persists a v2 node heartbeat against its gateway scope", async () => {
    const store = new MemoryStore();
    const heartbeat = {
      JsonPacketID: 106,
      GwySerNo: identity.GwySerNo,
      NodeSerNo: identity.NodeSerNo,
      ElementAddr: identity.ElementAddr,
      NodeType: identity.NodeType,
      MsgSeqNo: 3,
      MajVersion: 1,
      MinVersion: 2,
      PatchVersion: 3,
      UptimeHrs: 72.5,
      PublishPeriodSec: 60,
      Provisioned: 1,
      ErrorCode: 0,
      ErrorMsg: "SUCCESS",
    };
    const result = await processIncomingMessage(
      `${identity.GwySerNo}/message`,
      Buffer.from(JSON.stringify(heartbeat)),
      { store, clock: { now: () => receivedAt } },
    );

    expect(result.status).toBe("processed");
    expect(store.heartbeats).toEqual([
      {
        tenantId: "tenant-001",
        siteId: "site-001",
        heartbeat,
        receivedAt,
      },
    ]);
  });

  it("persists successful publish-period acknowledgements", async () => {
    const store = new MemoryStore();
    const acknowledgement = {
      JsonPacketID: 107,
      GwySerNo: identity.GwySerNo,
      NodeSerNo: identity.NodeSerNo,
      ElementAddr: identity.ElementAddr,
      NodeType: identity.NodeType,
      MsgSeqNo: 4,
      PublishPeriodSec: 60,
      ErrorCode: 0,
      ErrorMsg: "SUCCESS",
    };
    const result = await processIncomingMessage(
      `${identity.GwySerNo}/message`,
      Buffer.from(JSON.stringify(acknowledgement)),
      { store, clock: { now: () => receivedAt } },
    );

    expect(result.status).toBe("processed");
    expect(store.publishPeriodAcks).toEqual([
      {
        tenantId: "tenant-001",
        siteId: "site-001",
        packet: acknowledgement,
        receivedAt,
      },
    ]);
  });

  it("rejects known packet routes that do not yet have an implemented handler", async () => {
    const store = new MemoryStore();
    const result = await processIncomingMessage(
      `${identity.GwySerNo}/message`,
      Buffer.from(JSON.stringify({
        JsonPacketID: 3,
        currACState: { AmbientTemperature: 24 },
      })),
      { store, clock: { now: () => receivedAt } },
    );

    expect(result.status).toBe("rejected");
    expect(store.deadLetters.at(-1)?.reason).toContain(
      "has no implemented packet handler",
    );
  });

  describe("AC unit state", () => {
    const acState = {
      Power: "ON",
      Mode: "COOL",
      SetTemperature: 23,
      RoomTemperature: 26,
      FanSpeed: "AUTO",
      AmbientTemperature: 28.5,
    };
    const send = (store: MemoryStore, packet: Record<string, unknown>) =>
      processIncomingMessage(
        `${identity.GwySerNo}/message`,
        Buffer.from(JSON.stringify(packet)),
        { store, clock: { now: () => receivedAt } },
      );
    const acPacket = (JsonPacketID: number, SlaveAddr = 3) => ({
      JsonPacketID,
      GwySerNo: identity.GwySerNo,
      NodeSerNo: identity.NodeSerNo,
      SlaveAddr,
      currACState: acState,
    });

    it.each([
      [13, "command_ack"],
      [113, "command_ack"],
      [4, "manual_remote"],
      [104, "manual_remote"],
    ] as const)("records the state a registered AC unit reports in packet %i as %s", async (id, source) => {
      const store = new MemoryStore();
      const result = await send(store, acPacket(id));
      expect(result.status).toBe("processed");
      expect(store.acStates).toHaveLength(1);
      expect(store.acStates[0]).toMatchObject({
        unit: { acId: "ac-GWY00013-NODE00001-3", tenantId: "tenant-001", siteId: "site-001" },
        JsonPacketID: id,
        source,
        currACState: acState,
        receivedAt,
      });
    });

    describe("Suman AC controller status (packet 157)", () => {
      const sumanPacket = (SlaveAddr: number | null = 2) => ({
        JsonPacketID: 157,
        MsgSeqNo: 50,
        GwySerNo: identity.GwySerNo,
        NodeSerNo: identity.NodeSerNo,
        ElementAddr: 5,
        NodeType: 1,
        ...(SlaveAddr === null ? {} : { SlaveAddr }),
        Label: "AHU-01",
        IsEventDriven: false,
        CtrlSetTemp: 230,
        CtrlOperatingMode: 0,
        ReturnAirTemp: 215,
        CompressorStatus: 1,
        FanStatus: 1,
        Comp1RunHours: 720,
        ErrorCode: 0,
        ErrorMsg: "SUCCESS",
      });
      const withSuman = () => {
        const store = new MemoryStore();
        store.acUnits.push({
          tenantId: "tenant-001",
          siteId: "site-001",
          acId: "ac-suman-2",
          GwySerNo: identity.GwySerNo,
          NodeSerNo: identity.NodeSerNo,
          SlaveAddr: 2,
        });
        return store;
      };

      it("records the periodic status of a registered controller, found by gateway, node and slave address", async () => {
        const store = withSuman();
        const result = await send(store, sumanPacket());
        expect(result.status).toBe("processed");
        expect(store.acLookups.at(-1)).toEqual({ GwySerNo: identity.GwySerNo, NodeSerNo: identity.NodeSerNo, SlaveAddr: 2 });
        expect(store.acStates).toHaveLength(1);
        expect(store.acStates[0]).toMatchObject({
          unit: { acId: "ac-suman-2" },
          JsonPacketID: 157,
          source: "periodic",
          currACState: { Power: 1, Mode: "Cool", Temperature: 23, "AmbientTemperature(Analog)": 21.5, Comp1RunHours: 720 },
          receivedAt,
        });
      });

      it("rejects a controller nobody registered", async () => {
        const store = withSuman();
        const result = await send(store, sumanPacket(9));
        expect(result.status).toBe("rejected");
        expect(store.acStates).toHaveLength(0);
        expect(store.deadLetters.at(-1)?.reason).toContain("No AC unit matches");
      });

      it("rejects a status packet without a slave address (it cannot say which controller it is)", async () => {
        const store = withSuman();
        const result = await send(store, sumanPacket(null));
        expect(result.status).toBe("rejected");
        expect(store.acStates).toHaveLength(0);
      });
    });

    it("rejects state from an AC unit nobody registered, and says which one", async () => {
      const store = new MemoryStore();
      const result = await send(store, acPacket(13, 99));
      expect(result.status).toBe("rejected");
      expect(store.acStates).toHaveLength(0);
      expect(store.deadLetters.at(-1)?.reason).toContain("No AC unit matches");
    });

    it("records state from a packet without a slave address, as the MQTT AC control PDF sends it (gateway and node only)", async () => {
      const store = new MemoryStore();
      const { SlaveAddr: _omitted, ...withoutSlave } = acPacket(113);
      const result = await send(store, withoutSlave);
      expect(result.status).toBe("processed");
      expect(store.acLookups.at(-1)).toEqual({ GwySerNo: identity.GwySerNo, NodeSerNo: identity.NodeSerNo });
      expect(store.acStates[0]?.unit.acId).toBe("ac-GWY00013-NODE00001-3");
    });

    it("identifies an AC attached to the gateway itself by the gateway serial alone (packets 4 and 13 carry no node serial; the node serial is optional)", async () => {
      const store = new MemoryStore();
      store.acUnits.push({
        tenantId: "tenant-001",
        siteId: "site-001",
        acId: "ac-gateway-own",
        GwySerNo: identity.GwySerNo,
        SlaveAddr: 1,
      });
      const result = await send(store, { JsonPacketID: 13, GwySerNo: identity.GwySerNo, currACState: acState });
      expect(result.status).toBe("processed");
      expect(store.acLookups.at(-1)).toEqual({ GwySerNo: identity.GwySerNo });
      expect(store.acStates[0]?.unit.acId).toBe("ac-gateway-own");
    });

    it("does not give a packet from a node to the AC on the gateway itself", async () => {
      const store = new MemoryStore();
      store.acUnits.length = 0;
      store.acUnits.push({
        tenantId: "tenant-001",
        siteId: "site-001",
        acId: "ac-gateway-own",
        GwySerNo: identity.GwySerNo,
        SlaveAddr: 1,
      });
      const result = await send(store, { JsonPacketID: 113, GwySerNo: identity.GwySerNo, NodeSerNo: identity.NodeSerNo, currACState: acState });
      expect(result.status).toBe("rejected");
      expect(store.acStates).toHaveLength(0);
    });

    it("rejects an AC packet that does not say which gateway it is from", async () => {
      const store = new MemoryStore();
      const result = await send(store, { JsonPacketID: 13, currACState: acState });
      expect(result.status).toBe("rejected");
      expect(store.acStates).toHaveLength(0);
    });
  });

  it("decodes raw uint32 values using the documented register types", () => {
    expect(decodeRegisterValue(floatOne, "FLOAT")).toBe(1);
    expect(decodeRegisterValue(0x0e10_0000, "LONG_INVERSE")).toBe(3600);
    expect(decodeRegisterValue(0x0001_ffff, "UINT16")).toBe(0xffff);
    expect(decodeRegisterValue(0xffff_fffe, "UINT32")).toBe(0xffff_fffe);
  });

  it("decodes the Raw values from the RS485 v2 sample reading packet (section 7.2)", () => {
    // Bit-level IEEE 754 results of the documented sample. The doc's prose example
    // ("1150631936 -> 1523.45") does not match these bits and is tracked as a doc question.
    expect(decodeRegisterValue(1150631936, 0)).toBe(1194);
    expect(decodeRegisterValue(1095037018, 0)).toBeCloseTo(12.3087, 4);
    expect(decodeRegisterValue(1060320051, 0)).toBeCloseTo(0.7, 6);
    expect(decodeRegisterValue(50, 2)).toBe(50);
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
      GwySerNo: identity.GwySerNo,
      NodeSerNo: identity.NodeSerNo,
      ElementAddr: identity.ElementAddr,
      NodeType: identity.NodeType,
      MsgSeqNo: 22,
      ErrorCode: 0,
      ErrorMsg: "SUCCESS",
    };
    const routed = await handlePacket(acknowledgement, { store, receivedAt });
    expect(routed).toBe(true);
    expect(store.command.status).toBe("acknowledged");
    expect(store.command.errorCode).toBe(0);
    expect(store.acknowledged).toHaveLength(1);
    expect(pendingMeterCommandFilter(acknowledgement)).toEqual({
      GwySerNo: identity.GwySerNo,
      NodeSerNo: identity.NodeSerNo,
      ElementAddr: identity.ElementAddr,
      NodeType: identity.NodeType,
      MsgSeqNo: 22,
      status: "pending",
    });
    expect(meterCommandAcknowledgementUpdate(acknowledgement, receivedAt)).toMatchObject({
      status: "acknowledged",
      acknowledgedAt: receivedAt,
      errorCode: 0,
      errorMsg: "SUCCESS",
    });

    expect(
      matchesPendingMeterCommand(
        { ...store.command, status: "pending", NodeSerNo: "OTHER" },
        acknowledgement,
      ),
    ).toBe(false);
  });

  it("treats the Addendum gateway timeout (ErrorSource GATEWAY, code 8, NODE_COMM_TIMEOUT) as a timeout", () => {
    const acknowledgement: EnergyMeterAckPacket = {
      JsonPacketID: 160,
      GwySerNo: identity.GwySerNo,
      NodeSerNo: identity.NodeSerNo,
      ElementAddr: identity.ElementAddr,
      NodeType: identity.NodeType,
      MsgSeqNo: 22,
      ErrorSource: "GATEWAY",
      ErrorCode: 8,
      ErrorMsg: "NODE_COMM_TIMEOUT",
      Rssi: -128,
    };
    expect(meterCommandAcknowledgementUpdate(acknowledgement, receivedAt)).toMatchObject({ status: "timeout", errorCode: 8 });
    expect(meterCommandAcknowledgementUpdate({ ...acknowledgement, ErrorSource: "NODE", ErrorCode: 45, ErrorMsg: "MODBUS_DEVICE_ALREADY_EXISTS", Rssi: -63 }, receivedAt)).toMatchObject({ status: "failed", errorCode: 45 });
  });

  it("resolves the pending meter command from a gateway-side 151 error ACK (v2 section 11)", async () => {
    const store = new MemoryStore();
    const result = await processIncomingMessage(
      "GWY00013/message",
      Buffer.from(
        JSON.stringify({
          JsonPacketID: 151,
          MsgSeqNo: 22,
          GwySerNo: identity.GwySerNo,
          NodeSerNo: identity.NodeSerNo,
          ElementAddr: identity.ElementAddr,
          NodeType: identity.NodeType,
          ErrorSource: "GATEWAY",
          ErrorCode: 3,
          ErrorMsg: "PACKET_ID_EXCEEDING_RANGE",
        }),
      ),
      { store, clock: { now: () => receivedAt } },
    );

    expect(result.status).toBe("processed");
    expect(store.command.status).toBe("failed");
    expect(store.command.errorCode).toBe(3);
  });

  it("resolves the pending meter command from the gateway's 20 s timeout ACK (ErrorCode -1)", async () => {
    const store = new MemoryStore();
    const result = await processIncomingMessage(
      "GWY00013/message",
      Buffer.from(
        JSON.stringify({
          JsonPacketID: 151,
          MsgSeqNo: 22,
          GwySerNo: identity.GwySerNo,
          NodeSerNo: identity.NodeSerNo,
          ElementAddr: identity.ElementAddr,
          NodeType: identity.NodeType,
          ErrorSource: "GATEWAY",
          ErrorCode: -1,
          ErrorMsg: "NODE_COMM_TIMEOUT",
        }),
      ),
      { store, clock: { now: () => receivedAt } },
    );

    expect(result.status).toBe("processed");
    expect(store.command.status).toBe("timeout");
    expect(meterCommandAcknowledgementUpdate(
      { ...store.acknowledged[0]! },
      receivedAt,
    )).toMatchObject({ status: "timeout", errorSource: "GATEWAY", errorCode: -1 });
  });

  it("treats an acknowledgement without ErrorSource as node-side", () => {
    const update = meterCommandAcknowledgementUpdate(
      {
        JsonPacketID: 160,
        GwySerNo: identity.GwySerNo,
        NodeSerNo: identity.NodeSerNo,
        ElementAddr: identity.ElementAddr,
        NodeType: identity.NodeType,
        MsgSeqNo: 22,
        ErrorCode: 36,
        ErrorMsg: "MODBUS_DEVICE_ALREADY_EXISTS",
      },
      receivedAt,
    );
    expect(update).toMatchObject({ status: "failed", errorSource: "NODE", errorCode: 36 });
  });

  it("still rejects a 151 that is a cloud command echo, not an error ACK", async () => {
    const store = new MemoryStore();
    const result = await processIncomingMessage(
      "GWY00013/message",
      Buffer.from(
        JSON.stringify({
          JsonPacketID: 151,
          MsgSeqNo: 22,
          GwySerNo: identity.GwySerNo,
          NodeSerNo: identity.NodeSerNo,
          ElementAddr: identity.ElementAddr,
          NodeType: identity.NodeType,
          SlaveAddr: 1,
          Action: 0,
          Label: "INCOMER",
          RegCount: 1,
          RegisterMap: [{ ParamIdx: 0, Available: 1, ModbusAddr: 40159, DataType: 0 }],
        }),
      ),
      { store, clock: { now: () => receivedAt } },
    );
    expect(result.status).toBe("rejected");
    expect(store.command.status).toBe("pending");
  });

  it("dead-letters a reading whose echoed ModbusAddr differs from the stored register map", async () => {
    const store = new MemoryStore();
    const result = await processIncomingMessage(
      "GWY00013/message",
      Buffer.from(
        JSON.stringify(
          packet([{ ParamIdx: 0, Available: 1, ModbusAddr: 4999, Raw: floatOne }]),
        ),
      ),
      { store, clock: { now: () => receivedAt } },
    );
    expect(result.status).toBe("rejected");
    expect(store.deadLetters[0]?.reason).toContain("ModbusAddr does not match");
    expect(store.readings).toHaveLength(0);
  });

  it("dead-letters an acknowledgement that has no matching pending command", async () => {
    const store = new MemoryStore();
    const result = await processIncomingMessage(
      "GWY00013/message",
      Buffer.from(
        JSON.stringify({
          JsonPacketID: 160,
          GwySerNo: identity.GwySerNo,
          NodeSerNo: identity.NodeSerNo,
          ElementAddr: identity.ElementAddr,
          NodeType: identity.NodeType,
          MsgSeqNo: 999,
          ErrorCode: 12,
          ErrorMsg: "unknown command",
        }),
      ),
      { store, clock: { now: () => receivedAt } },
    );

    expect(result.status).toBe("rejected");
    expect(store.deadLetters[0]?.reason).toContain("No pending meter command");
  });

  it("stores readings keyed Idx without ModbusAddr (Addendum v1.1), decoded by the DataType of the register map", async () => {
    const store = new MemoryStore();
    const message = packet([
      { Idx: 0, Available: 1, Raw: 0x4495_4000 },
      { Idx: 1, Available: 1, Raw: 0x0001_0007 },
    ]);
    delete message.ReadingCount;
    const result = await processIncomingMessage("GWY00013/message", Buffer.from(JSON.stringify(message)), {
      store,
      clock: { now: () => receivedAt },
    });

    expect(result.status).toBe("processed");
    expect(store.readings[0]?.values).toEqual({ placeholder_voltage: 1194, placeholder_current: 7 });
  });

  it("keeps rejecting a reading whose ModbusAddr contradicts the register map when it is sent", async () => {
    const store = new MemoryStore();
    const result = await processIncomingMessage(
      "GWY00013/message",
      Buffer.from(JSON.stringify(packet([{ ParamIdx: 0, Available: 1, ModbusAddr: 1, Raw: floatOne }]))),
      { store, clock: { now: () => receivedAt } },
    );
    expect(result.status).toBe("rejected");
    expect(store.deadLetters[0]?.reason).toContain("ModbusAddr does not match");
  });

  it("dead-letters a float reading that decodes to NaN", async () => {
    const store = new MemoryStore();
    const result = await processIncomingMessage(
      "GWY00013/message",
      Buffer.from(JSON.stringify(packet([{ ParamIdx: 0, Available: 1, ModbusAddr: 4000, Raw: 0x7fc0_0000 }]))),
      { store, clock: { now: () => receivedAt } },
    );
    expect(result.status).toBe("rejected");
    expect(store.deadLetters[0]?.reason).toContain("not a finite number");
    expect(store.readings).toHaveLength(0);
  });

  it("decodes with a catalog row that has only ParamIdx, key, unit and description", async () => {
    const store = new MemoryStore();
    store.parameters = [
      { ParamIdx: 0, key: "voltage_L1", unit: "V", description: "L1 voltage" },
      { ParamIdx: 1, key: "current_L1", unit: "A", description: "L1 current" },
    ] as unknown as ParameterCatalogEntry[];
    const result = await processIncomingMessage(
      "GWY00013/message",
      Buffer.from(JSON.stringify(packet([{ ParamIdx: 0, Available: 1, ModbusAddr: 4000, Raw: floatOne }]))),
      { store, clock: { now: () => receivedAt } },
    );
    expect(result.status).toBe("processed");
    expect(store.readings[0]?.values).toEqual({ voltage_L1: 1 });
  });

  it("does not keep a copy of each packet: only the processed data is stored", async () => {
    const store = new MemoryStore();
    const result = await processIncomingMessage(
      "GWY00013/message",
      Buffer.from(JSON.stringify(packet([{ ParamIdx: 0, Available: 1, ModbusAddr: 4000, Raw: floatOne }]))),
      { store, clock: { now: () => receivedAt } },
    );
    expect(result.status).toBe("processed");
    expect(store.readings).toHaveLength(1);
    expect(store.rawPackets).toHaveLength(0);
  });

  it("stores named values, nulls unavailable values, and ignores a duplicate reading", async () => {
    const store = new MemoryStore();
    const message = packet([
      { ParamIdx: 0, Available: 1, ModbusAddr: 4000, Raw: floatOne },
      { ParamIdx: 1, Available: 0, ModbusAddr: 4002, Raw: 0 },
    ]);
    const body = Buffer.from(JSON.stringify(message));
    const first = await processIncomingMessage("GWY00013/message", body, {
      store,
      clock: { now: () => receivedAt },
    });

    const second = await processIncomingMessage("GWY00013/message", body, {
      store,
      clock: { now: () => new Date(receivedAt.getTime() + 1_000) },
    });

    expect(first.status).toBe("processed");
    expect(second.status).toBe("duplicate");
    expect(store.readings).toHaveLength(1);
    expect(store.readings[0]?.values).toEqual({
      placeholder_voltage: 1,
      placeholder_current: null,
    });

    const changedValues = packet([
      { ParamIdx: 0, Available: 1, ModbusAddr: 4000, Raw: 0x4000_0000 },
      { ParamIdx: 1, Available: 1, ModbusAddr: 4002, Raw: 0xfffd },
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
      },
    );
    expect(changedResult.status).toBe("processed");
    expect(reorderedResult.status).toBe("duplicate");
    expect(store.readings).toHaveLength(2);
  });

  it("ingests single-phase packet 153 with the same documented reading contract", async () => {
    const store = new MemoryStore();
    const result = await processIncomingMessage(
      `${identity.GwySerNo}/message`,
      Buffer.from(JSON.stringify(packet([
        { ParamIdx: 0, Available: 1, ModbusAddr: 4000, Raw: floatOne },
      ], 153))),
      { store, clock: { now: () => receivedAt } },
    );

    expect(result.status).toBe("processed");
    expect(store.readings[0]?.JsonPacketID).toBe(153);
  });

  it("preserves last successful readings when a poll reports an error", async () => {
    const store = new MemoryStore();
    const good = packet([
      { ParamIdx: 0, Available: 1, ModbusAddr: 4000, Raw: floatOne },
    ]);
    await processIncomingMessage("GWY00013/message", Buffer.from(JSON.stringify(good)), {
      store,
      clock: { now: () => receivedAt },
    });

    const failed = {
      ...packet([]),
      MsgSeqNo: 23,
      ReadingCount: 0,
      ErrorCode: 28,
      ErrorMsg: "MODBUS TIMEOUT",
    };
    const result = await processIncomingMessage(
      "GWY00013/message",
      Buffer.from(JSON.stringify(failed)),
      {
        store,
        clock: { now: () => new Date(receivedAt.getTime() + 1_000) },
      },
    );

    expect(result.status).toBe("processed");
    expect(store.readings).toHaveLength(1);
    expect(store.readings[0]?.values).toEqual({ placeholder_voltage: 1 });
    expect(store.communicationUpdates.at(-1)).toMatchObject({
      status: "communication_lost",
      ErrorCode: 28,
    });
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
    expect(store.rawPackets).toHaveLength(0);
    expect(store.deadLetters).toHaveLength(1);
    expect(store.deadLetters[0]?.reason).toEqual(expect.stringContaining("required"));
  });

  it("stores the arrival time even when a packet carries an old simulator timestamp (_simTs)", async () => {
    const store = new MemoryStore();
    const message = {
      ...packet([{ ParamIdx: 0, Available: 1, ModbusAddr: 4000, Raw: floatOne }]),
      _simTs: "2025-12-31T23:00:00.000Z",
    };
    const result = await processIncomingMessage("GWY00013/message", Buffer.from(JSON.stringify(message)), {
      store,
      clock: { now: () => receivedAt },
    });
    expect(result.status).toBe("processed");
    expect(store.readings[0]?.receivedAt).toEqual(receivedAt);
  });
});
