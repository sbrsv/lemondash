import axios from 'axios';
import { sendPushNotification as sendFCM, isFirebaseReady } from './firebase';
import { logger } from '../utils/logger';

const EXPO_PUSH_URL = 'https://exp.host/--/api/v2/push/send';

/**
 * Send a push notification to any token type (Expo or FCM)
 */
export async function sendPush(
  token: string,
  title: string,
  body: string,
  data?: Record<string, string>
): Promise<string | null> {
  if (!token) return null;

  // Expo push tokens start with "ExponentPushToken[" or "ExpoPushToken["
  if (token.startsWith('ExponentPushToken[') || token.startsWith('ExpoPushToken[')) {
    return sendExpoPush(token, title, body, data);
  }

  // Otherwise, try FCM
  if (isFirebaseReady()) {
    return sendFCM(token, title, body, data);
  }

  // Fallback: try Expo push API with raw device token
  return sendExpoPush(token, title, body, data);
}

async function sendExpoPush(
  token: string,
  title: string,
  body: string,
  data?: Record<string, string>
): Promise<string | null> {
  try {
    const response = await axios.post(EXPO_PUSH_URL, {
      to: token,
      title,
      body,
      data: data || {},
      sound: 'default',
      priority: 'high',
    }, {
      headers: { 'Content-Type': 'application/json' },
    });

    const result = response.data?.data?.[0];
    if (result?.status === 'ok') {
      logger.info({ token: token.substring(0, 20) + '...' }, 'Expo push sent');
      return result.id || 'sent';
    } else {
      logger.warn({ result }, 'Expo push failed');
      return null;
    }
  } catch (error: any) {
    logger.error({ msg: error.message }, 'Expo push error');
    return null;
  }
}
