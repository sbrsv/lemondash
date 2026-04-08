import * as lemonService from './lemonService';
import { cacheGet, cacheSet, CacheTTL } from '../lib/cache';
import { getPeriodStartDate, groupByDate, getDateRange, calcChange, formatCurrency, aggregateDataPoints } from '../utils/helpers';
import { logger } from '../utils/logger';

export interface AnalyticsData {
  metric: string;
  period: string;
  dataPoints: { date: string; value: number }[];
  summary: {
    total: number;
    totalFormatted: string;
    average: number;
    averageFormatted: string;
    change: number;
    changeFormatted: string;
  };
}

/**
 * Get monthly price cents from a subscription object
 */
function getMonthlyPriceCents(variant: any): number {
  const price = variant.price || 0;
  if (price === 0) return 0;
  const interval = variant.interval || 'month';
  const intervalCount = variant.intervalCount || variant.interval_count || 1;
  if (interval === 'year') return Math.round(price / (12 * intervalCount));
  if (interval === 'week') return Math.round((price * 52) / (12 * intervalCount));
  return Math.round(price / intervalCount);
}

/** Compute analytics data (revenue, orders, subscriptions, or MRR) for a given period, with caching. */
export async function getAnalytics(
  apiToken: string,
  storeId: string,
  metric: string,
  period: string
): Promise<AnalyticsData> {
  const cacheKey = `${storeId}:analytics:${metric}:${period}`;
  const cached = cacheGet<AnalyticsData>(cacheKey);
  if (cached) return cached;

  logger.info({ storeId, metric, period }, 'Computing analytics from LS API');

  const startDate = getPeriodStartDate(period);
  const endDate = new Date();
  const dateRange = getDateRange(startDate, endDate);

  let dataPoints: { date: string; value: number }[];

  switch (metric) {
    case 'revenue':
      dataPoints = await computeRevenue(apiToken, storeId, startDate, dateRange);
      break;
    case 'orders':
      dataPoints = await computeOrderCounts(apiToken, storeId, startDate, dateRange);
      break;
    case 'subscriptions':
      dataPoints = await computeNewSubscriptions(apiToken, storeId, startDate, dateRange);
      break;
    case 'mrr':
      dataPoints = await computeMRR(apiToken, storeId, startDate, dateRange);
      break;
    default:
      dataPoints = dateRange.map((d) => ({ date: d, value: 0 }));
  }

  // Aggregate into weekly (90d) or monthly (12m) buckets for chart readability
  const isMRR = metric === 'mrr';
  if (period === '90d') {
    dataPoints = aggregateDataPoints(dataPoints, 'week', isMRR ? 'last' : 'sum');
  } else if (period === '12m') {
    dataPoints = aggregateDataPoints(dataPoints, 'month', isMRR ? 'last' : 'sum');
  }

  // Compute summary from daily data (before aggregation) for accuracy
  const dailyPoints = getDateRange(startDate, endDate); // just for count
  const total = dataPoints.reduce((sum, dp) => sum + dp.value, 0);
  const average = dataPoints.length > 0 ? total / dataPoints.length : 0;

  // Change: compare second half vs first half of period
  const midPoint = Math.floor(dataPoints.length / 2);
  const firstHalf = dataPoints.slice(0, midPoint).reduce((s, d) => s + d.value, 0);
  const secondHalf = dataPoints.slice(midPoint).reduce((s, d) => s + d.value, 0);
  const change = calcChange(secondHalf, firstHalf);

  // For MRR, show the latest value as total (not sum)
  const displayTotal = isMRR ? (dataPoints.length > 0 ? dataPoints[dataPoints.length - 1].value : 0) : total;
  const isCurrency = metric === 'revenue' || metric === 'mrr';

  const result: AnalyticsData = {
    metric,
    period,
    dataPoints,
    summary: {
      total: displayTotal,
      totalFormatted: isCurrency ? formatCurrency(displayTotal) : displayTotal.toString(),
      average: Math.round(average * 100) / 100,
      averageFormatted: isCurrency ? formatCurrency(Math.round(average)) : Math.round(average).toString(),
      change,
      changeFormatted: `${change >= 0 ? '+' : ''}${change}%`,
    },
  };

  cacheSet(cacheKey, result, CacheTTL.ANALYTICS);
  return result;
}

async function computeRevenue(
  apiToken: string,
  storeId: string,
  since: Date,
  dateRange: string[]
): Promise<{ date: string; value: number }[]> {
  const orders = await lemonService.getAllOrdersInPeriod(apiToken, storeId, since);
  const grouped = groupByDate(orders, 'created_at');

  return dateRange.map((date) => {
    const dayOrders = grouped.get(date) || [];
    const revenue = dayOrders.reduce((sum: number, o: any) => sum + (o.total_usd || o.total || 0), 0);
    return { date, value: revenue };
  });
}

async function computeOrderCounts(
  apiToken: string,
  storeId: string,
  since: Date,
  dateRange: string[]
): Promise<{ date: string; value: number }[]> {
  const orders = await lemonService.getAllOrdersInPeriod(apiToken, storeId, since);
  const grouped = groupByDate(orders, 'created_at');
  return dateRange.map((date) => ({ date, value: (grouped.get(date) || []).length }));
}

async function computeNewSubscriptions(
  apiToken: string,
  storeId: string,
  since: Date,
  dateRange: string[]
): Promise<{ date: string; value: number }[]> {
  const subs = await lemonService.getAllSubscriptionsInPeriod(apiToken, storeId, since);
  const grouped = groupByDate(subs, 'created_at');
  return dateRange.map((date) => ({ date, value: (grouped.get(date) || []).length }));
}

async function computeMRR(
  apiToken: string,
  storeId: string,
  since: Date,
  dateRange: string[]
): Promise<{ date: string; value: number }[]> {
  const activeSubs = await lemonService.getActiveSubscriptions(apiToken, storeId);
  const variantPrices = await lemonService.getVariantPrices(apiToken, storeId);

  // Get monthly price for a subscription via its variant
  const getSubMRR = (sub: any): number => {
    const variant = variantPrices.get(String(sub.variant_id));
    return variant ? getMonthlyPriceCents(variant) : 0;
  };

  // Group subscriptions by creation date with their monthly price
  const subsByDate = new Map<string, number>();
  for (const sub of activeSubs) {
    const date = new Date(sub.created_at).toISOString().split('T')[0];
    subsByDate.set(date, (subsByDate.get(date) || 0) + getSubMRR(sub));
  }

  // Start with MRR from subs created before the period
  let runningMRR = 0;
  for (const sub of activeSubs) {
    const createdDate = new Date(sub.created_at).toISOString().split('T')[0];
    if (createdDate < dateRange[0]) {
      runningMRR += getSubMRR(sub);
    }
  }

  // Build cumulative MRR
  return dateRange.map((date) => {
    runningMRR += subsByDate.get(date) || 0;
    return { date, value: runningMRR };
  });
}
