import { Buffer } from 'node:buffer';
import YAML from 'js-yaml';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createDefaultTailscaleConfig } from '../src/config';
import worker from '../src/index';
import type { ProviderConfig, TailscaleConfig } from '../src/types';

type WorkerEnv = Parameters<typeof worker.fetch>[1];

interface ConfigFixture {
	providers?: ProviderConfig[];
	extraNodes?: string;
	clashTemplate?: string;
	singBoxTemplate?: string;
	singBoxSelectorTags?: string[];
	tailscaleConfig?: TailscaleConfig;
}

function createEnv(fixture: ConfigFixture = {}): WorkerEnv {
	return {
		ASSETS: {
			fetch: async () => new Response('<!doctype html><html><body><div id="root"></div></body></html>', { headers: { 'Content-Type': 'text/html' } }),
		} as unknown as Fetcher,
		DB: {
			prepare: () => ({
				first: async () => ({
					providers: JSON.stringify(
						fixture.providers || [
							{ id: 'yecao', name: '野草', url: 'https://provider.example.test/yecao', enabled: true, addFlag: true },
							{ id: 'liangxin', name: '良心云', url: 'https://provider.example.test/liangxin', enabled: true },
							{ id: 'xflash', name: 'XFlash', url: 'https://provider.example.test/xflash', enabled: true },
						],
					),
					extra_nodes: fixture.extraNodes || 'proxies: []\n',
					tailscale_auth_key: 'database-tailscale-key',
					tailscale_admiral_auth_key: 'database-admiral-key',
					tailscale_config: fixture.tailscaleConfig ? JSON.stringify(fixture.tailscaleConfig) : '',
					clash_template: fixture.clashTemplate || 'proxies: []\n',
					sing_box_template:
						fixture.singBoxTemplate || JSON.stringify({ endpoints: [], inbounds: [], route: { rules: [] }, outbounds: [] }),
					sing_box_selector_tags: JSON.stringify(fixture.singBoxSelectorTags ?? ['Speedtest', 'AI', 'Telegram']),
					updated_at: '2026-09-04T00:00:00.000Z',
				}),
				bind: () => ({ run: async () => ({ success: true }) }),
			}),
		} as unknown as D1Database,
		ADMIN_PASSWORD: 'test-admin-password',
	};
}

describe('parseConfig via clash endpoint', () => {
	afterEach(() => {
		vi.unstubAllGlobals();
		vi.restoreAllMocks();
	});

	it('adds named separators for each non-empty provider group', async () => {
		const env = createEnv({
			extraNodes: YAML.dump({ proxies: [{ name: '美国自建', type: 'trojan', server: 'self.example.com', port: 443, password: 'self' }] }),
		});

		vi.stubGlobal(
			'fetch',
			vi.fn(async (input: RequestInfo | URL) => {
				const url = String(input);
				if (url.includes('/yecao')) {
					return new Response(
						YAML.dump({
							proxies: [{ name: '香港一号', type: 'trojan', server: 'hk.example.com', port: 443, password: 'hk' }],
						}),
						{
							headers: {
								'subscription-userinfo': 'upload=1704310932; download=72047148323; total=96636764160; expire=1804089600',
							},
						},
					);
				}
				if (url.includes('/liangxin')) {
					return new Response(YAML.dump({ proxies: [] }));
				}
				if (url.includes('/xflash')) {
					return new Response(
						YAML.dump({
							proxies: [
								{ name: '新加坡一号', type: 'trojan', server: 'sg.example.com', port: 443, password: 'sg' },
								{ name: '日本一号', type: 'trojan', server: 'jp.example.com', port: 443, password: 'jp' },
							],
						}),
						{
							headers: {
								'subscription-userinfo': 'upload=0; download=1073741824; total=2147483648; expire=1893456000',
							},
						},
					);
				}
				throw new Error(`unexpected fetch: ${url}`);
			}),
		);

		const response = await worker.fetch(
			new Request('https://example.com/clash/dd32ef87-6f75-4d00-985b-21ec1fb2a737'),
			env,
		);
		const config = YAML.load(await response.text()) as { proxies: Array<{ name: string; type: string; server: string; port: number }> };

		expect(config.proxies.map((proxy) => proxy.name)).toEqual([
			'🇺🇸 美国自建',
			'---自建节点---',
			'🇭🇰 香港一号',
			'---野草 剩余 21.31 GB 到期 2027-03-04---',
			'新加坡一号',
			'日本一号',
			'---XFlash 剩余 1.00 GB 到期 2030-01-01---',
		]);
		expect(config.proxies[2]).toEqual({
			name: '🇭🇰 香港一号',
			type: 'trojan',
			server: 'hk.example.com',
			port: 443,
			password: 'hk',
		});
		expect(config.proxies[3]).toEqual({
			name: '---野草 剩余 21.31 GB 到期 2027-03-04---',
			type: 'trojan',
			server: '127.0.0.1',
			port: 55555,
			password: '',
		});
		expect(config.proxies[6]).toEqual({
			name: '---XFlash 剩余 1.00 GB 到期 2030-01-01---',
			type: 'trojan',
			server: '127.0.0.1',
			port: 55555,
			password: '',
		});
	});

	it('skips a provider when its yaml payload cannot be parsed', async () => {
		vi.stubGlobal(
			'fetch',
			vi.fn(async (input: RequestInfo | URL) => {
				const url = String(input);
				if (url.includes('/yecao')) {
					return new Response('proxies: [');
				}
				if (url.includes('/liangxin')) {
					return new Response(
						YAML.dump({
							proxies: [{ name: '良心云一号', type: 'trojan', server: 'lx.example.com', port: 443, password: 'lx' }],
						}),
					);
				}
				if (url.includes('/xflash')) {
					return new Response(
						YAML.dump({
							proxies: [{ name: 'XFlash一号', type: 'trojan', server: 'xf.example.com', port: 443, password: 'xf' }],
						}),
					);
				}
				throw new Error(`unexpected fetch: ${url}`);
			}),
		);

		const response = await worker.fetch(
			new Request('https://example.com/clash/dd32ef87-6f75-4d00-985b-21ec1fb2a737'),
			createEnv(),
		);
		const config = YAML.load(await response.text()) as { proxies: Array<{ name: string }> };
		const names = config.proxies.map((proxy) => proxy.name);

		expect(names).toEqual(['---自建节点---', '良心云一号', '---良心云---', 'XFlash一号', '---XFlash---']);
		expect(names.some((name) => name.includes('野草'))).toBe(false);
	});

	it('does not fetch disabled providers', async () => {
		const fetchMock = vi.fn();
		vi.stubGlobal('fetch', fetchMock);
		const response = await worker.fetch(
			new Request('https://example.com/clash/dd32ef87-6f75-4d00-985b-21ec1fb2a737'),
			createEnv({
				providers: [{ id: 'disabled', name: '已停用', url: 'https://provider.example.test/disabled', enabled: false }],
			}),
		);

		expect(response.status).toBe(200);
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it('serves the configured Clash template from the static template route', async () => {
		const clashTemplate = 'mode: rule\nrules:\n  - MATCH,DIRECT\n';
		const response = await worker.fetch(
			new Request('https://example.com/2774d2d9-d46b-4819-be0e-3d654270efcd/clash.yaml'),
			createEnv({ clashTemplate }),
		);

		expect(response.status).toBe(200);
		expect(response.headers.get('Cache-Control')).toBe('no-store');
		expect(response.headers.get('Content-Type')).toBe('text/yaml;charset=utf-8');
		expect(await response.text()).toBe(clashTemplate);
	});
});

describe('daed subscription', () => {
	afterEach(() => vi.unstubAllGlobals());

	it('exports enabled providers and extra nodes with URI escaping and no separators', async () => {
		const fetchMock = vi.fn(async () => new Response(YAML.dump({ proxies: [
			{ name: '香港 WS', type: 'trojan', server: 'hk.example.com', port: 443, password: 'p@ss:/?#密码', sni: 'tls.example.com',
				network: 'ws', 'ws-opts': { path: '/ws?ed=2048', headers: { Host: 'ws.example.com' } }, 'skip-cert-verify': true },
		] })));
		vi.stubGlobal('fetch', fetchMock);
		const response = await worker.fetch(new Request('https://example.com/daed/3b0a19d8-9082-4ebd-8974-c947b2c3ed75'), createEnv({
			providers: [
				{ id: 'enabled', name: '启用', url: 'https://provider.example.test/enabled', enabled: true },
				{ id: 'disabled', name: '停用', url: 'https://provider.example.test/disabled', enabled: false },
			],
			extraNodes: YAML.dump({ proxies: [
				{ name: '日本 Reality', type: 'vless', server: '2001:db8::1', port: 443, uuid: '11111111-1111-4111-8111-111111111111',
					tls: true, servername: 'reality.example.com', flow: 'xtls-rprx-vision', 'client-fingerprint': 'chrome',
					'reality-opts': { 'public-key': 'example-key', 'short-id': 'abcd' } },
			] }),
		}));
		expect(response.status).toBe(200);
		expect(response.headers.get('Content-Type')).toBe('text/plain;charset=utf-8');
		expect(response.headers.get('Cache-Control')).toBe('no-store');
		expect(fetchMock).toHaveBeenCalledTimes(1);
		expect(fetchMock.mock.calls[0][0]).toBe('https://provider.example.test/enabled');
		const links = Buffer.from(await response.text(), 'base64').toString('utf8').split('\n');
		expect(links).toHaveLength(2);
		const reality = new URL(links[0]);
		expect(reality.hostname).toBe('[2001:db8::1]');
		expect(decodeURIComponent(reality.hash.slice(1))).toBe('🇯🇵 日本 Reality');
		expect(Object.fromEntries(reality.searchParams)).toMatchObject({ security: 'reality', sni: 'reality.example.com', pbk: 'example-key', sid: 'abcd', fp: 'chrome', flow: 'xtls-rprx-vision' });
		const trojan = new URL(links[1]);
		expect(decodeURIComponent(trojan.username)).toBe('p@ss:/?#密码');
		expect(Object.fromEntries(trojan.searchParams)).toMatchObject({ type: 'ws', host: 'ws.example.com', path: '/ws?ed=2048', sni: 'tls.example.com', allowInsecure: '1' });
	});

	it('encodes SS and VMess as UTF-8 and preserves gRPC and AnyTLS options', async () => {
		const response = await worker.fetch(new Request('https://example.com/daed/3b0a19d8-9082-4ebd-8974-c947b2c3ed75'), createEnv({
			providers: [], extraNodes: YAML.dump({ proxies: [
				{ name: '日本 SS', type: 'ss', server: 'ss.example.com', port: 8388, cipher: 'aes-128-gcm', password: '密码:@' },
				{ name: '香港 VMess', type: 'vmess', server: 'vm.example.com', port: 443, uuid: '11111111-1111-4111-8111-111111111111',
					tls: true, alterId: 0, network: 'grpc', 'grpc-opts': { 'grpc-service-name': '服务/name' }, servername: 'tls.example.com' },
				{ name: 'AnyTLS', type: 'anytls', server: 'any.example.com', port: 443, password: 'test', sni: 'tls.example.com', 'skip-cert-verify': true },
				{ name: 'Trojan gRPC', type: 'trojan', server: 'grpc.example.com', port: 443, password: 'test', network: 'grpc', 'grpc-opts': { 'grpc-service-name': 'service/name' } },
			] }),
		}));
		const links = Buffer.from(await response.text(), 'base64').toString('utf8').split('\n');
		expect(links).toHaveLength(4);
		expect(Buffer.from(links[0].slice(5).split('@')[0], 'base64').toString('utf8')).toBe('aes-128-gcm:密码:@');
		expect(JSON.parse(Buffer.from(links[1].slice(8), 'base64').toString('utf8'))).toMatchObject({
			ps: '🇭🇰 香港 VMess', net: 'grpc', path: '服务/name', tls: 'tls', aid: '0', port: '443', sni: 'tls.example.com',
		});
		expect(new URL(links[2]).searchParams.get('insecure')).toBe('1');
		expect(new URL(links[3]).searchParams.get('serviceName')).toBe('service/name');
	});

	it('skips unsupported or incomplete nodes and returns an empty subscription', async () => {
		const response = await worker.fetch(new Request('https://example.com/daed/3b0a19d8-9082-4ebd-8974-c947b2c3ed75'), createEnv({
			providers: [], extraNodes: YAML.dump({ proxies: [
				{ name: 'unsupported', type: 'wireguard', server: 'example.com', port: 443 },
				{ name: 'missing password', type: 'trojan', server: 'example.com', port: 443 },
				{ name: 'unsupported transport', type: 'trojan', server: 'example.com', port: 443, password: 'test', network: 'h2' },
				{ name: 'plugin', type: 'ss', server: 'example.com', port: 443, password: 'test', cipher: 'aes-128-gcm', plugin: 'obfs' },
				{ name: 'legacy', type: 'vmess', server: 'example.com', port: 443, uuid: 'id', alterId: 64 },
				{ name: 'insecure VLESS', type: 'vless', server: 'example.com', port: 443, uuid: 'id', 'skip-cert-verify': true },
				{ name: 'custom header', type: 'trojan', server: 'example.com', port: 443, password: 'test', network: 'ws', 'ws-opts': { headers: { Authorization: 'test' } } },
			] }),
		}));
		expect(response.status).toBe(200);
		expect(await response.text()).toBe('');
	});
});

describe('admin configuration', () => {
	afterEach(() => {
		vi.restoreAllMocks();
	});

	it('serves the admin page without exposing the password', async () => {
		const response = await worker.fetch(new Request('https://example.com/admin'), createEnv());
		const html = await response.text();

		expect(response.status).toBe(200);
		expect(response.headers.get('Content-Security-Policy')).toContain("frame-ancestors 'none'");
		expect(html).toContain('<div id="root"></div>');
		expect(html).not.toContain('test-admin-password');
	});

	it('requires a valid password and signed session cookie for config access', async () => {
		const env = createEnv();
		const headers = { Origin: 'https://example.com', 'Content-Type': 'application/json' };
		const denied = await worker.fetch(
			new Request('https://example.com/admin/api/login', { method: 'POST', headers, body: JSON.stringify({ password: 'wrong' }) }),
			env,
		);
		expect(denied.status).toBe(401);

		const login = await worker.fetch(
			new Request('https://example.com/admin/api/login', {
				method: 'POST',
				headers,
				body: JSON.stringify({ password: 'test-admin-password' }),
			}),
			env,
		);
		const cookie = login.headers.get('Set-Cookie');
		expect(login.status).toBe(200);
		expect(cookie).toContain('HttpOnly');
		expect(cookie).toContain('SameSite=Strict');

		const config = await worker.fetch(
			new Request('https://example.com/admin/api/config', { headers: { Cookie: cookie! } }),
			env,
		);
		expect(config.status).toBe(200);
		expect((await config.json()) as { providers: unknown[] }).toMatchObject({ providers: expect.any(Array) });
	});

	it('validates and saves the complete configuration', async () => {
		const env = createEnv();
		const originHeaders = { Origin: 'https://example.com', 'Content-Type': 'application/json' };
		const login = await worker.fetch(
			new Request('https://example.com/admin/api/login', {
				method: 'POST',
				headers: originHeaders,
				body: JSON.stringify({ password: 'test-admin-password' }),
			}),
			env,
		);
		const response = await worker.fetch(
			new Request('https://example.com/admin/api/config', {
				method: 'PUT',
				headers: { ...originHeaders, Cookie: login.headers.get('Set-Cookie')! },
				body: JSON.stringify({
					providers: [{ id: 'provider-1', name: '订阅一', url: 'https://provider.example.test/sub', enabled: true }],
					extraNodes: 'proxies: []\n',
					tailscaleAuthKey: 'saved-tailscale-key',
					tailscaleAdmiralAuthKey: 'saved-admiral-key',
					tailscaleConfig: createDefaultTailscaleConfig(),
					clashTemplate: 'mode: rule\nproxies: []\n',
					singBoxSelectorTags: [' Proxy ', ' Media ', 'Media', ''],
					singBoxTemplate: JSON.stringify({ endpoints: [], inbounds: [], outbounds: [], route: { rules: [] } }),
				}),
			}),
			env,
		);
		const saved = (await response.json()) as {
			providers: unknown[];
			singBoxSelectorTags: string[];
			tailscaleAuthKey: string;
			tailscaleAdmiralAuthKey: string;
			tailscaleConfig: TailscaleConfig;
			updatedAt: string;
		};

		expect(response.status).toBe(200);
		expect(saved.providers).toHaveLength(1);
		expect(saved.singBoxSelectorTags).toEqual(['Media']);
		expect(saved.tailscaleAuthKey).toBe('saved-tailscale-key');
		expect(saved.tailscaleAdmiralAuthKey).toBe('saved-admiral-key');
		expect(saved.tailscaleConfig.devices.map((device) => device.slug)).toEqual(['mac', 'mini', 'iphone', 'ipad', 'wrt']);
		expect(saved.updatedAt).toMatch(/^2026-/);
	});

	it('rejects invalid tailscale device config in PUT /admin/api/config', async () => {
		const env = createEnv();
		const originHeaders = { Origin: 'https://example.com', 'Content-Type': 'application/json' };
		const login = await worker.fetch(
			new Request('https://example.com/admin/api/login', {
				method: 'POST',
				headers: originHeaders,
				body: JSON.stringify({ password: 'test-admin-password' }),
			}),
			env,
		);
		const badTailscale = createDefaultTailscaleConfig();
		badTailscale.devices[1].localProxy = {
			enabled: true,
			tag: 'ioa-http',
			port: 12639,
			fakeIpRange: '',
			processPathRegex: ['(?i).*iOA.*'],
			domains: ['oa.hgj.com'],
			cidrs: [],
		};
		const response = await worker.fetch(
			new Request('https://example.com/admin/api/config', {
				method: 'PUT',
				headers: { ...originHeaders, Cookie: login.headers.get('Set-Cookie')! },
				body: JSON.stringify({
					providers: [],
					extraNodes: 'proxies: []\n',
					tailscaleAuthKey: 'key',
					tailscaleAdmiralAuthKey: 'admiral-key',
					tailscaleConfig: badTailscale,
					clashTemplate: 'proxies: []\n',
					singBoxSelectorTags: ['AI'],
					singBoxTemplate: JSON.stringify({ endpoints: [], inbounds: [], outbounds: [], route: { rules: [] } }),
				}),
			}),
			env,
		);
		expect(response.status).toBe(400);
		expect(((await response.json()) as { error: string }).error).toContain('FakeIP');
	});

	it('rejects malformed session cookies as unauthorized', async () => {
		const response = await worker.fetch(
			new Request('https://example.com/admin/api/config', { headers: { Cookie: 'ladder_admin_session=9999999999.not-base64!' } }),
			createEnv(),
		);
		expect(response.status).toBe(401);
	});
});

describe('sing-box conversion', () => {
	it.each([
		{ tags: undefined, expected: ['Proxy', 'Speedtest', 'AI', 'Telegram'] },
		{ tags: [], expected: ['Proxy'] },
		{ tags: ['Media', 'Gaming', 'Proxy', 'Media'], expected: ['Proxy', 'Media', 'Gaming'] },
	])('generates configured selectors with a fixed Proxy: $expected', async ({ tags, expected }) => {
		const response = await worker.fetch(
			new Request('https://example.com/sing-box/5f1ba618-dfbc-46cb-a4a5-697fa7f849ad'),
			createEnv({ providers: [], singBoxSelectorTags: tags }),
		);
		const result = await response.json() as { outbounds: { type: string; tag: string; outbounds?: string[] }[] };
		expect(response.status).toBe(200);
		const selectors = result.outbounds.filter((outbound) => outbound.type === 'selector');
		expect(selectors.map((outbound) => outbound.tag)).toEqual(expected);
		for (const selector of selectors) expect(selector.outbounds).toEqual(['direct', '---自建节点---']);
	});

	afterEach(() => {
		vi.unstubAllGlobals();
		vi.restoreAllMocks();
	});

	it('converts vless nodes to sing-box outbounds', async () => {
		const env = createEnv({
			extraNodes: YAML.dump({
				proxies: [
					{
						name: '美国 VLESS',
						type: 'vless',
						server: 'vless.example.com',
						port: 443,
						uuid: 'bf000d23-0752-40b4-affe-68f7707a9661',
						tls: true,
						servername: 'cdn.example.com',
						network: 'ws',
						'ws-opts': {
							path: '/ws',
							headers: {
								Host: 'cdn.example.com',
							},
						},
						'client-fingerprint': 'chrome',
					},
				],
			}),
			singBoxTemplate: JSON.stringify({ endpoints: [], route: { rules: [] }, outbounds: [] }),
		});

		vi.stubGlobal(
			'fetch',
			vi.fn(async () => new Response(YAML.dump({ proxies: [] }))),
		);

		const response = await worker.fetch(
			new Request('https://example.com/sing-box/5f1ba618-dfbc-46cb-a4a5-697fa7f849ad'),
			env,
		);
		const config = (await response.json()) as { outbounds: any[] };
		const outbound = config.outbounds.find((item) => item.tag === '🇺🇸 美国 VLESS');

		expect(outbound).toEqual({
			type: 'vless',
			tag: '🇺🇸 美国 VLESS',
			server: 'vless.example.com',
			server_port: 443,
			uuid: 'bf000d23-0752-40b4-affe-68f7707a9661',
			tls: {
				enabled: true,
				server_name: 'cdn.example.com',
				utls: {
					enabled: true,
					fingerprint: 'chrome',
				},
			},
			transport: {
				type: 'ws',
				path: '/ws',
				headers: {
					Host: 'cdn.example.com',
				},
			},
		});
	});

	it('converts vless tcp reality nodes to sing-box outbounds', async () => {
		const env = createEnv({
			extraNodes: YAML.dump({
				proxies: [
					{
						name: '美国 Mock VLESS',
						type: 'vless',
						server: '203.0.113.10',
						port: 443,
						uuid: '11111111-2222-4333-8444-555555555555',
						network: 'tcp',
						tls: true,
						udp: true,
						flow: 'xtls-rprx-vision',
						servername: 'stream.example.com',
						'client-fingerprint': 'chrome',
						'reality-opts': {
							'public-key': 'mockRealityPublicKeyForSingBoxTest1234567890',
							'short-id': '0123456789abcdef',
						},
					},
				],
			}),
			singBoxTemplate: JSON.stringify({ endpoints: [], route: { rules: [] }, outbounds: [] }),
		});

		vi.stubGlobal(
			'fetch',
			vi.fn(async () => new Response(YAML.dump({ proxies: [] }))),
		);

		const response = await worker.fetch(
			new Request('https://example.com/sing-box/5f1ba618-dfbc-46cb-a4a5-697fa7f849ad'),
			env,
		);
		const config = (await response.json()) as { outbounds: any[] };
		const outbound = config.outbounds.find((item) => item.tag === '🇺🇸 美国 Mock VLESS');

		expect(outbound).toEqual({
			type: 'vless',
			tag: '🇺🇸 美国 Mock VLESS',
			server: '203.0.113.10',
			server_port: 443,
			uuid: '11111111-2222-4333-8444-555555555555',
			flow: 'xtls-rprx-vision',
			tls: {
				enabled: true,
				server_name: 'stream.example.com',
				utls: {
					enabled: true,
					fingerprint: 'chrome',
				},
				reality: {
					enabled: true,
					public_key: 'mockRealityPublicKeyForSingBoxTest1234567890',
					short_id: '0123456789abcdef',
				},
			},
		});
	});

	it('converts anytls nodes to sing-box outbounds', async () => {
		const env = createEnv({
			extraNodes: YAML.dump({
				proxies: [
					{
						name: '澳大利亚',
						type: 'anytls',
						server: '03.giant.au.example.com',
						port: 443,
						password: 'example',
						'client-fingerprint': 'firefox',
						sni: 'dss0.bdstatic.com',
						'skip-cert-verify': true,
					},
				],
			}),
			singBoxTemplate: JSON.stringify({ endpoints: [], route: { rules: [] }, outbounds: [] }),
		});

		vi.stubGlobal('fetch', vi.fn(async () => new Response(YAML.dump({ proxies: [] }))));

		const response = await worker.fetch(
			new Request('https://example.com/sing-box/5f1ba618-dfbc-46cb-a4a5-697fa7f849ad'),
			env,
		);
		const config = (await response.json()) as { outbounds: any[] };
		const outbound = config.outbounds.find((item) => item.tag === '🇦🇹 澳大利亚');

		expect(outbound).toEqual({
			type: 'anytls',
			tag: '🇦🇹 澳大利亚',
			server: '03.giant.au.example.com',
			server_port: 443,
			password: 'example',
			tls: {
				enabled: true,
				server_name: 'dss0.bdstatic.com',
				insecure: true,
				utls: { enabled: true, fingerprint: 'firefox' },
			},
		});
	});

	it('configures OpenWrt router with auto_redirect, dns-in, Tailscale subnet route and no LAN loop', async () => {
		const sniff = { action: 'sniff' };
		const hijackDns = { protocol: 'dns', action: 'hijack-dns' };
		const global = { clash_mode: 'Global', outbound: 'Proxy' };
		const env = createEnv({
			extraNodes: YAML.dump({ proxies: [] }),
			singBoxTemplate: JSON.stringify({
				endpoints: [],
				inbounds: [{ type: 'tun' }],
				route: { rules: [sniff, hijackDns, global] },
				outbounds: [],
			}),
		});

		vi.stubGlobal('fetch', vi.fn(async () => new Response(YAML.dump({ proxies: [] }))));

		const response = await worker.fetch(
			new Request('https://example.com/sing-box/5f1ba618-dfbc-46cb-a4a5-697fa7f849ad/wrt'),
			env,
		);
		const config = (await response.json()) as { endpoints: any[]; inbounds: any[]; dns?: any; route: { rules: any[] } };

		expect(response.status).toBe(200);
		expect(response.headers.get('Cache-Control')).toBe('no-store');
		expect(config.inbounds).toEqual([
			{ type: 'tun', auto_redirect: true },
			{ type: 'direct', tag: 'dns-in', listen: '::', listen_port: 53 },
		]);
		expect(config.endpoints).toEqual([
			{
				type: 'tailscale',
				tag: 'tailscale',
				auth_key: 'database-tailscale-key',
				hostname: 'wrt-sing-box',
				accept_routes: true,
				advertise_routes: ['10.1.1.0/24'],
			},
		]);
		expect(config.route.rules).toEqual([
			sniff,
			hijackDns,
			{ ip_cidr: ['10.1.1.0/24'], outbound: 'direct' },
			{ domain_suffix: ['.ts.net'], outbound: 'tailscale' },
			{ domain_suffix: ['hgj.net', 'hgj.com'], action: 'resolve', server: 'tailscale-dns', strategy: 'prefer_ipv4' },
			{
				ip_cidr: ['100.64.0.0/10', 'fd7a:115c:a1e0::/48', '10.10.10.0/24', '150.158.238.250/32'],
				outbound: 'tailscale',
			},
			global,
		]);
		expect(config.dns).toEqual({
			servers: [
				{ type: 'local', tag: 'local' },
				{ type: 'tailscale', tag: 'tailscale-dns', endpoint: 'tailscale' },
			],
			rules: [{ preferred_by: 'tailscale-dns', action: 'route', server: 'tailscale-dns' }],
		});
	});

	it('configures corp gateway (mini) with subnet routes, internal DNS without Split DNS loop, iOA proxy and API lockdown', async () => {
		vi.stubGlobal('fetch', vi.fn(async () => new Response(YAML.dump({ proxies: [] }))));
		const sniff = { action: 'sniff' };
		const hijackDns = { protocol: 'dns', action: 'hijack-dns' };
		const global = { clash_mode: 'Global', outbound: 'Proxy' };
		const localDns = { type: 'local', tag: 'local' };
		const fakeIpRule = { query_type: ['A', 'AAAA'], server: 'fake-ip-dns-server' };

		const tailscaleConfig = createDefaultTailscaleConfig();
		const mini = tailscaleConfig.devices.find((device) => device.slug === 'mini')!;
		mini.localProxy = {
			enabled: true,
			tag: 'ioa-http',
			port: 12639,
			fakeIpRange: '10.254.0.0/16',
			processPathRegex: ['(?i).*iOA.*'],
			domains: ['oa.hgj.com', 'core.hgj.net'],
			cidrs: ['10.88.0.0/16'],
		};

		const env = createEnv({
			providers: [],
			tailscaleConfig,
			singBoxTemplate: JSON.stringify({
				endpoints: [],
				inbounds: [{ type: 'tun' }],
				outbounds: [],
				route: { rules: [sniff, hijackDns, global] },
				dns: {
					servers: [localDns, { type: 'fakeip', tag: 'fake-ip-dns-server', inet4_range: '198.18.0.0/15' }],
					rules: [fakeIpRule],
					final: 'local',
				},
				services: [{ type: 'api', listen: '0.0.0.0', listen_port: 51972 }],
			}),
		});

		const response = await worker.fetch(
			new Request('https://example.com/sing-box/5f1ba618-dfbc-46cb-a4a5-697fa7f849ad/mini'),
			env,
		);
		const config = (await response.json()) as any;

		expect(response.status).toBe(200);
		expect(config.services).toEqual([{ type: 'api', listen: '127.0.0.1', listen_port: 51972 }]);
		expect(config.endpoints).toEqual([
			{
				type: 'tailscale',
				tag: 'tailscale',
				auth_key: 'database-tailscale-key',
				hostname: 'zanes-mac-nini-sing-box',
				accept_routes: true,
				advertise_routes: ['10.10.10.0/24', '150.158.238.250/32', '10.254.0.0/16'],
			},
		]);
		expect(config.outbounds).toContainEqual({
			type: 'http',
			tag: 'ioa-http',
			server: '127.0.0.1',
			server_port: 12639,
		});
		const proxySelector = config.outbounds.find((outbound: any) => outbound.tag === 'Proxy');
		expect(proxySelector.outbounds).not.toContain('ioa-http');

		expect(config.dns.servers).toEqual([
			localDns,
			{ type: 'fakeip', tag: 'fake-ip-dns-server', inet4_range: '10.254.0.0/16' },
			{ type: 'tailscale', tag: 'tailscale-dns', endpoint: 'tailscale' },
		]);
		expect(config.dns.rules).toEqual([
			{ process_path_regex: ['(?i).*iOA.*'], action: 'route', server: 'local' },
			{ domain_suffix: ['oa.hgj.com', 'core.hgj.net'], query_type: ['A'], action: 'route', server: 'fake-ip-dns-server', rewrite_ttl: 1 },
			{ domain_suffix: ['oa.hgj.com', 'core.hgj.net'], query_type: ['AAAA'], action: 'predefined', rcode: 'NOERROR' },
			{ domain_suffix: ['hgj.net', 'hgj.com'], action: 'route', server: 'local' },
			{ preferred_by: 'tailscale-dns', action: 'route', server: 'tailscale-dns' },
			fakeIpRule,
		]);
		expect(config.route.rules).toEqual([
			sniff,
			hijackDns,
			{ process_path_regex: ['(?i).*iOA.*'], outbound: 'direct' },
			{ inbound: ['tailscale'], port: [12639], action: 'route', outbound: 'direct', override_address: '127.0.0.1' },
			{ domain_suffix: ['oa.hgj.com', 'core.hgj.net'], outbound: 'ioa-http' },
			{ ip_cidr: ['10.88.0.0/16'], outbound: 'ioa-http' },
			{ ip_cidr: ['10.10.10.0/24', '150.158.238.250/32'], outbound: 'direct' },
			{ type: 'logical', mode: 'and', rules: [{ ip_cidr: '10.1.1.0/24' }, { wifi_ssid: 'Eloxt' }], outbound: 'direct' },
			{ domain_suffix: ['.ts.net'], outbound: 'tailscale' },
			{ ip_cidr: ['100.64.0.0/10', 'fd7a:115c:a1e0::/48', '10.1.1.0/24'], outbound: 'tailscale' },
			global,
		]);

		// Verify client (mac) automatically receives mini's advertised CIDRs + FakeIP range without preferred_by route trap
		const macResponse = await worker.fetch(
			new Request('https://example.com/sing-box/5f1ba618-dfbc-46cb-a4a5-697fa7f849ad/mac'),
			env,
		);
		const macConfig = (await macResponse.json()) as any;
		expect(macResponse.status).toBe(200);
		expect(macConfig.route.rules).toEqual([
			sniff,
			hijackDns,
			{ type: 'logical', mode: 'and', rules: [{ ip_cidr: '10.1.1.0/24' }, { wifi_ssid: 'Eloxt' }], outbound: 'direct' },
			{ domain_suffix: ['.ts.net'], outbound: 'tailscale' },
			{
				domain_suffix: ['hgj.net', 'hgj.com', 'oa.hgj.com', 'core.hgj.net'],
				action: 'resolve',
				server: 'tailscale-dns',
				strategy: 'prefer_ipv4',
			},
			{
				ip_cidr: ['100.64.0.0/10', 'fd7a:115c:a1e0::/48', '10.10.10.0/24', '150.158.238.250/32', '10.254.0.0/16', '10.1.1.0/24'],
				outbound: 'tailscale',
			},
			global,
		]);
	});

	it('returns 404 for unknown sing-box device slugs', async () => {
		const response = await worker.fetch(
			new Request('https://example.com/sing-box/5f1ba618-dfbc-46cb-a4a5-697fa7f849ad/unknown-device'),
			createEnv({ providers: [] }),
		);
		expect(response.status).toBe(404);
	});

	it('adds Tailscale routing and MagicDNS for standard and Admiral devices', async () => {
		vi.stubGlobal('fetch', vi.fn(async () => new Response(YAML.dump({ proxies: [] }))));
		const sniff = { action: 'sniff' };
		const hijackDns = { protocol: 'dns', action: 'hijack-dns' };
		const global = { clash_mode: 'Global', outbound: 'Proxy' };
		const lan = { rule_set: 'lan_ip', outbound: 'direct' };
		const localDns = { type: 'local', tag: 'local' };
		const fakeIp = { query_type: ['A', 'AAAA'], server: 'fakeip' };
		const env = createEnv({
			singBoxTemplate: JSON.stringify({
				endpoints: [],
				inbounds: [],
				outbounds: [],
				route: { rules: [sniff, hijackDns, global, lan] },
				dns: {
					servers: [localDns, { type: 'fakeip', tag: 'fakeip', inet4_range: '198.18.0.0/15' }],
					rules: [fakeIp],
					final: 'local',
				},
			}),
		});

		const response = await worker.fetch(
			new Request('https://example.com/sing-box/5f1ba618-dfbc-46cb-a4a5-697fa7f849ad/iphone'),
			env,
		);
		const config = await response.json();
		const admiralResponse = await worker.fetch(new Request('https://example.com/sing-box/admiralxs/router'), env);
		const admiralConfig = await admiralResponse.json();

		expect(response.status).toBe(200);
		expect(config.endpoints).toContainEqual({
			type: 'tailscale',
			tag: 'tailscale',
			auth_key: 'database-tailscale-key',
			hostname: 'eloxts-iphone-sing-box',
			accept_routes: true,
		});
		expect(admiralResponse.status).toBe(200);
		expect(admiralConfig.endpoints).toContainEqual({
			type: 'tailscale',
			tag: 'tailscale',
			auth_key: 'database-admiral-key',
			hostname: 'router-sing-box',
			accept_routes: true,
		});
		const tailscaleRoute = { preferred_by: 'tailscale', action: 'route', outbound: 'tailscale' };
		expect(config.route.rules).toEqual([
			sniff,
			hijackDns,
			{ type: 'logical', mode: 'and', rules: [{ ip_cidr: '10.1.1.0/24' }, { wifi_ssid: 'Eloxt' }], outbound: 'direct' },
			{ domain_suffix: ['.ts.net'], outbound: 'tailscale' },
			{ domain_suffix: ['hgj.net', 'hgj.com'], action: 'resolve', server: 'tailscale-dns', strategy: 'prefer_ipv4' },
			{
				ip_cidr: ['100.64.0.0/10', 'fd7a:115c:a1e0::/48', '10.10.10.0/24', '150.158.238.250/32', '10.1.1.0/24'],
				outbound: 'tailscale',
			},
			global,
			lan,
		]);
		expect(admiralConfig.route.rules).toEqual([
			sniff,
			hijackDns,
			tailscaleRoute,
			{ ip_cidr: '10.0.0.0/24', outbound: 'tailscale' },
			global,
			lan,
		]);
		expect(config.dns).toEqual({
			servers: [localDns, { type: 'fakeip', tag: 'fakeip', inet4_range: '198.18.0.0/15' }, { type: 'tailscale', tag: 'tailscale-dns', endpoint: 'tailscale' }],
			rules: [{ preferred_by: 'tailscale-dns', action: 'route', server: 'tailscale-dns' }, fakeIp],
			final: 'local',
		});
		expect(admiralConfig.dns).toEqual(config.dns);
	});
});
