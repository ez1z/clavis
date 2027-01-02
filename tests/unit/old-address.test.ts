import { describe, expect, it } from 'vitest';
import { oldAddressRedirect } from '../../src/lib/old-address.ts';

const PROD_ENV = {
  SITE_URL: 'https://clavisuni.com',
  OLD_HOSTS: 'clavis.clavis-548.workers.dev',
};

describe('oldAddressRedirect', () => {
  it('redirects GET on an old host with 301, Cache-Control, and unchanged path+query', () => {
    const req = new Request(
      'https://clavis.clavis-548.workers.dev/en/universities?country=DE&page=2',
    );
    const res = oldAddressRedirect(req, PROD_ENV);

    expect(res).not.toBeNull();
    expect(res?.status).toBe(301);
    expect(res?.body).toBeNull();
    expect(res?.headers.get('Location')).toBe(
      'https://clavisuni.com/en/universities?country=DE&page=2',
    );
    expect(res?.headers.get('Cache-Control')).toBe('public, max-age=3600');
  });

  it('redirects HEAD requests', () => {
    const req = new Request('https://clavis.clavis-548.workers.dev/en', { method: 'HEAD' });
    const res = oldAddressRedirect(req, PROD_ENV);

    expect(res?.status).toBe(301);
    expect(res?.headers.get('Location')).toBe('https://clavisuni.com/en');
  });

  it('ignores non-GET/HEAD requests such as POST', () => {
    const req = new Request('https://clavis.clavis-548.workers.dev/en', { method: 'POST' });
    expect(oldAddressRedirect(req, PROD_ENV)).toBeNull();
  });

  it('does not redirect /api or /api/*, but does redirect /apiary', () => {
    expect(
      oldAddressRedirect(
        new Request('https://clavis.clavis-548.workers.dev/api/telegram/webhook'),
        PROD_ENV,
      ),
    ).toBeNull();
    expect(
      oldAddressRedirect(new Request('https://clavis.clavis-548.workers.dev/api'), PROD_ENV),
    ).toBeNull();

    const apiary = oldAddressRedirect(
      new Request('https://clavis.clavis-548.workers.dev/apiary'),
      PROD_ENV,
    );
    expect(apiary?.status).toBe(301);
    expect(apiary?.headers.get('Location')).toBe('https://clavisuni.com/apiary');
  });

  it('does not redirect preview, new, or localhost hostnames', () => {
    expect(
      oldAddressRedirect(new Request('https://abc123-clavis.clavis-548.workers.dev/en'), PROD_ENV),
    ).toBeNull();
    expect(oldAddressRedirect(new Request('https://clavisuni.com/en'), PROD_ENV)).toBeNull();
    expect(oldAddressRedirect(new Request('http://localhost:4321/en'), PROD_ENV)).toBeNull();
  });

  it('returns null when OLD_HOSTS is empty or missing', () => {
    const req = new Request('https://clavis.clavis-548.workers.dev/en');
    expect(
      oldAddressRedirect(req, { SITE_URL: 'https://clavisuni.com', OLD_HOSTS: '' }),
    ).toBeNull();
    expect(oldAddressRedirect(req, { SITE_URL: 'https://clavisuni.com' })).toBeNull();
  });

  it('matches any host in a comma-separated OLD_HOSTS list with spaces and mixed case', () => {
    const env = {
      SITE_URL: 'https://clavisuni.com',
      OLD_HOSTS: ' , CLAVIS.clavis-548.workers.dev , old.clavisuni.com , ',
    };

    const first = oldAddressRedirect(new Request('https://clavis.clavis-548.workers.dev/ru'), env);
    expect(first?.headers.get('Location')).toBe('https://clavisuni.com/ru');

    const second = oldAddressRedirect(new Request('https://old.clavisuni.com/tk'), env);
    expect(second?.headers.get('Location')).toBe('https://clavisuni.com/tk');
  });

  it('returns null when SITE_URL is missing, invalid, http, or the same host', () => {
    const req = new Request('https://clavis.clavis-548.workers.dev/en');

    expect(oldAddressRedirect(req, { OLD_HOSTS: 'clavis.clavis-548.workers.dev' })).toBeNull();
    expect(
      oldAddressRedirect(req, {
        SITE_URL: 'not a url',
        OLD_HOSTS: 'clavis.clavis-548.workers.dev',
      }),
    ).toBeNull();
    expect(
      oldAddressRedirect(req, {
        SITE_URL: 'http://clavisuni.com',
        OLD_HOSTS: 'clavis.clavis-548.workers.dev',
      }),
    ).toBeNull();
    expect(
      oldAddressRedirect(req, {
        SITE_URL: 'https://clavis.clavis-548.workers.dev',
        OLD_HOSTS: 'clavis.clavis-548.workers.dev',
      }),
    ).toBeNull();
  });

  it('keeps protocol-relative paths like //evil.com/x on the SITE_URL host', () => {
    const req = new Request('https://clavis.clavis-548.workers.dev//evil.com/x');
    const res = oldAddressRedirect(req, PROD_ENV);

    expect(res?.status).toBe(301);
    const location = res?.headers.get('Location');
    expect(location).toBe('https://clavisuni.com//evil.com/x');
    expect(new URL(location ?? '').hostname).toBe('clavisuni.com');
  });
});
