export const MIN_PASSWORD_LENGTH = 12;

export function hasValidPasswordLength(password: unknown): password is string {
  return typeof password === 'string'
    && password.length >= MIN_PASSWORD_LENGTH
    && password.length <= 1024;
}
