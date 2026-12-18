# Ladder Cloudflare Worker

## 首次部署

先通过 Cloudflare Dashboard 或 Wrangler 为现有 Worker 添加 `ADMIN_PASSWORD` secret。Wrangler 会根据 `wrangler.jsonc` 自动创建并绑定名为 `ladder-config` 的 D1 数据库。

```sh
npx wrangler secret put ADMIN_PASSWORD
pnpm db:migrate:remote
pnpm deploy
```

完成后访问 `/admin`，登录并配置订阅、自建节点、Tailscale Key 和客户端模板。这些配置存储在 D1 中。

## 配置访问路径

在 `/admin` 的「访问路径」中可编辑 Clash、Clash 原始模板和 sing-box 的路径。填写以 `/` 开头的路径，省略域名和查询参数。默认 Tailscale 用户的设备订阅使用 sing-box 路径，再追加 `/<设备路径>`。

保存后新路径立即生效。修改订阅路径后，请同步更新客户端地址。现有部署升级时，先执行 `pnpm db:migrate:remote`，再发布 Worker。首次保存前继续使用原来的订阅地址。

## Tailscale 用户

在 `/admin` 的「Tailscale」中新增用户，分别设置订阅前缀、Auth Key、网段和设备。设备的订阅地址为该用户的前缀加 `/<设备路径>`。若需保留通过路径直接生成设备配置的方式，可启用「允许未登记的设备使用该前缀订阅」。

升级时，现有 Admiral 配置会作为一条可编辑的用户记录载入，沿用原来的订阅前缀、Auth Key、网段和路由模式。

## 本地开发

复制 `.dev.vars.example` 为 `.dev.vars`，然后执行：

```sh
pnpm db:migrate:local
pnpm dev
```

`pnpm dev` 会通过 Cloudflare Vite 插件同时启动 React 管理页和 Worker API，并支持热更新。管理页源码位于 `web/`。

提交前可以运行：

```sh
pnpm test
```

该命令会依次检查 Worker 与 React 的 TypeScript、构建生产资源，并运行 Worker 测试。`pnpm deploy` 也会先执行生产构建，再通过 Wrangler 发布 Worker 和静态资源。
