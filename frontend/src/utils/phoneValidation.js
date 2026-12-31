export const PHONE_10_ERROR = 'Phone number must contain digits only (0–9) and be exactly 10 digits.';

export const sanitizePhone10 = (value) =>
  String(value || '').replace(/\D/g, '').slice(0, 10);

export const isValidPhone10 = (value) =>
  /^\d{10}$/.test(String(value || '').trim());
