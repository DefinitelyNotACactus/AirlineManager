const MONTH_ABBREVIATIONS = 'JanFebMarAprMayJunJulAugSepOctNovDec';

export function normalizeTurn(turn: number): number {
  return Number.isFinite(turn) ? Math.max(0, Math.floor(turn)) : 0;
}

export function computeSeasonalFactor(
  baselineFactor: number,
  lat: number,
  monthIndex: number,
): number {
  const normalizedMonth = ((monthIndex % 12) + 12) % 12;
  const peakMonth = lat >= 0 ? 6 : 0;
  const amplitude = Math.abs(lat) < 15 ? 0.08 : 0.18;
  const phase = ((normalizedMonth - peakMonth) / 12) * 2 * Math.PI;
  return Math.max(0.25, baselineFactor * (1 + amplitude * Math.cos(phase)));
}

export function formatTurnLabel(startYear: number, startMonthIndex: number, turn: number): string {
  const totalMonths = startYear * 12 + startMonthIndex + normalizeTurn(turn);
  const year = Math.floor(totalMonths / 12);
  const monthIndex = ((totalMonths % 12) + 12) % 12;
  const label = MONTH_ABBREVIATIONS.slice(monthIndex * 3, monthIndex * 3 + 3);
  return `${label} ${String(year)}`;
}
