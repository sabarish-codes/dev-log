import type { RequestHandler } from 'express';
import {
  httpRequestDurationSeconds,
  httpRequestsTotal,
} from '../config/metrics.js';

function getRoutePattern(req: Parameters<RequestHandler>[0]): string {
  if (!req.route) {
    return 'UNMATCHED';
  }
  const routePath =
    typeof req.route.path === 'string'
      ? req.route.path === '/'
        ? ''
        : req.route.path
      : '';
  return `${req.baseUrl}${routePath}` || '/';
}

export const metricsMiddleware: RequestHandler = (req, res, next) => {
  const end = httpRequestDurationSeconds.startTimer();

  res.on('finish', () => {
    const labels = {
      method: req.method,
      route: getRoutePattern(req),
      status: String(res.statusCode),
    };
    httpRequestsTotal.inc(labels);
    end(labels);
  });

  next();
};
