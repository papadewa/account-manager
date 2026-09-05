import { AppError } from "../middleware/errorHandler.js";

export const MIN_ACTIVATION_LIMIT = 1;
export const MAX_ACTIVATION_LIMIT = 999;

/** Shared validation for all current and future license issuance paths. */
export function parseActivationLimit(value: unknown, fallback = 1): number {
  const candidate = value === undefined ? fallback : value;
  if (
    typeof candidate !== "number"
    || !Number.isSafeInteger(candidate)
    || candidate < MIN_ACTIVATION_LIMIT
    || candidate > MAX_ACTIVATION_LIMIT
  ) {
    throw new AppError(
      400,
      "INVALID_ACTIVATION_LIMIT",
      `activation_limit must be a safe integer between ${MIN_ACTIVATION_LIMIT} and ${MAX_ACTIVATION_LIMIT}.`,
    );
  }
  return candidate;
}
