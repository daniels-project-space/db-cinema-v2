export function telegramDeliveryUncertain(notification: {telegramOutcomeUncertain?: boolean; telegramStatus?: string; telegramAttempts?: number; telegramLastError?: string}) {
  if (notification.telegramOutcomeUncertain) return true;
  if (!['queued','review'].includes(notification.telegramStatus ?? '') || !(notification.telegramAttempts && notification.telegramAttempts > 0)) return false;
  const error = notification.telegramLastError ?? '';
  if (error === 'Telegram alert configuration is missing' || error === 'Telegram alert configuration needs correction before retry.' || error === 'Account no longer exists' || error === 'Telegram rate limit; retry scheduled.' || /^Telegram rejected the alert \(HTTP 4\d\d\)\.$/.test(error)) return false;
  return true;
}
