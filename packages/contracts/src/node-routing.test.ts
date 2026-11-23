import { describe, expect, it } from "vitest";
import { assertNodeTypeAllows, nodeTypeAllows } from "./node-routing.js";

// RS485 v2 section 12.3 "NodeType Routing Rules".
describe("NodeType routing guard", () => {
  it.each([103, 105, 108, 109, 114, 115, 118])("allows IR AC command %i to NodeType 0", (packetId) => {
    expect(nodeTypeAllows(packetId, 0)).toBe(true);
  });

  it.each([151, 154, 155, 158, 159])("blocks RS485 command %i to NodeType 0", (packetId) => {
    expect(nodeTypeAllows(packetId, 0)).toBe(false);
  });

  it.each([107, 151, 154, 155, 158, 159])("allows RS485 command %i to NodeType 1", (packetId) => {
    expect(nodeTypeAllows(packetId, 1)).toBe(true);
  });

  it.each([103, 108, 109, 118])("blocks IR AC command %i to NodeType 1", (packetId) => {
    expect(nodeTypeAllows(packetId, 1)).toBe(false);
  });

  it("rejects with the documented PACKET_ID_EXCEEDING_RANGE reason", () => {
    expect(() => assertNodeTypeAllows(151, 0)).toThrow(/PACKET_ID_EXCEEDING_RANGE/);
    expect(() => assertNodeTypeAllows(151, 1)).not.toThrow();
  });
});
