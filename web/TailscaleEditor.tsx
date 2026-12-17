import { useState } from 'react';
import type { LocalProxyConfig, SingBoxDeviceProfile, TailscaleConfig } from './types';

interface Props {
	authKey: string;
	admiralAuthKey: string;
	tailscaleConfig: TailscaleConfig;
	onAuthKeyChange: (value: string) => void;
	onAdmiralAuthKeyChange: (value: string) => void;
	onTailscaleConfigChange: (value: TailscaleConfig) => void;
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

export function TailscaleEditor({
	authKey,
	admiralAuthKey,
	tailscaleConfig,
	onAuthKeyChange,
	onAdmiralAuthKeyChange,
	onTailscaleConfigChange,
}: Props) {
	const [authKeyVisible, setAuthKeyVisible] = useState(false);
	const [admiralKeyVisible, setAdmiralKeyVisible] = useState(false);
	const [expandedSlug, setExpandedSlug] = useState<string | null>(null);

	function updateTop(changes: Partial<TailscaleConfig>) {
		onTailscaleConfigChange({ ...tailscaleConfig, ...changes });
	}

	function updateDevice(index: number, changes: Partial<SingBoxDeviceProfile>) {
		const devices = tailscaleConfig.devices.map((device, i) => (i === index ? { ...device, ...changes } : device));
		updateTop({ devices });
	}

	function updateLocalProxy(index: number, changes: Partial<LocalProxyConfig>) {
		const current = tailscaleConfig.devices[index]?.localProxy ?? createDefaultLocalProxy();
		updateDevice(index, { localProxy: { ...current, ...changes } });
	}

	function addDevice() {
		const baseSlug = `device-${tailscaleConfig.devices.length + 1}`;
		const next: SingBoxDeviceProfile = {
			slug: baseSlug,
			hostname: baseSlug,
			tailscaleEnabled: true,
		};
		updateTop({ devices: [...tailscaleConfig.devices, next] });
		setExpandedSlug(baseSlug);
	}

	function removeDevice(index: number) {
		updateTop({ devices: tailscaleConfig.devices.filter((_, i) => i !== index) });
	}

	return (
		<div className="tailscale-editor">
			<section className="ts-section">
				<h2>Auth Keys</h2>
				<div className="secret-fields">
					<div className="secret-field">
						<label htmlFor="tailscale-auth-key">默认 Auth key</label>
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
						<p className="field-help">用于设备列表下所有启用 Tailscale 的设备。</p>
					</div>
					<div className="secret-field">
						<label htmlFor="tailscale-admiral-auth-key">Admiral Auth key</label>
						<div className="secret-input">
							<input
								id="tailscale-admiral-auth-key"
								className="field"
								type={admiralKeyVisible ? 'text' : 'password'}
								autoComplete="off"
								spellCheck={false}
								value={admiralAuthKey}
								onChange={(event) => onAdmiralAuthKeyChange(event.target.value)}
							/>
							<button
								className="text-button reveal-button"
								type="button"
								aria-pressed={admiralKeyVisible}
								onClick={() => setAdmiralKeyVisible((current) => !current)}
							>
								{admiralKeyVisible ? '隐藏' : '显示'}
							</button>
						</div>
						<p className="field-help">仅用于 <code>/sing-box/admiralxs/*</code> 设备配置。</p>
					</div>
				</div>
			</section>

			<section className="ts-section">
				<h2>网络基础参数</h2>
				<div className="ts-grid-3">
					<div className="ts-field">
						<label htmlFor="ts-home-subnet">家庭内网网段</label>
						<input
							id="ts-home-subnet"
							className="field"
							spellCheck={false}
							placeholder="10.1.1.0/24"
							value={tailscaleConfig.homeSubnet}
							onChange={(event) => updateTop({ homeSubnet: event.target.value })}
						/>
					</div>
					<div className="ts-field">
						<label htmlFor="ts-home-wifi">家庭直连 Wi-Fi SSID</label>
						<input
							id="ts-home-wifi"
							className="field"
							spellCheck={false}
							placeholder="Eloxt"
							value={tailscaleConfig.homeWifiSsid}
							onChange={(event) => updateTop({ homeWifiSsid: event.target.value })}
						/>
					</div>
					<div className="ts-field">
						<label htmlFor="ts-admiral-subnet">Admiral 内网网段</label>
						<input
							id="ts-admiral-subnet"
							className="field"
							spellCheck={false}
							placeholder="10.0.0.0/24"
							value={tailscaleConfig.admiralSubnet}
							onChange={(event) => updateTop({ admiralSubnet: event.target.value })}
						/>
					</div>
				</div>
				<p className="field-help">
					设备若自身广播了家庭内网网段（如 <code>wrt</code>），会自动将其直连防回环；其他设备连入家庭 Wi-Fi 时直连、在外网时经 Tailscale 访问。
				</p>
			</section>

			<section className="ts-section">
				<div className="ts-section-head">
					<div>
						<h2>设备能力配置</h2>
						<p className="field-help" style={{ marginTop: 4 }}>
							每台设备对应订阅路径 <code>/sing-box/&lt;uuid&gt;/&lt;路径&gt;</code>，所有能力（路由模式、Subnet Route、内网 DNS、本地代理网关）均可按需自由组合。
						</p>
					</div>
					<button className="secondary" type="button" onClick={addDevice}>新增设备</button>
				</div>

				<div className="device-list">
					{tailscaleConfig.devices.map((device, index) => {
						const expanded = expandedSlug === device.slug;
						const localProxy = device.localProxy;
						const proxyEnabled = Boolean(localProxy?.enabled);
						const badges: string[] = [];
						if (device.isRouter) badges.push('路由');
						if (device.advertiseRoutes && device.advertiseRoutes.filter(Boolean).length > 0) {
							badges.push(`Subnet (${device.advertiseRoutes.filter(Boolean).length})`);
						}
						if (device.dnsDomains && device.dnsDomains.filter(Boolean).length > 0) badges.push('内网 DNS');
						if (proxyEnabled) badges.push(`本地代理 :${localProxy?.port}`);
						if (device.lockApiToLocalhost) badges.push('面板锁本机');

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
		</div>
	);
}
