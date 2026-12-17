import YAML from 'js-yaml';
import type { AppConfig, Env, LocalProxyConfig, ProviderConfig, SingBoxDeviceProfile, TailscaleConfig } from './types';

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
		admiralSubnet: '10.0.0.0/24',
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

function validateTailscaleConfig(value: unknown, reservedTags: Set<string>): TailscaleConfig {
	if (value === undefined || value === null) return createDefaultTailscaleConfig();
	if (typeof value !== 'object' || Array.isArray(value)) throw new Error('Tailscale 拓扑配置必须是对象');
	const input = value as Partial<TailscaleConfig>;
	const homeSubnet = String(input.homeSubnet ?? '').trim();
	const homeWifiSsid = String(input.homeWifiSsid ?? '').trim();
	const admiralSubnet = String(input.admiralSubnet ?? '').trim();
	if (homeSubnet && !isValidCidr(homeSubnet)) throw new Error(`家庭内网网段“${homeSubnet}”格式无效`);
	if (admiralSubnet && !isValidCidr(admiralSubnet)) throw new Error(`Admiral 网段“${admiralSubnet}”格式无效`);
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
			...(advertiseRoutes.length > 0 ? { advertiseRoutes } : {}),
			...(dnsDomains.length > 0 ? { dnsDomains } : {}),
			...(dnsServer ? { dnsServer } : {}),
			...(localProxy ? { localProxy } : {}),
		};
	});
	return { homeSubnet, homeWifiSsid, admiralSubnet, devices };
}

interface ConfigRow {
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
		'SELECT providers, extra_nodes, tailscale_auth_key, tailscale_admiral_auth_key, tailscale_config, clash_template, sing_box_template, sing_box_selector_tags, updated_at FROM app_config WHERE id = 1',
	).first<ConfigRow>();
	if (!row) {
		return {
			providers: [],
			extraNodes: 'proxies: []\n',
			tailscaleAuthKey: '',
			tailscaleAdmiralAuthKey: '',
			tailscaleConfig: createDefaultTailscaleConfig(),
			clashTemplate: defaultClashTemplate,
			singBoxTemplate: defaultSingBoxTemplate,
			singBoxSelectorTags: [...defaultSingBoxSelectorTags],
			updatedAt: null,
		};
	}
	return {
		providers: (JSON.parse(row.providers) as ProviderConfig[]).map((provider) => ({
			...provider,
			enabled: provider.enabled !== false,
		})),
		extraNodes: row.extra_nodes,
		tailscaleAuthKey: row.tailscale_auth_key,
		tailscaleAdmiralAuthKey: row.tailscale_admiral_auth_key,
		tailscaleConfig: row.tailscale_config ? (JSON.parse(row.tailscale_config) as TailscaleConfig) : createDefaultTailscaleConfig(),
		clashTemplate: row.clash_template,
		singBoxTemplate: row.sing_box_template,
		singBoxSelectorTags: JSON.parse(row.sing_box_selector_tags),
		updatedAt: row.updated_at,
	};
}

export function validateConfig(value: unknown): AppConfig {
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
	if (typeof input.tailscaleAdmiralAuthKey !== 'string' || input.tailscaleAdmiralAuthKey.trim().length > 512) {
		throw new Error('Tailscale Admiral Key 不能超过 512 个字符');
	}
	const tailscaleAdmiralAuthKey = input.tailscaleAdmiralAuthKey.trim();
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
		...singBox.outbounds.map((outbound: any) => outbound?.tag),
		...singBox.endpoints.map((endpoint: any) => endpoint?.tag),
	]);
	if (singBoxSelectorTags.some((tag) => reservedTags.has(tag))) throw new Error('sing-box 代理分组不能与 direct、tailscale 或模板中的出站、端点名称重复');
	const localProxyReservedTags = new Set([...reservedTags, 'Proxy', ...singBoxSelectorTags]);
	const tailscaleConfig = validateTailscaleConfig(input.tailscaleConfig, localProxyReservedTags);
	const route = singBox.route as { rules?: unknown } | undefined;
	if (!route || !Array.isArray(route.rules)) throw new Error('sing-box 模板必须包含 route.rules 数组');
	return {
		providers,
		extraNodes: input.extraNodes,
		tailscaleAuthKey,
		tailscaleAdmiralAuthKey,
		tailscaleConfig,
		clashTemplate: input.clashTemplate,
		singBoxTemplate: input.singBoxTemplate,
		singBoxSelectorTags,
		updatedAt: null,
	};
}

export async function saveConfig(env: Env, config: AppConfig): Promise<AppConfig> {
	const updatedAt = new Date().toISOString();
	await env.DB.prepare(
		`INSERT INTO app_config (id, providers, extra_nodes, tailscale_auth_key, tailscale_admiral_auth_key, tailscale_config, clash_template, sing_box_template, sing_box_selector_tags, updated_at)
		 VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?)
		 ON CONFLICT(id) DO UPDATE SET providers = excluded.providers, extra_nodes = excluded.extra_nodes,
		 tailscale_auth_key = excluded.tailscale_auth_key, tailscale_admiral_auth_key = excluded.tailscale_admiral_auth_key,
		 tailscale_config = excluded.tailscale_config,
		 clash_template = excluded.clash_template, sing_box_template = excluded.sing_box_template, sing_box_selector_tags = excluded.sing_box_selector_tags, updated_at = excluded.updated_at`,
	)
		.bind(
			JSON.stringify(config.providers),
			config.extraNodes,
			config.tailscaleAuthKey,
			config.tailscaleAdmiralAuthKey,
			JSON.stringify(config.tailscaleConfig),
			config.clashTemplate,
			config.singBoxTemplate,
			JSON.stringify(config.singBoxSelectorTags),
			updatedAt,
		)
		.run();
	return { ...config, updatedAt };
}
