import type { AccessibilityMode } from '../types';

export const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export const VALID_REGISTRATION_MODES: readonly AccessibilityMode[] = [
  'BLIND',
  'DEAF',
  'NON_SPEAKING',
];

export interface AuthValidationResult {
  valid: boolean;
  sanitized: {
    email: string;
    password: string;
    fullName: string;
    modes: AccessibilityMode[];
  };
  fieldErrors: Partial<Record<'fullName' | 'email' | 'password', string>>;
  summaryError: string | null;
}

export function validateRegistrationInput(input: {
  email: string;
  password: string;
  fullName: string;
  modes?: AccessibilityMode[];
}): AuthValidationResult {
  const email = input.email.trim().toLowerCase();
  const fullName = input.fullName.trim();
  const password = input.password;
  const fieldErrors: AuthValidationResult['fieldErrors'] = {};

  if (fullName.length < 2) {
    fieldErrors.fullName = 'Full name must be at least 2 characters.';
  } else if (fullName.length > 80) {
    fieldErrors.fullName = 'Full name must be 80 characters or fewer.';
  }

  if (!email) {
    fieldErrors.email = 'Email address is required.';
  } else if (!EMAIL_REGEX.test(email)) {
    fieldErrors.email = 'Please enter a valid email address (e.g. name@example.com).';
  }

  if (!password) {
    fieldErrors.password = 'Password is required.';
  } else if (password.length < 8) {
    fieldErrors.password = 'Password must be at least 8 characters.';
  } else if (password.length > 128) {
    fieldErrors.password = 'Password must be 128 characters or fewer.';
  }

  const filteredModes = (input.modes ?? []).filter((m) =>
    VALID_REGISTRATION_MODES.includes(m)
  );
  const modes: AccessibilityMode[] =
    filteredModes.length > 0 ? [...new Set(filteredModes)] : ['STANDARD'];

  const messages = Object.values(fieldErrors).filter((m): m is string => Boolean(m));
  return {
    valid: messages.length === 0,
    sanitized: { email, password, fullName, modes },
    fieldErrors,
    summaryError: messages.length > 0 ? messages[0] : null,
  };
}

export function validateLoginInput(input: {
  email: string;
  password: string;
}): {
  valid: boolean;
  sanitized: { email: string; password: string };
  fieldErrors: Partial<Record<'email' | 'password', string>>;
  summaryError: string | null;
} {
  const email = input.email.trim().toLowerCase();
  const password = input.password;
  const fieldErrors: Partial<Record<'email' | 'password', string>> = {};

  if (!email || !EMAIL_REGEX.test(email)) {
    fieldErrors.email = 'Please enter a valid email address.';
  }
  if (!password) {
    fieldErrors.password = 'Please enter your password.';
  }

  const messages = Object.values(fieldErrors).filter((m): m is string => Boolean(m));
  return {
    valid: messages.length === 0,
    sanitized: { email, password },
    fieldErrors,
    summaryError: messages.length > 0 ? messages[0] : null,
  };
}
