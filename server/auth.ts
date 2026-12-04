import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';
import type { Configuration } from './config.ts';
import { AppError } from './errors.ts';

const cookieName = 'mi_studio';
const hours = 12;
const digest = (value: string) => createHash('sha256').update(value).digest();
const same = (a: string, b: string) => timingSafeEqual(digest(a), digest(b));

export function authentication(config: Configuration) {
  if (config.password.length < 12 || config.sessionKey.length < 32) {
    throw new Error('Set MI_STUDIO_PASSWORD (at least 12 characters) and MI_SESSION_KEY (at least 32 characters).');
  }
  const key = createHmac('sha256', config.sessionKey).update(config.password).digest();
  const sign = (part: string) => createHmac('sha256', key).update(part).digest('base64url');
  const cookie = { httpOnly: true, sameSite: 'strict' as const, secure: config.secureCookies, path: '/' };
  const attempts = new Map<string, { count: number; since: number }>();

  return {
    authenticate(req: Request, _res: Response, next: NextFunction) {
      const value = req.headers.cookie?.split(';').map(pair => pair.trim()).find(pair => pair.startsWith(cookieName + '='))?.slice(cookieName.length + 1);
      const [expiry, nonce, signature, extra] = (value || '').split('.');
      if (!expiry || !nonce || !signature || extra || !Number.isFinite(Number(expiry)) || Number(expiry) <= Date.now()
        || !same(sign(expiry + '.' + nonce), signature)) {
        return next(new AppError(401, 'sign_in', 'Sign in to your editorial workspace.'));
      }
      next();
    },
    login(req: Request, res: Response, password: string) {
      const ip = req.ip || 'local';
      const now = Date.now();
      const windowMs = 5 * 60_000;
      for (const [other, attempt] of attempts) if (now - attempt.since >= windowMs) attempts.delete(other);
      const attempt = attempts.get(ip) || { count: 0, since: now };
      if (attempt.count >= 7 || attempts.size >= 1000) throw new AppError(429, 'login_rate', 'Try signing in again in five minutes.');
      if (!same(config.password, password)) {
        attempts.set(ip, { ...attempt, count: attempt.count + 1 });
        throw new AppError(401, 'login_invalid', 'That password did not match.');
      }
      attempts.delete(ip);
      const value = (now + hours * 3_600_000) + '.' + randomBytes(24).toString('base64url');
      res.cookie(cookieName, value + '.' + sign(value), { ...cookie, maxAge: hours * 3_600_000 }).status(204).end();
    },
    logout(res: Response) { res.clearCookie(cookieName, cookie).status(204).end(); },
  };
}
