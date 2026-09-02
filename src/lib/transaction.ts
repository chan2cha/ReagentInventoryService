import type { Prisma, PrismaClient } from "@prisma/client";

const DEFAULT_MAX_ATTEMPTS = 3;
const DEFAULT_MAX_WAIT_MS = 5_000;
const DEFAULT_TIMEOUT_MS = 30_000;

export class RetryableTransactionError extends Error {
  constructor() {
    super("RETRYABLE_TRANSACTION_CONFLICT");
    this.name = "RetryableTransactionError";
  }
}

function prismaErrorCode(error: unknown) {
  if (typeof error !== "object" || error === null || !("code" in error)) {
    return null;
  }

  return typeof error.code === "string" ? error.code : null;
}

function isRetryable(error: unknown) {
  return error instanceof RetryableTransactionError || prismaErrorCode(error) === "P2034";
}

function isTransactionTimeout(error: unknown) {
  return prismaErrorCode(error) === "P2028";
}

export async function runSerializableTransaction<T>(
  db: PrismaClient,
  operation: (tx: Prisma.TransactionClient) => Promise<T>,
  maxAttempts = DEFAULT_MAX_ATTEMPTS
) {
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      return await db.$transaction(operation, {
        isolationLevel: "Serializable",
        maxWait: DEFAULT_MAX_WAIT_MS,
        timeout: DEFAULT_TIMEOUT_MS
      });
    } catch (error) {
      // Do not retry an expired interactive transaction. Surface a stable error
      // so callers can report the timeout without hiding it as a connection issue.
      if (isTransactionTimeout(error)) {
        throw new Error("TRANSACTION_TIMEOUT", { cause: error });
      }

      if (!isRetryable(error)) {
        throw error;
      }

      if (attempt === maxAttempts) {
        throw new Error("TRANSACTION_CONFLICT");
      }

      await new Promise((resolve) => setTimeout(resolve, attempt * 10));
    }
  }

  throw new Error("TRANSACTION_CONFLICT");
}
