import * as lemonService from './lemonService';
import { cacheGet, cacheSet, CacheTTL } from '../lib/cache';
import { formatCurrency, calcChange } from '../utils/helpers';
import { logger } from '../utils/logger';

export interface DashboardData {
  mrr: {
    value: number;
    formatted: string;
    change: number;
    changeFormatted: string;
  };
  totalRevenue: {
    value: number;
    formatted: string;
  };
  salesToday: {
    count: number;
    revenue: number;
    revenueFormatted: string;
  };
  activeSubscriptions: {
    count: number;
  };
  recentOrders: any[];
  lastUpdated: string;
}

/**
 * Calculate monthly price from a subscription's attributes.
 * LS API subscription attributes:
 *   - variant_id, product_id, product_name, variant_name
 *   - status, status_formatted
 *   - price (integer, in cents) — the recurring price
 *   - billing_anchor, renews_at, ends_at, created_at
 *   - is_usage_based
 *   - Variant may have `interval` and `interval_count`
 *
 * We also check for `first_subscription_item` which may have price info.
 */
/**
 * Calculate monthly price in cents from a variant price object
 * Input: { price: number (cents), interval: string, intervalCount: number }
 */
function getMonthlyPriceCents(variant: any): number {
  const price = variant.price || 0;
  if (price === 0) return 0;

  const interval = variant.interval || 'month';
  const intervalCount = variant.intervalCount || variant.interval_count || 1;

  if (interval === 'year') {
    return Math.round(price / (12 * intervalCount));
  }
  if (interval === 'month') {
    return Math.round(price / intervalCount);
  }
  if (interval === 'week') {
    return Math.round((price * 52) / (12 * intervalCount));
  }
  if (interval === 'day') {
    return Math.round((price * 365) / (12 * intervalCount));
  }

  return price; // Default: assume monthly
}

/** Fetch and assemble dashboard data (MRR, revenue, today's sales, active subs, recent orders) for a store. */
export async function getDashboard(apiToken: string, storeId: string): Promise<DashboardData> {
  const cacheKey = `${storeId}:dashboard`;
  const cached = cacheGet<DashboardData>(cacheKey);
  if (cached) return cached;

  logger.info({ storeId }, 'Fetching dashboard data from LS API');

  // Fetch store — required
  let store: any;
  try {
    store = await lemonService.getStoreById(apiToken, storeId);
  } catch (error: any) {
    logger.error({ storeId, status: error.response?.status, msg: error.message }, 'Failed to fetch store');
    throw error;
  }

  let recentOrders: any[] = [];
  let activeSubs: any[] = [];

  try {
    recentOrders = await lemonService.getRecentOrders(apiToken, storeId, 5);
  } catch (error: any) {
    logger.warn({ storeId, msg: error.message }, 'Failed to fetch recent orders');
  }

  try {
    activeSubs = await lemonService.getActiveSubscriptions(apiToken, storeId);
  } catch (error: any) {
    logger.warn({ storeId, msg: error.message }, 'Failed to fetch active subscriptions');
  }

  // Compute MRR using cached variant prices (fetched once per 30 min)
  let mrrCents = 0;
  let mrrChange = 0;
  if (activeSubs.length > 0) {
    try {
      const variantPrices = await lemonService.getVariantPrices(apiToken, storeId);

      // Current MRR from all active subs
      mrrCents = activeSubs.reduce((sum: number, sub: any) => {
        const variant = variantPrices.get(String(sub.variant_id));
        if (!variant) return sum;
        return sum + getMonthlyPriceCents(variant);
      }, 0);

      // Week-over-week change: MRR from subs created before last week vs total
      const oneWeekAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
      const mrrLastWeek = activeSubs.reduce((sum: number, sub: any) => {
        // Only count subs that existed a week ago
        if (new Date(sub.created_at) > oneWeekAgo) return sum;
        const variant = variantPrices.get(String(sub.variant_id));
        if (!variant) return sum;
        return sum + getMonthlyPriceCents(variant);
      }, 0);

      mrrChange = calcChange(mrrCents, mrrLastWeek);
      logger.info({ storeId, mrrCents, mrrLastWeek, mrrChange, activeSubsCount: activeSubs.length }, 'MRR calculated');
    } catch (error: any) {
      logger.warn({ msg: error.message }, 'Failed to fetch variant prices for MRR');
    }
  }

  // Today's sales
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const todaysOrders = recentOrders.filter(
    (o: any) => new Date(o.createdAt) >= today
  );
  const todayRevenue = todaysOrders.reduce(
    (sum: number, o: any) => sum + (o.totalUsd || o.total || 0), 0
  );

  const dashboard: DashboardData = {
    mrr: {
      value: mrrCents,
      formatted: formatCurrency(mrrCents),
      change: mrrChange,
      changeFormatted: `${mrrChange >= 0 ? '+' : ''}${mrrChange}%`,
    },
    totalRevenue: {
      value: store.total_revenue || 0,
      formatted: formatCurrency(store.total_revenue || 0),
    },
    salesToday: {
      count: todaysOrders.length,
      revenue: todayRevenue,
      revenueFormatted: formatCurrency(todayRevenue),
    },
    activeSubscriptions: {
      count: activeSubs.length,
    },
    recentOrders,
    lastUpdated: new Date().toISOString(),
  };

  cacheSet(cacheKey, dashboard, CacheTTL.DASHBOARD);
  return dashboard;
}
