import {
  buildPacket,
  describeDeviceError,
  TIMEOUT_MESSAGE,
  type EnergyMeterCommandPacket,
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

const WRITE_ROLES = new Set(["platform_admin", "company_admin", "site_manager"]);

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
  ): Promise<{ input: MeterInput; meterId: string; siteId: string }> {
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
      return {
        input,
        siteId: gateway.siteId,
        meterId: existing?.meterId ?? `meter-${input.GwySerNo}-${input.NodeSerNo}-${input.SlaveAddr}`,
      };
    }
    const meter = await getScopedMeter(claims, request.meterId ?? "");
    const identity = {
      GwySerNo: meter.GwySerNo,
      NodeSerNo: meter.NodeSerNo,
      SlaveAddr: meter.SlaveAddr,
    };
    if (action === "UPDATE") {
      const body = typeof request.body === "object" && request.body !== null ? request.body : {};
      return { input: parse({ ...body, ...identity }), meterId: meter.meterId, siteId: meter.siteId };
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
        command.errorSource !== undefined && command.errorCode !== undefined
          ? describeDeviceError(command.errorSource, command.errorCode)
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
    const { input, meterId, siteId } = await prepare(claims, action, request);

    const MsgSeqNo = await store.nextMsgSeqNo(input.GwySerNo);
    const pending = await store.insertPendingCommand({
      tenantId: claims.tenantId,
      siteId,
      meterId,
      Action: action,
      ...input,
      MsgSeqNo,
      status: "pending",
      createdAt: new Date(),
    });
    if (!pending) {
      throw new ApiError(409, "Another command for this meter is still pending.");
    }

    const packet: EnergyMeterCommandPacket = buildPacket({
      JsonPacketID: 151,
      GwySerNo: input.GwySerNo,
      NodeSerNo: input.NodeSerNo,
      SlaveAddr: input.SlaveAddr,
      MsgSeqNo,
      Action: action,
      Label: input.Label,
      RegCount: input.RegCount,
      RegisterMap: input.RegisterMap,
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

  return {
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
