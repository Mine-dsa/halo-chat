# halo-chat · 聊天频道（mine-dsa）

作者：mine-dsa · 项目主页：<https://github.com/Mine-dsa/halo-chat> · 个人主页：<https://minedsa.cc> · 许可证：GPL-3.0

为 **Halo 2.27.3** 提供轻盈、克制的站内聊天：公共频道、群组/话题、游客昵称发言、受控文件传输、实时 SSE 与高效率 Console 管理工作台。2.x 完全重做了前台与后台界面，采用与 [Ethereal](https://github.com/AloneNanNan/halo-theme-ethereal) 同一套 hue-250 淡紫/靛蓝视觉语言与圆角卡片，所有界面图标均为矢量 SVG，不使用 emoji 作为图标；**2.1.0** 在 2.0.2 频道编辑/权限修复基础上，新增消息限流（关闭 / 全部消息 / IP），修复进入频道未默认滚到底部、大屏无滚动条时不继续同步历史与新消息的问题，并严格验证全部文件大小与总容量边界。

## 功能

- **默认定位与渐进消息同步**：打开频道先拉取最新 `initialMessageWindow` 条（默认 **16**，管理端可调 5–50），在两次渲染帧与内容 `ResizeObserver` 配合下稳定滚动到最底部（包括图片加载撑高后仍保持贴底）。滚动到顶部手动补充，或每 15 秒缓慢补充 `historyBatchSize` 条（默认 **20**，可调 5–50）；历史采用时间戳 + 资源名的不透明游标，不重复、不跳消息，旧版 `before` 参数仍兼容。
- **大屏自动填充与实时兜底**：若当前消息全部显示后仍没有滚动条，页面会依次自动同步更早批次，直到内容可滚动或全部历史同步完成；即使大屏始终无滚动条，后续新消息仍通过 SSE 实时显示，并以每 15 秒一次的最新页轮询作为断线/漏事件兜底，自动贴底并计数，不会出现“不滚动就永远不更新”。
- **实时消息**：SSE 推送新增、编辑、删除、公告与频道变化；断线重连后自动刷新最新窗口补齐空档。同一页面内去重，向上翻阅时新消息只显示“N 条新消息”提示，不强抢滚动位置；点击提示或用户手动回到底部后恢复跟随。
- **消息限流（2.1.0 新增）**：设置中独立开关，默认关闭；启用后可选择「按全部消息限流」——全站所有游客/登录用户共享一分钟滚动额度，或「按 IP 限流」——同一真实客户端 IP 下所有发送者共享额度、不同 IP 隔离。额度可设 1–1,000,000 条/分钟（默认 60）；超出返回 `429`。与游客/登录用户各自频率限制独立叠加，文本消息与上传文件产生的消息都计入；关闭后不占用或拦截全站/IP 额度。
- **真正的新前端**：淡紫背景、白色大圆角面板、靛蓝操作色、柔和状态胶囊与遮罩式对话框；兼容 Halo Console 明暗主题，公开页跟随系统明暗；图标来自 Remix Icon 矢量集。
- **移动端适配**：≤820px 单栏切换，首屏为频道列表，进入频道后通过返回按钮切回；输入栏适配安全区，弹窗变为全宽底部抽屉，390px 视口无横向溢出。
- **频道与身份**：内置公共频道置顶；管理员可创建群组/话题并配置可见范围、发言范围、成员与输入方式，编辑时可真实修改类型（群组 ↔ 话题）、名称、简介、可见/发言策略、成员、输入方式，保存后独立回读一致。公共频道固定为 `PUBLIC` 且不可改为群组/话题或解散，但**谁可查看、谁可发言、指定成员、名称、简介与输入方式均可修改**；限制后匿名/非成员立即不能读取或发言，恢复 `EVERYONE` 后重新开放。登录用户使用 Halo 昵称头像；游客使用服务端签名 HttpOnly Cookie 保存的昵称。
- **受控文件传输**：单文件/总存储/过期时间可配置；上传流式分块写入并实时预留配额，**恰好等于单文件上限或恰好填满剩余总容量可用，超出 1 字节即返回 413 且不改变配额/不残留临时文件**；`0` 表示不限。文件下载经过频道权限校验，私密频道文件无公开直链。
- **管理员工作台**：概览、频道、聊天记录、文件、设置五个工作区；频道/消息/文件即时搜索与筛选、服务端分页、可编辑的运行策略、危险操作统一二次确认。
- **可切换输入方式**：插件自带输入框，或嵌入 Halo 官方评论组件并将评论同步为聊天消息；组件缺失或匿名评论关闭时自动回退。
- **旧数据继承升级**：`metadata.name` 保持 `halo-chat`，自定义模型组 `chat.halo.run/v1alpha1`、字段、Setting 分组与 `chat-data` 目录不变；1.0.0 → 2.0.0 直接覆盖继承已验证，2.1.0 保持同一数据契约，并在运行中的 2.0.2（包括由 1.0.0 数据一路继承而来的实例）上热升级验证频道、消息、公告、文件字节、游客 Cookie 和旧配置继续有效；旧配置缺少新限流字段时自动取安全默认「关闭 / 全部消息 / 60」。

### 之前版本的频道编辑与权限修复（2.0.1 / 2.0.2）

- **频道编辑真正生效**：旧后端 `validateAndApplySpec` 只在创建时写入 `type`，编辑时静默忽略；现已允许普通频道在 `GROUP`/`TOPIC` 之间切换并持久化，独立后台回读和公开频道接口都能看到新类型。
- **PATCH 不再误重置**：旧命令解析会把省略的 `type/visibility/postPolicy/composerMode` 填成默认值，导致只改简介也可能重置权限/类型；现仅在创建时补默认，更新时省略字段保持 `null` 并由服务层保留原值。非法枚举显式 400，不再静默降级。
- **公共频道策略可编辑**：2.0.1 曾错误地锁定公共频道的可见/发言策略；2.1.0 按用户要求开放。编辑弹窗显示禁用的“公共频道（固定）”类型，但“谁可以查看”“谁可以发言”和指定成员选择器均可用；后端持久化并立即按新策略校验读取/发言。公共频道仍不可改成群组/话题或解散，普通频道也不能被提升为 `PUBLIC`。
- **成员与策略一致性**：`MEMBERS` 可见或发言策略至少需要一位真实存在的 Halo 用户；不存在的成员名不再被静默丢弃，而是明确报错。
- **权限纵深**：所有频道（包括内置公共频道）统一按保存后的 `visibility` 校验读取，不再因类型为 `PUBLIC` 绕过；游客上传同时要求 `guestEnabled=true` 与 `guestUploadEnabled=true`，关闭游客聊天时服务端归一化强制关闭游客上传。
- **更严格回归**：新增频道命令解析、类型更新、局部更新、PUBLIC 提升拒绝、畸形类型不可绕过可读性、成员策略校验等单测；API 用例逐字段校验编辑后回读，Chrome 用例真实操作编辑弹窗修改类型/输入方式并回读持久化结果，设置测试覆盖全部字段与游客上传联动。

### 已知限制（功能层面）

- SSE 事件总线、身份/全站/IP 限流桶、SSE 连接计数与上传配额计数为单实例内存实现；多副本部署需要共享消息总线/限流存储/粘性会话，并在启动后重新核对磁盘占用。配额启动时会按已持久化的 `ChatFile` 元数据重算。消息限流使用一分钟滚动窗口，插件重启会清空当前窗口计数。
- 评论组件输入模式依赖官方 `PluginCommentWidget`；游客使用评论组件还要求站点开启匿名评论，否则回退自带输入框。
- 游客默认不能上传文件，可由管理员开启；文件类型限制是纵深防御，不等同于专业杀毒引擎。

## 兼容性

| 项目 | 版本 |
| --- | --- |
| Halo | **2.27.3**（`plugin.yaml` 要求 `>=2.27.3`；以 2.27.3 实测，不追随 latest） |
| Java | 21（Gradle toolchain） |
| Gradle | 项目自带 Wrapper 9.4.x，不依赖全局 Gradle |
| Node.js | ≥ 22.12（本机验证 24.13.0） |
| pnpm | 10.33.x（`packageManager` 固定） |
| Halo Gradle DevTools | 0.8.0；BOM `run.halo.tools.platform:plugin:2.27.3` |

固定平台资料保存在工作区 `halo主程序/halo-2.27.3.jar` 与 `halo主程序/halo-2.27.3-src/`（tag `v2.27.3`）。官方发行版 SHA-256：`82ea81cdd1053770c8932a5dc9b1ec92c75d8078adcfe42ec370bfc98486a51a`。

> UI 构建时 `@halo-dev/ui-plugin-bundler-kit` 提示其内置共享运行时快照仍为 2.27.0，但构建目标已自动识别为 **Halo 2.27.3 / ESM**；已在真实 Halo 2.27.3 上完成 Console 与前台页面的 Chrome 实测（见测试记录）。

## 安装与升级

### 从交付目录安装

1. 在 Halo Console「插件 → 安装」上传 [`plugin-halo-chat-2.1.0.jar`](https://github.com/Mine-dsa/halo-chat)（即 `插件交付/plugin-halo-chat-2.1.0.jar`）。
2. 安装后启用。首次启动会自动创建公共频道、注册角色模板、初始化签名密钥与存储配额。
3. 打开 `/console/chat/admin` 或 `/plugins/halo-chat/` 验证。

> Windows 本地运行时 Halo 会锁定已加载的插件 JAR。2.0.0 已实际通过 Console 上传升级接口热覆盖 1.0.0；2.1.0 也已从运行中的 2.0.2 热升级成功（包括由 1.0.0 继承而来的测试实例）。若日志出现旧 JAR 删除警告，可在停止 Halo 后删除旧文件再启动，不会影响已继承的数据。

### 从旧版本升级（1.0.0 / 2.0.0 / 2.0.1 / 2.0.2 → 2.1.0）

- 仍使用插件标识 `halo-chat`，版本递增为 `2.1.0`，不更名、不新建模型、不清空数据目录。
- 在 Console 对已安装的旧版选择升级并上传 2.1.0 JAR（接口 `POST /apis/api.console.halo.run/v1alpha1/plugins/halo-chat/upgrade`）；2.0.2 可直接热升级到 2.1.0，1.0.0/2.0.0/2.0.1 升级使用同一接口与兼容数据结构。
- **继承范围**：既有频道、群组、消息、公告、文件元数据与物理文件、游客会话 Cookie、`general/files/composer` 旧配置全部保留；`initialMessageWindow`、`historyBatchSize` 未配置时自动取 16 / 20；新增 `messageRateLimit` 未配置时默认关闭 / ALL / 60，不覆盖旧值。
- **已验证路径**：实际旧交付 1.0.0 造数后直接升级 2.0.0，继承校验 21/21 通过；随后从 2.0.0 逐级热升级到 2.0.1、2.0.2、2.1.0，最终在保留该批 1.0.0 数据的实例上复验 8/8 游客 Cookie、公共/群组消息、公告、文件字节与旧配置全部保留；最终 2.1.0 API 109 项、Chrome 51 项、生命周期 11 项回归独立通过。
- **回滚**：`插件交付/旧版本/halo-chat/` 保留 `1.0.0`、`2.0.0`、`2.0.1`、`2.0.2` 历史 JAR；如需回滚，先停止 Halo，备份工作目录中的 `chat-data` 与数据库，再上传对应旧 JAR。2.1.0 写入的新同步/限流设置字段对旧版无破坏性；不建议回滚到存在频道编辑缺陷的 2.0.0、错误锁定公共频道策略的 2.0.1。
- 升级不会删除任何旧业务数据；升级测试证据见下文。

### 本地构建

```powershell
Set-Location 'E:\opencodeproject\halo插件\halo-chat'
. .\scripts\env.ps1                 # 配置 JDK 21、pnpm、Gradle 证书与 pnpm store
.\scripts\build.ps1                 # gradlew clean build
```

产物：`build/libs/plugin-halo-chat-2.1.0.jar`。UI 单测/类型检查已接入 Gradle `check`，后端测试通过 ASCII 暂存目录规避非 ASCII 路径在 Windows 测试 worker 中的乱码 classpath。

## 配置项

标准配置仍由 Halo 插件设置表单（`halo-chat-settings`）保存到 ConfigMap `halo-chat-configmap`；管理员工作台「设置」可高效编辑同一份配置并立即应用，保存后服务端再次归一化/限幅。

| 分组 | 字段 | 默认值 | 范围 / 说明 |
| --- | --- | --- | --- |
| general | `guestEnabled` | `true` | 允许游客用昵称参与聊天；关闭后游客仍可只读公开频道 |
| general | `guestUploadEnabled` | `false` | 允许游客上传文件；依赖游客聊天开启，默认关闭 |
| general | `guestNameMaxLength` | `20` | 1–60 字符 |
| general | `messageMaxLength` | `2000` | 1–20000 个 Unicode 字符 |
| general | `guestRateLimit` | `20` | 游客每分钟消息数，0 = 不限 |
| general | `userRateLimit` | `120` | 登录用户每分钟消息数，0 = 不限 |
| general | `initialMessageWindow` | `16` | **新增**：首屏只同步最新消息条数，5–50 |
| general | `historyBatchSize` | `20` | **新增**：每次滚动/定时补充的旧消息条数，5–50 |
| messageRateLimit | `enabled` | `false` | **2.1.0 新增**：独立的全站消息限流开关；旧配置缺少该组时默认关闭 |
| messageRateLimit | `mode` | `ALL` | **2.1.0 新增**：`ALL` 全站所有发送者共享一分钟额度；`IP` 同一真实客户端 IP 共享额度、不同 IP 隔离 |
| messageRateLimit | `maxMessages` | `60` | **2.1.0 新增**：启用后每分钟允许的文本消息 + 文件消息总数，1–1,000,000 |
| files | `maxFileSizeMb` | `100` | 单文件上限 MB（1 MB = 1,048,576 字节），0 = 不限；最大 1,048,576 MB；恰好等于上限允许，超出 1 字节拒绝 |
| files | `maxTotalSizeMb` | `1024` | 插件总存储上限 MB，0 = 不限；最大 1,048,576 MB；恰好填满剩余容量允许，再多 1 字节拒绝 |
| files | `expireDays` | `0` | 文件保留天数，0 = 永不过期；最大 36500 天 |
| composer | `mode` | `BUILTIN` | `BUILTIN` 插件输入框 / `HALO_COMMENT` 官方评论组件；频道可单独覆盖 |

自动补充旧消息与最新页兜底的定时器固定为 **15 秒/批**，仅在页面可见且有活动频道时运行；大屏无滚动条时额外按批自动填满，不等 15 秒。管理员 UI 的同步/限流数值为非整数或越界时会阻止保存；直接调用 API 的异常数值由服务端钳制到合法范围。配置不含 Token/密钥；游客签名密钥自动生成并存于 Halo Secret，不写日志、不返回前端。

## 使用说明

### 入口

| 入口 | 地址 | 说明 |
| --- | --- | --- |
| 前台公开聊天 | `/plugins/halo-chat/` | 游客与登录用户；支持 `?channel=<name>` 直达频道 |
| Console 聊天 | `/console/chat` | Halo Console 内的聊天页 |
| Console 聊天管理 | `/console/chat/admin?tab=overview` | 需要 `plugin:chat:manage`；支持 `channels/messages/files/settings` 深链 |
| Halo 标准插件设置 | `/console/plugins/halo-chat` | 与管理员工作台共享同一份 ConfigMap |

### 前台与聊天操作

- 左侧频道栏可搜索；管理员额外看到“新建群组/话题”和“管理/公开页”入口。移动端先显示频道列表，进入频道后顶部返回按钮回列表。
- 输入框 `Enter` 发送、`Shift + Enter` 换行；中文输入法组合输入期间按 Enter 不会误发。输入框无 emoji 选择器，只保留矢量附件与发送图标。
- 进入频道默认定位到最底部；向上滚动到顶部或点击“向上滚动，或停留片刻…”可同步更早批次，阅读旧消息时新消息只累计到“N 条新消息”。若大屏把当前批次全部显示且没有滚动条，会自动继续拉取更早批次直到出现滚动条或全部同步完；之后的新消息仍实时出现并自动贴底。
- 自己的普通文本消息可删除（带二次确认）；管理员代发、评论镜像消息不归目标用户所有。
- 文件卡片显示文件名、大小；可内联预览的位图直接渲染并支持遮罩预览，其余文件只能下载；过期文件显示不可用状态。
- 游客首次发言或上传时弹出昵称底部抽屉/对话框，成功后自动续发刚才的文本或文件。

### 管理员工作台

- **概览**：频道/消息/文件数、存储用量与比例、当前同步窗口、输入组件、官方评论组件检测、运行状态与快捷操作；“立即清理过期数据”只清理过期文件、超时临时文件和长期不活跃游客会话。
- **频道**：即时关键词与类型筛选；卡片展示消息数、可见/发言/输入策略、最近消息时间、公告摘要；支持新建、编辑、公告、跳转记录、解散（公共频道受保护不可解散）。
- **聊天记录**：按频道筛选、按内容/发送者/来源名搜索、按来源筛选、20/50/100 条分页；支持以用户身份代发、编辑、删除、清空频道记录。全量关键词搜索只扫描所选频道。
- **文件**：按频道/文件名/上传者筛选、分页、下载、删除；列表显示上传者、大小、上传时间、到期时间；删除时同步移除消息附件。
- **设置**：滑块 + 数字输入、开关、单选卡片；有未保存修改时显示粘性保存栏；非法值即时提示且禁用保存；保存后立即生效并刷新公开身份接口。**消息限流**卡片可开关、选择“按全部消息”或“按 IP”、设置每分钟最多消息数；概览运行状态同步显示当前模式。文件卡片可设置单文件 MB、总存储 MB 与过期天数，并实时显示已用容量。

## 权限模型

| 角色模板 | 聚合/分配 | 权限 |
| --- | --- | --- |
| `halo-chat-role-anonymous` | 隐藏，聚合到 `anonymous` | 仅公共只读/游客参与所需的明确资源：`me` list、`guest-sessions` create、`channels` get/list、`channels/messages` get/create、`channels/files` create、`files` get、`events` list |
| `halo-chat-role-authenticated` | 隐藏，聚合到 `authenticated` | 与匿名公共能力相同，另加 `messages` patch/delete（服务层再校验作者、来源与身份类型） |
| `halo-chat-role-manage` | 可分配模板，UI 权限 `plugin:chat:view`、`plugin:chat:manage` | 仅 `console.api.chat.halo.run` 的明确资源：overview/settings/channels/channels-messages/channels-announcement/messages/files/users/storage/maintenance 所需动词 |

- 后端鉴权由 Halo RBAC 执行，前端隐藏按钮仅是体验；超级管理员自动拥有全部权限。
- 频道可见性、发言权、资源归属由 `ChannelService`/`MessageService`/`FileService` 二次校验；发言必须同时可读且可发言，修复了旧版“仅成员可见但发言策略宽泛时非成员可发”的越权。
- 委派管理员能获得 `canManage=true`，即使 Halo 给角色模板写入空的 aggregated-ui-permissions，也同时读取模板原始 `ui-permissions`。
- `users` 管理接口只返回用户名/昵称/头像，不再暴露邮箱；`storage` 不再返回服务器目录路径。

## API

所有响应加 `X-Content-Type-Options: nosniff`，JSON 均为 `no-store`。接口组：公开 `/apis/api.chat.halo.run/v1alpha1`，管理 `/apis/console.api.chat.halo.run/v1alpha1`。

### 公开 API

| 方法 | 路径 | 权限/身份 | 说明 |
| --- | --- | --- | --- |
| GET | `/me` | 任意 | 当前身份、限额、输入模式、同步窗口 |
| POST | `/guest-sessions` | 匿名 | 创建/改名游客会话；服务端签名 Cookie |
| GET | `/channels`、`/channels/{name}` | 任意（按可见性） | 可见频道列表/详情，公共频道置顶 |
| GET | `/channels/{name}/messages?limit=&cursor=&before=` | 可读身份 | 分页消息；`limit` 默认服务端首屏窗口，最大 50；返回 `items/hasMore/nextCursor` |
| POST | `/channels/{name}/messages` | 可发言身份 | 创建文本消息（限流、长度、权限校验） |
| PATCH / DELETE | `/messages/{name}` | 登录用户/管理员 | 仅作者自己的普通消息可改删；评论镜像与管理员代发仅管理员可管理 |
| POST | `/channels/{name}/files` | 允许上传的身份 | multipart 文件 + 可选 caption；流式配额校验 |
| GET | `/files/{name}` | 可读身份 | 受权下载；仅白名单位图内联，其余 `application/octet-stream` + attachment |
| GET | `/events?channel=` | 可读身份 | SSE；每身份最多 4 条、实例最多 512 条；事件发送前重新校验频道可读性 |

### 管理 API（`plugin:chat:manage` / 超级管理员）

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/overview`、`/settings`、`/storage` | 概览、当前配置、存储统计 |
| PUT | `/settings` | 原子归一化保存三组运行配置并返回生效值 |
| GET / POST | `/channels` | 列表 / 创建群组或话题 |
| PATCH / DELETE | `/channels/{name}` | 编辑全部频道（含公共频道的可见/发言/成员/输入方式）；解散普通频道，公共频道固定 PUBLIC 且不可解散 |
| GET | `/channels/{name}/messages?page=&size=&keyword=&source=` | 管理消息分页、关键词与来源筛选 |
| POST | `/channels/{name}/messages/as-user` | 管理员代发（`source=ADMIN`、`onBehalf=true`） |
| DELETE | `/channels/{name}/messages` | 清空频道消息与附件 |
| PATCH / DELETE | `/messages/{name}` | 编辑为纯文本 / 删除消息 |
| POST / DELETE | `/channels/{name}/announcement` | 设置（≤1000 字）/ 清除公告 |
| GET | `/files?channel=&keyword=&page=&size=` | 文件列表、频道/关键词筛选、分页 |
| DELETE | `/files/{name}` | 删除文件与物理字节、标记消息附件 |
| GET | `/users?keyword=` | 添加成员/代发时搜索用户（最多 30 条，无邮箱） |
| POST | `/maintenance` | 清理过期文件、超时临时文件与不活跃游客；旧版 `/maintenance/cleanup` 已移除 |

## 数据与存储

- 自定义模型（`chat.halo.run/v1alpha1`）：`ChatChannel`、`ChatMessage`、`ChatFile`、`ChatGuest`，均由 Halo 数据库持久化。
- 聊天文件物理根目录：`{halo.work-dir}/chat-data/files/yyyy/MM/<随机键><安全扩展名>`；临时上传位于 `{halo.work-dir}/chat-data/tmp/`，失败/取消自动清理，超过 1 小时的残留由定时任务清理。
- 游客 Cookie 使用 Halo Secret `halo-chat-signing-key` 中的 HMAC-SHA256 签名，HttpOnly、SameSite=Lax，HTTPS 下带 Secure；服务端只保存昵称快照/哈希 IP，不保存明文 IP。
- 备份：随 Halo 工作目录一起备份 `chat-data` 与数据库。迁移：保持 `metadata.name`、模型 Group/Kind 与字段兼容即可原位升级。
- 卸载：Halo 移除插件记录/JAR 后不会自动删除 `chat-data` 中的物理文件；如确认不再需要，请先备份后手动删除该目录。插件 `stop()` 只注销运行时 Scheme/停止调度，不删除业务数据。

## 安全说明与已知限制

本次 2.1.0 修复/加固的要点：

- **越权与资源归属**：发言同时校验可读+可发言；成员/登录/游客策略在所有写路径一致；编辑/删除要求 `senderType=USER`、`source=BUILTIN` 且属于当前登录用户；编辑内容强制转纯文本。
- **RBAC 最小化**：三角色模板改为逐资源逐动词授权；自定义聊天管理员可完成实际管理动作，但普通用户/匿名不能访问管理 API。
- **文件上传**：按块流式限额并原子预留总额度，失败回滚；活动内容扩展（HTML/SVG/脚本/可执行文件等）拒绝上传；媒体类型只信文件头，仅 PNG/JPEG/GIF/WebP/AVIF/BMP 可内联，伪装文件按不透明附件下载；下载带 `nosniff`、沙箱 CSP、`no-store`、强制 attachment；文件名去路径/控制字符。
- **游客与代理头**：只信任回环/私网代理传来的转发头，取右侧非代理跳，防首段 XFF 伪造限流键；昵称保留词含中英文管理员/系统身份；改名也限流并受游客开关约束；签名格式/长度校验；HttpOnly Cookie。
- **XSS 与响应头**：镜像富文本由 DOMPurify 3.5.2 + 严格标签/属性/协议钩子清洗，禁用 SVG/MathML/事件处理器/脚本协议，链接强制 `noopener noreferrer nofollow ugc`；独立页下发 CSP、X-Frame-Options、Referrer-Policy、Permissions-Policy；附件资源同源策略。
- **SSE 防滥用**：每身份/全局连接上限，断开幂等释放；流期间逐事件重新校验读取权限；`no-store`。
- **输入与信息暴露**：频道名/简介/头像地址/公告/消息长度与控制字符统一校验；删除中的频道视为不存在；限流与配额数值钳制防溢出；管理用户搜索不再返回邮箱，存储接口不泄露绝对路径；非法 JSON 返回 400。
- **前端依赖**：DOMPurify 升至 3.5.2；移除未使用的 `canvas-confetti`、`vue-router` 等依赖，减少供应链面。

安全提示/限制：

- 不替代杀毒/内容审核；管理员仍应限制上传权限并遵守当地法律。公开频道任何访客都能发言，请合理设置限流与游客开关。
- 实时事件与限流为单实例；多节点需额外共享设施，不能依赖内存限流跨节点生效。
- 评论组件模式接受 Halo 核心评论产生的 HTML，同步到聊天后仍经过前端 DOMPurify；若评论插件本身存在漏洞，应及时升级 Halo/评论插件。
- 2.1.0 管理接口 `/maintenance/cleanup` 改为 `/maintenance`；随插件发布的新 UI 已同步，无外部公开兼容承诺。

## 测试记录

测试时间：2026-12-20。环境：Windows，本机 Chrome（Playwright 无头），Halo **2.27.3** 官方发行版，JDK 21.0.10，Node 24.13.0，pnpm 10.33.0。

| 测试 | 结果 | 证据 |
| --- | --- | --- |
| 后端 JUnit（消息限流关闭/ALL/IP 隔离与默认值、文本/文件共用准入、设置归一化、文件 MB 换算、单文件/总容量恰好边界+1 字节拒绝、0=不限、并发预留、文本/游标/上传/SSE/频道权限等） | **57/57 通过**，0 skipped，12 个测试类 | `build/test-results/test/` |
| 前端类型检查、oxlint、ESLint、Console/公开页生产构建 | 全部通过；oxlint 0 error/0 warning，ESLint 0 error；UI 单测 **24/24**（含消息限流模式与 1–1,000,000 校验、频道弹窗回归） | `ui/src/__tests__/` |
| 最终 2.1.0 JAR 在 Halo 2.27.3 热升级/运行 | 18094 从 2.0.2 热升级 3/3；18093 从 2.0.2 热升级 3/3，新运行时就绪 | `docs/tests/upgrade-18094-2.1.0.log`、`upgrade-18093-2.1.0.log` |
| API / RBAC / 消息限流三态实测 / 文件大小与总容量精确边界 / 过期时间写入 / 删除释放配额 / 频道编辑 / 分页 / 设置全字段 / SSE / 安全负向 | **109/109 通过** | `docs/tests/chat-2.1.0-api-result.json` |
| 真实 Chrome 1440×900 + 390×844：**进入频道默认贴底**、滚顶历史/15秒补充、**2560×4000 大屏自动填入全部历史且新消息自动出现并贴底**、发送删除、图片预览、跨端实时、公共/普通频道编辑、**消息限流开关/模式/数字 UI 保存与恢复**、无未捕获异常 | **51/51 通过** | `docs/tests/chat-2.1.0-browser-result.json`、`docs/screenshots/2.1.0/` |
| 旧版 1.0.0 → 2.0.0 直接覆盖继承（数据契约相同） | 造数 11/11、升级动作 5/5、继承校验 **21/21** | `docs/tests/chat-2.0.0-upgrade-result.json` |
| 最终 2.1.0 热升级到保留 1.0.0 继承数据的实例并复读旧 Cookie/消息/公告/文件/配置 | 升级动作 3/3、旧数据复验 **8/8** | `docs/tests/upgrade-18093-2.1.0.log`、`docs/tests/chat-2.1.0-legacy-hotupgrade-result.json` |
| 最终 2.1.0 JAR 生命周期：状态转换、禁用后接口停止、启用、卸载、保留磁盘数据、重装 | **11/11 通过** | `docs/tests/chat-2.1.0-lifecycle-result.json` |
| 静态要求：界面源码无 emoji 图标（`Extended_Pictographic` 0 命中）、无旧绿色主题残留 | 通过 | 扫描 `ui/src` 的 TS/Vue/CSS/HTML |

2.1.0 的滚动修复、限流架构、全部文件大小边界测试与逐项证据详见 [测试报告-2.1.0](docs/tests/测试报告-2.1.0.md)。

升级继承实测的具体数据：1.0.0 → 2.0.0 阶段，旧版签名游客 Cookie 升级后仍解析为 `GUEST`；旧版公共/群组消息、群组元数据与公告、上传文件字节全部可读；旧配置 `guestNameMaxLength=24`、`messageMaxLength=2345`、`guestRateLimit=33`、`userRateLimit=77`、`maxFileSizeMb=77`、`maxTotalSizeMb=512`、`expireDays=3`、`composer.mode=BUILTIN` 保留；新字段落到 16/20，随后更新为 12/15 并即时反映到公开 `/me`。最终 2.1.0 在保留该批 1.0.0 数据的实例上热升级后，旧游客 Cookie、消息、公告、文件字节与旧限制仍全部存在，游客仍可发送新消息。

2.1.0 专项实测摘要：

- **滚动**：桌面进入含 30 条历史的频道，首屏 8 条且 `scrollHeight - scrollTop - clientHeight ≤ 2`；顶部滚动/15 秒定时继续分批无重复。超大 2560×4000 视口下所有 30 条全部显示仍无滚动条，页面自动拉取完所有历史；随后通过 API 发送新消息，匿名大屏页面自动出现第 31 条且仍贴底、无“未读新消息”误计。
- **消息限流**：设置关闭时即使已满的 ALL/IP 桶也存在，连续 3 条仍全部 201；开启 ALL 额度 2：前 2 条 201、第 3 条换不同登录用户仍 429；上传文件形成的消息也被同一桶拒绝且不写盘。切换 IP 额度 2：同 IP 不同登录用户共享额度，第三人 429；可信代理转发头得到另一真实客户端 IP 后有独立 2 条额度、第三条 429。三种状态全部由管理 API 保存并回读；Chrome 实际点击开关、选择 IP、输入非法 0 被阻止、改为 3 保存后刷新仍为启用 IP/3，再改回关闭 ALL/60。
- **文件大小/总容量**：单文件设 1 MB，恰好 1,048,576 字节上传 201 且 `usedBytes` 恰好增加 1,048,576；多 1 字节 413、`usedBytes` 与磁盘占用均不变；删除测试文件释放全部额度。总容量设为当前已用字节之上的下一个整 MB，上传恰好填满剩余字节的文件 201 且 `usedBytes == maxTotalBytes`，再多 1 字节 413 且占用不变；删除后恢复基线。两项上限都设 0 时 4096 字节上传成功且界面读到 0=不限。`expireDays=3` 时新文件 `expiresAt` 实测约三天后。上述并配合 40 路并发预留单测、恰好边界/+1字节/0=不限单测。
- 2.0.1/2.0.2 的频道类型、PATCH、公共频道可见/发言/成员、RBAC、消息归属、游客上传联动、文件 MIME/魔数、SSE 连接上限、设置全字段等回归全部保持通过。

复现测试脚本（均放在插件 `scripts/qa/`，不进入 JAR）：

```powershell
# Halo 2.27.3 测试实例由工作区固定 jar 启动，工作目录必须是不含生产数据的 .dev/ 独立目录
$env:HALO_BASE_URL='http://127.0.0.1:18094'
node .\scripts\qa\api-e2e.mjs install-final
node .\scripts\qa\api-e2e.mjs fresh-test
node .\scripts\qa\browser-e2e.mjs
# 对运行中的旧插件热升级当前构建（无需重启 Halo）
node .\scripts\qa\api-e2e.mjs upgrade-running
# 升级链：另一个独立实例
$env:HALO_BASE_URL='http://127.0.0.1:18093'
node .\scripts\qa\api-e2e.mjs legacy-fixture
node .\scripts\qa\api-e2e.mjs upgrade-final
node .\scripts\qa\api-e2e.mjs verify-upgrade
node .\scripts\qa\api-e2e.mjs legacy-spot
# 生命周期状态转换（脚本不会杀掉/重启 Halo；重启由外部验证，避免误伤正在使用的实例）
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\qa\lifecycle-e2e.ps1
```

耗时较长的浏览器/生命周期测试建议用后台任务运行并重定向日志（如 `Start-Job` 或 `pwsh -File ... *> .dev\test.log`）；状态转换脚本只操作插件记录，不终止 Halo 进程。

## License

GPL-3.0。详见仓库根目录 [LICENSE](LICENSE)。图标来自 Remix Icon（Apache-2.0），通过 `@iconify-json/ri` 构建进插件；不引入任何远程字体或图片依赖。

## 截图

全部为 2.1.0 在 Halo 2.27.3 上真实运行截图，位于 `docs/screenshots/2.1.0/`：

桌面聊天（首屏窗口 8 条、滚动定位恢复）：

![桌面聊天](docs/screenshots/2.1.0/01-desktop-chat-initial-window.png)

公开频道与文件预览：

![公开频道](docs/screenshots/2.1.0/02-desktop-chat-public.png)

移动端频道列表（390×844，2x）：

![移动端频道列表](docs/screenshots/2.1.0/03-mobile-channel-list.png)

移动端游客昵称底部抽屉：

![移动端游客弹窗](docs/screenshots/2.1.0/04-mobile-guest-dialog.png)

移动端聊天与实时消息：

![移动端聊天](docs/screenshots/2.1.0/05-mobile-chat-guest.png)

管理员概览：

![管理员概览](docs/screenshots/2.1.0/06-admin-overview.png)

管理员频道：

![管理员频道](docs/screenshots/2.1.0/07-admin-channels.png)

管理员聊天记录检索：

![管理员聊天记录](docs/screenshots/2.1.0/08-admin-messages.png)

管理员文件：

![管理员文件](docs/screenshots/2.1.0/09-admin-files.png)

管理员设置（有未保存更改）：

![管理员设置](docs/screenshots/2.1.0/10-admin-settings-dirty.png)

管理员设置（保存后）：

![管理员设置已保存](docs/screenshots/2.1.0/11-admin-settings-saved.png)

管理员移动端概览与设置：

![管理员移动端概览](docs/screenshots/2.1.0/12-admin-mobile-overview.png)

![管理员移动端设置](docs/screenshots/2.1.0/13-admin-mobile-settings.png)
