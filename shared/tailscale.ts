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
	advertiseExitNode?: boolean;
	exitNode?: string;
	advertiseRoutes?: string[];
	dnsDomains?: string[];
	dnsServer?: string;
	localProxy?: LocalProxyConfig;
}

export interface TailscaleNetwork {
	homeSubnet: string;
	homeWifiSsid: string;
	devices: SingBoxDeviceProfile[];
}

export interface TailscaleUser extends TailscaleNetwork {
	name: string;
	subscriptionPath: string;
	authKey: string;
	allowUnlistedDevices: boolean;
	preferTailnetRoutes: boolean;
}

export interface TailscaleConfig extends TailscaleNetwork {
	users: TailscaleUser[];
}
