import crypto from 'crypto';
import { createLSClient, parseJsonApi, parseJsonApiSingle, fetchAllPages } from '../lib/lemonsqueezy';
import { env } from '../config/env';
import { logger } from '../utils/logger';

const WEBHOOK_EVENTS = [
  'order_created',
  'order_refunded',
  'subscription_created',
  'subscription_updated',
  'subscription_expired',
  'subscription_payment_success',
];

/**
 * Create a webhook on the user's LS store pointing to our backend.
 * Returns { webhookId, secret }
 */
export async function createWebhook(
  apiToken: string,
  storeId: string
): Promise<{ webhookId: string; secret: string }> {
  const client = createLSClient(apiToken);
  const secret = crypto.randomBytes(20).toString('hex'); // 40 chars max (LS limit)

  const response = await client.post('/webhooks', {
    data: {
      type: 'webhooks',
      attributes: {
        url: `${env.BACKEND_URL}/webhooks/lemon`,
        events: WEBHOOK_EVENTS,
        secret,
      },
      relationships: {
        store: {
          data: {
            type: 'stores',
            id: String(storeId),
          },
        },
      },
    },
  });

  const webhook = parseJsonApiSingle(response.data);
  logger.info({ storeId, webhookId: webhook.id }, 'Webhook created on LS store');

  return { webhookId: String(webhook.id), secret };
}

/**
 * Delete a webhook from the user's LS store
 */
export async function deleteWebhook(apiToken: string, webhookId: string): Promise<void> {
  try {
    const client = createLSClient(apiToken);
    await client.delete(`/webhooks/${webhookId}`);
    logger.info({ webhookId }, 'Webhook deleted from LS store');
  } catch (error: any) {
    // Don't fail if webhook already gone
    logger.warn({ webhookId, status: error.response?.status }, 'Failed to delete webhook (may already be removed)');
  }
}

/** Verify a Lemon Squeezy API token by calling the /users/me endpoint. */
export async function verifyApiToken(apiToken: string) {
  const client = createLSClient(apiToken);
  const response = await client.get('/users/me');
  return parseJsonApiSingle(response.data);
}

/** Fetch the first store associated with the given API token. */
export async function getStore(apiToken: string) {
  const client = createLSClient(apiToken);
  const response = await client.get('/stores');
  const stores = parseJsonApi(response.data);
  if (stores.length === 0) throw new Error('No stores found');
  return stores[0];
}

/** Fetch a single Lemon Squeezy store by its ID. */
export async function getStoreById(apiToken: string, storeId: string) {
  const client = createLSClient(apiToken);
  const response = await client.get(`/stores/${storeId}`);
  return parseJsonApiSingle(response.data);
}

/** Fetch paginated orders for a store, with optional client-side status filtering. */
export async function getOrders(
  apiToken: string,
  storeId: string,
  options: { page?: number; perPage?: number; status?: string } = {}
) {
  const client = createLSClient(apiToken);
  const params: Record<string, any> = {
    'filter[store_id]': storeId,
    'page[number]': options.page || 1,
    'page[size]': Math.min(options.perPage || 20, 50),
  };
  // NOTE: LS API does NOT support filter[status] on orders — filter client-side
  // if (options.status) { params['filter[status]'] = options.status; }

  const response = await client.get('/orders', { params });
  let orders = parseJsonApi(response.data).map(formatOrder);
  const meta = response.data.meta?.page || {};

  // Client-side status filtering since LS doesn't support it
  if (options.status) {
    orders = orders.filter((o: any) => o.status === options.status);
  }

  return {
    data: orders,
    meta: {
      currentPage: meta.currentPage || options.page || 1,
      totalPages: meta.lastPage || 1,
      totalCount: meta.total || orders.length,
      perPage: options.perPage || 20,
    },
  };
}

/** Fetch paginated subscriptions for a store, with optional status filtering. */
export async function getSubscriptions(
  apiToken: string,
  storeId: string,
  options: { page?: number; perPage?: number; status?: string } = {}
) {
  const client = createLSClient(apiToken);
  const params: Record<string, any> = {
    'filter[store_id]': storeId,
    'page[number]': options.page || 1,
    'page[size]': Math.min(options.perPage || 20, 50),
  };
  if (options.status) {
    params['filter[status]'] = options.status;
  }

  const response = await client.get('/subscriptions', { params });
  const subs = parseJsonApi(response.data);
  const meta = response.data.meta?.page || {};

  return {
    data: subs.map(formatSubscription),
    meta: {
      currentPage: meta.currentPage || options.page || 1,
      totalPages: meta.lastPage || 1,
      totalCount: meta.total || subs.length,
      perPage: options.perPage || 20,
    },
  };
}

/** Fetch all active subscriptions for a store by paginating through all results. */
export async function getActiveSubscriptions(apiToken: string, storeId: string) {
  const client = createLSClient(apiToken);
  // Just fetch subscriptions — no extra calls. MRR calculated from subscription fields only.
  return fetchAllPages(client, '/subscriptions', {
    'filter[store_id]': storeId,
    'filter[status]': 'active',
    'page[size]': 100,
  });
}

// Variant price cache: storeId -> Map<variantId, { price, interval, intervalCount }>
const variantPriceCache = new Map<string, { data: Map<string, any>; fetchedAt: number }>();
const VARIANT_CACHE_TTL = 30 * 60 * 1000; // 30 min

/**
 * Get variant prices for a store. Cached for 30 min.
 * Only called when MRR is needed — not on every dashboard load.
 */
export async function getVariantPrices(apiToken: string, storeId: string): Promise<Map<string, any>> {
  const cached = variantPriceCache.get(storeId);
  if (cached && Date.now() - cached.fetchedAt < VARIANT_CACHE_TTL) {
    return cached.data;
  }

  const client = createLSClient(apiToken);
  const variants = await fetchAllPages(client, '/variants', { 'page[size]': 100 });

  const map = new Map<string, any>();
  for (const v of variants) {
    map.set(String(v.id), {
      price: v.price || 0,
      interval: v.interval || 'month',
      intervalCount: v.interval_count || 1,
    });
  }

  logger.info({ storeId, variantsCount: map.size }, 'Variant prices cached');
  variantPriceCache.set(storeId, { data: map, fetchedAt: Date.now() });
  return map;
}

/** Fetch the most recent orders for a store, limited to the specified count. */
export async function getRecentOrders(apiToken: string, storeId: string, limit = 5) {
  const client = createLSClient(apiToken);
  const response = await client.get('/orders', {
    params: {
      'filter[store_id]': storeId,
      'page[size]': limit,
    },
  });
  return parseJsonApi(response.data).map(formatOrder);
}

/**
 * Fetch all resources from a paginated LS endpoint created since a given date.
 * Stops paginating when it encounters a resource older than `since`.
 * Max 50 pages to prevent runaway loops on very large stores.
 */
async function fetchResourcesSince(
  apiToken: string,
  endpoint: string,
  storeId: string,
  since: Date
): Promise<Record<string, unknown>[]> {
  const client = createLSClient(apiToken);
  const results: Record<string, unknown>[] = [];
  const MAX_PAGES = 50;
  let page = 1;
  let keepFetching = true;

  while (keepFetching && page <= MAX_PAGES) {
    const response = await client.get(endpoint, {
      params: {
        'filter[store_id]': storeId,
        'page[number]': page,
        'page[size]': 100,
      },
    });

    const items = parseJsonApi(response.data);
    for (const item of items) {
      const createdAt = new Date(item.created_at as string);
      if (createdAt >= since) {
        results.push(item);
      } else {
        keepFetching = false;
        break;
      }
    }

    if (!response.data.links?.next) keepFetching = false;
    page++;
  }

  return results;
}

/** Fetch all orders created since a given date. */
export async function getAllOrdersInPeriod(apiToken: string, storeId: string, since: Date) {
  return fetchResourcesSince(apiToken, '/orders', storeId, since);
}

/** Fetch all subscriptions created since a given date. */
export async function getAllSubscriptionsInPeriod(apiToken: string, storeId: string, since: Date) {
  return fetchResourcesSince(apiToken, '/subscriptions', storeId, since);
}

function formatOrder(order: any) {
  return {
    id: order.id,
    orderNumber: order.order_number,
    customerName: order.user_name || 'Unknown',
    customerEmail: order.user_email || '',
    total: order.total,
    totalFormatted: order.total_formatted || `$${(order.total / 100).toFixed(2)}`,
    totalUsd: order.total_usd,
    currency: order.currency || 'USD',
    status: order.status,
    statusFormatted: order.status_formatted || order.status,
    refunded: order.refunded || false,
    createdAt: order.created_at,
  };
}

function formatSubscription(sub: any) {
  // LS subscriptions: user_name may be empty, try customer relationship
  const name = sub.user_name
    || sub.customer_name
    || sub.customer?.name
    || sub.customer?.email?.split('@')[0]
    || sub.user_email?.split('@')[0]
    || 'Unknown';

  return {
    id: sub.id,
    customerName: name,
    customerEmail: sub.user_email || sub.customer?.email || '',
    productName: sub.product_name || '',
    variantName: sub.variant_name || '',
    status: sub.status,
    statusFormatted: sub.status_formatted || sub.status,
    cardBrand: sub.card_brand,
    cardLastFour: sub.card_last_four,
    renewsAt: sub.renews_at,
    createdAt: sub.created_at,
  };
}
