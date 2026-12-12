/** The daily Gemini quota (Google's, or our own cap just under it) is used up. The run stops with StopReason "quota" and can resume tomorrow. */
export class QuotaError extends Error {
  override name = "QuotaError";
}

/** This run's own call budget is used up (StopReason "budget"). */
export class BudgetError extends Error {
  override name = "BudgetError";
}

/** Gemini replied, but not in the shape we asked for, even after one retry. */
export class InvalidResponseError extends Error {
  override name = "InvalidResponseError";
  constructor(
    message: string,
    readonly raw: string,
  ) {
    super(message);
  }
}
