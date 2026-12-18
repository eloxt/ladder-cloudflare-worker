import { parseConfig } from '../proxies';
import type { AppConfig, ProxyNode, TailscaleNetwork, TailscaleUser, SingBoxDeviceProfile } from '../types';

function buildTls(node: ProxyNode, enabled: boolean) {
	if (!enabled) return undefined;
	const tls: Record<string, any> = { enabled: true, server_name: node.sni || node.servername, insecure: node['skip-cert-verify'] || undefined };
	if (node['client-fingerprint']) tls.utls = { enabled: true, fingerprint: node['client-fingerprint'] };
	if (node['reality-opts']?.['public-key']) {
		tls.reality = { enabled: true, public_key: node['reality-opts']['public-key'], short_id: node['reality-opts']['short-id'] };
	}
	return tls;
}

function buildTransport(node: ProxyNode) {
	if (node.network === 'ws') return { type: 'ws', path: node['ws-opts']?.path, headers: node['ws-opts']?.headers };
	if (node.network === 'grpc') return { type: 'grpc', service_name: node['grpc-opts']?.['grpc-service-name'] };
	return undefined;
}

function convertToSingBox(node: ProxyNode) {
	if (node.type === 'vless') {
		return {
			type: 'vless', tag: node.name, server: node.server, server_port: node.port, uuid: node.uuid, flow: node.flow,
			tls: buildTls(node, node.tls === true || Boolean(node.sni || node.servername || node['reality-opts'])), transport: buildTransport(node),
		};
	}
	if (node.type === 'anytls') {
		return {
			type: 'anytls', tag: node.name, server: node.server, server_port: node.port, password: node.password, tls: buildTls(node, true),
		};
	}
	return { type: 'trojan', tag: node.name, server: node.server, server_port: node.port, password: node.password, tls: buildTls(node, true) };
}

function allocateUniqueTag(items: Array<{ tag?: string }>, preferredTag: string): string {
	let candidate = preferredTag;
	for (let suffix = 2; items.some((item) => item?.tag === candidate); suffix++) {
		candidate = `${preferredTag}-${suffix}`;
	}
	return candidate;
}

function applyRouterConfiguration(template: any): void {
	const inbounds = (template.inbounds ??= []);
	const tunInbound = inbounds.find((inbound: any) => inbound?.type === 'tun');
	if (tunInbound) tunInbound.auto_redirect = true;
	if (!inbounds.some((inbound: any) => inbound?.tag === 'dns-in')) {
		inbounds.push({ type: 'direct', tag: 'dns-in', listen: '::', listen_port: 53 });
	}
}

function applyApiSecurity(template: any): void {
	if (!Array.isArray(template.services)) return;
	for (const service of template.services) {
		if (service?.type === 'api') {
			service.listen = '127.0.0.1';
		}
	}
}

function applyTailscaleConfiguration(
	template: any,
	device: SingBoxDeviceProfile,
	network: TailscaleNetwork,
	authKey: string,
	preferTailnetRoutes: boolean,
): void {
	const endpointTag = 'tailscale';
	const localProxy = device.localProxy?.enabled ? device.localProxy : undefined;
	const hasLocalProxyDomains = Boolean(localProxy && localProxy.domains.length > 0 && localProxy.fakeIpRange);

	const advertiseRoutes = [...(device.advertiseRoutes ?? [])];
	if (hasLocalProxyDomains && localProxy && !advertiseRoutes.includes(localProxy.fakeIpRange)) {
		advertiseRoutes.push(localProxy.fakeIpRange);
	}

	template.endpoints.push({
		type: 'tailscale',
		tag: endpointTag,
		auth_key: authKey,
		hostname: `${device.hostname}-sing-box`,
		accept_routes: true,
		...(advertiseRoutes.length > 0 ? { advertise_routes: advertiseRoutes } : {}),
		...(device.advertiseExitNode ? { advertise_exit_node: true } : {}),
		...(device.exitNode ? { exit_node: device.exitNode, exit_node_allow_lan_access: true } : {}),
	});

	if (localProxy) {
		template.outbounds.push({
			type: 'http',
			tag: localProxy.tag,
			server: '127.0.0.1',
			server_port: localProxy.port,
		});
	}

	const ownCidrs = new Set(advertiseRoutes);
	const corpPeerCidrs = new Set<string>();
	const generalTailscaleCidrs = new Set<string>(['100.64.0.0/10', 'fd7a:115c:a1e0::/48']);
	const peerDomains = new Set<string>();

	if (!preferTailnetRoutes) {
		for (const peer of network.devices) {
			if (!peer.tailscaleEnabled || peer.slug === device.slug) continue;
			const peerLocalProxy = peer.localProxy?.enabled ? peer.localProxy : undefined;
			const isCorpGatewayPeer = Boolean((peer.dnsDomains && peer.dnsDomains.length > 0) || peerLocalProxy);
			const targetCidrSet = isCorpGatewayPeer ? corpPeerCidrs : generalTailscaleCidrs;
			for (const cidr of peer.advertiseRoutes ?? []) {
				if (!ownCidrs.has(cidr)) targetCidrSet.add(cidr);
			}
			if (peerLocalProxy && peerLocalProxy.domains.length > 0 && peerLocalProxy.fakeIpRange && !ownCidrs.has(peerLocalProxy.fakeIpRange)) {
				corpPeerCidrs.add(peerLocalProxy.fakeIpRange);
			}
			for (const domain of peer.dnsDomains ?? []) peerDomains.add(domain);
			if (peerLocalProxy) {
				for (const domain of peerLocalProxy.domains) peerDomains.add(domain);
			}
		}
		if (network.homeSubnet && !ownCidrs.has(network.homeSubnet) && !corpPeerCidrs.has(network.homeSubnet)) {
			generalTailscaleCidrs.add(network.homeSubnet);
		}
	}

	const hasHgjGroup = !preferTailnetRoutes && (corpPeerCidrs.size > 0 || peerDomains.size > 0);
	if (hasHgjGroup) {
		template.outbounds.push({
			tag: 'HGJ',
			type: 'selector',
			outbounds: [endpointTag, 'direct'],
			default: endpointTag,
			interrupt_exist_connections: true,
		});
	}

	const dns = (template.dns ??= {});
	const servers = (dns.servers ??= []);
	if (servers.length === 0) servers.push({ type: 'local', tag: 'local' });

	const existingTailscaleDns = servers.find(
		(server: any) => server?.type === 'tailscale' && server.endpoint === endpointTag && server.tag,
	);
	let tailscaleDnsTag = existingTailscaleDns?.tag ?? allocateUniqueTag(servers, 'tailscale-dns');
	if (!existingTailscaleDns) {
		servers.push({ type: 'tailscale', tag: tailscaleDnsTag, endpoint: endpointTag });
	}

	let internalDnsTag: string | undefined;
	const needsInternalDns = Boolean((device.dnsDomains && device.dnsDomains.length > 0) || (localProxy && localProxy.processPathRegex.length > 0));
	if (needsInternalDns) {
		if (device.dnsServer) {
			const existingCorpDns = servers.find(
				(server: any) => server?.type === 'udp' && server.server === device.dnsServer && server.detour === 'direct' && server.tag,
			);
			internalDnsTag = existingCorpDns?.tag ?? allocateUniqueTag(servers, 'corp-dns');
			if (!existingCorpDns) {
				servers.push({ type: 'udp', tag: internalDnsTag, server: device.dnsServer, detour: 'direct' });
			}
		} else {
			const existingLocalDns = servers.find((server: any) => server?.type === 'local' && server.tag);
			internalDnsTag = existingLocalDns?.tag ?? allocateUniqueTag(servers, 'local');
			if (!existingLocalDns) {
				servers.push({ type: 'local', tag: internalDnsTag });
			}
		}
	}

	const existingFakeIp = servers.find((server: any) => server?.type === 'fakeip' && server.tag);
	let fakeIpServerTag: string | undefined = existingFakeIp?.tag;
	if (hasLocalProxyDomains && localProxy) {
		if (existingFakeIp) {
			existingFakeIp.inet4_range = localProxy.fakeIpRange;
			fakeIpServerTag = existingFakeIp.tag;
		} else {
			fakeIpServerTag = allocateUniqueTag(servers, 'fake-ip-dns-server');
			servers.push({ type: 'fakeip', tag: fakeIpServerTag, inet4_range: localProxy.fakeIpRange });
		}
	}

	const useExitNodeHgjDomains = Boolean(hasHgjGroup && device.exitNode && peerDomains.size > 0);
	const dnsRules: any[] = [];
	if (localProxy && localProxy.processPathRegex.length > 0 && internalDnsTag) {
		dnsRules.push({ process_path_regex: localProxy.processPathRegex, action: 'route', server: internalDnsTag });
	}
	if (hasLocalProxyDomains && localProxy && fakeIpServerTag) {
		dnsRules.push(
			{ domain_suffix: localProxy.domains, query_type: ['A'], action: 'route', server: fakeIpServerTag, rewrite_ttl: 1 },
			{ domain_suffix: localProxy.domains, query_type: ['AAAA'], action: 'predefined', rcode: 'NOERROR' },
		);
	}
	if (device.dnsDomains && device.dnsDomains.length > 0 && internalDnsTag) {
		dnsRules.push({ domain_suffix: device.dnsDomains, action: 'route', server: internalDnsTag });
	}
	if (useExitNodeHgjDomains && fakeIpServerTag) {
		dnsRules.push({
			domain_suffix: [...peerDomains],
			query_type: ['A', 'AAAA'],
			action: 'route',
			server: fakeIpServerTag,
			rewrite_ttl: 1,
		});
	}
	dnsRules.push({ preferred_by: tailscaleDnsTag, action: 'route', server: tailscaleDnsTag });
	(dns.rules ??= []).unshift(...dnsRules);

	const routeRules: any[] = [];
	if (localProxy) {
		if (localProxy.processPathRegex.length > 0) {
			routeRules.push({ process_path_regex: localProxy.processPathRegex, outbound: 'direct' });
		}
		routeRules.push({
			inbound: [endpointTag],
			port: [localProxy.port],
			action: 'route',
			outbound: 'direct',
			override_address: '127.0.0.1',
		});
		if (localProxy.domains.length > 0) {
			routeRules.push({ domain_suffix: localProxy.domains, outbound: localProxy.tag });
		}
		if (localProxy.cidrs.length > 0) {
			routeRules.push({ ip_cidr: localProxy.cidrs, outbound: localProxy.tag });
		}
	}

	if (device.advertiseRoutes && device.advertiseRoutes.length > 0) {
		routeRules.push({ ip_cidr: device.advertiseRoutes, outbound: 'direct' });
	}

	const subnet = network.homeSubnet;
	const advertisesSubnet = Boolean(subnet && device.advertiseRoutes?.includes(subnet));
	if (subnet && !advertisesSubnet && !preferTailnetRoutes && network.homeWifiSsid) {
		routeRules.push({
			type: 'logical',
			mode: 'and',
			rules: [{ ip_cidr: subnet }, { wifi_ssid: network.homeWifiSsid }],
			outbound: 'direct',
		});
	}

	if (preferTailnetRoutes) {
		routeRules.push({ preferred_by: endpointTag, action: 'route', outbound: endpointTag });
		if (subnet && !advertisesSubnet) {
			routeRules.push({ ip_cidr: subnet, outbound: endpointTag });
		}
	} else {
		routeRules.push({ domain_suffix: ['.ts.net'], outbound: endpointTag });
		if (useExitNodeHgjDomains) {
			routeRules.push({ domain_suffix: [...peerDomains], outbound: 'HGJ' });
		} else if (peerDomains.size > 0) {
			routeRules.push({
				domain_suffix: [...peerDomains],
				action: 'resolve',
				server: tailscaleDnsTag,
				strategy: 'prefer_ipv4',
			});
		}
		if (corpPeerCidrs.size > 0) {
			routeRules.push({ ip_cidr: [...corpPeerCidrs], outbound: 'HGJ' });
		}
		routeRules.push({ ip_cidr: [...generalTailscaleCidrs], outbound: endpointTag });
	}

	const firstRoutingRule = template.route.rules.findIndex(
		(rule: any) => rule?.action !== 'sniff' && rule?.action !== 'hijack-dns',
	);
	const routeIndex = firstRoutingRule === -1 ? template.route.rules.length : firstRoutingRule;
	template.route.rules.splice(routeIndex, 0, ...routeRules);
}

export async function handleSingBox(config: AppConfig, deviceSlug?: string, user?: TailscaleUser): Promise<Response> {
	const network = user ?? config.tailscaleConfig;
	let device: SingBoxDeviceProfile | undefined;
	if (deviceSlug) {
		device = network.devices.find((item) => item.slug === deviceSlug);
		if (!device && user?.allowUnlistedDevices) {
			device = { slug: deviceSlug, hostname: deviceSlug, tailscaleEnabled: true };
		}
		if (!device) return new Response('Not Found', { status: 404 });
	}

	const proxies = await parseConfig(config.providers, config.extraNodes);
	const template = JSON.parse(config.singBoxTemplate);

	if (device?.isRouter) applyRouterConfiguration(template);
	if (device?.lockApiToLocalhost) applyApiSecurity(template);
	if (device?.tailscaleEnabled) {
		const tailscaleAuthKey = user ? user.authKey : config.tailscaleAuthKey;
		if (!tailscaleAuthKey) {
			return new Response('Tailscale Auth Key is not configured', { status: 500 });
		}
		applyTailscaleConfiguration(template, device, network, tailscaleAuthKey, user?.preferTailnetRoutes ?? false);
	}

	const outboundTags = ['direct'];
	for (const proxy of proxies) {
		const outbound = convertToSingBox(proxy);
		template.outbounds.push(outbound);
		outboundTags.push(outbound.tag);
	}
	template.outbounds.push({ type: 'direct', tag: 'direct', domain_resolver: 'local' });
	for (const tag of new Set(['Proxy', ...config.singBoxSelectorTags])) {
		template.outbounds.push({ tag, type: 'selector', outbounds: outboundTags, interrupt_exist_connections: true });
	}
	return new Response(JSON.stringify(template, null, 2), {
		headers: { 'Content-Type': 'text/plain;charset=utf-8', 'Cache-Control': 'no-store' },
	});
}
