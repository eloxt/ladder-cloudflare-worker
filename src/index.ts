import { loadConfig } from './config';
import { handleAdmin } from './handlers/admin';
import { handleSingBox } from './handlers/sing-box';
import { handleClash, handleClashTemplate } from './handlers/subscription';
import type { Env } from './types';

export default {
	async fetch(request: Request, env: Env): Promise<Response> {
		const path = new URL(request.url).pathname;
		if (path === '/admin' || path.startsWith('/admin/')) return handleAdmin(request, env, path.slice('/admin'.length));
		if (path === '/' || path === '/index.html') return new Response('Not Found', { status: 404 });

		const config = await loadConfig(env);
		const paths = config.subscriptionPaths;
		if (path === paths.clash) return handleClash(config);
		if (path === paths.clashTemplate) return handleClashTemplate(config);
		if (path === paths.singBox) return handleSingBox(config);
		if (path.startsWith(`${paths.singBox}/`)) {
			const slug = path.slice(paths.singBox.length + 1);
			if (slug && !slug.includes('/')) return handleSingBox(config, slug);
		}
		for (const user of config.tailscaleConfig.users) {
			if (!path.startsWith(`${user.subscriptionPath}/`)) continue;
			const device = path.slice(user.subscriptionPath.length + 1);
			if (device && !device.includes('/')) return handleSingBox(config, device, user);
		}
		return new Response('Not Found', { status: 404 });
	},
};
