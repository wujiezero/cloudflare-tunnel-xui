这里存放 `cloudflared` 可执行文件，文件名固定为 `cloudflared`。

不需要手动准备：文件缺失或无法运行时，面板启动后会自动从 Cloudflare 官方下载，之后可以在「Cloudflare 配置」页升级。升级前的版本保留为 `cloudflared.previous`。

想自己放置时，请使用与运行环境一致的版本（Docker 里需要 Linux 版），并执行 `chmod +x ./bin/cloudflared`。
