import { applyD1Migrations, env as testEnv } from 'cloudflare:test';
import YAML from 'js-yaml';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SubscriptionPaths } from '../shared/subscription-paths';
import { createDefaultTailscaleConfig, defaultSubscriptionPaths } from '../src/config';
import worker from '../src/index';
import type { AppConfig, ProviderConfig, TailscaleConfig } from '../src/types';

type WorkerEnv = Parameters<typeof worker.fetch>[1];

const routes = defaultSubscriptionPaths;

interface ConfigFixture {
	subscriptionPaths?: SubscriptionPaths & { admiral?: string };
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
					subscription_paths: fixture.subscriptionPaths ? JSON.stringify(fixture.subscriptionPaths) : '',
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
			new Request(`https://example.com${routes.clash}`),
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
			new Request(`https://example.com${routes.clash}`),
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
			new Request(`https://example.com${routes.clash}`),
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
			new Request(`https://example.com${routes.clashTemplate}`),
			createEnv({ clashTemplate }),
		);

		expect(response.status).toBe(200);
		expect(response.headers.get('Cache-Control')).toBe('no-store');
		expect(response.headers.get('Content-Type')).toBe('text/yaml;charset=utf-8');
		expect(await response.text()).toBe(clashTemplate);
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

	it('requires a valid session for config access under /admin', async () => {
		const env = createEnv();
		const headers = { Origin: 'https://example.com', 'Content-Type': 'application/json' };
		const page = await worker.fetch(new Request('https://example.com/admin/'), env);
		expect(page.status).toBe(200);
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
		expect(cookie).toContain('Path=/admin; HttpOnly');
		expect(cookie).toContain('SameSite=Strict');

		const config = await worker.fetch(
			new Request('https://example.com/admin/api/config', { headers: { Cookie: cookie! } }),
			env,
		);
		expect(config.status).toBe(200);
		expect((await config.json()) as { providers: unknown[] }).toMatchObject({ providers: expect.any(Array) });

		const logout = await worker.fetch(new Request('https://example.com/admin/api/logout', { method: 'POST', headers }), env);
		expect(logout.status).toBe(200);
		expect(logout.headers.get('Set-Cookie')).toContain('Max-Age=0; Path=/admin; HttpOnly');
	});

	it('validates and saves the complete configuration', async () => {
		const env = { ...createEnv(), DB: testEnv.DB };
		await applyD1Migrations(env.DB, testEnv.TEST_MIGRATIONS.slice(0, 5));
		await env.DB.prepare(
			"INSERT INTO app_config (id, providers, extra_nodes, clash_template, sing_box_template, updated_at) VALUES (1, '[]', ?, ?, ?, ?)",
		).bind('proxies: []\n', 'proxies: []\n', '{"endpoints":[],"inbounds":[],"outbounds":[],"route":{"rules":[]}}', '2026-09-04T00:00:00.000Z').run();
		await applyD1Migrations(env.DB, testEnv.TEST_MIGRATIONS);
		const originHeaders = { Origin: 'https://example.com', 'Content-Type': 'application/json' };
		const login = await worker.fetch(
			new Request('https://example.com/admin/api/login', {
				method: 'POST',
				headers: originHeaders,
				body: JSON.stringify({ password: 'test-admin-password' }),
			}),
			env,
		);
		const headers = { ...originHeaders, Cookie: login.headers.get('Set-Cookie')! };
		const configUrl = 'https://example.com/admin/api/config';
		const current = await worker.fetch(new Request(configUrl, { headers }), env);
		expect((await current.json<AppConfig>()).subscriptionPaths).toEqual(defaultSubscriptionPaths);

		const retiredPaths = { daed: '/feeds/daed-key', surge: '/feeds/surge-key' };
		const existingPaths = { ...routes, clash: '/feeds/existing-clash' };
		const legacyAdmiralPath = '/feeds/legacy-user-key';
		const { users: _, ...legacyNetwork } = createDefaultTailscaleConfig();
		await env.DB.prepare('UPDATE app_config SET subscription_paths = ?, tailscale_config = ?, tailscale_admiral_auth_key = ? WHERE id = 1')
			.bind(
				JSON.stringify({ ...existingPaths, ...retiredPaths, admiral: legacyAdmiralPath }),
				JSON.stringify({ ...legacyNetwork, admiralSubnet: '10.40.0.0/24' }),
				'legacy-user-key',
			)
			.run();
		const existing = await worker.fetch(new Request(configUrl, { headers }), env);
		const existingConfig = await existing.json<AppConfig>();
		expect(existingConfig.subscriptionPaths).toEqual(existingPaths);
		expect(existingConfig.tailscaleConfig.users).toEqual([{
			name: 'Admiral',
			subscriptionPath: legacyAdmiralPath,
			authKey: 'legacy-user-key',
			homeSubnet: '10.40.0.0/24',
			homeWifiSsid: '',
			devices: [],
			allowUnlistedDevices: true,
			preferTailnetRoutes: true,
		}]);
		expect((await worker.fetch(new Request(`https://example.com${legacyAdmiralPath}/router`), env)).status).toBe(200);
		for (const path of Object.values(retiredPaths)) {
			expect((await worker.fetch(new Request(`https://example.com${path}`), env)).status, path).toBe(404);
		}

		const subscriptionPaths = {
			clash: '/feeds/clash-key',
			clashTemplate: '/feeds/clash-key.yaml',
			singBox: '/feeds/box-key',
		};
		const userPath = '/feeds/box-key/guest-key';
		const tailscaleConfig = {
			...existingConfig.tailscaleConfig,
			users: [...existingConfig.tailscaleConfig.users, {
				name: 'Guest',
				subscriptionPath: `${userPath}/`,
				authKey: 'guest-key',
				homeSubnet: '10.50.0.0/24',
				homeWifiSsid: '',
				devices: [{ slug: 'iphone', hostname: 'guest-phone', tailscaleEnabled: true }],
				allowUnlistedDevices: false,
				preferTailnetRoutes: false,
			}],
		};
		const response = await worker.fetch(
			new Request(configUrl, {
				method: 'PUT',
				headers,
				body: JSON.stringify({
					subscriptionPaths: { ...subscriptionPaths, ...retiredPaths },
					providers: [{ id: 'provider-1', name: '订阅一', url: 'https://provider.example.test/sub', enabled: false }],
					extraNodes: 'proxies: []\n',
					tailscaleAuthKey: 'saved-tailscale-key',
					tailscaleConfig,
					clashTemplate: 'mode: rule\nproxies: []\n',
					singBoxSelectorTags: [' Proxy ', ' Media ', 'Media', ''],
					singBoxTemplate: JSON.stringify({ endpoints: [], inbounds: [], outbounds: [], route: { rules: [] } }),
				}),
			}),
			env,
		);
		const saved = await response.json<AppConfig>();

		expect(response.status).toBe(200);
		expect(saved.subscriptionPaths).toEqual(subscriptionPaths);
		expect(saved.providers).toHaveLength(1);
		expect(saved.singBoxSelectorTags).toEqual(['Media']);
		expect(saved.tailscaleAuthKey).toBe('saved-tailscale-key');
		expect(saved.tailscaleConfig.users.map((user) => user.subscriptionPath)).toEqual([legacyAdmiralPath, userPath]);
		expect(saved.tailscaleConfig.devices.map((device) => device.slug)).toEqual(['mac', 'mini', 'iphone', 'ipad', 'wrt']);
		expect(saved.updatedAt).toMatch(/^2026-/);

		for (const clash of ['/admin/api/config', '/feeds/../clash', subscriptionPaths.clashTemplate, `${subscriptionPaths.singBox}/iphone`, userPath, `${userPath}/iphone`]) {
			const invalid = await worker.fetch(new Request(configUrl, {
				method: 'PUT',
				headers,
				body: JSON.stringify({ ...saved, subscriptionPaths: { ...saved.subscriptionPaths, clash } }),
			}), env);
			expect(invalid.status).toBe(400);
		}

		const legacy = await worker.fetch(new Request(configUrl, {
			method: 'PUT',
			headers,
			body: JSON.stringify({ ...saved, subscriptionPaths: undefined, tailscaleConfig: { ...saved.tailscaleConfig, users: undefined } }),
		}), env);
		expect(legacy.status).toBe(200);
		const reloaded = await worker.fetch(new Request(configUrl, { headers }), env);
		const reloadedConfig = await reloaded.json<AppConfig>();
		expect(reloadedConfig.subscriptionPaths).toEqual(saved.subscriptionPaths);
		expect(reloadedConfig.tailscaleConfig.users).toEqual(saved.tailscaleConfig.users);

		const { clash, clashTemplate, singBox } = saved.subscriptionPaths;
		for (const path of [clash, clashTemplate, singBox, `${singBox}/iphone`, `${legacyAdmiralPath}/router`, `${userPath}/iphone`]) {
			expect((await worker.fetch(new Request(`https://example.com${path}`), env)).status, path).toBe(200);
		}
		for (const path of [existingPaths.clash, routes.clashTemplate, routes.singBox, `${userPath}/router`]) {
			expect((await worker.fetch(new Request(`https://example.com${path}`), env)).status, path).toBe(404);
		}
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

		const exitConflict = createDefaultTailscaleConfig();
		exitConflict.devices[1].advertiseExitNode = true;
		exitConflict.devices[1].exitNode = 'wrt-sing-box';
		const conflictResponse = await worker.fetch(
			new Request('https://example.com/admin/api/config', {
				method: 'PUT',
				headers: { ...originHeaders, Cookie: login.headers.get('Set-Cookie')! },
				body: JSON.stringify({
					providers: [],
					extraNodes: 'proxies: []\n',
					tailscaleAuthKey: 'key',
					tailscaleConfig: exitConflict,
					clashTemplate: 'proxies: []\n',
					singBoxSelectorTags: ['AI'],
					singBoxTemplate: JSON.stringify({ endpoints: [], inbounds: [], outbounds: [], route: { rules: [] } }),
				}),
			}),
			env,
		);
		expect(conflictResponse.status).toBe(400);
		expect(((await conflictResponse.json()) as { error: string }).error).toContain('Exit Node');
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
			new Request(`https://example.com${routes.singBox}`),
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
			new Request(`https://example.com${routes.singBox}`),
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
			new Request(`https://example.com${routes.singBox}`),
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
			new Request(`https://example.com${routes.singBox}`),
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
			new Request(`https://example.com${routes.singBox}/wrt`),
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
			{ ip_cidr: ['10.10.10.0/24', '150.158.238.250/32'], outbound: 'HGJ' },
			{ ip_cidr: ['100.64.0.0/10', 'fd7a:115c:a1e0::/48'], outbound: 'tailscale' },
			global,
		]);
		expect((config as any).outbounds).toContainEqual({
			tag: 'HGJ',
			type: 'selector',
			outbounds: ['tailscale', 'direct'],
			default: 'tailscale',
			interrupt_exist_connections: true,
		});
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
		mini.advertiseExitNode = true;
		mini.localProxy = {
			enabled: true,
			tag: 'ioa-http',
			port: 12639,
			fakeIpRange: '10.254.0.0/16',
			processPathRegex: ['(?i).*iOA.*'],
			domains: ['oa.hgj.com', 'core.hgj.net'],
			cidrs: ['10.88.0.0/16'],
		};
		const mac = tailscaleConfig.devices.find((device) => device.slug === 'mac')!;
		mac.exitNode = 'zanes-mac-nini-sing-box';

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
			new Request(`https://example.com${routes.singBox}/mini`),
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
				advertise_exit_node: true,
			},
		]);
		expect(config.outbounds.some((outbound: any) => outbound.tag === 'HGJ')).toBe(false);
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

		// Verify client (mac) with exitNode routes HGJ domains via local FakeIP + HGJ selector for offline fallback
		const macResponse = await worker.fetch(
			new Request(`https://example.com${routes.singBox}/mac`),
			env,
		);
		const macConfig = (await macResponse.json()) as any;
		expect(macResponse.status).toBe(200);
		expect(macConfig.endpoints).toEqual([
			{
				type: 'tailscale',
				tag: 'tailscale',
				auth_key: 'database-tailscale-key',
				hostname: 'eloxts-macbook-pro-sing-box',
				accept_routes: true,
				exit_node: 'zanes-mac-nini-sing-box',
				exit_node_allow_lan_access: true,
			},
		]);
		expect(macConfig.outbounds).toContainEqual({
			tag: 'HGJ',
			type: 'selector',
			outbounds: ['tailscale', 'direct'],
			default: 'tailscale',
			interrupt_exist_connections: true,
		});
		expect(macConfig.dns.rules).toEqual([
			{
				domain_suffix: ['hgj.net', 'hgj.com', 'oa.hgj.com', 'core.hgj.net'],
				query_type: ['A', 'AAAA'],
				action: 'route',
				server: 'fake-ip-dns-server',
				rewrite_ttl: 1,
			},
			{ preferred_by: 'tailscale-dns', action: 'route', server: 'tailscale-dns' },
			fakeIpRule,
		]);
		expect(macConfig.route.rules).toEqual([
			sniff,
			hijackDns,
			{ type: 'logical', mode: 'and', rules: [{ ip_cidr: '10.1.1.0/24' }, { wifi_ssid: 'Eloxt' }], outbound: 'direct' },
			{ domain_suffix: ['.ts.net'], outbound: 'tailscale' },
			{ domain_suffix: ['hgj.net', 'hgj.com', 'oa.hgj.com', 'core.hgj.net'], outbound: 'HGJ' },
			{ ip_cidr: ['10.10.10.0/24', '150.158.238.250/32', '10.254.0.0/16'], outbound: 'HGJ' },
			{ ip_cidr: ['100.64.0.0/10', 'fd7a:115c:a1e0::/48', '10.1.1.0/24'], outbound: 'tailscale' },
			global,
		]);
	});

	it('returns 404 for unknown sing-box device slugs', async () => {
		const response = await worker.fetch(
			new Request(`https://example.com${routes.singBox}/unknown-device`),
			createEnv({ providers: [] }),
		);
		expect(response.status).toBe(404);
	});

	it('generates devices with independent Auth Keys, subnets, and peers for each user', async () => {
		const tailscaleConfig = createDefaultTailscaleConfig();
		tailscaleConfig.users = ['alpha', 'beta'].map((name, index) => ({
			name,
			subscriptionPath: `/users/${name}`,
			authKey: `${name}-key`,
			homeSubnet: `10.${index + 60}.0.0/24`,
			homeWifiSsid: '',
			devices: [
				{ slug: 'iphone', hostname: `${name}-phone`, tailscaleEnabled: true },
				{ slug: 'gateway', hostname: `${name}-gateway`, tailscaleEnabled: true, dnsDomains: [`${name}.example.test`] },
			],
			allowUnlistedDevices: false,
			preferTailnetRoutes: false,
		}));
		const env = createEnv({ providers: [], tailscaleConfig });
		for (const user of tailscaleConfig.users) {
			const response = await worker.fetch(new Request(`https://example.com${user.subscriptionPath}/iphone`), env);
			expect(response.status).toBe(200);
			const body = await response.text();
			const config = JSON.parse(body);
			expect(config.endpoints).toContainEqual(expect.objectContaining({
				auth_key: user.authKey,
				hostname: `${user.name}-phone-sing-box`,
			}));
			expect(config.route.rules).toContainEqual(expect.objectContaining({ ip_cidr: expect.arrayContaining([user.homeSubnet]) }));
			expect(body).toContain(`${user.name}.example.test`);
			expect(body).not.toContain('database-tailscale-key');
			for (const other of tailscaleConfig.users.filter((item) => item !== user)) {
				expect(body).not.toContain(other.authKey);
				expect(body).not.toContain(other.homeSubnet);
				expect(body).not.toContain(`${other.name}.example.test`);
			}
		}
	});

	it.each([
		{ name: 'configured', singBox: routes.singBox, admiral: '/sing-box/admiralxs' },
		{ name: 'nested', singBox: '/feeds/box', admiral: '/feeds/box/admiral' },
	])('adds Tailscale routing and MagicDNS for $name device paths', async ({ singBox, admiral }) => {
		vi.stubGlobal('fetch', vi.fn(async () => new Response(YAML.dump({ proxies: [] }))));
		const sniff = { action: 'sniff' };
		const hijackDns = { protocol: 'dns', action: 'hijack-dns' };
		const global = { clash_mode: 'Global', outbound: 'Proxy' };
		const lan = { rule_set: 'lan_ip', outbound: 'direct' };
		const localDns = { type: 'local', tag: 'local' };
		const fakeIp = { query_type: ['A', 'AAAA'], server: 'fakeip' };
		const env = createEnv({
			subscriptionPaths: { ...routes, singBox, admiral },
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
			new Request(`https://example.com${singBox}/iphone`),
			env,
		);
		type DeviceConfig = { endpoints: unknown[]; outbounds: { tag: string }[]; route: { rules: unknown[] }; dns: unknown };
		const config = await response.json<DeviceConfig>();
		const admiralResponse = await worker.fetch(new Request(`https://example.com${admiral}/router`), env);
		const admiralConfig = await admiralResponse.json<DeviceConfig>();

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
			{ ip_cidr: ['10.10.10.0/24', '150.158.238.250/32'], outbound: 'HGJ' },
			{ ip_cidr: ['100.64.0.0/10', 'fd7a:115c:a1e0::/48', '10.1.1.0/24'], outbound: 'tailscale' },
			global,
			lan,
		]);
		expect(config.outbounds).toContainEqual({
			tag: 'HGJ',
			type: 'selector',
			outbounds: ['tailscale', 'direct'],
			default: 'tailscale',
			interrupt_exist_connections: true,
		});
		expect(admiralConfig.outbounds.some((outbound) => outbound.tag === 'HGJ')).toBe(false);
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
