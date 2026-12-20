/**
 * @file public-fetch.test.ts
 * @description Unit test: xem trước link chỉ được gọi ra internet công khai, kể cả khi tên miền hay
 * chuyển hướng trỏ về mạng nội bộ; trang quá lớn bị cắt, trang cố tình gây chậm vẫn đọc nhanh.
 */

import dns from 'dns';
import http from 'http';
import type { AddressInfo } from 'net';
import { extractOgMeta } from '../../../src/controllers/linkPreview.controller';
import { fetchPage, isPublicAddress, UnsafeUrlError } from '../../../src/utils/publicFetch';

describe('isPublicAddress', () => {
  it.each(['127.0.0.1', '10.1.2.3', '172.16.0.1', '192.168.1.1', '169.254.169.254', '0.0.0.0', '100.64.0.1'])(
    'refuses %s',
    (ip) => expect(isPublicAddress(ip)).toBe(false)
  );
  it.each(['::1', '::', 'fe80::1', 'fd00::1', '::ffff:127.0.0.1', '64:ff9b::7f00:1', '2002:7f00:1::', 'nonsense'])(
    'refuses %s',
    (ip) => expect(isPublicAddress(ip)).toBe(false)
  );
  it.each(['1.1.1.1', '172.15.0.1', '172.32.0.1', '2606:4700::1111'])('allows %s', (ip) =>
    expect(isPublicAddress(ip)).toBe(true)
  );
});

describe('fetchPage', () => {
  let server: http.Server;
  let base = '';
  let hits: string[] = [];
  beforeAll((done) => {
    server = http.createServer((req, res) => {
      hits.push(req.url!);
      const page = { 'Content-Type': 'text/html' };
      if (req.url === '/inside') res.writeHead(302, { Location: base.replace('127.0.0.1', '127.0.0.2') }).end();
      else if (req.url === '/file') res.writeHead(302, { Location: 'file:///etc/passwd' }).end();
      else if (req.url === '/loop') res.writeHead(302, { Location: '/loop' }).end();
      else if (req.url === '/moved') res.writeHead(301, { Location: '/ok' }).end();
      else if (req.url === '/big') res.writeHead(200, page).end('x'.repeat(5 * 1024 * 1024));
      else if (req.url === '/json') res.writeHead(200, { 'Content-Type': 'application/json' }).end('{}');
      else res.writeHead(200, page).end('<title>Hi</title>');
    });
    server.listen(0, '127.0.0.1', () => {
      base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
      done();
    });
  });
  afterAll((done) => {
    server.closeAllConnections();
    server.close(done);
  });
  beforeEach(() => (hits = []));
  const local = (ip: string) => ip === '127.0.0.1';

  it('refuses a private address, and a public name that points at one', async () => {
    await expect(fetchPage(`${base}/ok`)).rejects.toBeInstanceOf(UnsafeUrlError);
    const lookup = jest.spyOn(dns, 'lookup').mockImplementation(((
      _h: string,
      _o: unknown,
      cb: (...a: unknown[]) => void
    ) =>
      cb(null, [
        { address: '1.1.1.1', family: 4 },
        { address: '127.0.0.1', family: 4 },
      ])) as never);
    await expect(fetchPage(`${base.replace('127.0.0.1', 'evil.example.com')}/ok`)).rejects.toBeInstanceOf(
      UnsafeUrlError
    );
    lookup.mockRestore();
    expect(hits).toEqual([]);
  });

  it('checks every redirect', async () => {
    await expect(fetchPage(`${base}/inside`, local)).rejects.toBeInstanceOf(UnsafeUrlError);
    await expect(fetchPage(`${base}/file`, local)).rejects.toBeInstanceOf(UnsafeUrlError);
    await expect(fetchPage(`${base}/loop`, local)).rejects.toThrow('Too many redirects');
    expect(await fetchPage(`${base}/moved`, local)).toContain('Hi');
  });

  it('reads about 1 MB at most, and only web pages', async () => {
    expect((await fetchPage(`${base}/big`, local))!.length).toBeLessThan(1.2 * 1024 * 1024);
    expect(await fetchPage(`${base}/json`, local)).toBeNull();
  });
});

describe('extractOgMeta', () => {
  it('reads the tags in either order, with quotes inside, and falls back to the title', () => {
    const html = `<title>Plain</title><meta property="og:title" content="It's here">
      <meta content='A "fine" day' property='og:description'><meta property="og:image" content="https://x.test/a.png">`;
    expect(extractOgMeta(html)).toEqual({
      title: "It's here",
      description: 'A "fine" day',
      image: 'https://x.test/a.png',
    });
    expect(extractOgMeta('<title>Plain</title>')).toEqual({ title: 'Plain' });
    expect(extractOgMeta('<title>B&#225;o &amp; tr&#xEA;n &#9999999;</title>')).toEqual({
      title: 'Báo & trên &#9999999;',
    });
  });

  it('is quick on a page built to be slow', () => {
    const start = Date.now();
    extractOgMeta('<meta '.repeat(170_000));
    extractOgMeta('<meta property="og:title" '.repeat(40_000));
    extractOgMeta('<title'.repeat(170_000));
    expect(Date.now() - start).toBeLessThan(1500);
  });
});
