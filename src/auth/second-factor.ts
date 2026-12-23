/** Six digits come from the authenticator app; anything else is a recovery code. */
export function toSecondFactor(code: string): {
  code?: string;
  recoveryCode?: string;
} {
  return /^\d{6}$/.test(code) ? { code } : { recoveryCode: code };
}
