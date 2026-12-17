export const MAX_VOICE_EMAIL_LENGTH = 254;

const EMAIL_PATTERN = /^[^\s@,;:<>"'\\]+@(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i;

export function isVoiceEmail(value: string): boolean {
  const email = value.trim();
  return email.length <= MAX_VOICE_EMAIL_LENGTH && EMAIL_PATTERN.test(email);
}
