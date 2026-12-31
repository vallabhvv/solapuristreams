/** Setting: [normal default, lighter value for a weak PC]. */
const LIGHTER: Record<string, [unknown, unknown]> = {
  mpvQuality: ['balanced', 'performance'],
  disableThemeBackdropBlur: [false, true],
  disableEpgTransitions: [false, true],
  epgReduceGpuLayers: [false, true],
  epgSyncConcurrency: [0, 1],
  timeshiftCacheBytes: [268_435_456, 134_217_728],
};

/**
 * One-time lighter settings for a PC with at most 4 processor threads or 4 GB of memory.
 * Only settings still at their default change. The stored flag keeps later choices safe.
 * Returns null when there is nothing to do.
 */
export function lightPcDefaults(
  current: Record<string, any>,
  pc: { hardwareConcurrency?: number; deviceMemory?: number }
): Record<string, any> | null {
  if (current.lightPcDefaultsApplied) return null;
  if ((pc.hardwareConcurrency || 8) > 4 && (pc.deviceMemory || 8) > 4) return null;
  const patch: Record<string, any> = { lightPcDefaultsApplied: true };
  for (const [key, [normal, lighter]] of Object.entries(LIGHTER)) {
    if ((current[key] ?? normal) === normal) patch[key] = lighter;
  }
  return patch;
}
