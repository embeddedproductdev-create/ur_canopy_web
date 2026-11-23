import {
  assertNodeTypeAllows,
  buildPacket,
  describeDeviceError,
  toWireAction,
  toWireDataType,
  TIMEOUT_MESSAGE,
  type EnergyMeterCommandPacket,
  type PublishPeriodConfigCommandPacket,
} from "@energy/contracts";
import type { CommandBus, CommandWatcher, MeterStore } from "./ports.js";
import type { Claims, CommandRecord, MeterAction, MeterInput, MeterRecord } from "./types.js";
import { validateMeterInput } from "./validation.js";

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export interface MeterServiceDeps {
  store: MeterStore;
  watcher: CommandWatcher;
  bus: CommandBus;
  timeoutMs: number;
  retries: number;
}

export interface SubmitRequest {
  meterId?: string;
  body?: unknown;
}

export interface MeterCommandOutcome {
  status: "success" | "error" | "timeout";
  action: MeterAction;
  message: string;
  meter: MeterRecord | null;
  command: CommandRecord;
}

/** RS485 v2 section 6.1: one RS485 node (bus) supports up to 16 energy meters (error 35 when full). */
export const MAX_METERS_PER_NODE = 16;
/** RS485 v2 section 10: PublishPeriodSec minimum. */
export const MIN_PUBLISH_PERIOD_SEC = 10;

const WRITE_ROLES =new Set(["platform_admin", "company_admin", "site_manager"]);

function siteScope(claims: Claims): readonly string[] | null {
  return claims.role === "site_manager" || claims.role === "viewer" ? claims.siteIds : null;
}

export function createMeterService(deps: MeterServiceDeps) {
  const { store, watcher, bus } = deps;

  async function getScopedMeter(claims: Claims, meterId: string): Promise<MeterRecord> {
    const meter = await store.getMeter(claims.tenantId, meterId);
    const scope = siteScope(claims);
    if (!meter || (scope !== null && !scope.includes(meter.siteId))) {
      throw new ApiError(404, "Meter not found.");
    }
    return meter;
  }

  function parse(body: unknown): MeterInput {
    const parsed = validateMeterInput(body);
    if (!parsed.ok) throw new ApiError(400, parsed.errors.join(" "));
    return parsed.value;
  }

  async function prepare(
    claims: Claims,
    action: MeterAction,
    request: SubmitRequest,
  ): Promise<{ input: MeterInput; meterId: string; siteId: string; ElementAddr: number }> {
    if (action === "ADD") {
      const input = parse(request.body);
      const gateway = await store.findGateway(claims.tenantId, input.GwySerNo);
      if (!gateway) throw new ApiError(400, "Gateway is not registered to your organisation.");
      if (await store.nodeOwnedByOtherTenant(claims.tenantId, input.NodeSerNo)) {
        throw new ApiError(400, "Node is not registered to your organisation.");
      }
      const scope = siteScope(claims);
      if (scope !== null && !scope.includes(gateway.siteId)) {
        throw new ApiError(403, "You do not have access to this site.");
      }
      const existing = await store.findMeterBySlot(
        claims.tenantId,
        input.GwySerNo,
        input.NodeSerNo,
        input.SlaveAddr,
      );
      const ElementAddr = await store.findNodeElementAddr(
        claims.tenantId,
        input.GwySerNo,
        input.NodeSerNo,
      );
      if (ElementAddr === null) {
        throw new ApiError(400, "Node must be provisioned before configuring its meters.");
      }
      const addsNewSlot = !existing || existing.enabled === false;
      if (
        addsNewSlot &&
        (await store.countActiveMetersOnNode(input.GwySerNo, input.NodeSerNo)) >= MAX_METERS_PER_NODE
      ) {
        throw new ApiError(
          409,
          `This RS485 node already has ${MAX_METERS_PER_NODE} meters (MODBUS_REGISTRY_FULL). Remove one before adding another.`,
        );
      }
      return {
        input,
        siteId: gateway.siteId,
        meterId: existing?.meterId ?? `meter-${input.GwySerNo}-${input.NodeSerNo}-${input.SlaveAddr}`,
        ElementAddr,
      };
    }
    const meter = await getScopedMeter(claims, request.meterId ?? "");
    const identity = {
      GwySerNo: meter.GwySerNo,
      NodeSerNo: meter.NodeSerNo,
      SlaveAddr: meter.SlaveAddr,
    };
    const ElementAddr =
      meter.ElementAddr ??
      (await store.findNodeElementAddr(claims.tenantId, meter.GwySerNo, meter.NodeSerNo));
    if (ElementAddr === null || ElementAddr === undefined) {
      throw new ApiError(409, "The meter's node has no provisioned ElementAddr.");
    }
    if (action === "UPDATE") {
      const body = typeof request.body === "object" && request.body !== null ? request.body : {};
      return {
        input: parse({ ...body, ...identity }),
        meterId: meter.meterId,
        siteId: meter.siteId,
        ElementAddr,
      };
    }
    return {
      input: {
        ...identity,
        Label: (meter.label ?? meter.meterId).slice(0, 19),
        RegCount: meter.registerTemplate.length,
        RegisterMap: meter.registerTemplate,
      },
      meterId: meter.meterId,
      siteId: meter.siteId,
      ElementAddr,
    };
  }

  async function finish(
    claims: Claims,
    action: MeterAction,
    command: CommandRecord,
  ): Promise<MeterCommandOutcome> {
    if (command.status === "acknowledged") {
      const meter = await store.applyAcknowledged(command);
      return { status: "success", action, message: `${action} acknowledged by the device.`, meter, command };
    }
    const meter = await store.getMeter(claims.tenantId, command.meterId);
    if (command.status === "failed") {
      const message =
        command.errorCode !== undefined
          ? command.errorMsg || describeDeviceError("NODE", command.errorCode)
          : (command.errorMsg ?? "The device rejected the command.");
      return { status: "error", action, message, meter, command };
    }
    return { status: "timeout", action, message: TIMEOUT_MESSAGE, meter, command };
  }

  async function submit(
    claims: Claims,
    action: MeterAction,
    request: SubmitRequest,
  ): Promise<MeterCommandOutcome> {
    if (!WRITE_ROLES.has(claims.role)) throw new ApiError(403, "Your role cannot change meters.");
    const { input, meterId, siteId, ElementAddr } = await prepare(claims, action, request);

    const MsgSeqNo = await store.nextMsgSeqNo(input.GwySerNo, input.NodeSerNo);
    const pending = await store.insertPendingCommand({
      tenantId: claims.tenantId,
      siteId,
      meterId,
      Action: action,
      ...input,
      ElementAddr,
      NodeType: 1,
      MsgSeqNo,
      status: "pending",
      createdAt: new Date(),
    });
    if (!pending) {
      throw new ApiError(409, "Another command for this meter is still pending.");
    }

    const packet = buildPacket<EnergyMeterCommandPacket>({
      JsonPacketID: 151,
      GwySerNo: input.GwySerNo,
      NodeSerNo: input.NodeSerNo,
      ElementAddr,
      NodeType: 1,
      SlaveAddr: input.SlaveAddr,
      MsgSeqNo,
      Action: toWireAction(action),
      Label: input.Label,
      RegCount: input.RegCount,
      RegisterMap: input.RegisterMap.map((register) => {
        const Available: 0 | 1 =
          register.Available === true || register.Available === 1 ? 1 : 0;
        return {
          ...register,
          Available,
          DataType: toWireDataType(register.DataType),
        };
      }),
    });

    let resolved: CommandRecord | null = null;
    try {
      for (let attempt = 0; attempt <= deps.retries && resolved === null; attempt += 1) {
        await bus.publish(`${input.GwySerNo}/command`, JSON.stringify(packet));
        resolved = await watcher.waitForResolution(pending.commandId, deps.timeoutMs);
      }
    } catch (error) {
      await store.closePendingCommand(pending.commandId, "failed", {
        errorMsg: error instanceof Error ? error.message : "Could not publish the command.",
      });
      throw new ApiError(502, "The command could not be sent to the gateway.");
    }

    if (resolved === null) {
      await store.closePendingCommand(pending.commandId, "timeout");
    }
    const command = (await store.getCommand(pending.commandId)) ?? pending;
    return finish(claims, action, command);
  }

  /** RS485 v2 section 10: packet 107 sets the node's shared heartbeat/reading/status period (min 10 s). */
  async function setPublishPeriod(
    claims: Claims,
    body: unknown,
  ): Promise<{ MsgSeqNo: number; GwySerNo: string; NodeSerNo: string; PublishPeriodSec: number }> {
    if (!WRITE_ROLES.has(claims.role)) throw new ApiError(403, "Your role cannot change node settings.");
    const input = (typeof body === "object" && body !== null ? body : {}) as Record<string, unknown>;
    const { GwySerNo, NodeSerNo, PublishPeriodSec } = input;
    if (typeof GwySerNo !== "string" || GwySerNo.length === 0 || typeof NodeSerNo !== "string" || NodeSerNo.length === 0) {
      throw new ApiError(400, "GwySerNo and NodeSerNo are required.");
    }
    if (typeof PublishPeriodSec !== "number" || !Number.isInteger(PublishPeriodSec) || PublishPeriodSec < MIN_PUBLISH_PERIOD_SEC) {
      throw new ApiError(400, `PublishPeriodSec must be a whole number of at least ${MIN_PUBLISH_PERIOD_SEC} seconds.`);
    }
    const gateway = await store.findGateway(claims.tenantId, GwySerNo);
    if (!gateway) throw new ApiError(400, "Gateway is not registered to your organisation.");
    const scope = siteScope(claims);
    if (scope !== null && !scope.includes(gateway.siteId)) {
      throw new ApiError(403, "You do not have access to this site.");
    }
    // findNodeElementAddr only returns provisioned RS485 (NodeType 1) nodes.
    const ElementAddr = await store.findNodeElementAddr(claims.tenantId, GwySerNo, NodeSerNo);
    if (ElementAddr === null) throw new ApiError(400, "Node must be a provisioned RS485 node.");
    assertNodeTypeAllows(107, 1);

    const MsgSeqNo = await store.nextMsgSeqNo(GwySerNo, NodeSerNo);
    const packet = buildPacket<PublishPeriodConfigCommandPacket>({
      JsonPacketID: 107,
      MsgSeqNo,
      GwySerNo,
      NodeSerNo,
      ElementAddr,
      NodeType: 1,
      PublishPeriodSec,
    });
    try {
      await bus.publish(`${GwySerNo}/command`, JSON.stringify(packet));
    } catch {
      throw new ApiError(502, "The command could not be sent to the gateway.");
    }
    return { MsgSeqNo, GwySerNo, NodeSerNo, PublishPeriodSec };
  }

  return {
    setPublishPeriod,
    async listMeters(claims: Claims): Promise<MeterRecord[]> {
      return store.listMeters(claims.tenantId, siteScope(claims));
    },
    getMeter: getScopedMeter,
    async listCommands(claims: Claims, meterId: string): Promise<CommandRecord[]> {
      await getScopedMeter(claims, meterId);
      return store.listCommands(claims.tenantId, meterId);
    },
    submit,
  };
}

export type MeterService = ReturnType<typeof createMeterService>;
