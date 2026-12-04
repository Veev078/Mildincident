export class AppError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export async function measured<T>(provider: string, operation: string, run: () => Promise<T>): Promise<T> {
  const start = performance.now();
  let outcome = 'ok';
  try {
    return await run();
  } catch (error) {
    outcome = error instanceof AppError ? error.code : 'provider_unavailable';
    throw error;
  } finally {
    if (process.env.MI_PROVIDER_LOG === '1') {
      console.info(JSON.stringify({ provider, operation, outcome, ms: Math.round(performance.now() - start) }));
    }
  }
}
