import YAML from 'js-yaml';
import { parseConfig } from '../proxies';
import type { AppConfig } from '../types';

export async function handleClash(config: AppConfig): Promise<Response> {
	const proxies = await parseConfig(config.providers, config.extraNodes);
	return new Response(YAML.dump({ proxies }), {
		headers: { 'Content-Type': 'text/plain;charset=utf-8' },
	});
}

export function handleClashTemplate(config: AppConfig): Response {
	return new Response(config.clashTemplate, {
		headers: {
			'Cache-Control': 'no-store',
			'Content-Type': 'text/yaml;charset=utf-8',
		},
	});
}
