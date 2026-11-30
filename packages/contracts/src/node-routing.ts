import type { NodeType } from "./types.js";

/**
 * Cloud-to-node commands each node type accepts (RS485 v2 section 12.3).
 * 107 is listed only for RS485 nodes in v2; IR AC publish-period rules are an open question.
 */
const allowedCommands: Readonly<Record<NodeType, ReadonlySet<number>>> = {
  0: new Set([103, 105, 108, 109, 114, 115, 118]),
  1: new Set([107, 151, 154, 155, 158, 159]),
  2: new Set([107, 151, 154, 155, 158, 159]),
};

export function nodeTypeAllows(packetId: number, nodeType: NodeType): boolean {
  return allowedCommands[nodeType].has(packetId);
}

export function assertNodeTypeAllows(packetId: number, nodeType: NodeType): void {
  if (!nodeTypeAllows(packetId, nodeType)) {
    throw new Error(
      `Packet ${packetId} cannot be sent to NodeType ${nodeType} (PACKET_ID_EXCEEDING_RANGE).`,
    );
  }
}
