import type { SubscriptionPaths } from '../shared/subscription-paths';
import type { TailscaleConfig } from '../shared/tailscale';

export type { LocalProxyConfig, SingBoxDeviceProfile, TailscaleConfig, TailscaleNetwork, TailscaleUser } from '../shared/tailscale';

export interface Env {
	ASSETS: Fetcher;
	DB: D1Database;
	ADMIN_PASSWORD?: string;
}

export interface ProviderConfig {
	id: string;
	name: string;
	url: string;
	enabled: boolean;
	addFlag?: boolean;
}

export interface AppConfig {
	subscriptionPaths: SubscriptionPaths;
	providers: ProviderConfig[];
	extraNodes: string;
	tailscaleAuthKey: string;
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
