import { Request, Response, NextFunction } from "express";
import { ApiErrorResponse } from "../../../../shared/api-types.js";

export class AppError extends Error {
  constructor(
    public statusCode: number,
    public code: string,
    message: string
  ) {
    super(message);
    this.name = "AppError";
  }
}

export function errorHandler(
  err: any,
  req: Request,
  res: Response,
  next: NextFunction
): void {
  // Never leak internal stack traces or database errors in responses
  const trusted = err instanceof AppError;
  const statusCode = trusted ? err.statusCode : (err?.name === "ValidationError" ? 400 : 500);
  const errorCode = trusted ? err.code : (statusCode === 500 ? "INTERNAL_SERVER_ERROR" : "BAD_REQUEST");
  const message = !trusted && statusCode === 500
    ? "An unexpected server error occurred."
    : (err?.message || "An error occurred.");

  const response: ApiErrorResponse = {
    success: false,
    error: {
      code: errorCode,
      message: message,
    },
  };

  res.status(statusCode).json(response);
}
