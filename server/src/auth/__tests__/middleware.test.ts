import { ErrorCode, HttpStatus } from '@llm-router/shared';
import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createOriginMiddleware, isLoopbackOrigin } from '../middleware.ts';

/** Builds an app with one guarded route that answers 200. */
function guarded(...guards: express.RequestHandler[]): express.Express {
  const app = express();
  app.get('/', ...guards, (_req, res) => {
    res.json({ ok: true });
  });
  return app;
}

describe('isLoopbackOrigin', () => {
  it('accepts localhost, 127.0.0.1 and ::1 on any port', () => {
    expect(isLoopbackOrigin('http://localhost:3000')).toBe(true);
    expect(isLoopbackOrigin('http://127.0.0.1')).toBe(true);
    expect(isLoopbackOrigin('http://[::1]:8080')).toBe(true);
  });

  it('rejects any other host, and a value that is not a URL', () => {
    expect(isLoopbackOrigin('https://evil.example')).toBe(false);
    expect(isLoopbackOrigin('http://localhost.evil.example')).toBe(false);
    expect(isLoopbackOrigin('not a url')).toBe(false);
  });
});

describe('createOriginMiddleware', () => {
  const app = guarded(createOriginMiddleware(() => ['https://allowed.example']));

  it('passes a request with no Origin', async () => {
    const res = await request(app).get('/');
    expect(res.status).toBe(HttpStatus.Ok);
  });

  it('passes a loopback Origin', async () => {
    const res = await request(app).get('/').set('Origin', 'http://localhost:5173');
    expect(res.status).toBe(HttpStatus.Ok);
  });

  it('passes an Origin the operator allowed', async () => {
    const res = await request(app).get('/').set('Origin', 'https://allowed.example');
    expect(res.status).toBe(HttpStatus.Ok);
  });

  it('refuses any other Origin with a 403', async () => {
    const res = await request(app).get('/').set('Origin', 'https://evil.example');
    expect(res.status).toBe(HttpStatus.Forbidden);
    expect(res.body.code).toBe(ErrorCode.Forbidden);
  });

  it('writes the refusal with the responder it was given', async () => {
    const custom = guarded(
      createOriginMiddleware(
        () => [],
        (res, error) => {
          res.status(error.status).json({ custom: error.code });
        },
      ),
    );
    const res = await request(custom).get('/').set('Origin', 'https://evil.example');
    expect(res.body).toEqual({ custom: ErrorCode.Forbidden });
  });
});
