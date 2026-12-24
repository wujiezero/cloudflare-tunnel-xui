# Cloudflare Tunnel XUI

在浏览器里管理并运行 Cloudflare Tunnel 的面板：创建 Tunnel、把公网域名指向本地服务、同步 DNS 记录，并在这台主机上启动、停止和查看每条 Tunnel 的 `cloudflared` 进程。后端是 Node.js + Express，前端是 Vue 3 + Element Plus，手机上也能用。

## 快速开始（Docker）

```bash
cp config.example.json config.json
```

```bash
docker compose up -d --build
```

打开 `http://主机地址:8866`，用 `admin` / `ChangeMe123!` 登录，然后在「Cloudflare 配置」里修改密码，点「创建 Token」，把得到的 Token 粘贴回来保存。Account ID 会自动填入。不需要事先准备 `cloudflared`，面板第一次启动时会自己下载。

编排文件让容器使用主机网络，所以路由里的 `http://localhost:8080` 指的就是主机上的 8080 端口。它还挂载了三样东西：`config.json`（账号与加密后的凭据）、`bin/`（`cloudflared` 可执行文件）和 `.cloudflared/`（每条 Tunnel 的运行状态）。三样都要保留，容器重建后才能恢复原来的样子。

不用编排文件时，等价的命令是：

```bash
docker build -t cloudflare-tunnel-xui .
```

```bash
docker run -d --name cloudflare-tunnel-xui \
  --network host --init --restart unless-stopped --stop-timeout 20 \
  -v "$(pwd)/config.json:/app/config.json" \
  -v "$(pwd)/bin:/app/bin" \
  -v "$(pwd)/.cloudflared:/app/.cloudflared" \
  cloudflare-tunnel-xui
```

Docker Desktop 不支持主机网络时，把 `--network host` 换成 `-p 8866:8866`。这种情况下 `localhost` 指的是容器自己，路由要改填主机的局域网地址或 `host.docker.internal`。

如果启动前没有创建 `config.json`，Docker 会在这个位置建一个同名目录。面板能识别这种情况，会把配置存成 `config.json/config.json`，可以照常使用。

## 直接运行

需要 Node.js 20.19 以上，或 22.12 以上。

```bash
npm ci
```

```bash
npm run build
```

```bash
npm start
```

想开机自启，把 `node src/server.js` 交给 systemd 或 launchd 即可。面板启动后会恢复之前运行的 Tunnel，不需要再单独托管 `cloudflared`。按 `Ctrl+C` 退出时，由面板启动的 `cloudflared` 会一起停止，下次启动再恢复。

更新面板时，拉取代码后重新构建，Docker 部署执行 `docker compose up -d --build`。重建期间 Tunnel 会短暂中断，随后自动恢复。

## 配置

`config.json` 不存在时会按 [config.example.json](./config.example.json) 生成，其中的 `sessionSecret` 和 `secretKey` 会自动换成随机值。Account ID 和 API Token 用 `crypto.secretKey` 加密（AES-256-GCM）后保存，密码只保存 PBKDF2 派生结果，因此这些字段请在页面上修改。换掉 `secretKey` 之后，原来保存的凭据就无法解密了。

可以直接编辑的是下面这些，改完后重启面板：

| 字段 | 默认值 | 说明 |
| --- | --- | --- |
| `server.host`、`server.port` | `0.0.0.0`、`8866` | 监听地址，也可以用环境变量 `HOST`、`PORT` 覆盖 |
| `server.ssl` | 关闭 | 填写 `certPath` 和 `keyPath` 后由面板直接提供 HTTPS |
| `cloudflared.binaryPath` | `./bin/cloudflared` | 可执行文件的位置 |
| `cloudflared.metricsHost` | `127.0.0.1` | metrics 监听地址，端口从 49312 起自动分配 |
| `cloudflared.protocol` | `http2` | 连接 Cloudflare 的协议，可选 `http2`、`quic`、`auto` |
| `cloudflared.logLevel` | `info` | `cloudflared` 的日志级别 |
| `cloudflared.extraArgs` | `[]` | 附加在 `cloudflared tunnel run` 后面的参数 |
| `cloudflared.autoStart` | `true` | 面板启动时是否恢复之前运行的 Tunnel |

环境变量还有两个：`CONFIG_PATH` 指定配置文件的位置，`TRUST_PROXY` 用于面板前面有反向代理的情况，填代理的层数，这样登录限流才能认出真实的客户端地址。

## API Token 权限

「Cloudflare 配置」页的「创建 Token」按钮会打开 Cloudflare 的创建页面，名称和权限已经填好。登录后核对下面三项，确认创建，再把 Token 复制回面板：

| 范围 | 权限 | 用途 |
| --- | --- | --- |
| 账户 | Cloudflare Tunnel：编辑 | 创建、修改和运行 Tunnel |
| 域名 | DNS：编辑 | 发布路由时创建 CNAME 记录 |
| 域名 | Zone：读取 | 找到域名，以及 Token 所属的账户 |

如果页面上少了哪一项，手动加上即可。默认范围是全部账户和全部域名，也可以在创建前缩小到要用的那几个。按钮只负责打开页面，不会替你创建 Token。

粘贴 Token 后，面板会用它查出所属的账户并填入 Account ID。Token 能访问多个账户时由你选择；和已经填写的 Account ID 不一致时会提示，不会自动改掉。账户下还没有域名时可能查不到，这时请手动填写。

「测试权限」会实际尝试这些操作，然后告诉你能不能管理 Tunnel、能不能发布 DNS，以及缺了什么。如果 Token 能读取自己的信息，还会显示有效期和已授予的权限，读不到也不影响使用。

## Tunnel 是怎样运行的

每条 Tunnel 是一个独立的 `cloudflared` 进程，称为连接器，数量没有固定上限。点击「启动」时，面板从 Cloudflare 取得这条 Tunnel 的 Run Token，分配一个空闲的 metrics 端口，并等到进程真正连上 Cloudflare 才报告成功。启动失败会直接显示原因和 `cloudflared` 的输出。

进程意外退出时，面板会自动重新启动它，间隔从 2 秒逐步拉长到 5 分钟。面板或主机重启后，之前在运行的 Tunnel 会自动恢复；手动停止的不会。「重启连接器」先让新进程连上，再结束旧进程，域名不会中断访问。

同一条 Tunnel 可以在多台机器上各有一个连接器，Cloudflare 会把请求分给所有副本。如果它已经在别处运行，在本机启动前会先请你确认，因为本机也必须能访问同样的本地服务。在面板之外启动的 `cloudflared` 会显示在首页，但只能查看，不能操作。

运行状态保存在 `.cloudflared/<Tunnel ID>/`，里面有 Run Token、路由副本、日志和进程号，只有运行面板的用户可以读取，停止 Tunnel 时会删除。

## 升级 cloudflared

「Cloudflare 配置」页会显示当前版本和最新版本，可以一键升级。Linux 优先从 Cloudflare 的软件源 `pkg.cloudflare.com` 下载，连不上时改用 GitHub；macOS 从 GitHub 下载。文件的 SHA-256 核对一致、并且能在本机运行，才会替换旧文件。

运行中的连接器随后逐个换到新版本，新进程连上之后旧进程才退出。域名不会中断访问，但 WebSocket、SSH、大文件下载这类长连接需要重连。如果第一个连接器换不过去，会自动退回原来的版本。旧文件保留为 `bin/cloudflared.previous`。

也可以自己把 `cloudflared` 放到 `bin/cloudflared`。请注意 Docker 里需要 Linux 版本，不可用时面板会重新下载。

## 连不上时先看这里

主机要能访问外网的 7844 端口（`http2` 用 TCP，`quic` 用 UDP），防火墙拦截它是最常见的原因。其次是 DNS：日志里出现 `lookup …argotunnel.com` 失败，说明主机解析不到 Cloudflare 的边缘节点。

域名能打开但返回 502，通常是本地服务没有响应。在路由编辑页点「测试源站」，可以从面板所在的主机检查这个地址是否可用。

## 安全

登录后请立即修改默认密码，修改密码会让所有已登录的设备退出。不要把 `config.json` 和 `.cloudflared/` 提交到仓库，它们已经在 `.gitignore` 里。面板如果要从公网访问，请放在 HTTPS 之后，并加上 IP 白名单或 Cloudflare Access 这样的额外认证。

登录状态保存在内存里，面板重启后需要重新登录。同一地址连续输错 5 次密码，会被限制登录 15 分钟。

在 iPhone 的 Safari 里打开面板，选择「分享」→「添加到主屏幕」，可以像 App 一样全屏使用。

## 开发

```bash
npm test
```

测试会启动真实的后端和模拟的 `cloudflared`，Cloudflare API 由内存里的假服务代替，不会访问真实账户，也不会改动本机的 `config.json`。

不想连接真实账户时，可以启动一个带假数据的完整面板（登录 `admin` / `ChangeMe123!`）：

```bash
node test/support/demo-panel.js 8866
```

再用下面的命令得到带热更新的界面，接口会转发到上面的面板：

```bash
npm run dev:client
```

修改 Logo 后，用 `node scripts/generate-icons.js` 重新生成主屏图标。

```text
src/
├── server.js                    HTTP 接口、登录与会话
├── config-store.js              读写 config.json
├── cloudflare-service.js        Cloudflare API
├── cloudflared-manager.js       连接器的启动、停止、恢复与升级
├── cloudflared-binary.js        可执行文件的检查与替换
├── cloudflared-release.js       查询和下载官方版本
├── cloudflared-diagnostics.js   把 cloudflared 日志翻译成原因
├── origin-check.js              测试源站
├── process-utils.js             查找和识别进程
└── frontend/                    Vue 界面
test/                            测试；support/ 里是各种模拟服务
```

## 接口

除登录和 `/api/health` 外都需要先登录。修改类请求要带上 `X-CSRF-Token`，它的值在每个响应的同名响应头里。

| 接口 | 说明 |
| --- | --- |
| `GET /api/health` | 健康检查 |
| `POST /api/auth/login`、`logout`、`password`，`GET /api/auth/me` | 登录、退出、修改密码、当前会话 |
| `GET /api/settings`，`POST /api/settings/cloudflare` | 读取和保存 Cloudflare 凭据 |
| `POST /api/settings/cloudflare/accounts` | 查出 Token 能访问的账户 |
| `POST /api/settings/cloudflare/test` | 测试 Token 的实际能力 |
| `GET /api/cloudflared/status` | 可执行文件、升级进度和所有连接器的状态 |
| `GET /api/cloudflared/release` | 最新版本，`?refresh=1` 表示立即重新查询 |
| `POST /api/cloudflared/upgrade` | 开始升级，进度在 `status` 里 |
| `GET /api/tunnels`，`POST /api/tunnels` | 列出、新建 |
| `GET /api/tunnels/export`，`POST /api/tunnels/import` | 导出、导入 |
| `POST /api/tunnels/batch` | 批量 `start`、`stop`、`delete` |
| `GET`、`PUT`、`DELETE /api/tunnels/:id` | 详情、重命名、删除 |
| `PUT /api/tunnels/:id/configuration` | 保存路由，并同步 DNS |
| `GET /api/tunnels/:id/publish-status`，`POST /api/tunnels/:id/dns-sync` | 检查、同步 DNS 记录 |
| `POST /api/tunnels/:id/origin-test` | 测试源站 |
| `POST /api/tunnels/:id/start`、`stop`、`restart` | 控制连接器；已在别处运行时，`start` 需要 `?force=true` |
| `GET /api/tunnels/:id/logs`、`metrics`，`POST /api/tunnels/:id/logs/clear` | 日志与指标 |

版本变化见 [CHANGELOG.md](./CHANGELOG.md)。
