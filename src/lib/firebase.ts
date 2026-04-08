import admin from 'firebase-admin';
import { env } from '../config/env';
import { logger } from '../utils/logger';
import fs from 'fs';

let firebaseInitialized = false;

export function initFirebase(): void {
  if (firebaseInitialized) return;

  try {
    // Check if service account file exists
    if (!fs.existsSync(env.FIREBASE_SERVICE_ACCOUNT)) {
      logger.warn(
        'Firebase service account not found. Push notifications will be disabled.'
      );
      return;
    }

    const serviceAccount = JSON.parse(
      fs.readFileSync(env.FIREBASE_SERVICE_ACCOUNT, 'utf-8')
    );

    admin.initializeApp({
      credential: admin.credential.cert(serviceAccount),
    });

    firebaseInitialized = true;
    logger.info('Firebase Admin SDK initialized');
  } catch (error) {
    logger.warn({ error }, 'Failed to initialize Firebase. Push notifications disabled.');
  }
}

export function isFirebaseReady(): boolean {
  return firebaseInitialized;
}

export async function sendPushNotification(
  fcmToken: string,
  title: string,
  body: string,
  data?: Record<string, string>
): Promise<string | null> {
  if (!firebaseInitialized) {
    logger.warn('Firebase not initialized, skipping push notification');
    return null;
  }

  try {
    const messageId = await admin.messaging().send({
      token: fcmToken,
      notification: { title, body },
      data: data || {},
      apns: {
        payload: {
          aps: {
            sound: 'default',
          },
        },
      },
      android: {
        notification: {
          sound: 'default',
          priority: 'high' as const,
        },
      },
    });

    logger.info({ messageId }, 'Push notification sent');
    return messageId;
  } catch (error: any) {
    // Handle invalid/expired tokens
    if (
      error.code === 'messaging/invalid-registration-token' ||
      error.code === 'messaging/registration-token-not-registered'
    ) {
      logger.warn({ fcmToken: fcmToken.substring(0, 10) + '...' }, 'Invalid FCM token');
      return null;
    }
    logger.error({ error }, 'Failed to send push notification');
    return null;
  }
}
