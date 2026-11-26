/**
 * Turns the periodic status of a Suman AC controller (packet 157, RS485 document section 9.5) into the AC state
 * the rest of the app reads. Standard names come first (`Power`, `Mode`, `Temperature` = set point,
 * `AmbientTemperature(Analog)` = room temperature, as in the AC control spec); the controller's own fields
 * (run hours, faults, supply air, humidity, ...) are kept next to them.
 *
 * Assumptions (documented as A14 in docs/open-questions.md, open question F4):
 * - the temperature fields are in tenths of a degree Celsius (the document's example is 230 and 215);
 * - the controller is "on" while its fan or a compressor runs (the document has no power register).
 */
const MODES: Readonly<Record<number, string>> = { 0: "Cool", 1: "Hot", 2: "Fan", 3: "Auto" };

const number = (value: unknown): number | null =>
  typeof value === "number" && Number.isFinite(value) ? value : null;

const tenthsToCelsius = (value: unknown): number | null => {
  const raw = number(value);
  return raw === null ? null : Math.round(raw) / 10;
};

/** Packet fields that describe where the packet came from, not the controller's state. */
const IDENTITY_FIELDS = new Set(["JsonPacketID", "MsgSeqNo", "GwySerNo", "NodeSerNo", "ElementAddr", "NodeType", "SlaveAddr", "ErrorCode", "ErrorMsg"]);

export function sumanAcState(packet: Record<string, unknown>): Record<string, unknown> {
  const state: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(packet)) {
    if (!IDENTITY_FIELDS.has(key)) state[key] = value;
  }
  const running = number(packet.FanStatus) === 1 || number(packet.CompressorStatus) === 1;
  state.Power = running ? 1 : 0;
  const mode = number(packet.CtrlOperatingMode);
  if (mode !== null && MODES[mode] !== undefined) state.Mode = MODES[mode];
  const setPoint = tenthsToCelsius(packet.CtrlSetTemp ?? packet.PcSetTemp);
  if (setPoint !== null) state.Temperature = setPoint;
  const returnAir = tenthsToCelsius(packet.ReturnAirTemp);
  if (returnAir !== null) state["AmbientTemperature(Analog)"] = returnAir;
  return state;
}
