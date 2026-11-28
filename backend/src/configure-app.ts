import { RequestMethod } from '@nestjs/common';
import type { INestApplication } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';

export function configureApplication(app: INestApplication): void {
  app.use((request: Request, response: Response, next: NextFunction) => {
    const path = request.path.toLowerCase();
    if (
      path.startsWith('/auth') ||
      path.startsWith('/admin') ||
      path.startsWith('/addresses') ||
      path.startsWith('/orders') ||
      path.startsWith('/cart') ||
      path.startsWith('/payments')
    ) {
      response.setHeader('Cache-Control', 'no-store');
    }
    next();
  });
  const origins = process.env.APP_ORIGIN
    ? [process.env.APP_ORIGIN]
    : process.env.NODE_ENV === 'production'
      ? []
      : ['http://localhost:5173', 'http://127.0.0.1:5173'];
  app.useSecurityHeaders();
  app.enableCsrfProtection({
    trustedOrigins: origins,
    exclude: [
      { path: 'payments/iyzico/callback/:id', method: RequestMethod.POST },
    ],
  });
}
