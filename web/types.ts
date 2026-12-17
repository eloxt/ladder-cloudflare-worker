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
