/**
 * Format cents to currency string
 */
export function formatCurrency(cents: number, currency = 'USD'): string {
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency,
  }).format(cents / 100);
}

/**
 * Get start date for a given period
 */
export function getPeriodStartDate(period: string): Date {
  const now = new Date();
  switch (period) {
    case '7d':
      return new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
    case '30d':
      return new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
    case '90d':
      return new Date(now.getTime() - 90 * 24 * 60 * 60 * 1000);
    case '12m':
      return new Date(now.getFullYear() - 1, now.getMonth(), now.getDate());
    default:
      return new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
  }
}

/**
 * Group items by date (YYYY-MM-DD)
 */
export function groupByDate<T>(items: T[], dateKey: string): Map<string, T[]> {
  const grouped = new Map<string, T[]>();
  for (const item of items) {
    const date = new Date((item as any)[dateKey]).toISOString().split('T')[0];
    if (!grouped.has(date)) {
      grouped.set(date, []);
    }
    grouped.get(date)!.push(item);
  }
  return grouped;
}

/**
 * Generate all dates between two dates
 */
export function getDateRange(start: Date, end: Date): string[] {
  const dates: string[] = [];
  const current = new Date(start);
  while (current <= end) {
    dates.push(current.toISOString().split('T')[0]);
    current.setDate(current.getDate() + 1);
  }
  return dates;
}

/**
 * Aggregate daily data points into weekly or monthly buckets
 */
export function aggregateDataPoints(
  dataPoints: { date: string; value: number }[],
  bucket: 'week' | 'month',
  mode: 'sum' | 'last' = 'sum'
): { date: string; value: number }[] {
  const buckets = new Map<string, { date: string; values: number[] }>();

  for (const dp of dataPoints) {
    const d = new Date(dp.date);
    let key: string;
    if (bucket === 'week') {
      // ISO week: start on Monday
      const day = d.getDay();
      const monday = new Date(d);
      monday.setDate(d.getDate() - ((day + 6) % 7));
      key = monday.toISOString().split('T')[0];
    } else {
      key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`;
    }

    if (!buckets.has(key)) {
      buckets.set(key, { date: key, values: [] });
    }
    buckets.get(key)!.values.push(dp.value);
  }

  return Array.from(buckets.values()).map((b) => ({
    date: b.date,
    value: mode === 'last' ? b.values[b.values.length - 1] : b.values.reduce((s, v) => s + v, 0),
  }));
}

/**
 * Calculate percentage change
 */
export function calcChange(current: number, previous: number): number {
  if (previous === 0) return current > 0 ? 100 : 0;
  return Math.round(((current - previous) / previous) * 1000) / 10;
}
