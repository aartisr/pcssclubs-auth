import type { Context } from 'hono';

export type ClientAddressResolver = (context: Context) => string;
