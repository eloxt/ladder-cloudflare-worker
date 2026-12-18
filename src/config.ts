import YAML from 'js-yaml';
import { subscriptionPathLabels, type SubscriptionPaths } from '../shared/subscription-paths';
import type { AppConfig, Env, LocalProxyConfig, ProviderConfig, SingBoxDeviceProfile, TailscaleConfig, TailscaleNetwork, TailscaleUser } from './types';

export const defaultSubscriptionPaths: SubscriptionPaths = {
	clash: '/clash/dd32ef87-6f75-4d00-985b-21ec1fb2a737',
	clashTemplate: '/2774d2d9-d46b-4819-be0e-3d654270efcd/clash.yaml',
	singBox: '/sing-box/5f1ba618-dfbc-46cb-a4a5-697fa7f849ad',
};

const defaultSingBoxSelectorTags = ['Speedtest', 'AI', 'Telegram'];

const defaultClashTemplate = 'proxies: []\n';
const defaultSingBoxTemplate = JSON.stringify({ endpoints: [], inbounds: [], outbounds: [], route: { rules: [] } }, null, 2);

const slugPattern = /^[a-z0-9][a-z0-9_-]{0,63}$/i;
const ipv4CidrPattern = /^(?:\d{1,3}\.){3}\d{1,3}\/(?:[0-9]|[12][0-9]|3[0-2])$/;
const ipv6CidrPattern = /^[0-9a-f:]+\/(?:[0-9]|[1-9][0-9]|1[01][0-9]|12[0-8])$/i;

export function createDefaultTailscaleConfig(): TailscaleConfig {
	return {
		homeSubnet: '10.1.1.0/24',
		homeWifiSsid: 'Eloxt',
		users: [],
		devices: [
			{ slug: 'mac', hostname: 'eloxts-macbook-pro', tailscaleEnabled: true },
			{
				slug: 'mini',
				hostname: 'zanes-mac-nini',
				tailscaleEnabled: true,
				lockApiToLocalhost: true,
				advertiseRoutes: ['10.10.10.0/24', '150.158.238.250/32'],
				dnsDomains: ['hgj.net', 'hgj.com'],
				dnsServer: '',
				localProxy: {
					enabled: false,
					tag: 'ioa-http',
					port: 12639,
					fakeIpRange: '10.254.0.0/16',
					processPathRegex: ['(?i).*iOA.*'],
					domains: [],
					cidrs: [],
				},
			},
			{ slug: 'iphone', hostname: 'eloxts-iphone', tailscaleEnabled: true },
			{ slug: 'ipad', hostname: 'eloxts-ipad', tailscaleEnabled: true },
			{
				slug: 'wrt',
				hostname: 'wrt',
				tailscaleEnabled: true,
				isRouter: true,
				advertiseRoutes: ['10.1.1.0/24'],
			},
		],
	};
}

function isValidCidr(value: string): boolean {
	if (ipv4CidrPattern.test(value)) {
		const [ip] = value.split('/');
		return ip.split('.').every((octet) => Number(octet) >= 0 && Number(octet) <= 255);
	}
	return value.includes(':') && ipv6CidrPattern.test(value);
}

function isValidIpv4Cidr(value: string): boolean {
	if (!ipv4CidrPattern.test(value)) return false;
	const [ip] = value.split('/');
	return ip.split('.').every((octet) => Number(octet) >= 0 && Number(octet) <= 255);
}

function normalizeStringList(value: unknown, fieldLabel: string): string[] {
	if (value === undefined) return [];
	if (!Array.isArray(value) || value.some((item) => typeof item !== 'string')) {
		throw new Error(`${fieldLabel}必须是字符串数组`);
	}
	return [...new Set(value.map((item) => item.trim()).filter(Boolean))];
}

function validateLocalProxy(value: unknown, deviceSlug: string, reservedTags: Set<string>): LocalProxyConfig | undefined {
	if (value === undefined || value === null) return undefined;
	if (typeof value !== 'object' || Array.isArray(value)) {
		throw new Error(`设备“${deviceSlug}”的本地代理配置格式无效`);
	}
	const input = value as Partial<LocalProxyConfig>;
	const enabled = Boolean(input.enabled);
	const tag = String(input.tag || 'ioa-http').trim() || 'ioa-http';
	const port = Number(input.port);
	const fakeIpRange = String(input.fakeIpRange || '').trim();
	const processPathRegex = normalizeStringList(input.processPathRegex, `设备“${deviceSlug}”的放行进程正则`);
	const domains = normalizeStringList(input.domains, `设备“${deviceSlug}”的本地代理域名`);
	const cidrs = normalizeStringList(input.cidrs, `设备“${deviceSlug}”的本地代理网段`);
	if (!Number.isInteger(port) || port < 1 || port > 65535) {
		throw new Error(`设备“${deviceSlug}”的本地代理端口必须在 1 到 65535 之间`);
	}
	if (reservedTags.has(tag)) {
		throw new Error(`设备“${deviceSlug}”的本地代理出站名称“${tag}”与已有出站或分组冲突`);
	}
	for (const cidr of cidrs) {
		if (!isValidCidr(cidr)) throw new Error(`设备“${deviceSlug}”的本地代理网段“${cidr}”格式无效`);
	}
	if (fakeIpRange && !isValidIpv4Cidr(fakeIpRange)) {
		throw new Error(`设备“${deviceSlug}”的 FakeIP 网段“${fakeIpRange}”必须是有效的 IPv4 CIDR`);
	}
	if (enabled && domains.length > 0 && !fakeIpRange) {
		throw new Error(`设备“${deviceSlug}”启用了本地代理域名分流，必须配置独立的 IPv4 FakeIP 网段`);
	}
	return { enabled, tag, port, fakeIpRange, processPathRegex, domains, cidrs };
}

function validateTailscaleNetwork(value: unknown, reservedTags: Set<string>): TailscaleNetwork {
	if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Tailscale 拓扑配置必须是对象');
	const input = value as Partial<TailscaleNetwork>;
	const homeSubnet = String(input.homeSubnet ?? '').trim();
	const homeWifiSsid = String(input.homeWifiSsid ?? '').trim();
	if (homeSubnet && !isValidCidr(homeSubnet)) throw new Error(`家庭内网网段“${homeSubnet}”格式无效`);
	if (!Array.isArray(input.devices) || input.devices.length > 50) {
		throw new Error('Tailscale 设备列表数量必须在 0 到 50 之间');
	}
	const slugs = new Set<string>();
	const devices: SingBoxDeviceProfile[] = input.devices.map((item) => {
		if (!item || typeof item !== 'object' || Array.isArray(item)) throw new Error('设备配置格式无效');
		const device = item as Partial<SingBoxDeviceProfile>;
		const slug = String(device.slug ?? '').trim();
		const hostname = String(device.hostname ?? '').trim();
		if (!slug || !slugPattern.test(slug)) throw new Error(`设备路径“${slug}”仅支持字母、数字、连字符和下划线`);
		if (slugs.has(slug)) throw new Error(`设备路径“${slug}”不能重复`);
		slugs.add(slug);
		if (!hostname || hostname.length > 63) throw new Error(`设备“${slug}”的主机名不能为空且不能超过 63 个字符`);
		const advertiseExitNode = Boolean(device.advertiseExitNode);
		const exitNode = String(device.exitNode ?? '').trim();
		if (exitNode.length > 128) throw new Error(`设备“${slug}”的 Exit Node 名称不能超过 128 个字符`);
		if (advertiseExitNode && exitNode) {
			throw new Error(`设备“${slug}”不能同时作为 Exit Node 并指定其他 Exit Node`);
		}
		const advertiseRoutes = normalizeStringList(device.advertiseRoutes, `设备“${slug}”的广播网段`);
		for (const route of advertiseRoutes) {
			if (!isValidCidr(route)) throw new Error(`设备“${slug}”的广播网段“${route}”格式无效`);
		}
		const dnsDomains = normalizeStringList(device.dnsDomains, `设备“${slug}”的内网域名`);
		const dnsServer = String(device.dnsServer ?? '').trim();
		const localProxy = validateLocalProxy(device.localProxy, slug, reservedTags);
		return {
			slug,
			hostname,
			tailscaleEnabled: device.tailscaleEnabled !== false,
			...(device.isRouter ? { isRouter: true } : {}),
			...(device.lockApiToLocalhost ? { lockApiToLocalhost: true } : {}),
			...(advertiseExitNode ? { advertiseExitNode: true } : {}),
			...(exitNode ? { exitNode } : {}),
			...(advertiseRoutes.length > 0 ? { advertiseRoutes } : {}),
			...(dnsDomains.length > 0 ? { dnsDomains } : {}),
			...(dnsServer ? { dnsServer } : {}),
			...(localProxy ? { localProxy } : {}),
		};
	});
	return { homeSubnet, homeWifiSsid, devices };
}

interface ConfigRow {
	subscription_paths: string;
	providers: string;
	extra_nodes: string;
	tailscale_auth_key: string;
	tailscale_admiral_auth_key: string;
	tailscale_config?: string;
	clash_template: string;
	sing_box_template: string;
	sing_box_selector_tags: string;
	updated_at: string;
}

export async function loadConfig(env: Env): Promise<AppConfig> {
	const row = await env.DB.prepare(
		'SELECT subscription_paths, providers, extra_nodes, tailscale_auth_key, tailscale_admiral_auth_key, tailscale_config, clash_template, sing_box_template, sing_box_selector_tags, updated_at FROM app_config WHERE id = 1',
	).first<ConfigRow>();
	if (!row) {
		return {
			subscriptionPaths: { ...defaultSubscriptionPaths },
			providers: [],
			extraNodes: 'proxies: []\n',
			tailscaleAuthKey: '',
			tailscaleConfig: createDefaultTailscaleConfig(),
			clashTemplate: defaultClashTemplate,
			singBoxTemplate: defaultSingBoxTemplate,
			singBoxSelectorTags: [...defaultSingBoxSelectorTags],
			updatedAt: null,
		};
	}
	const { clash, clashTemplate, singBox, admiral } = row.subscription_paths
		? (JSON.parse(row.subscription_paths) as SubscriptionPaths & { admiral?: string })
		: { ...defaultSubscriptionPaths, admiral: undefined };
	const { homeSubnet, homeWifiSsid, devices, users, admiralSubnet } = row.tailscale_config
		? (JSON.parse(row.tailscale_config) as TailscaleConfig & { admiralSubnet?: string })
		: { ...createDefaultTailscaleConfig(), users: undefined, admiralSubnet: undefined };
	const storedUsers: TailscaleUser[] = users ?? (row.tailscale_admiral_auth_key || admiral || admiralSubnet !== undefined
		? [{
			name: 'Admiral',
			subscriptionPath: admiral || '/sing-box/admiralxs',
			authKey: row.tailscale_admiral_auth_key,
			homeSubnet: admiralSubnet ?? '10.0.0.0/24',
			homeWifiSsid: '',
			devices: [],
			allowUnlistedDevices: true,
			preferTailnetRoutes: true,
		}]
		: []);
	return {
		subscriptionPaths: { clash, clashTemplate, singBox },
		providers: (JSON.parse(row.providers) as ProviderConfig[]).map((provider) => ({
			...provider,
			enabled: provider.enabled !== false,
		})),
		extraNodes: row.extra_nodes,
		tailscaleAuthKey: row.tailscale_auth_key,
		tailscaleConfig: { homeSubnet, homeWifiSsid, devices, users: storedUsers },
		clashTemplate: row.clash_template,
		singBoxTemplate: row.sing_box_template,
		singBoxSelectorTags: JSON.parse(row.sing_box_selector_tags),
		updatedAt: row.updated_at,
	};
}

function validateSubscriptionPath(value: unknown, label: string): string {
	const path = typeof value === 'string' ? value.trim().replace(/\/$/, '') : '';
	if (!/^\/(?:[a-z0-9._~-]+\/)*[a-z0-9._~-]+$/i.test(path) || path.split('/').some((part) => part === '.' || part === '..')) {
		throw new Error(`${label}须填写以 / 开头的路径，路径段仅支持字母、数字、点、连字符、下划线和波浪号`);
	}
	if (path === '/admin' || path.startsWith('/admin/') || path === '/index.html') {
		throw new Error(`${label}不能使用管理页或静态资源路径`);
	}
	return path;
}

function validateSubscriptionPaths(value: unknown, users: TailscaleUser[]): SubscriptionPaths {
	if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('访问路径配置格式无效');
	const input = value as Partial<SubscriptionPaths>;
	const paths = {
		clash: validateSubscriptionPath(input.clash, subscriptionPathLabels.clash),
		clashTemplate: validateSubscriptionPath(input.clashTemplate, subscriptionPathLabels.clashTemplate),
		singBox: validateSubscriptionPath(input.singBox, subscriptionPathLabels.singBox),
	};
	const allPaths = [...Object.values(paths), ...users.map((user) => user.subscriptionPath)];
	if (new Set(allPaths).size !== allPaths.length) throw new Error('访问路径不能重复');
	const devicePrefixes = [paths.singBox, ...users.map((user) => user.subscriptionPath)];
	for (const key of Object.keys(paths) as (keyof SubscriptionPaths)[]) {
		const path = paths[key];
		const shadowsDevice = devicePrefixes.some(
			(prefix) => path.startsWith(`${prefix}/`) && !path.slice(prefix.length + 1).includes('/'),
		);
		if (shadowsDevice) throw new Error(`${subscriptionPathLabels[key]}与设备订阅路径冲突`);
	}
	return paths;
}

export function validateConfig(value: unknown, current: AppConfig): AppConfig {
	if (!value || typeof value !== 'object') throw new Error('配置格式无效');
	const input = value as Partial<AppConfig>;
	if (!Array.isArray(input.providers) || input.providers.length > 50) throw new Error('订阅源数量必须在 0 到 50 之间');
	const ids = new Set<string>();
	const providers = input.providers.map((item) => {
		if (!item || typeof item !== 'object') throw new Error('订阅源格式无效');
		const provider = item as ProviderConfig;
		const name = String(provider.name || '').trim();
		const url = String(provider.url || '').trim();
		const id = String(provider.id || crypto.randomUUID());
		if (!name || name.length > 80) throw new Error('订阅名称不能为空且不能超过 80 个字符');
		if (ids.has(id)) throw new Error('订阅源 ID 不能重复');
		ids.add(id);
		let parsedUrl: URL;
		try {
			parsedUrl = new URL(url);
		} catch {
			throw new Error(`“${name}”的订阅地址无效`);
		}
		if (!['http:', 'https:'].includes(parsedUrl.protocol)) throw new Error(`“${name}”的订阅地址仅支持 HTTP 或 HTTPS`);
		return { id, name, url, enabled: provider.enabled !== false, ...(provider.addFlag ? { addFlag: true } : {}) };
	});
	if (typeof input.extraNodes !== 'string' || typeof input.clashTemplate !== 'string' || typeof input.singBoxTemplate !== 'string') {
		throw new Error('节点和模板必须是文本');
	}
	if (typeof input.tailscaleAuthKey !== 'string' || input.tailscaleAuthKey.trim().length > 512) {
		throw new Error('Tailscale Key 不能超过 512 个字符');
	}
	const tailscaleAuthKey = input.tailscaleAuthKey.trim();
	const totalSize = new TextEncoder().encode(JSON.stringify(input)).byteLength;
	if (totalSize > 1024 * 1024) throw new Error('配置总大小不能超过 1 MiB');
	const extra = YAML.load(input.extraNodes) as { proxies?: unknown } | null;
	if (!extra || !Array.isArray(extra.proxies)) throw new Error('自建节点必须是包含 proxies 数组的 YAML');
	const clash = YAML.load(input.clashTemplate);
	if (!clash || typeof clash !== 'object' || Array.isArray(clash)) throw new Error('Clash 模板必须是 YAML 对象');
	const singBox = JSON.parse(input.singBoxTemplate) as Record<string, unknown>;
	if (!singBox || typeof singBox !== 'object' || Array.isArray(singBox)) throw new Error('sing-box 模板必须是 JSON 对象');
	if (!Array.isArray(singBox.outbounds) || !Array.isArray(singBox.inbounds) || !Array.isArray(singBox.endpoints)) {
		throw new Error('sing-box 模板必须包含 inbounds、outbounds 和 endpoints 数组');
	}
	const selectorTags = input.singBoxSelectorTags ?? defaultSingBoxSelectorTags;
	if (!Array.isArray(selectorTags) || selectorTags.some((tag) => typeof tag !== 'string')) {
		throw new Error('sing-box 代理分组必须是名称数组');
	}
	const singBoxSelectorTags = [...new Set(selectorTags.map((tag) => tag.trim()).filter((tag) => tag && tag !== 'Proxy'))];
	const reservedTags = new Set([
		'direct',
		'tailscale',
		'HGJ',
		...singBox.outbounds.map((outbound: any) => outbound?.tag),
		...singBox.endpoints.map((endpoint: any) => endpoint?.tag),
	]);
	if (singBoxSelectorTags.some((tag) => reservedTags.has(tag))) throw new Error('sing-box 代理分组不能与 direct、tailscale、HGJ 或模板中的出站、端点名称重复');
	const localProxyReservedTags = new Set([...reservedTags, 'Proxy', ...singBoxSelectorTags]);
	const network = validateTailscaleNetwork(input.tailscaleConfig ?? current.tailscaleConfig, localProxyReservedTags);
	const users = input.tailscaleConfig?.users === undefined ? current.tailscaleConfig.users : input.tailscaleConfig.users;
	if (!Array.isArray(users)) throw new Error('Tailscale 用户配置必须是列表');
	const validatedUsers = users.map((user): TailscaleUser => {
		if (!user || typeof user !== 'object' || Array.isArray(user)) throw new Error('Tailscale 用户配置格式无效');
		const name = typeof user.name === 'string' ? user.name.trim() : '';
		if (!name || name.length > 80) throw new Error('Tailscale 用户名称不能为空且不能超过 80 个字符');
		if (typeof user.authKey !== 'string' || user.authKey.trim().length > 512) {
			throw new Error(`用户“${name}”的 Auth Key 必须是文本且不能超过 512 个字符`);
		}
		return {
			...validateTailscaleNetwork(user, localProxyReservedTags),
			name,
			subscriptionPath: validateSubscriptionPath(user.subscriptionPath, `用户“${name}”的订阅前缀`),
			authKey: user.authKey.trim(),
			allowUnlistedDevices: user.allowUnlistedDevices === true,
			preferTailnetRoutes: user.preferTailnetRoutes === true,
		};
	});
	const route = singBox.route as { rules?: unknown } | undefined;
	if (!route || !Array.isArray(route.rules)) throw new Error('sing-box 模板必须包含 route.rules 数组');
	return {
		subscriptionPaths: validateSubscriptionPaths(
			input.subscriptionPaths === undefined ? current.subscriptionPaths : input.subscriptionPaths,
			validatedUsers,
		),
		providers,
		extraNodes: input.extraNodes,
		tailscaleAuthKey,
		tailscaleConfig: { ...network, users: validatedUsers },
		clashTemplate: input.clashTemplate,
		singBoxTemplate: input.singBoxTemplate,
		singBoxSelectorTags,
		updatedAt: null,
	};
}

export async function saveConfig(env: Env, config: AppConfig): Promise<AppConfig> {
	const updatedAt = new Date().toISOString();
	await env.DB.prepare(
		`INSERT INTO app_config (id, providers, extra_nodes, tailscale_auth_key, tailscale_config, clash_template, sing_box_template, sing_box_selector_tags, subscription_paths, updated_at)
		 VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?)
		 ON CONFLICT(id) DO UPDATE SET providers = excluded.providers, extra_nodes = excluded.extra_nodes,
		 tailscale_auth_key = excluded.tailscale_auth_key,
		 tailscale_config = excluded.tailscale_config,
		 clash_template = excluded.clash_template, sing_box_template = excluded.sing_box_template, sing_box_selector_tags = excluded.sing_box_selector_tags,
		 subscription_paths = excluded.subscription_paths, updated_at = excluded.updated_at`,
	)
		.bind(
			JSON.stringify(config.providers),
			config.extraNodes,
			config.tailscaleAuthKey,
			JSON.stringify(config.tailscaleConfig),
			config.clashTemplate,
			config.singBoxTemplate,
			JSON.stringify(config.singBoxSelectorTags),
			JSON.stringify(config.subscriptionPaths),
			updatedAt,
		)
		.run();
	return { ...config, updatedAt };
}
