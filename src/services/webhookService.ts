import crypto from 'crypto';
import { prisma } from '../lib/prisma';
import { sendPush } from '../lib/push';
import { cacheInvalidate } from '../lib/cache';
import { logger } from '../utils/logger';
import { formatCurrency } from '../utils/helpers';

/**
 * Verify webhook signature using the per-store secret.
 * We need to parse the store_id from the body first to look up the secret.
 */
export async function verifyAndProcessWebhook(rawBody: Buffer, signature: string): Promise<boolean> {
  // Parse payload to get store_id
  let payload: WebhookPayload;
  try {
    payload = JSON.parse(rawBody.toString('utf-8'));
  } catch {
    logger.warn('Webhook: failed to parse JSON body');
    return false;
  }

  const storeId = String(payload.data?.attributes?.store_id);
  if (!storeId) {
    logger.warn('Webhook: no store_id in payload');
    return false;
  }

  // Find a device for this store to get the webhook secret
  const device = await prisma.device.findFirst({
    where: { lsStoreId: storeId, webhookSecret: { not: null } },
    select: { webhookSecret: true },
  });

  if (!device?.webhookSecret) {
    logger.warn({ storeId }, 'Webhook: no secret found for store');
    return false;
  }

  // Verify HMAC
  const hmac = crypto.createHmac('sha256', device.webhookSecret);
  hmac.update(rawBody);
  const computed = hmac.digest('hex');

  const a = Buffer.from(computed, 'utf8');
  const b = Buffer.from(signature, 'utf8');

  if (a.length !== b.length) return false;
  if (!crypto.timingSafeEqual(a, b)) {
    logger.warn({ storeId }, 'Webhook: signature mismatch');
    return false;
  }

  // Signature valid — process asynchronously
  processWebhook(payload).catch((err) => {
    logger.error({ err }, 'Error processing webhook');
  });

  return true;
}

/**
 * Deduplication: Lemon Squeezy fires multiple events for a single action.
 *
 * New subscription → order_created + subscription_created + subscription_updated + subscription_payment_success
 *   We notify via order_created only (has the amount). subscription_created returns null from
 *   buildNotification. subscription_updated (active) and subscription_payment_success are skipped here.
 *
 * Renewal → subscription_updated + subscription_payment_success
 *   We notify via subscription_payment_success only. subscription_updated (active) is skipped.
 *
 * Cancellation/pause/etc → subscription_updated (with non-active status)
 *   Always notified.
 */
function shouldSkipNotification(eventName: string, attributes: Record<string, any>): boolean {
  if (eventName === 'subscription_updated') {
    const status = (attributes.status || '').toLowerCase();
    if (status === 'active') {
      // "Active" updates always accompany a creation or renewal — skip
      return true;
    }
  }

  if (eventName === 'subscription_payment_success') {
    // For new subscriptions, order_created already notifies with the amount.
    // Detect new sub: created_at and updated_at are within 60s of each other.
    const created = new Date(attributes.created_at).getTime();
    const updated = new Date(attributes.updated_at).getTime();
    if (created && updated && Math.abs(updated - created) < 60_000) {
      // This is a brand-new subscription — order_created handles the notification
      return true;
    }
  }

  return false;
}

interface WebhookPayload {
  meta: {
    event_name: string;
    custom_data?: any;
  };
  data: {
    id: string;
    type: string;
    attributes: Record<string, any>;
  };
}

export async function processWebhook(payload: WebhookPayload): Promise<void> {
  const eventName = payload.meta.event_name;
  const attributes = payload.data.attributes;
  const storeId = String(attributes.store_id);

  // Log the event
  await prisma.webhookEvent.create({
    data: {
      storeId,
      eventName,
      payload: JSON.stringify(payload),
      processedAt: new Date(),
    },
  });

  // Invalidate caches for this store
  cacheInvalidate(`${storeId}:`);

  // Find all devices for this store
  const devices = await prisma.device.findMany({
    where: { lsStoreId: storeId },
  });

  // Deduplicate subscription events (LS sends multiple events per action)
  if (shouldSkipNotification(eventName, attributes)) {
    logger.info({ eventName, storeId }, 'Skipping duplicate subscription notification');
    return;
  }

  // Build notification
  const notification = buildNotification(eventName, attributes);
  if (!notification) return;

  // Send push to all devices with FCM token (app is now free — all features unlocked)
  const notificationPromises = devices
    .filter((d) => d.fcmToken)
    .map((device) =>
      sendPush(device.fcmToken!, notification.title, notification.body, {
        type: eventName,
        resourceId: payload.data.id,
        storeId,
      })
    );

  const results = await Promise.allSettled(notificationPromises);
  const sent = results.filter((r) => r.status === 'fulfilled' && r.value).length;
  logger.info({ eventName, storeId, deviceCount: devices.length, sent }, 'Webhook processed');
}

function buildNotification(
  eventName: string,
  attrs: Record<string, any>
): { title: string; body: string } | null {
  const total = attrs.total_formatted || formatCurrency(attrs.total || 0);

  switch (eventName) {
    case 'order_created':
      return {
        title: '🍋🎉 Woohoo! You made a sale!',
        body: `Someone just purchased for ${total}`,
      };

    case 'subscription_created':
      // No amount in this payload — order_created already notifies with the total
      return null;

    case 'subscription_payment_success': {
      const plan = [attrs.product_name, attrs.variant_name].filter(Boolean).join(' ');
      return {
        title: '🍋💰 Subscription renewed!',
        body: plan ? `${plan} subscription just renewed` : 'A subscription just renewed',
      };
    }

    case 'subscription_updated':
      return {
        title: '🍋 Subscription updated',
        body: `A subscription is now ${attrs.status_formatted || attrs.status}`,
      };

    case 'subscription_expired':
      return {
        title: '🍋 Subscription ended',
        body: 'A subscription has expired',
      };

    case 'order_refunded':
      return {
        title: '🍋 Refund processed',
        body: `A refund of ${total} was processed`,
      };

    default:
      logger.debug({ eventName }, 'Unhandled webhook event type');
      return null;
  }
}
