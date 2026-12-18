import { getCookie } from 'hono/cookie';
import type { Context } from 'hono';
import type { AuthConfig } from '../config.js';
import { hashToken } from '../storage/crypto.js';
import type { Store, User } from '../storage/store.js';

export async function schoolUser(c: Context, config: AuthConfig, store: Store): Promise<User | null> {
  const token = getCookie(c, config.AUTH_COOKIE_NAME);
  const session = token ? await store.getSession(hashToken(token)) : null;
  const user = session ? await store.getUserById(session.userId) : null;
  const email = user?.email?.toLowerCase();
  const domain = email?.slice(email.lastIndexOf('@') + 1);
  return user && !user.disabled && user.emailVerified && domain && config.allowedEmailDomains.includes(domain) ? user : null;
}
