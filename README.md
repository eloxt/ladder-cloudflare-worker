# Ladder Cloudflare Worker

## 首次部署

先通过 Cloudflare Dashboard 或 Wrangler 为现有 Worker 添加 `ADMIN_PASSWORD` secret。Wrangler 会根据 `wrangler.jsonc` 自动创建并绑定名为 `ladder-config` 的 D1 数据库。

```sh
npx wrangler secret put ADMIN_PASSWORD
pnpm db:migrate:remote
pnpm deploy
```

完成后访问 `/admin`，登录并配置订阅、自建节点、Tailscale Key 和客户端模板。除管理员密码和可选的 DAE 参数外，运行时配置全部存储在 D1 中。

## daed 节点订阅

在 daed 的订阅管理中添加以下地址（部署后生效）：

```text
https://config.eloxt.com/daed/3b0a19d8-9082-4ebd-8974-c947b2c3ed75
```

接口合并启用的订阅源和自建节点，返回整体 Base64 编码的节点 URI 列表，不包含分组占位节点或分流配置。支持无插件的 Shadowsocks、VMess AEAD（alterId 为 0）、VLESS、Trojan 和 AnyTLS；VMess、VLESS、Trojan 支持 TCP、WebSocket 和 gRPC。AnyTLS 需要使用支持该协议的新版 dae 内核。

暂不支持的协议、传输方式、SS 插件、WebSocket 自定义非 Host 请求头及 early-data 配置会跳过；VLESS 的 `skip-cert-verify` 节点也会跳过，因为 dae 的 VLESS URI 解析器不读取此选项。空节点列表返回空响应正文。

## 本地开发

复制 `.dev.vars.example` 为 `.dev.vars`，然后执行：

```sh
pnpm db:migrate:local
pnpm dev
```

`pnpm dev` 会通过 Cloudflare Vite 插件同时启动 React 管理页和 Worker API，并支持热更新。管理页源码位于 `web/`，Worker 通过静态资源绑定在 `/admin` 提供构建后的入口。

提交前可以运行：

```sh
pnpm test
```

该命令会依次检查 Worker 与 React 的 TypeScript、构建生产资源，并运行 Worker 测试。`pnpm deploy` 也会先执行生产构建，再通过 Wrangler 发布 Worker 和静态资源。
