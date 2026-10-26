# Changelog

## 1.1.0 - 2026-10-26

### Changed

- 手机端（≤760px）改为 iOS 习惯布局：半透明粘性顶栏 + 大标题、底部 Tab 栏（键盘弹出时自动隐藏、点当前 Tab 回到顶部）、弹窗改为底部 Sheet、确认框改为 iOS Alert 样式、编辑抽屉改为带返回按钮的全屏页面，全部适配刘海/Home 指示条安全区。
- 页面改由文档本身滚动（侧栏 sticky），iOS Safari 工具栏可收起、点状态栏可回顶；页面入场改为纯 CSS 动画，不再依赖 requestAnimationFrame，后台标签页打开时不会卡在空白/启动页。
- 触屏设备输入框统一 16px 防止 iOS 聚焦缩放；按钮/图标统一 40–44pt 触控尺寸；hover 效果只在有指针的设备上生效，避免点按后残留。
- 域名、服务地址、Token 等输入框关闭自动大写/自动更正/拼写检查；登录与改密表单补全 autocomplete，支持 iOS 钥匙串自动填充。
- 主题支持「自动 / 浅色 / 深色」，自动模式实时跟随系统，并同步 iOS 状态栏颜色；首屏前即应用主题，无白屏闪烁。
- Tunnel 列表：卡片式手机布局、状态计数分段控件、原生排序选择器、「选择多个」模式 + 底部批量操作栏、每行「更多」菜单（复制 ID / 删除）、手动刷新与「x 分钟前更新」、每 60 秒后台静默刷新 Cloudflare 状态；搜索同时匹配域名与服务地址；排序/筛选偏好会被记住。
- 区分 Cloudflare 状态 healthy / degraded / down / inactive；对已在其他主机运行的 Tunnel 显示「接管」而不是无效的「停止」。
- 编辑抽屉：保存前逐行校验（域名格式、缺少服务地址、重复路由），已发布域名提供「访问」链接，保存后直接展示 DNS 同步结果，发布状态显示中文原因说明。
- 首页新增「本机连接器」列表（PID、已运行时长、查看日志、停止）与未配置凭据时的引导横幅。
- 运行时监控：进程名称修正、日志级别筛选、复制日志、HH:MM:SS 时间、滚动到上方自动暂停跟随，图表按需加载并原地更新。

### Fixed

- `GET /api/tunnels/export` 被 `/api/tunnels/:id` 路由抢先匹配，导出功能一直失败。
- 批量操作接口返回 `{ results }`，前端却读取 `success/failed`，提示总是「0 个成功」。
- Tunnel 列表包含 Cloudflare 已软删除的 Tunnel（缺少 `is_deleted=false`），删除后刷新又出现；同时支持超过 100 个 Tunnel 的分页。
- 未登录访问 `/api/auth/me` 会返回解密后的 Account ID 等配置。
- 修改密码后前端再调用需要登录的 `/logout` 导致 401，页面停留在已登录状态。
- 前端请求在传入自定义 headers 时会丢失 CSRF 头；增加请求超时与网络错误提示；会话过期（401）时自动回到登录页。
- 停止 / 删除 / 批量操作 / 清除日志失败时没有任何提示（未捕获的 Promise 异常）。
- 全局 Vue 错误处理器会因任意一次点击报错把整个页面替换为“前端加载失败”。
- Token 检测结果中的「缺失权限」从未显示（接口返回对象而不是数组）。
- 导入时 `originRequest: null` 与未填写完整的路由会原样提交给 Cloudflare；现在按 ID 或名称匹配已有 Tunnel，避免重复创建。
- 面板经 HTTPS 反向代理（例如通过 Cloudflare Tunnel 访问本面板）且未设置 `TRUST_PROXY` 时，所有修改请求被同源校验拒绝。
- API 抛出的异常现在统一返回 JSON 错误信息，未知 `/api` 路径返回 404 JSON。
- `.cloudflared/` 运行目录（含每个 Tunnel 的 Run Token）未加入 `.gitignore`。

### Added

- PWA / 添加到主屏幕：manifest、apple-touch-icon（`scripts/generate-icons.js` 生成）、standalone 模式。
- 测试：基于内存版 Cloudflare API 模拟（`test/support/mock-cloudflare.js`，也可单独运行用于界面调试）的接口集成测试，以及前端工具函数单元测试。

## 1.0.3 - 2026-07-01

### Fixed

- 修复前端回归测试套件断言不兼容问题，确保全部 32 项端到端及契约测试通过。
- 修复 `AppLayout` 视口滚动与容器布局契约，规范主视图区域的滚动流。
- 修复 `TunnelListView` 中单项及批量停止操作的二次确认弹窗机制。
- 修复深色/浅色模式切换与底部操作栏的无障碍辅助及主题交互。

### Enhanced

- 优化整体 UI 视觉质感与微交互动效（按键 3D 按压反馈、状态脉冲呼吸灯、卡片平滑悬浮等）。
- 统一仪表盘（Dashboard）网格与卡片间距规范系统。

## 1.0.2 - 2026-06-20

### Changed

- 编辑 Tunnel 由整页下钻改为右侧抽屉，在列表页就地编辑路由与 DNS，无需离开当前页；旧的 `/tunnels/:id/edit` 链接会自动重定向到列表并打开抽屉，仪表盘概览卡片同样深链到抽屉。
- 编辑页「高级选项」切换由 `span` 改为可聚焦的按钮，并补充 `aria-expanded`，提升键盘可达性。
- 名称未改动时禁用「保存」按钮，并支持回车提交，减少无效操作。
- 复制操作在非安全上下文（如局域网 http 访问）下提供 `execCommand` 回退路径。

### Added

- Tunnel 列表工具栏新增「全选」复选框（含半选态），补全此前已有的批量操作能力，可一键选中当前筛选结果。
- Tunnel 列表的路由标签支持点击复制域名，编辑抽屉头部新增可复制的 Tunnel ID 徽标，方便快速取用标识符。
- Tunnel 编辑抽屉增加「未保存改动」感知：路由或名称有改动时显示提示，关闭抽屉或刷新前会二次确认，放弃改动会还原到上次保存状态。
- 修改密码表单增加实时校验：两次密码不一致时即时提示，并在信息不完整时禁用提交按钮、支持回车提交。

## 1.0.1 - 2026-04-02

### Fixed

- 为 Docker 编排增加显式 DNS 配置，降低容器内 `cloudflared` 依赖 Docker 内置 `127.0.0.11` 解析器时出现 `server misbehaving` 的概率。
- 补充 Docker 文档，说明如何覆盖默认 DNS 以及如何识别这类问题属于容器 DNS 异常。

## 1.0.0 - 2026-03-31

### Added

- 新建 Node.js + Express 单体应用骨架。
- 新增 `config.json` 配置文件模型，承载登录信息、会话密钥、加密密钥、Cloudflare 凭据和 `cloudflared` 运行配置。
- 新增 PBKDF2 密码校验与 AES-256-GCM Account ID / Token 加密工具。
- 新增 Cloudflare Tunnel API 封装，支持 Tunnel 列表、详情、新建、更新和删除。
- 新增 Cloudflare API Token 验证逻辑，支持有效性检测、Tunnel API 可读性检测、权限明细读取与缺失权限提示。
- 新增 `cloudflared` 进程管理器，支持版本探测、启动、停止、日志缓存和 metrics 读取。
- 新增 Apple Liquid Glass 风格前端管理页面。
- 新增 Dockerfile、`docker-compose.yml` 和 `bin/README.md`。
- 新增详细的 `README.md` 使用文档。

### Notes

- 默认管理员账号为 `admin`，初始密码请参考 `config.example.json` 中的说明。
- 生产使用前应立即替换默认密码、会话密钥和加密密钥。
