import { formatTurnLabel, type CabinClass, type PassengerSegment } from '@/engine';

export { formatTurnLabel };

const INTEGER_FORMATTER = new Intl.NumberFormat('en-US', {
  maximumFractionDigits: 0,
});

const DECIMAL_FORMATTER = new Intl.NumberFormat('en-US', {
  maximumFractionDigits: 2,
});

const CURRENCY_FORMATTER = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  maximumFractionDigits: 0,
});

export function formatInteger(value: number): string {
  return INTEGER_FORMATTER.format(Math.round(value));
}

export function formatDecimal(value: number): string {
  return DECIMAL_FORMATTER.format(value);
}

export function formatBlockTime(minutes: number): string {
  return `${formatInteger(Math.floor(minutes / 60))} h ${formatInteger(minutes % 60)} min`;
}

export function formatCurrency(value: number): string {
  return CURRENCY_FORMATTER.format(Math.round(value));
}

export function formatMillions(value: number, signed = false): string {
  const absValue = Math.abs(value);
  const sign = value < 0 ? '-' : signed && value > 0 ? '+' : '';
  if (absValue >= 1_000_000) {
    return `${sign}$${(absValue / 1_000_000).toFixed(1)}M`;
  }
  return `${sign}${formatCurrency(absValue)}`;
}

export function formatDistanceKm(distanceKm: number): string {
  return `${formatInteger(distanceKm)} km`;
}

export function formatPercent(ratio: number): string {
  return `${(ratio * 100).toFixed(1)}%`;
}

export function formatCargoTons(tons: number): string {
  return `${formatInteger(tons)} t`;
}

export function formatCabinLabel(cabin: CabinClass | 'ALL'): string {
  switch (cabin) {
    case 'ALL':
      return 'All Cabins';
    case 'economy':
      return 'Economy';
    case 'premium_economy':
      return 'Premium Economy';
    case 'business':
      return 'Business';
    case 'first':
      return 'First';
  }
}

export function formatSegmentLabel(segment: PassengerSegment): string {
  switch (segment) {
    case 'budget':
      return 'Budget';
    case 'leisure':
      return 'Leisure';
    case 'business':
      return 'Business';
    case 'first':
      return 'First';
  }
}
