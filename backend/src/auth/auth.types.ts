import type { Request } from 'express';

export type AccountUser = {
  id: number;
  name: string;
  email: string;
  role: 'CUSTOMER' | 'ADMIN';
};

export type AuthenticatedRequest = Request & { user?: AccountUser };
