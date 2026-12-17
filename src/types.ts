export interface Env {
	ASSETS: Fetcher;
	DB: D1Database;
	ADMIN_PASSWORD?: string;
	DAE_GEOSITE_FILE?: string;
	DAE_GEOIP_FILE?: string;
	DAE_BLOCK_TAGS?: string;
	DAE_DIRECT_TAGS?: string;
}

export interface ProviderConfig {
	id: string;
	name: string;
	url: string;
	enabled: boolean;
	addFlag?: boolean;
}

export interface LocalProxyConfig {
	enabled: boolean;
	tag: string;
	port: number;
	fakeIpRange: string;
	processPathRegex: string[];
	domains: string[];
	cidrs: string[];
}

export interface SingBoxDeviceProfile {
	slug: string;
	hostname: string;
	tailscaleEnabled: boolean;
	isRouter?: boolean;
	lockApiToLocalhost?: boolean;
	advertiseRoutes?: string[];
	dnsDomains?: string[];
	dnsServer?: string;
	localProxy?: LocalProxyConfig;
}

export interface TailscaleConfig {
	homeSubnet: string;
	homeWifiSsid: string;
	admiralSubnet: string;
	devices: SingBoxDeviceProfile[];
}

export interface AppConfig {
	providers: ProviderConfig[];
	extraNodes: string;
	tailscaleAuthKey: string;
	tailscaleAdmiralAuthKey: string;
	tailscaleConfig: TailscaleConfig;
	clashTemplate: string;
	singBoxTemplate: string;
	singBoxSelectorTags: string[];
	updatedAt: string | null;
}

export interface ProxyNode {
	name: string;
	type: string;
	server: string;
	port: number;
	password?: string;
	uuid?: string;
	sni?: string;
	servername?: string;
	tls?: boolean;
	flow?: string;
	network?: string;
	'ws-opts'?: {
		path?: string;
		headers?: Record<string, string>;
		'max-early-data'?: number;
		'early-data-header-name'?: string;
	};
	'grpc-opts'?: {
		'grpc-service-name'?: string;
	};
	'reality-opts'?: {
		'public-key'?: string;
		'short-id'?: string;
	};
	'client-fingerprint'?: string;
	'skip-cert-verify'?: boolean;
	[key: string]: any;
}
