import { useState } from 'react';
import type { LocalProxyConfig, SingBoxDeviceProfile, TailscaleConfig, TailscaleNetwork, TailscaleUser } from './types';

interface Props {
	authKey: string;
	tailscaleConfig: TailscaleConfig;
	onAuthKeyChange: (value: string) => void;
	onTailscaleConfigChange: (value: TailscaleConfig) => void;
}

export function TailscaleEditor({ authKey, tailscaleConfig, onAuthKeyChange, onTailscaleConfigChange }: Props) {
	const [selectedIndex, setSelectedIndex] = useState(-1);
	const { users } = tailscaleConfig;
	const user = users[selectedIndex];

	function addUser() {
		onTailscaleConfigChange({
			...tailscaleConfig,
			users: [...users, {
				name: `用户 ${users.length + 1}`,
				subscriptionPath: `/sing-box/${crypto.randomUUID()}`,
				authKey: '',
				homeSubnet: '',
				homeWifiSsid: '',
				devices: [],
				allowUnlistedDevices: false,
				preferTailnetRoutes: false,
			}],
		});
		setSelectedIndex(users.length);
	}

	function updateUser(changes: Partial<TailscaleUser>) {
		onTailscaleConfigChange({
			...tailscaleConfig,
			users: users.map((item, index) => index === selectedIndex ? { ...item, ...changes } : item),
		});
	}

	return (
		<div className="tailscale-editor">
			<section className="ts-section">
				<div className="ts-section-head">
					<h2>用户</h2>
					<button className="secondary" type="button" onClick={addUser}>新增用户</button>
				</div>
				<div className="ts-field">
					<label htmlFor="tailscale-user">当前用户</label>
					<select id="tailscale-user" className="field" value={user ? selectedIndex : -1} onChange={(event) => setSelectedIndex(Number(event.target.value))}>
						<option value={-1}>默认用户</option>
						{users.map((item, index) => <option key={index} value={index}>{item.name || '未命名用户'}</option>)}
					</select>
				</div>
				{user && (
					<div className="tailscale-user-settings">
						<div className="ts-grid-2">
							<div className="ts-field">
								<label htmlFor="tailscale-user-name">用户名称</label>
								<input id="tailscale-user-name" className="field" value={user.name} onChange={(event) => updateUser({ name: event.target.value })} />
							</div>
							<div className="ts-field">
								<label htmlFor="tailscale-user-path">订阅前缀</label>
								<input
									id="tailscale-user-path"
									className="field"
									spellCheck={false}
									autoCapitalize="none"
									autoComplete="off"
									value={user.subscriptionPath}
									onChange={(event) => updateUser({ subscriptionPath: event.target.value })}
								/>
							</div>
						</div>
						<label className="checkbox-pill">
							<input type="checkbox" checked={user.allowUnlistedDevices} onChange={(event) => updateUser({ allowUnlistedDevices: event.target.checked })} />
							允许未登记的设备使用该前缀订阅
						</label>
						<label className="checkbox-pill">
							<input type="checkbox" checked={user.preferTailnetRoutes} onChange={(event) => updateUser({ preferTailnetRoutes: event.target.checked })} />
							按 Tailscale 路由表匹配流量
						</label>
						<button className="remove-button" type="button" onClick={() => {
							onTailscaleConfigChange({ ...tailscaleConfig, users: users.filter((_, index) => index !== selectedIndex) });
							setSelectedIndex(-1);
						}}>删除用户</button>
					</div>
				)}
			</section>
			<TailscaleNetworkEditor
				key={selectedIndex}
				authKey={user ? user.authKey : authKey}
				network={user ?? tailscaleConfig}
				preferTailnetRoutes={user?.preferTailnetRoutes ?? false}
				onAuthKeyChange={user ? (value) => updateUser({ authKey: value }) : onAuthKeyChange}
				onNetworkChange={(changes) => user ? updateUser(changes) : onTailscaleConfigChange({ ...tailscaleConfig, ...changes })}
			/>
		</div>
	);
}

function linesToArray(text: string): string[] {
	return text.split('\n');
}

function arrayToLines(items?: string[]): string {
	return (items ?? []).join('\n');
}

function createDefaultLocalProxy(): LocalProxyConfig {
	return {
		enabled: true,
		tag: 'ioa-http',
		port: 12639,
		fakeIpRange: '10.254.0.0/16',
		processPathRegex: ['(?i).*iOA.*'],
		domains: [],
		cidrs: [],
	};
}

function TailscaleNetworkEditor({
	authKey,
	network,
	preferTailnetRoutes,
	onAuthKeyChange,
	onNetworkChange,
}: {
	authKey: string;
	network: TailscaleNetwork;
	preferTailnetRoutes: boolean;
	onAuthKeyChange: (value: string) => void;
	onNetworkChange: (changes: Partial<TailscaleNetwork>) => void;
}) {
	const [authKeyVisible, setAuthKeyVisible] = useState(false);
	const [expandedSlug, setExpandedSlug] = useState<string | null>(null);

	function updateDevice(index: number, changes: Partial<SingBoxDeviceProfile>) {
		const devices = network.devices.map((device, i) => (i === index ? { ...device, ...changes } : device));
		onNetworkChange({ devices });
	}

	function updateLocalProxy(index: number, changes: Partial<LocalProxyConfig>) {
		const current = network.devices[index]?.localProxy ?? createDefaultLocalProxy();
		updateDevice(index, { localProxy: { ...current, ...changes } });
	}

	function addDevice() {
		const baseSlug = `device-${network.devices.length + 1}`;
		const next: SingBoxDeviceProfile = {
			slug: baseSlug,
			hostname: baseSlug,
			tailscaleEnabled: true,
		};
		onNetworkChange({ devices: [...network.devices, next] });
		setExpandedSlug(baseSlug);
	}

	function removeDevice(index: number) {
		onNetworkChange({ devices: network.devices.filter((_, i) => i !== index) });
	}

	return (
		<>
			<section className="ts-section">
				<h2>Auth Key</h2>
				<div className="secret-fields">
					<div className="secret-field">
						<label htmlFor="tailscale-auth-key">Tailscale Auth Key</label>
						<div className="secret-input">
							<input
								id="tailscale-auth-key"
								className="field"
								type={authKeyVisible ? 'text' : 'password'}
								autoComplete="off"
								spellCheck={false}
								value={authKey}
								onChange={(event) => onAuthKeyChange(event.target.value)}
							/>
							<button
								className="text-button reveal-button"
								type="button"
								aria-pressed={authKeyVisible}
								onClick={() => setAuthKeyVisible((current) => !current)}
							>
								{authKeyVisible ? '隐藏' : '显示'}
							</button>
						</div>
						<p className="field-help">用于当前用户下启用 Tailscale 的设备。</p>
					</div>
				</div>
			</section>

			<section className="ts-section">
				<h2>网络基础参数</h2>
				<div className="ts-grid-2">
					<div className="ts-field">
						<label htmlFor="ts-home-subnet">家庭内网网段</label>
						<input
							id="ts-home-subnet"
							className="field"
							spellCheck={false}
							placeholder="10.1.1.0/24"
							value={network.homeSubnet}
							onChange={(event) => onNetworkChange({ homeSubnet: event.target.value })}
						/>
					</div>
					{!preferTailnetRoutes && (
						<div className="ts-field">
							<label htmlFor="ts-home-wifi">家庭直连 Wi-Fi SSID</label>
							<input
								id="ts-home-wifi"
								className="field"
								spellCheck={false}
								placeholder="Eloxt"
								value={network.homeWifiSsid}
								onChange={(event) => onNetworkChange({ homeWifiSsid: event.target.value })}
							/>
						</div>
					)}
				</div>
				<p className="field-help">
					设备会直连自己广播的网段，避免流量回环。
					{!preferTailnetRoutes && '其他设备连入配置的家庭 Wi-Fi 时直连家庭内网，在外网时经 Tailscale 访问。'}
				</p>
			</section>

			<section className="ts-section">
				<div className="ts-section-head">
					<div>
						<h2>设备能力配置</h2>
						<p className="field-help" style={{ marginTop: 4 }}>
							在当前用户的订阅前缀后追加 <code>/&lt;设备路径&gt;</code>，即可获取该设备的配置。
						</p>
					</div>
					<button className="secondary" type="button" onClick={addDevice}>新增设备</button>
				</div>

				<div className="device-list">
					{network.devices.map((device, index) => {
						const expanded = expandedSlug === device.slug;
						const localProxy = device.localProxy;
						const proxyEnabled = Boolean(localProxy?.enabled);
						const badges: string[] = [];
						if (device.isRouter) badges.push('路由');
						if (device.advertiseExitNode) badges.push('Exit Node');
						if (device.exitNode) badges.push(`Exit → ${device.exitNode}`);
						if (device.advertiseRoutes && device.advertiseRoutes.filter(Boolean).length > 0) {
							badges.push(`Subnet (${device.advertiseRoutes.filter(Boolean).length})`);
						}
						if (device.dnsDomains && device.dnsDomains.filter(Boolean).length > 0) badges.push('内网 DNS');
						if (proxyEnabled) badges.push(`本地代理 :${localProxy?.port}`);
						if (device.lockApiToLocalhost) badges.push('面板锁本机');
						const exitNodeCandidates = network.devices.filter(
							(peer) => peer.tailscaleEnabled && peer.advertiseExitNode && peer.slug !== device.slug,
						);

						return (
							<div key={index} className="device-card">
								<div className="device-summary">
									<div className="device-title">
										<strong>/{device.slug || '(未命名)'}</strong>
										<span className="device-hostname">{device.hostname}-sing-box</span>
										<div className="device-badges">
											{!device.tailscaleEnabled && <span className="badge muted">无 Tailscale</span>}
											{badges.map((badge) => (
												<span key={badge} className="badge">{badge}</span>
											))}
										</div>
									</div>
									<div className="device-actions">
										<button
											className="text-button"
											type="button"
											onClick={() => setExpandedSlug(expanded ? null : device.slug)}
										>
											{expanded ? '收起' : '编辑'}
										</button>
										<button className="remove-button" type="button" onClick={() => removeDevice(index)}>
											删除
										</button>
									</div>
								</div>

								{expanded && (
									<div className="device-body">
										<div className="ts-grid-2">
											<div className="ts-field">
												<label>订阅路径（slug）</label>
												<input
													className="field"
													spellCheck={false}
													value={device.slug}
													onChange={(event) => {
														const nextSlug = event.target.value;
														updateDevice(index, { slug: nextSlug });
														setExpandedSlug(nextSlug);
													}}
												/>
											</div>
											<div className="ts-field">
												<label>Tailscale 主机名前缀</label>
												<input
													className="field"
													spellCheck={false}
													value={device.hostname}
													onChange={(event) => updateDevice(index, { hostname: event.target.value })}
												/>
											</div>
										</div>

										<div className="ts-toggles">
											<label className="checkbox-pill">
												<input
													type="checkbox"
													checked={device.tailscaleEnabled}
													onChange={(event) => updateDevice(index, { tailscaleEnabled: event.target.checked })}
												/>
												<span>启用 Tailscale</span>
											</label>
											{device.tailscaleEnabled && (
												<label className="checkbox-pill">
													<input
														type="checkbox"
														checked={Boolean(device.advertiseExitNode)}
														onChange={(event) =>
															updateDevice(index, {
																advertiseExitNode: event.target.checked,
																...(event.target.checked ? { exitNode: '' } : {}),
															})
														}
													/>
													<span>作为 Exit Node（advertise_exit_node）</span>
												</label>
											)}
											<label className="checkbox-pill">
												<input
													type="checkbox"
													checked={Boolean(device.isRouter)}
													onChange={(event) => updateDevice(index, { isRouter: event.target.checked })}
												/>
												<span>路由器模式（auto_redirect + dns-in）</span>
											</label>
											<label className="checkbox-pill">
												<input
													type="checkbox"
													checked={Boolean(device.lockApiToLocalhost)}
													onChange={(event) => updateDevice(index, { lockApiToLocalhost: event.target.checked })}
												/>
												<span>API 面板仅监听 127.0.0.1</span>
											</label>
										</div>

										{device.tailscaleEnabled && (
											<>
												{!device.advertiseExitNode && (
													<div className="ts-field">
														<label>指定 Exit Node（可选，用于 HGJ 分组走公司出口）</label>
														<select
															className="field"
															value={device.exitNode ?? ''}
															onChange={(event) => updateDevice(index, { exitNode: event.target.value })}
														>
															<option value="">不使用 Exit Node</option>
															{exitNodeCandidates.map((peer) => {
																const peerNodeName = `${peer.hostname}-sing-box`;
																return (
																	<option key={peer.slug} value={peerNodeName}>
																		/{peer.slug} ({peerNodeName})
																	</option>
																);
															})}
															{device.exitNode &&
																!exitNodeCandidates.some((peer) => `${peer.hostname}-sing-box` === device.exitNode) && (
																	<option value={device.exitNode}>{device.exitNode}（自定义）</option>
																)}
														</select>
														<p className="field-help">
															先在网关设备（如 <code>/mini</code>）勾选「作为 Exit Node」并在 Tailscale 控制台批准，再在此选择；选中后所有公司域名自动走 <code>HGJ</code> 分组（默认 <code>tailscale</code>，<code>mini</code> 离线切 <code>direct</code> 且不卡 DNS），日常公网仍走本地分流。
														</p>
													</div>
												)}
												<div className="ts-grid-2">
													<div className="ts-field">
														<label>广播网段（advertise_routes，每行一个 CIDR）</label>
														<textarea
															className="field mono-textarea"
															rows={3}
															spellCheck={false}
															placeholder={'10.10.10.0/24\n150.158.238.250/32'}
															value={arrayToLines(device.advertiseRoutes)}
															onChange={(event) => updateDevice(index, { advertiseRoutes: linesToArray(event.target.value) })}
														/>
													</div>
													<div className="ts-field">
														<label>本机内网域名（dnsDomains，每行一个后缀）</label>
														<textarea
															className="field mono-textarea"
															rows={3}
															spellCheck={false}
															placeholder={'hgj.net\nhgj.com'}
															value={arrayToLines(device.dnsDomains)}
															onChange={(event) => updateDevice(index, { dnsDomains: linesToArray(event.target.value) })}
														/>
													</div>
												</div>

												<div className="ts-field">
													<label>内网 DNS 服务器 IP（可选，留空默认使用本机 local DNS）</label>
													<input
														className="field"
														spellCheck={false}
														placeholder="留空自动使用系统 DHCP DNS，或填写如 10.10.10.53"
														value={device.dnsServer ?? ''}
														onChange={(event) => updateDevice(index, { dnsServer: event.target.value })}
													/>
												</div>

												<div className="local-proxy-box">
													<label className="checkbox-pill">
														<input
															type="checkbox"
															checked={proxyEnabled}
															onChange={(event) => {
																if (event.target.checked) {
																	updateDevice(index, {
																		localProxy: localProxy ? { ...localProxy, enabled: true } : createDefaultLocalProxy(),
																	});
																} else if (localProxy) {
																	updateDevice(index, { localProxy: { ...localProxy, enabled: false } });
																}
															}}
														/>
														<span>启用本地 HTTP 代理网关（如腾讯 iOA）</span>
													</label>

													{proxyEnabled && localProxy && (
														<div className="local-proxy-fields">
															<div className="ts-grid-3">
																<div className="ts-field">
																	<label>出站名称（tag）</label>
																	<input
																		className="field"
																		spellCheck={false}
																		value={localProxy.tag}
																		onChange={(event) => updateLocalProxy(index, { tag: event.target.value })}
																	/>
																</div>
																<div className="ts-field">
																	<label>本机代理端口</label>
																	<input
																		className="field"
																		type="number"
																		min={1}
																		max={65535}
																		value={localProxy.port}
																		onChange={(event) => updateLocalProxy(index, { port: Number(event.target.value) || 0 })}
																	/>
																</div>
																<div className="ts-field">
																	<label>网关专属 FakeIP 网段</label>
																	<input
																		className="field"
																		spellCheck={false}
																		placeholder="10.254.0.0/16"
																		value={localProxy.fakeIpRange}
																		onChange={(event) => updateLocalProxy(index, { fakeIpRange: event.target.value })}
																	/>
																</div>
															</div>
															<div className="ts-grid-3">
																<div className="ts-field">
																	<label>代理域名后缀（每行一个）</label>
																	<textarea
																		className="field mono-textarea"
																		rows={3}
																		spellCheck={false}
																		placeholder={'oa.hgj.com\ncore.hgj.net'}
																		value={arrayToLines(localProxy.domains)}
																		onChange={(event) => updateLocalProxy(index, { domains: linesToArray(event.target.value) })}
																	/>
																</div>
																<div className="ts-field">
																	<label>代理 IP 网段（每行一个）</label>
																	<textarea
																		className="field mono-textarea"
																		rows={3}
																		spellCheck={false}
																		placeholder={'10.88.0.0/16'}
																		value={arrayToLines(localProxy.cidrs)}
																		onChange={(event) => updateLocalProxy(index, { cidrs: linesToArray(event.target.value) })}
																	/>
																</div>
																<div className="ts-field">
																	<label>防回环放行进程正则（每行一条）</label>
																	<textarea
																		className="field mono-textarea"
																		rows={3}
																		spellCheck={false}
																		placeholder={'(?i).*iOA.*'}
																		value={arrayToLines(localProxy.processPathRegex)}
																		onChange={(event) =>
																			updateLocalProxy(index, { processPathRegex: linesToArray(event.target.value) })
																		}
																	/>
																</div>
															</div>
															<p className="field-help">
																网关会自动广播 FakeIP 网段并在 Tailscale Split DNS 指向本机时，将外部设备对上述域名的访问透明还原域名并转发到 <code>127.0.0.1:{localProxy.port}</code>。
															</p>
														</div>
													)}
												</div>
											</>
										)}
									</div>
								)}
							</div>
						);
					})}
				</div>
			</section>
		</>
	);
}
