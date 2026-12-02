import admin from 'firebase-admin';
import { env } from './env.js';
import { prisma } from './prisma.js';
let messaging = null;
if (env.firebaseProjectId && env.firebaseClientEmail && env.firebasePrivateKey) {
    try {
        if (!admin.apps.length) {
            admin.initializeApp({
                credential: admin.credential.cert({
                    projectId: env.firebaseProjectId,
                    clientEmail: env.firebaseClientEmail,
                    privateKey: env.firebasePrivateKey,
                }),
            });
        }
        messaging = admin.messaging();
        console.log('[FCM] Firebase Admin initialized.');
    }
    catch (err) {
        console.warn('[FCM] Initialization skipped:', err);
    }
}
else {
    console.log('[FCM] Credentials not configured — push notifications will be stored in PostgreSQL only.');
}
export async function notifyUser(params) {
    const { userId, title, message, notificationType = 'info', data } = params;
    const notification = await prisma.notification.create({
        data: {
            userId,
            title,
            message,
            notificationType,
        },
    });
    if (messaging) {
        try {
            const user = await prisma.user.findUnique({
                where: { id: userId },
                select: { fcmToken: true },
            });
            if (user?.fcmToken) {
                await messaging.send({
                    token: user.fcmToken,
                    notification: { title, body: message },
                    data: data || { notificationType, notificationId: notification.id },
                });
            }
        }
        catch (err) {
            console.warn(`[FCM] Failed to send push to user ${userId}:`, err);
        }
    }
    return notification;
}
