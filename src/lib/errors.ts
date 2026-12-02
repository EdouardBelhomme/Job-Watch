/** Error helpers. */

/** Message of any thrown value, for logs and reports. */
export function toErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
