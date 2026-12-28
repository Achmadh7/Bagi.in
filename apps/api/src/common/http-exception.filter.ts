import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { BillCalculationError } from '../modules/calculator/calculator.types.js';
import { logJson } from './logger.js';

@Catch()
export class GlobalExceptionFilter implements ExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const res = ctx.getResponse<Response>();
    const req = ctx.getRequest<Request>();
    const requestId = (req.headers['x-request-id'] as string | undefined) ?? 'unknown';

    let status = HttpStatus.INTERNAL_SERVER_ERROR;
    let code = 'INTERNAL_ERROR';
    let message = 'Terjadi kesalahan internal pada server.';
    let details: Record<string, unknown> | undefined;

    if (exception instanceof HttpException) {
      status = exception.getStatus();
      const body = exception.getResponse();
      if (typeof body === 'string') {
        message = body;
      } else if (typeof body === 'object' && body !== null) {
        const record = body as Record<string, unknown>;
        code = typeof record.code === 'string' ? record.code : HttpStatus[status] ?? 'HTTP_ERROR';
        const rawMsg = record.message;
        message = Array.isArray(rawMsg)
          ? rawMsg.join('; ')
          : typeof rawMsg === 'string'
            ? rawMsg
            : message;
        if (record.details && typeof record.details === 'object') {
          details = record.details as Record<string, unknown>;
        }
      }
    } else if (exception instanceof BillCalculationError) {
      status =
        exception.code === 'ITEM_OVER_CLAIMED'
          ? HttpStatus.CONFLICT
          : HttpStatus.UNPROCESSABLE_ENTITY;
      code = exception.code;
      message = exception.message;
      details = exception.details;
    } else {
      const cause =
        exception instanceof Error && 'cause' in exception
          ? (exception as { cause?: unknown }).cause
          : undefined;
      const causeRecord =
        cause && typeof cause === 'object' ? (cause as Record<string, unknown>) : undefined;
      logJson('error', 'unhandled_exception', {
        requestId,
        method: req.method,
        path: req.path,
        errorName: exception instanceof Error ? exception.name : typeof exception,
        errorMessage: exception instanceof Error ? exception.message : String(exception),
        ...(causeRecord
          ? {
              causeCode: typeof causeRecord.code === 'string' ? causeRecord.code : undefined,
              causeMessage:
                typeof causeRecord.message === 'string' ? causeRecord.message : undefined,
            }
          : {}),
      });
    }

    res.status(status).json({
      error: {
        code,
        message,
        ...(details ? { details } : {}),
        requestId,
      },
    });
  }
}
