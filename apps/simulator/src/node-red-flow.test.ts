import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { resolveMqttUrl, validatePacket } from "@energy/contracts";
import { describe, expect, it } from "vitest";

// Checks the Node-RED flow shipped in infra/node-red/flows.json: local broker only, every
// sample packet passes the contract validator, and the gateway responder answers per mode.
type FlowNode = Record<string, unknown> & { id: string; type: string; z?: string; name?: string };

const repoFile = (path: string) =>
  readFileSync(fileURLToPath(new URL(`../../../${path}`, import.meta.url)), "utf8");
const flows = JSON.parse(repoFile("infra/node-red/flows.json")) as FlowNode[];
const fleet = JSON.parse(repoFile("apps/simulator/config/fleet.json")) as {
  nodes: Array<{ GwySerNo: string; NodeSerNo: string; ElementAddr: number; SlaveAddr: number }>;
  acUnits: Array<{ GwySerNo: string; NodeSerNo: string; SlaveAddr: number }>;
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
        expect(packet.currACState, String(inject.name)).toBeTypeOf("object");
        expect(inject.topic).toBe(`${String(packet.GwySerNo)}/message`);
      }
    });

    it("targets a seeded AC unit for ON and OFF, and an unknown one for the rejected sample", () => {
      expect(registered(packetOf("AC state: ON, cool 23").packet)).toBe(true);
      expect(registered(packetOf("AC state: OFF").packet)).toBe(true);
      expect(registered(packetOf("AC state: unregistered unit (rejected)").packet)).toBe(false);
      expect(packetOf("AC state: ON, cool 23").packet.currACState).toMatchObject({ Power: 1, Mode: "Cool", Temperature: 23, "AmbientTemperature(Analog)": 26 });
      expect(packetOf("AC state: OFF").packet.currACState).toMatchObject({ Power: 0, "AmbientTemperature(Analog)": 27 });
    });

    it("publishes to the local broker", () => {
      const out = onTab("AC samples").find((node) => node.type === "mqtt out");
      expect(out?.broker).toBe("broker-local");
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
      [undefined, 160, 0, undefined],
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
