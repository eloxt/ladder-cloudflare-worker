import { Buffer } from 'node:buffer';
import YAML from 'js-yaml';
import { loadConfig } from '../config';
import { parseConfig } from '../proxies';
import type { Env } from '../types';

export async function handleDaed(env: Env): Promise<Response> {
	const config = await loadConfig(env);
	const proxies = await parseConfig(config.providers, config.extraNodes, true, false);
	const links: string[] = [];
	for (const node of proxies) {
		if (!['ss', 'vmess', 'vless', 'trojan', 'anytls'].includes(node.type)) continue;
		if (!node.server || !Number.isInteger(node.port) || node.port < 1 || node.port > 65535) continue;
		const network = node.network || 'tcp';
		if (!['tcp', 'ws', 'grpc'].includes(network)) continue;
		if (['ss', 'anytls'].includes(node.type) && network !== 'tcp') continue;
		const server = node.server.includes(':') && !node.server.startsWith('[') ? `[${node.server}]` : node.server;
		const name = encodeURIComponent(node.name);
		const sni = node.sni || node.servername;
		const host = node['ws-opts']?.headers?.Host || node['ws-opts']?.headers?.host;
		const path = node['ws-opts']?.path;
		const serviceName = node['grpc-opts']?.['grpc-service-name'];
		// These transport options cannot be represented by dae's node URI parser.
		if (node['ws-opts']?.['max-early-data'] || node['ws-opts']?.['early-data-header-name']) continue;
		if (Object.keys(node['ws-opts']?.headers || {}).some((key) => key.toLowerCase() !== 'host')) continue;

		if (node.type === 'ss') {
			if (!node.cipher || !node.password || node.plugin) continue;
			const auth = Buffer.from(`${node.cipher}:${node.password}`).toString('base64');
			links.push(`ss://${auth}@${server}:${node.port}#${name}`);
			continue;
		}
		if (node.type === 'vmess') {
			if (!node.uuid || Number(node.alterId || 0) !== 0 || node['reality-opts']) continue;
			const vmess = {
				v: '2', ps: node.name, add: node.server, port: String(node.port), id: node.uuid, aid: '0',
				scy: node.cipher || 'auto', net: network, type: 'none', host: host || '',
				path: (network === 'grpc' ? serviceName : path) || '', tls: node.tls ? 'tls' : '',
				sni: sni || '', alpn: node.alpn?.join(','), fp: node['client-fingerprint'],
				allowInsecure: node['skip-cert-verify'] === true,
			};
			links.push(`vmess://${Buffer.from(JSON.stringify(vmess)).toString('base64')}`);
			continue;
		}

		const auth = node.type === 'vless' ? node.uuid : node.password;
		if (!auth) continue;
		const query = new URLSearchParams();
		if (sni) query.set('sni', sni);
		if (node.type === 'vless') {
			// dae's VLESS parser does not read per-node allowInsecure.
			if (node['skip-cert-verify']) continue;
			query.set('encryption', 'none');
			query.set('security', node['reality-opts'] ? 'reality' : node.tls ? 'tls' : 'none');
			if (node.flow) query.set('flow', node.flow);
			if (node['client-fingerprint']) query.set('fp', node['client-fingerprint']);
			if (node.alpn?.length) query.set('alpn', node.alpn.join(','));
			if (node['reality-opts']) {
				if (!node['reality-opts']['public-key']) continue;
				query.set('pbk', node['reality-opts']['public-key']);
				query.set('sid', node['reality-opts']['short-id'] || '');
			}
		} else {
			if (node['reality-opts']) continue;
			if (node['skip-cert-verify']) query.set(node.type === 'anytls' ? 'insecure' : 'allowInsecure', '1');
		}
		if (node.type !== 'anytls') {
			query.set('type', network);
			if (network === 'ws') {
				if (host) query.set('host', host);
				if (path) query.set('path', path);
			}
			if (network === 'grpc' && serviceName) query.set('serviceName', serviceName);
		}
		links.push(`${node.type}://${encodeURIComponent(auth)}@${server}:${node.port}?${query}#${name}`);
	}
	return new Response(Buffer.from(links.join('\n')).toString('base64'), {
		headers: { 'Content-Type': 'text/plain;charset=utf-8', 'Cache-Control': 'no-store' },
	});
}

export async function handleSurge(env: Env): Promise<Response> {
	const config = await loadConfig(env);
	const proxies = await parseConfig(config.providers, config.extraNodes);
	let result = '';
	for (const node of proxies) {
		if (node.type !== 'trojan') continue;
		result += `${node.name}=trojan,${node.server},${node.port},password=${node.password}`;
		if (node.sni) result += `,sni=${node.sni}`;
		if (node.network === 'ws') result += ',ws=true';
		result += '\n';
	}
	return new Response(result, { headers: { 'Content-Type': 'text/plain;charset=utf-8' } });
}

export async function handleClash(env: Env): Promise<Response> {
	const config = await loadConfig(env);
	const proxies = await parseConfig(config.providers, config.extraNodes);
	const template = YAML.load(config.clashTemplate) as Record<string, unknown>;
	template.proxies = proxies;
	return new Response(YAML.dump(template), {
		headers: { 'Content-Type': 'text/plain;charset=utf-8' },
	});
}

export async function handleClashTemplate(env: Env): Promise<Response> {
	const config = await loadConfig(env);
	return new Response(config.clashTemplate, {
		headers: {
			'Cache-Control': 'no-store',
			'Content-Type': 'text/yaml;charset=utf-8',
		},
	});
}
