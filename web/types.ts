import type { SubscriptionPaths } from '../shared/subscription-paths';
import type { TailscaleConfig } from '../shared/tailscale';

export type { LocalProxyConfig, SingBoxDeviceProfile, TailscaleConfig, TailscaleNetwork, TailscaleUser } from '../shared/tailscale';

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
