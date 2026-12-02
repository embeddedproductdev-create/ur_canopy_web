import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { readAppSettings, resolveMqttUrl, validatePacket } from "@energy/contracts";
import { afterEach, describe, expect, it, vi } from "vitest";
// @ts-expect-error the history generator is a plain ES module next to the seed scripts
import { LIVE_ENERGY_BASE } from "../mongo/history.mjs";

// Checks the Node-RED flow shipped in infra/node-red/flows.json: local broker only, every
// sample packet passes the contract validator, and the gateway responder answers per mode.
type FlowNode = Record<string, unknown> & { id: string; type: string; z?: string; name?: string };

const repoFile = (path: string) =>
  readFileSync(fileURLToPath(new URL(`../../${path}`, import.meta.url)), "utf8");
const flows = JSON.parse(repoFile("infra/node-red/flows.json")) as FlowNode[];
const fleet = JSON.parse(repoFile("infra/mongo/fleet.json")) as {
  nodes: Array<{ meterId: string; GwySerNo: string; NodeSerNo: string; ElementAddr: number; SlaveAddr: number }>;
  acUnits: Array<{ name: string; GwySerNo: string; NodeSerNo?: string; ElementAddr?: number; SlaveAddr: number; nodeType: 0 | 1; details: Record<string, unknown> }>;
};

const tab = (label: string) => flows.find((node) => node.type === "tab" && node.label === label);
const onTab = (label: string) => flows.filter((node) => node.z === tab(label)?.id);

function runFunction(name: string, msg: unknown, flowContext = new Map<string, unknown>()) {
  const node = flows.find((candidate) => candidate.type === "function" && candidate.name === name);
  if (!node) throw new Error(`No function node named ${name}`);
  const flow = { get: (key: string) => flowContext.get(key), set: (key: string, value: unknown) => flowContext.set(key, value) };
  const stub = { status: () => undefined, warn: () => undefined };
  return new Function("msg", "flow", "node", String(node.func))(msg, flow, stub) as
    | { topic: string; payload: Record<string, unknown> }
    | null;
}

describe("Node-RED monitor and test flow", () => {
  it("connects only to the local broker", () => {
    const brokers = flows.filter((node) => node.type === "mqtt-broker");
    expect(brokers.length).toBeGreaterThan(0);
    for (const broker of brokers) {
      expect(() => resolveMqttUrl({ MQTT_URL: `mqtt://${String(broker.broker)}:${String(broker.port)}` })).not.toThrow();
    }
  });

  it("hosts the MQTT broker inside Node-RED, so no separate Mosquitto is needed", () => {
    const hosted = flows.filter((node) => node.type === "aedes broker");
    expect(hosted).toHaveLength(1);
    expect(String(hosted[0]?.mqtt_port)).toBe("1883");
    const clients = flows.filter((node) => node.type === "mqtt-broker");
    for (const client of clients) expect(client.broker).toBe("localhost");
    expect(JSON.stringify(flows).toLowerCase()).not.toContain("mosquitto");
  });

  it("monitors every gateway's message and command topics", () => {
    const topics = onTab("Monitor").filter((node) => node.type === "mqtt in").map((node) => node.topic);
    expect(topics).toEqual(expect.arrayContaining(["+/message", "+/command"]));
  });

  it("only publishes doc sample packets that pass the contract validator for seeded devices", () => {
    const injects = onTab("Doc sample tests").filter((node) => node.type === "inject" && node.payloadType === "json");
    expect(injects.length).toBeGreaterThanOrEqual(3);
    for (const inject of injects) {
      const packet = JSON.parse(String(inject.payload)) as Record<string, unknown>;
      const result = validatePacket(packet);
      expect(result.errors, String(inject.name)).toEqual([]);
      expect(inject.topic).toBe(`${String(packet.GwySerNo)}/message`);
      expect(
        fleet.nodes.some(
          (node) =>
            node.GwySerNo === packet.GwySerNo &&
            node.NodeSerNo === packet.NodeSerNo &&
            node.ElementAddr === packet.ElementAddr,
        ),
        String(inject.name),
      ).toBe(true);
    }
  });

  it("includes the RS485 v2 readings sample with the doc's raw values", () => {
    const readings = onTab("Doc sample tests")
      .filter((node) => node.type === "inject" && node.payloadType === "json")
      .map((node) => JSON.parse(String(node.payload)) as { JsonPacketID: number; Readings?: Array<{ Raw: number }> })
      .find((packet) => packet.JsonPacketID === 152 && (packet.Readings?.length ?? 0) > 0);
    expect(readings?.Readings?.map((reading) => reading.Raw)).toEqual([1150631936, 1095037018, 1060320051]);
  });

  describe("AC samples", () => {
    const injects = () => onTab("AC samples").filter((node) => node.type === "inject");
    const packetOf = (name: string) => {
      const inject = injects().find((node) => node.name === name);
      return { inject, packet: JSON.parse(String(inject?.payload)) as Record<string, unknown> };
    };
    const registered = (packet: Record<string, unknown>) =>
      fleet.acUnits.some(
        (unit) => unit.GwySerNo === packet.GwySerNo && unit.NodeSerNo === packet.NodeSerNo && unit.SlaveAddr === packet.SlaveAddr,
      );

    it("has buttons for a unit switching on, switching off, and an unregistered unit", () => {
      expect(injects().map((node) => node.name)).toEqual([
        "AC state: ON, cool 23",
        "AC state: OFF",
        "AC state: unregistered unit (rejected)",
      ]);
    });

    it("publishes AC state packets that pass the contract validator, on the gateway's message topic", () => {
      for (const inject of injects()) {
        const packet = JSON.parse(String(inject.payload)) as Record<string, unknown>;
        expect(validatePacket(packet).errors, String(inject.name)).toEqual([]);
        expect(packet.JsonPacketID, String(inject.name)).toBe(157);
        expect(inject.topic).toBe(`${String(packet.GwySerNo)}/message`);
      }
    });

    it("targets a seeded AC unit for ON and OFF, and an unknown one for the rejected sample", () => {
      expect(registered(packetOf("AC state: ON, cool 23").packet)).toBe(true);
      expect(registered(packetOf("AC state: OFF").packet)).toBe(true);
      expect(registered(packetOf("AC state: unregistered unit (rejected)").packet)).toBe(false);
      expect(packetOf("AC state: ON, cool 23").packet).toMatchObject({ CtrlSetTemp: 230, CtrlOperatingMode: 0, ReturnAirTemp: 260, FanStatus: 1, CompressorStatus: 1 });
      expect(packetOf("AC state: OFF").packet).toMatchObject({ FanStatus: 0, CompressorStatus: 0, ReturnAirTemp: 270 });
    });

    it("publishes to the local broker", () => {
      const out = onTab("AC samples").find((node) => node.type === "mqtt out");
      expect(out?.broker).toBe("broker-local");
    });
  });

  describe("Auto traffic", () => {
    type Out = Array<{ topic: string; payload: unknown }>;
    const settings = readAppSettings({});
    const functionSource = (name: string, change?: (source: string) => string) => {
      const node = flows.find((candidate) => candidate.type === "function" && candidate.name === name);
      if (!node) throw new Error(`No function node named ${name}`);
      return change ? change(String(node.func)) : String(node.func);
    };
    const runAuto = (name: string, context: Map<string, unknown>, change?: (source: string) => string) => {
      const flow = { get: (key: string) => context.get(key), set: (key: string, value: unknown) => context.set(key, value) };
      const result = new Function("msg", "flow", "node", functionSource(name, change))({}, flow, { status: () => undefined, warn: () => undefined }) as [Out];
      return result?.[0] ?? [];
    };
    const decodeFloat = (raw: number) => {
      const view = new DataView(new ArrayBuffer(4));
      view.setUint32(0, raw, false);
      return view.getFloat32(0, false);
    };
    const packetOf = (message: { payload: unknown }) => message.payload as Record<string, unknown>;
    const readingOf = (packet: Record<string, unknown>, paramIdx: number) =>
      (packet.Readings as Array<{ ParamIdx: number; Available: number; Raw: number }>).find((reading) => reading.ParamIdx === paramIdx);
    const faults = (patch: Record<string, unknown>) => new Map<string, unknown>([["autoFaults", { tick: 50, silent: null, meterFault: null, hazard: null, malformed: null, ...patch }]]);

    const sumanUnits = fleet.acUnits.filter((unit) => unit.nodeType === 1);
    const irUnits = fleet.acUnits.filter((unit) => unit.nodeType === 0 && unit.NodeSerNo !== undefined);
    const gatewayUnits = fleet.acUnits.filter((unit) => unit.NodeSerNo === undefined);
    const rs485Nodes = [...new Map([...fleet.nodes, ...sumanUnits].map((node) => [node.NodeSerNo as string, node])).values()];
    const irNodes = [...new Map(irUnits.map((node) => [node.NodeSerNo as string, node])).values()];

    it("sends by itself on timers (every publish period, every AC heartbeat, once at start) and starts on its own", () => {
      const injects = onTab("Auto traffic").filter((node) => node.type === "inject");
      expect(injects.map((node) => [node.name, node.repeat])).toEqual([
        ["at start", ""],
        ["every 60 s", String(settings.presence.meterPublishPeriodSec)],
        ["every 5 min", String(settings.presence.acHeartbeatSec)],
      ]);
      for (const inject of injects) expect(inject.once, String(inject.name)).toBe(true);
      // Node-RED also hosts the broker: wait for ingest to reconnect after a restart, or the first packet is lost.
      for (const inject of injects) expect(Number(inject.onceDelay), String(inject.name)).toBeGreaterThanOrEqual(30);
      expect(onTab("Auto traffic").find((node) => node.type === "mqtt out")?.broker).toBe("broker-local");
    });

    it("copies the Auto traffic values of config/app-settings.json into its functions", () => {
      for (const name of ["fault planner", "random meter readings", "random AC status", "IR AC reports", "node heartbeats", "malformed packets"]) {
        const line = /const SETTINGS = (\{.*\});/.exec(functionSource(name))?.[1];
        expect(line, name).toBeDefined();
        expect(JSON.parse(line as string), name).toEqual({ ...settings.autoTraffic, meterOfflineAfterSec: settings.presence.meterOfflineAfterSec, acOfflineAfterSec: settings.presence.acOfflineAfterSec, meterPublishPeriodSec: settings.presence.meterPublishPeriodSec });
      }
    });

    describe("fault planner", () => {
      const play = (minutes: number, change?: (source: string) => string) => {
        const context = new Map<string, unknown>();
        const seen = { meterFault: 0, silent: new Set<number>(), hazard: 0, malformed: [] as number[] };
        for (let minute = 1; minute <= minutes; minute += 1) {
          runAuto("fault planner", context, change);
          const plan = context.get("autoFaults") as { tick: number; silent: { untilTick: number } | null; meterFault: string | null; hazard: string | null; malformed: number | null };
          if (plan.meterFault !== null) seen.meterFault += 1;
          if (plan.silent !== null) seen.silent.add(plan.silent.untilTick);
          if (plan.hazard !== null) seen.hazard += 1;
          if (plan.malformed !== null) seen.malformed.push(plan.malformed);
        }
        return seen;
      };

      it("plays a meter fault, a silent device, a hazard temperature and a malformed packet on the configured minutes", () => {
        const seen = play(150);
        expect(seen.meterFault).toBe(Math.floor(150 / settings.autoTraffic.meterFaultEveryMin));
        expect(seen.silent.size).toBe(Math.floor(150 / settings.autoTraffic.silentDeviceEveryMin));
        expect(seen.hazard).toBeGreaterThanOrEqual(Math.floor(150 / settings.autoTraffic.hazardEveryMin));
        expect(seen.malformed).toHaveLength(Math.floor(150 / settings.autoTraffic.malformedEveryMin));
        expect(new Set(seen.malformed)).toEqual(new Set([0, 1, 2, 3, 4]));
      });

      it("plays nothing when faults are turned off", () => {
        const seen = play(150, (source) => source.replace('"faultsEnabled":true', '"faultsEnabled":false'));
        expect(seen).toEqual({ meterFault: 0, silent: new Set(), hazard: 0, malformed: [] });
      });

      it("keeps a device silent for longer than its offline time", () => {
        const context = new Map<string, unknown>();
        let silent: { key: string; kind: string; untilTick: number } | null = null;
        let from = 0;
        for (let minute = 1; minute <= settings.autoTraffic.silentDeviceEveryMin; minute += 1) {
          runAuto("fault planner", context);
          const plan = context.get("autoFaults") as { tick: number; silent: typeof silent };
          if (plan.silent !== null && silent === null) {
            silent = plan.silent;
            from = plan.tick;
          }
        }
        const minutesSilent = (silent?.untilTick ?? 0) - from;
        const offlineSec = silent?.kind === "meter" ? settings.presence.meterOfflineAfterSec : settings.presence.acOfflineAfterSec;
        expect(minutesSilent * 60).toBeGreaterThan(offlineSec);
      });
    });

    it("sends a valid reading packet for every seeded meter, with random values and a new MsgSeqNo each time", () => {
      const context = new Map<string, unknown>();
      const first = runAuto("random meter readings", context);
      const second = runAuto("random meter readings", context);
      expect(first).toHaveLength(fleet.nodes.length);
      first.forEach((message, index) => {
        const packet = packetOf(message);
        expect(validatePacket(packet).errors, String(packet.NodeSerNo)).toEqual([]);
        expect(message.topic).toBe(`${String(packet.GwySerNo)}/message`);
        expect(fleet.nodes.some((node) => node.GwySerNo === packet.GwySerNo && node.NodeSerNo === packet.NodeSerNo && node.SlaveAddr === packet.SlaveAddr)).toBe(true);
        expect(packet.ReadingCount).toBe(27);
        const next = packetOf(second[index] as { payload: unknown });
        expect(next.MsgSeqNo).not.toBe(packet.MsgSeqNo);
        // IEEE 754 float (0.5 kWh steps at 4 million): cumulative energy never goes down, voltage is a plausible mains value, exported energy is not available.
        expect(decodeFloat(readingOf(next, 0)?.Raw ?? 0)).toBeGreaterThanOrEqual(decodeFloat(readingOf(packet, 0)?.Raw ?? 0));
        const voltage = decodeFloat(readingOf(packet, 2)?.Raw ?? 0);
        expect(voltage).toBeGreaterThan(200);
        expect(voltage).toBeLessThan(260);
        expect(readingOf(packet, 17)?.Available).toBe(0);
      });
    });

    it("starts every meter's energy counter where the mock history ends (LIVE_ENERGY_BASE of infra/mongo/history.mjs), the same after every Node-RED restart, so the live readings carry on from the history", () => {
      const firstEnergy = () => runAuto("random meter readings", new Map()).map((message) => decodeFloat(readingOf(packetOf(message), 0)?.Raw ?? 0));
      const first = firstEnergy();
      const second = firstEnergy();
      first.forEach((energy, index) => {
        // The first reading is the base plus one minute of energy, rounded to float32 (0.25 kWh steps).
        expect(energy).toBeGreaterThanOrEqual(LIVE_ENERGY_BASE(index));
        expect(energy).toBeLessThan(LIVE_ENERGY_BASE(index) + 10);
        expect(energy).toBeCloseTo(second[index] as number, -1);
      });
    });

    it("sends a Modbus error instead of readings for the meter that is playing a fault (28 timeout or 29 CRC), and a normal reading otherwise", () => {
      const meter = fleet.nodes[2]!;
      const out = runAuto("random meter readings", faults({ meterFault: meter.meterId }));
      expect(out).toHaveLength(fleet.nodes.length);
      const faulty = out.map(packetOf).filter((packet) => packet.ErrorCode !== 0);
      expect(faulty).toHaveLength(1);
      expect(faulty[0]).toMatchObject({ NodeSerNo: meter.NodeSerNo, ReadingCount: 0, Readings: [] });
      expect([28, 29]).toContain(faulty[0]?.ErrorCode);
      expect(faulty[0]?.ErrorMsg).toBe(faulty[0]?.ErrorCode === 28 ? "MODBUS_TIMEOUT" : "MODBUS_CRC_ERROR");
      expect(validatePacket(faulty[0]).errors).toEqual([]);
    });

    it("sends nothing for a meter that is playing a silent period, so it goes offline", () => {
      const silentNode = fleet.nodes[3]!.NodeSerNo;
      const out = runAuto("random meter readings", faults({ silent: { key: silentNode, kind: "meter", untilTick: 60 } }));
      expect(out).toHaveLength(fleet.nodes.length - 1);
      expect(out.map(packetOf).some((packet) => packet.NodeSerNo === silentNode)).toBe(false);
      const after = runAuto("random meter readings", faults({ tick: 61, silent: { key: silentNode, kind: "meter", untilTick: 60 } }));
      expect(after).toHaveLength(fleet.nodes.length);
    });

    it("sends a valid Suman AC status (157) for every seeded controller, with a set point that moves and a room temperature that follows it", () => {
      const context = new Map<string, unknown>();
      const sets = new Set<number>();
      let last: Out = [];
      for (let tick = 0; tick < 80; tick += 1) {
        last = runAuto("random AC status", context);
        for (const message of last) sets.add(packetOf(message).CtrlSetTemp as number);
      }
      expect(last).toHaveLength(sumanUnits.length);
      for (const message of last) {
        const packet = packetOf(message);
        expect(validatePacket(packet).errors).toEqual([]);
        expect(packet.JsonPacketID).toBe(157);
        expect(sumanUnits.some((unit) => unit.GwySerNo === packet.GwySerNo && unit.NodeSerNo === packet.NodeSerNo && unit.SlaveAddr === packet.SlaveAddr)).toBe(true);
        expect(packet.ReturnAirTemp as number).toBeGreaterThan(150);
        expect(packet.ReturnAirTemp as number).toBeLessThan(400);
      }
      expect(sets.size).toBeGreaterThan(sumanUnits.length);
    });

    it("sends a room temperature above the hazard limit for the AC that is playing a hazard, and nothing for a silent node", () => {
      const unit = sumanUnits[0]!;
      const key = `${unit.NodeSerNo}/${unit.SlaveAddr}`;
      const hazard = runAuto("random AC status", faults({ hazard: key })).map(packetOf).find((packet) => packet.NodeSerNo === unit.NodeSerNo && packet.SlaveAddr === unit.SlaveAddr);
      expect((hazard?.ReturnAirTemp as number) / 10).toBeGreaterThan((unit.details as { hazardMaxTemp: number }).hazardMaxTemp);
      const silentNode = sumanUnits[2]!.NodeSerNo;
      const out = runAuto("random AC status", faults({ silent: { key: silentNode, kind: "suman", untilTick: 80 } }));
      expect(out.map(packetOf).some((packet) => packet.NodeSerNo === silentNode)).toBe(false);
      expect(out.length).toBe(sumanUnits.filter((candidate) => candidate.NodeSerNo !== silentNode).length);
    });

    it("sends IR AC reports: 104 for each IR node AC (no slave address) and 4 for the AC on the gateway itself (no node serial)", () => {
      const out = runAuto("IR AC reports", new Map());
      const packets = out.map(packetOf);
      expect(packets).toHaveLength(irUnits.length + gatewayUnits.length);
      for (const packet of packets) {
        expect(validatePacket(packet).errors).toEqual([]);
        const state = packet.currACState as Record<string, unknown>;
        expect([0, 1]).toContain(state.Power);
        expect(typeof state.Temperature).toBe("number");
        expect(typeof state["AmbientTemperature(Analog)"]).toBe("number");
        expect(Object.keys(state)).toEqual(expect.arrayContaining(["Mode", "FanSpeed", "AmbientTemperature(Digital)", "SwingH", "SwingV", "OnTimer", "OffTimer", "Locking", "TempLockUpLimit", "TempLockLowLimit"]));
        expect(packet).not.toHaveProperty("SlaveAddr");
      }
      const node = packets.filter((packet) => packet.JsonPacketID === 104);
      expect(node.map((packet) => packet.NodeSerNo).sort()).toEqual(irUnits.map((unit) => unit.NodeSerNo).sort());
      for (const packet of node) expect(irUnits.some((unit) => unit.GwySerNo === packet.GwySerNo && unit.ElementAddr === packet.ElementAddr)).toBe(true);
      const own = packets.filter((packet) => packet.JsonPacketID === 4);
      expect(own).toHaveLength(gatewayUnits.length);
      for (const packet of own) {
        expect(packet).not.toHaveProperty("NodeSerNo");
        expect(gatewayUnits.some((unit) => unit.GwySerNo === packet.GwySerNo)).toBe(true);
      }
      for (const message of out) expect(message.topic).toBe(`${String(packetOf(message).GwySerNo)}/message`);
    });

    it("reports a command acknowledgement style state (113 and 13) every sixth time, so those packets are exercised too", () => {
      const context = new Map<string, unknown>();
      const ids: number[][] = [];
      for (let run = 0; run < 6; run += 1) ids.push(runAuto("IR AC reports", context).map((message) => packetOf(message).JsonPacketID as number).sort());
      expect(ids.slice(0, 5).every((row) => row.join() === ids[0]?.join())).toBe(true);
      expect(ids[0]).toEqual([4, ...irUnits.map(() => 104)].sort());
      expect(ids[5]).toEqual([13, ...irUnits.map(() => 113)].sort());
      for (const message of runAuto("IR AC reports", new Map([["autoIrRuns", 5]]))) expect(validatePacket(message.payload).errors).toEqual([]);
    });

    it("lets an IR AC playing a silent period, or a hazard, behave like it", () => {
      const unit = irUnits[0]!;
      const silent = runAuto("IR AC reports", faults({ silent: { key: unit.NodeSerNo as string, kind: "ir", untilTick: 80 } })).map(packetOf);
      expect(silent.some((packet) => packet.NodeSerNo === unit.NodeSerNo)).toBe(false);
      const hazard = runAuto("IR AC reports", faults({ hazard: `${unit.NodeSerNo}/${unit.SlaveAddr}` })).map(packetOf).find((packet) => packet.NodeSerNo === unit.NodeSerNo);
      expect(((hazard?.currACState as Record<string, number>)["AmbientTemperature(Analog)"] ?? 0)).toBeGreaterThan((unit.details as { hazardMaxTemp: number }).hazardMaxTemp);
    });

    it("sends the provisioning packet (100) of every node once at start: RS485 nodes as NodeType 1 and IR nodes as NodeType 0", () => {
      const out = runAuto("node provisioning", new Map()).map(packetOf);
      expect(out).toHaveLength(rs485Nodes.length + irNodes.length);
      for (const packet of out) {
        expect(validatePacket(packet).errors).toEqual([]);
        expect(packet).toMatchObject({ JsonPacketID: 100, ErrorCode: 0, ErrorMsg: "SUCCESS" });
      }
      expect(out.filter((packet) => packet.NodeType === 0).map((packet) => packet.NodeSerNo).sort()).toEqual(irNodes.map((node) => node.NodeSerNo).sort());
      expect(out.filter((packet) => packet.NodeType === 1).map((packet) => packet.NodeSerNo).sort()).toEqual(rs485Nodes.map((node) => node.NodeSerNo).sort());
    });

    it("sends a valid heartbeat (106) for every RS485 node, following the publish period last set by a 107", () => {
      const context = new Map<string, unknown>([["publishPeriodSec", 120]]);
      const out = runAuto("node heartbeats", context).map(packetOf);
      expect(new Set(out.map((packet) => packet.NodeSerNo))).toEqual(new Set(rs485Nodes.map((node) => node.NodeSerNo)));
      for (const packet of out) {
        expect(validatePacket(packet).errors).toEqual([]);
        expect(packet).toMatchObject({ JsonPacketID: 106, NodeType: 1, PublishPeriodSec: 120, Provisioned: 1 });
      }
      const later = runAuto("node heartbeats", context).map(packetOf);
      expect(later[0]?.MsgSeqNo).not.toBe(out[0]?.MsgSeqNo);
    });

    it("skips the heartbeat of a node that is playing a silent period", () => {
      const silentNode = sumanUnits[0]!.NodeSerNo as string;
      const out = runAuto("node heartbeats", faults({ silent: { key: silentNode, kind: "suman", untilTick: 80 } })).map(packetOf);
      expect(out.some((packet) => packet.NodeSerNo === silentNode)).toBe(false);
      expect(out).toHaveLength(rs485Nodes.length - 1);
    });

    describe("malformed packets", () => {
      const send = (malformed: number | null, context = faults({ malformed })) => runAuto("malformed packets", context);

      it("sends nothing unless a malformed packet is planned", () => {
        expect(send(null)).toEqual([]);
      });

      it("sends text that is not JSON", () => {
        const [message] = send(0);
        expect(typeof message?.payload).toBe("string");
        expect(() => JSON.parse(message?.payload as string)).toThrow();
      });

      it("sends a heartbeat with a publish period below the 10 s minimum", () => {
        const packet = packetOf(send(1)[0]!);
        expect(packet).toMatchObject({ JsonPacketID: 106, PublishPeriodSec: 5 });
        expect(validatePacket(packet).valid).toBe(false);
      });

      it("sends a packet id nobody routes (101)", () => {
        const packet = packetOf(send(2)[0]!);
        expect(packet.JsonPacketID).toBe(101);
        expect(validatePacket(packet).valid).toBe(false);
      });

      it("sends a reading for a meter that does not exist", () => {
        const packet = packetOf(send(3)[0]!);
        expect(validatePacket(packet).errors).toEqual([]);
        expect(fleet.nodes.some((node) => node.GwySerNo === packet.GwySerNo && node.NodeSerNo === packet.NodeSerNo && node.SlaveAddr === packet.SlaveAddr)).toBe(false);
      });

      it("sends the last meter reading again, identical, to exercise the duplicate check", () => {
        const context = faults({ malformed: 4 });
        const readings = runAuto("random meter readings", context);
        const again = send(4, context);
        expect(again).toHaveLength(1);
        expect(again[0]).toEqual(readings[0]);
      });
    });
  });

  describe("gateway responder", () => {
    const command = {
      JsonPacketID: 151,
      MsgSeqNo: 42,
      GwySerNo: "GWY00013",
      NodeSerNo: "NODE00001",
      ElementAddr: 5,
      NodeType: 1,
      Action: 0,
      SlaveAddr: 9,
      Label: "New meter",
      RegCount: 1,
      RegisterMap: [{ ParamIdx: 0, Available: 1, ModbusAddr: 0, DataType: 0 }],
    };
    const replyFor = (mode: string | undefined, payload: unknown = command) =>
      runFunction("respond as gateway", { topic: "GWY00013/command", payload }, new Map(mode ? [["ackMode", mode]] : []));

    it.each([
      ["success", 160, 0, undefined],
      ["node-error", 160, 36, undefined],
      ["gateway-error", 151, 3, "GATEWAY"],
      ["timeout", 151, -1, "GATEWAY"],
    ])("mode %s answers a 151 command with packet %i code %i", (mode, packetId, code, source) => {
      const reply = replyFor(mode);
      expect(reply?.topic).toBe("GWY00013/message");
      expect(reply?.payload).toMatchObject({ JsonPacketID: packetId, MsgSeqNo: 42, ErrorCode: code });
      expect(reply?.payload.ErrorSource).toBe(source);
      expect(validatePacket(reply?.payload).errors).toEqual([]);
    });

    describe("random mode (the default): mostly success, now and then a failure", () => {
      afterEach(() => vi.restoreAllMocks());
      const withRoll = (roll: number, payload: unknown = command) => {
        vi.spyOn(Math, "random").mockReturnValue(roll);
        return replyFor(undefined, payload);
      };

      it.each([
        [0.1, 160, 0, undefined],
        [0.9, 160, 36, undefined],
        [0.95, 151, 3, "GATEWAY"],
        [0.99, 151, -1, "GATEWAY"],
      ])("a roll of %f answers a 151 command with packet %i code %i", (roll, packetId, code, source) => {
        const reply = withRoll(roll);
        expect(reply?.payload).toMatchObject({ JsonPacketID: packetId, MsgSeqNo: 42, ErrorCode: code });
        expect(reply?.payload.ErrorSource).toBe(source);
        expect(validatePacket(reply?.payload).errors).toEqual([]);
      });

      const period = { JsonPacketID: 107, MsgSeqNo: 7, GwySerNo: "GWY00013", NodeSerNo: "NODE00001", ElementAddr: 5, NodeType: 1, PublishPeriodSec: 120 };

      it("refuses a publish period now and then (generic failure) and does not apply it", () => {
        const context = new Map<string, unknown>();
        vi.spyOn(Math, "random").mockReturnValue(0.99);
        const reply = runFunction("respond as gateway", { topic: "GWY00013/command", payload: period }, context);
        expect(reply?.payload).toMatchObject({ JsonPacketID: 107, ErrorCode: -1, ErrorMsg: "FAILURE", PublishPeriodSec: 120 });
        expect(validatePacket(reply?.payload).errors).toEqual([]);
        expect(context.has("publishPeriodSec")).toBe(false);
      });

      it("remembers an accepted publish period, which the heartbeats then report", () => {
        const context = new Map<string, unknown>();
        vi.spyOn(Math, "random").mockReturnValue(0.1);
        const reply = runFunction("respond as gateway", { topic: "GWY00013/command", payload: period }, context);
        expect(reply?.payload).toMatchObject({ JsonPacketID: 107, ErrorCode: 0 });
        expect(context.get("publishPeriodSec")).toBe(120);
      });
    });

    it("has a button for the random mode", () => {
      const random = onTab("Gateway responder").find((node) => node.type === "inject" && node.name === "Reply: random");
      expect(random?.payload).toBe("random");
    });

    it("stays silent in off mode", () => {
      expect(replyFor("off")).toBeNull();
    });

    it("acknowledges a 107 publish-period command", () => {
      const reply = replyFor("success", {
        JsonPacketID: 107,
        MsgSeqNo: 7,
        GwySerNo: "GWY00013",
        NodeSerNo: "NODE00001",
        ElementAddr: 5,
        NodeType: 1,
        PublishPeriodSec: 120,
      });
      expect(reply?.payload).toMatchObject({ JsonPacketID: 107, MsgSeqNo: 7, PublishPeriodSec: 120, ErrorCode: 0 });
      expect(validatePacket(reply?.payload).errors).toEqual([]);
    });
  });
});
