# Jasna-LTX 资源库 (1:1 独立复刻与自动同步版)

本工程是针对 `Jasna-LTX 资源库` 的 1:1 完整技术复刻，具备**零维护、全自动定时同步、纯前端极速响应、暗黑设计系统与下载器直接联动**的能力。

> 主站：<https://ltx.ltxrl.de/>（备用：<https://msinc-ltx-hub.pages.dev/>）

---

## 数据来源与同步管线

本站目标是**功能与界面元素 1:1 复刻原站**，资源目录不要求与原站逐条一致，而是通过我们自己的多渠道**只采集有真实下载链接的 LTX 资源并不断丰富**：原站当前元数据快照提供高质量基础数据，再结合 xiaoma 镜像、liqman 每日 CSV、GitHub 镜像、sukebei LTX 磁力与按日领取的原站链接等自有渠道，当前 `data/movies.json` 保留 **11,957 条全部带真实链接**的作品并会继续增长（2026-12-30 通过原站登录账号额度领取新增 120 条）。新条目必须带有效下载链接才会入库，按资源文件指纹（ed2k 的 size+md4、magnet 的 btih）去重；没有链接的条目不进入目录。番号按零填充规范化去重（如 `JUR-081` = `JUR-81`）。

| 来源 | 用途 | 方式 |
| --- | --- | --- |
| `ltxlib.dpdns.org`（原站；普通 Chrome 通过 Turnstile 后读取加密 API） | 高质量**元数据基准**（标题/中文标题/演员/题材/封面/截图/字幕/评分/`pending`/`resources` 等）与额外的真实链接领取渠道 | `/api/items/query` 分页快照作为元数据来源；只保留已取得真实链接的作品，原站真实下载链接通过 `/api/resources/claim` 领取（游客 60/IP/日；登录账号按等级，Lv.1 为 120/日，按账号独立计数）补充到目录。2026-12-30 已用登录账号额度成功领取并新增 120 条（112 ed2k、8 磁力） |
| [liqman/ltx-catalogue](https://github.com/liqman/ltx-catalogue) | 每日 LTX 全量目录快照（主数据源） | 拉取 `data/ltx_catalogue.csv`，增量合并、链接按指纹去重 |
| [ixjx/my-ltx-hub](https://github.com/ixjx/my-ltx-hub)、[DowenAI/jasna-ltx-site](https://github.com/DowenAI/jasna-ltx-site)、[jiangfenggang/my-ltx-site](https://github.com/jiangfenggang/my-ltx-site) | 镜像目录（补齐缺失字段/新增链接） | 拉取各自 `data/movies.json`，只补空白字段，新增资源去重 |
| [pcshmily/my-ltx-site](https://github.com/pcshmily/my-ltx-site)、[qun950303/jasna-ltx](https://github.com/qun950303/jasna-ltx)、[LargeFace/jasna-ltx](https://github.com/LargeFace/jasna-ltx)、[silent1214/jasna-ltx-mirror](https://github.com/silent1214/jasna-ltx-mirror)、[qw7843805/my-ltx-hub](https://github.com/qw7843805/my-ltx-hub) | 扩展镜像渠道（补齐标题/演员/片商/日期/封面/评分等空白字段；只新增带链接作品） | 拉取各自 `data/movies.json`，仅填空白字段，按 ed2k/magnet 指纹与番号去重 |
| [xiaoma404/my-ltx-hub](https://github.com/xiaoma404/my-ltx-hub) | 完整目录镜像（补充元数据与带链接作品） | 拉取 `data/movies.json`，补齐既有作品空白字段；只新增带真实链接的作品（无链接条目不收录），题材标签映射回官方 `cX=Y` 分类代码，番号按零填充规范化去重 |
| [violxzw/ltx-hub](https://github.com/violxzw/ltx-hub)、[ljc160200407-del/Jasna-LTX](https://github.com/ljc160200407-del/Jasna-LTX)、[fe1lowkm1/my-ltx-hub](https://github.com/fe1lowkm1/my-ltx-hub)、[longsu2122-ctrl/my-ltx-hub](https://github.com/longsu2122-ctrl/my-ltx-hub)、[Jiwxan/jasna-ltx-site](https://github.com/Jiwxan/jasna-ltx-site)、[IYCH33/jasna-ltx-site](https://github.com/IYCH33/jasna-ltx-site)、[mbgmbgmbg/mbgmbgmbg.github.io](https://github.com/mbgmbgmbg/mbgmbgmbg.github.io)、[zccguagua/my-ltx-hub](https://github.com/zccguagua/my-ltx-hub)、[aaaisan/my-ltx-hub](https://github.com/aaaisan/my-ltx-hub)、[tanyi0815/ltx-zysync-hub](https://github.com/tanyi0815/ltx-zysync-hub)、[qwasddd/ltx-site-fnos](https://github.com/qwasddd/ltx-site-fnos)、[zybzhong/my-ltx-hub](https://github.com/zybzhong/my-ltx-hub)、[ilanlande/my-ltx-hub](https://github.com/ilanlande/my-ltx-hub) | 元数据镜像（只补既有作品的评分/票数/中文标题/演员等空白字段） | `merge_mirror_snapshots.py` 的 `metadata_only` 模式：**绝不新增条目、不新增/替换链接**，只填空白字段、按番号去重；这些目录混有非 LTX 条目，因此只作为元数据来源 |
| `sukebei.nyaa.si`（仅标题含 LTX 的发布） | 给缺链作品补 LTX 磁力链接；新增所有发现的 LTX 作品（不要求原站收录） | `scripts/sync_nyaa_ltx.py`：多排序 + 番号前缀搜索发现 LTX 种子，按 btih 与规范化番号去重；缺链作品自动补磁力链；新番号优先查原站 SSR 取元数据，原站没有时用种子标题建简化条目（后续由 JavDB 等补齐）；发现结果缓存于 `data/nyaa-ltx-cache.json`。本地可经系统代理运行：`LTX_PROXY=http://127.0.0.1:7897 python scripts/sync_nyaa_ltx.py` |
| [xiemoxiaoshaso-arch/ltx-data](https://github.com/xiemoxiaoshaso-arch/ltx-data) | 原站加密接口目录快照（头像、题材词典等） | 拉取 `data/catalog.json` 补充元数据 |
| `javdb.com` / `javdb570.com` | 补全既有作品已公开的标题、中文标题、日期、片商、导演、演员、封面、题材、评分 | 仅匿名访问公开详情页 `/v/<vid>`，不登录、不发送账号 Cookie；只填空白字段、按已知视频 ID 限速缓存。**不再执行按番号批量搜索，也不使用或配置 JavDB 登录 Cookie**；JavDB 搜索补齐已停用 |
| `www.javbus.com` | 补全缺少 JavDB 视频 ID 作品的题材、演员、片商、导演、日期、封面 | `scripts/fill_javbus_gaps.py`：抓取详情页 `/CODE`，类别标签映射回官方题材代码，仅填空白字段，逐条限速并缓存于 `data/javbus-gap-cache.json`；无 JavBus 链接的作品按番号 `/CODE` 直查（404 记录 7 天负缓存），带数字前缀的素人番号（如 `420POW-097`）直查 404 时自动回退到去掉前缀的番号（`POW-097`）；支持代理（`JAVBUS_PROXY` / `HTTPS_PROXY`） |
| `www.subtitlecat.com` | 补全中文字幕下载链接 | 搜索页 + 字幕页，完整番号匹配且仅接受 zh-CN / zh-TW / chs |
| `cf.javfree.me` | 补全长截图 | 探测 `HLIC/<CODE>-demosaic.jpeg`，经 `/api/img` 代理 |
| MGS / Knights / MAX-A / S1 / Up-timely | 补全官方无水印封面 | 官方页面与 CDN 探测，写入封面映射 |

同步任务由 `.github/workflows/sync.yml` 每 6 小时执行一次（UTC 01:09 / 07:09 / 13:09 / 19:09）；其中 01:09 UTC 这轮排在 liqman 每日快照发布（通常 00:20–00:50 UTC）之后，当天新增能第一时间进入目录。sukebei LTX 补链、公开 JavDB / JavBus 与字幕/截图回填均按时间预算限量运行，失败不会阻断主数据同步。JavDB 只匿名访问公开页面，不使用账号 Cookie。每次构建前由 `scripts/audit_catalog.py` 校验硬性规则（全部有链、无重复番号/指纹、无坏题材、无占位封面），审计不通过时工作流不会提交目录。

> 渠道准入核验：`qiucx/my-ltx-hub` 的 133 条新增作品经 sukebei 种子标题核验为普通 JAV（`[Reducing Mosaic]`/`[FHD]`/WEB-DL 等，无 LTX 标识），已拒绝新增；`Keylee1989/avplay-plus` 中 4,260 条 LTX 标记资源与现有目录的番号和 ed2k 指纹完全重复，无新增。无链接或非 LTX 资源一律不入库。

---

## 🧩 原版前端 / SSR / 加密 API

主站 `/` 已切换到原站当前编译前端资源（`assets/`，入口 `index-CsqDEksL.js`，核心包 `core-CAZ9oN9l.js`，样式 `index-BwrzRhJJ.css`），并提供与原站一致的 SSR 路由：

- `/`：首页 SSR（`functions/[[path]].js` + `functions/_lib/ssr.js`），首屏带 `__LTX_INIT__` 初始化数据，前端挂载后继续通过 API 交互；
- `/movie/<CODE>`：详情页 SSR（不存在返回 404）；
- `/playlist`：片单广场 SSR；`/sitemap.xml` 动态站点地图；`/robots.txt`。
- `/api/crypto/session`：ECDH P-256 握手；其余带 `X-LTX-Session` / `X-LTX-Request` 的 `/api/*` 请求由 `functions/_lib/orig_api.js` 处理，使用 HKDF-SHA256 → AES-256-GCM 加密响应（`ltx-api-response-v1`）。评论、反馈、投稿等写入 `LTX_KV`。
- **下载链接协议**：与原站一致，`/api/items*`（query/batch）返回的条目 `link` 恒为空字符串，客户端按 `linkId`/`linkName` 懒加载；真实链接仅通过 `/api/resources/claim` 返回（无链接条目 `hasLink:false`，不会显示复制/下载按钮）。公开的 `/data/*` 只允许白名单文件：`movies-manifest.json`、`code-index.json`、`dmm-cover-map.json`、`jb-cover-map.json` 和脱敏后的 `chunks/NNN.json`，其它文件（含 `movies.json`、`catalog.json`、缓存和分片 manifest）返回 404；分片移除了 `link`、`links`、`pending_links` 与 `resources[].link`，多资源只保留可领取资源的公开元数据。
- **每日领取额度（按等级）**：与原站客户端表一致，游客（tier 0）每 IP 每日 60 部；登录账号按贡献等级为 Lv.1 120、Lv.2 240、Lv.3 480、Lv.4 960、Lv.5 1920、Lv.6 不限（等级阈值 0/50/200/500/1200/3000 贡献值），领取计数按账号独立。同一作品当天重复领取不重复计数，返回 `quota` / `newlyClaimed` / `releaseToken`；超额返回 429 `dailyQuotaExceeded`。`/api/auth/me` 返回当前 `resourceQuota`（每日 UTC+8 0 点重置）。2026-12-30 新前端还会读取 `resourceQuota.monthlyBonus`（`limit`/`remaining`/`used`/`resetAt`，按 UTC+8 月初重置）；当前目录没有资源下架审核流，因此保留该字段结构并返回 0 额度。`releaseToken` 绑定领取者（账号或游客 IP），`/api/resources/release` 校验 5 分钟有效的签名并退还对应番号的当日额度（无效凭证 403 `invalidToken`，参数缺失 400 `invalidRelease`）；凭据只允许退还本次新领取的番号，可只退还其中失败的子集，重复或非本次番号不会重复退额度。批量领取按整批预检：若新增番号数会超过剩余额度，整批返回 429 `dailyQuotaExceeded` 且不消耗额度（`newlyClaimed` 为空，仅已领取番号可返回链接）；额度状态无法写入（含 KV 不可用）时返回 503 `storage`，不发放真实链接或退还凭证，退还写入失败也返回 503 `storage` 而不是虚报已退还。
- **多资源与 v2 按需领取**：`/api/resources/claim` 的 `items[].resourceId` 现在精确选择对应资源——多资源作品只返回指定资源，未知或缺少链接的 `resourceId` 直接跳过，不会回退到主链接；同一番号每日仍只计一次额度。翻译/备用页 v2 与 `/movie/<CODE>` 详情页改用同源明文 `POST /api/legacy/resources/claim`：复制链接、单条添加下载、批量添加及从番号添加前都会先领取，再执行复制/下载；该接口复用原站 `ltx_u` 账号会话和 IP/账号额度（v2 旧登录 cookie 不视为原站账号，只按客户端 IP 计入游客额度）。原站加密 `/api/resources/claim` 及其 428 会话校验保持不变。
- **账号等级容量**：与原站客户端表一致，收藏女优 / 拉黑女优 / 期待列表上限分别为 Lv.1 60/60/60、Lv.2 120/120/160、Lv.3 240/240/400、Lv.4 480/480/800、Lv.5 1000/1000/1600、Lv.6 2000/2000/4000。`/api/me/sync` 与 `/api/me/migrate` 对会导致超限的新增操作返回 403 `quotaExceeded`，不落库；删除、更新已有条目和未设上限的集合不受影响。
- **链接异常反馈**：`/api/feedback`（`reason=bad_link`）记录各链接的异常反馈并按客户端去重（重复 409）；按原站 r25 规则，新入库资源满 72 小时后才开放 `bad_link` 反馈，服务端按 `resources[].id` 对应资源的 `added_at`（缺省回退条目 `added_at`，缺失或 ≤0 视为已开放）校验，未满返回 400 `tooNew`（`error` 为“新入库资源需满 72 小时后才可反馈异常”）；`not_ltx` 等其他带链接反馈不受 72 小时限制。`/api/feedback/link-status?code=<CODE>&client=<ID>` 返回 `counts` 与当前客户端 `reported`；`/api/feedback/link-cancel` 取消反馈。带链接的 `not_ltx` / `bad_link` 反馈会连同 `note`、`evidence` 写入 `feedback` 待审记录；登录账号对同一作品首次带链接反馈立即计 `+2` 贡献值且 `feedback` 计数 +1，同一账号再次反馈同一作品返回 409 `duplicate`，游客反馈只入队不记分。`/api/status`、`/api/health`、`/api/version` 与 `/api/v2/*` 管理接口和原站一样需要 `Authorization: Bearer <ADMIN_TOKEN>`（未建立加密会话返回 428，未配置或凭证错误返回 401）；授权后 `/api/v2/app/version` 与 `/api/version` 返回 `{ok:true,version:"v4.6.0"}`。
- **片单（`/api/lists*`）**：完整匿名编辑密钥（`editKey`）模型，KV 存储。支持创建、更新、增删作品、删除、点赞；查询 `scope=public|mine|saved`，`mine` 支持 `X-LTX-Edit-Keys` 及登录账号（`authorUid`）两种归属识别，并支持 `code` 探针（`probe`）。公开片单同步合并进 `/playlist` SSR。公开片单满 10 部作品后作者获得基础 +2 贡献值，每个有效获赞再 +0.5（按账号/客户端去重，支持游客）；取消点赞、隐藏、删除作品或删除片单时自动回退对应贡献值，旧版“首个公开片单固定 +2”的历史奖励在首次变更时按新模型重算。
- **账号与云同步（`/api/auth/*`、`/api/me/*`）**：KV 用户记录 + HMAC 签名 HttpOnly Cookie（`ltx_u`）+ 服务端会话表（`usess:<uid>:<sid>`），PBKDF2-SHA256 密码哈希。支持注册（绑定邮箱 +3 贡献值，每账号一次）、登录、登出、签到（+2 贡献值，连续 7/30 天加成）、昵称（全站唯一，重复返回 409 `nameTaken`，首次设置 +3）、修改密码、重置密码、会话吊销、恢复码（26 位，`sync-code/rotate`、`recover`）、绑定邮箱、`/api/auth/me`。云同步按 `kind+key` 存储带游标（`cursor`）的增量集合，支持 `/api/me/state?since=N`、`/api/me/sync`（含冲突时回传服务端权威行）与 `/api/me/migrate`（`merge`/`replace` 全量迁移）。注册/绑定邮箱按原前端域名白名单校验（禁用 `+` 别名）。
- **评论区与优质评论计分**：登录账号评论绑定 `authorUid`，读取时返回当前昵称与按贡献值计算的实时等级；游客评论继续按 `client` 标识。点赞按账号（游客按 `client`）去重并阻止自赞。登录账号发表不少于 15 字的评论后，作者立即获得 +1 贡献值，并被点赞每条有效赞再计 +0.5 贡献值；同一作品每个账号每日只计一条（基础分和点赞分共用名额）、每个账号每日最多计 10 条，单条评论最多计 100 个赞。取消点赞扣回对应 0.5 分；管理员删除评论时扣回基础分与全部已计点赞分，并释放当日名额。历史游客评论不追溯计分。
- **资源提交（`/api/submissions`）**：每次最多 200 行，链接可以是 `ed2k://|file|...` 或 `magnet:?xt=urn:btih:...`（裸磁力链接需附带 `{link, code}` 中的番号）。服务端按原站规则规范化番号并校验链接，按 BTIH/ED2K MD4 指纹和规范化番号去重；已在目录中或已排队的状态计入 `known`，格式错误或与已有指纹冲突的行原样返回在 `unrecognized`。新链接写入 KV 待审队列并返回 `{approved, queued, known, unrecognized, ids}`；登录账号每新增一条有效待审链接立即计 `+3` 贡献值且 `submissions` 计数 +1，重复、已存在、无法识别及游客提交不计分。当前目录为静态数据，暂不自动入库，因此 `approved` 恒为 0，审核通过后再由同步流程补充。与原站 r24 更新日志一致，同一登录账号（游客按 IP）滚动 1 小时内最多提交 1,000 条链接，按通过基础行数校验的提交行数计算；超限返回 `429 {error:"提交过于频繁，请稍后重试", reason:"rate", retry_after}`，不会写入待审队列或增加贡献值。
- **投稿/反馈审核（管理员 API）**：`GET /api/v2/contributions/pending?kind=submission|feedback&limit=20` 扫描全部待审记录并按创建时间倒序（最新优先）返回，`total` 为匹配的待审总数（反馈列表只含带链接的记录，包含 `note`/`evidence`/作者字段）；`POST /api/v2/contributions/review`，请求体为 `{kind, id, action}`：`submission` 支持 `approve`/`reject`，`feedback` 支持 `accept`/`reject`。审核只允许 `pending` 状态（重复审核返回 409 `invalidState`，未知记录 404）：`approve` 仅将 `approvedSubmissions` 计数 +1（旧版未记分且有作者记录的投稿在通过时补记 `+3` 与 `submissions`），`reject` 对有临时计分的投稿扣回 3 分并标记 `creditRefunded`；`accept` 将 `acceptedFeedback` +1，`reject` 扣回反馈临时分 2 分。驳回不减少 `submissions`/`feedback` 总计数，原因与规则中的“未通过、被驳回时自动扣回对应分数”一致。
- **KV 写入限流**：Cloudflare KV 对同一键每秒写入有上限；账户贡献值、评论/片单状态、资源领取/退还额度等高频共享键遇到 429 时最多退避重试 3 次（约 1.1s / 1.6s / 2.1s），避免快速连续操作直接返回 500。
- **加密响应格式**：`/api/items*` 与 `/api/lists*` 支持 `X-LTX-Accept-Format: bin-v2` 二进制密文（`application/vnd.ltx.encrypted+bin`，≥1KB 时 gzip）；其余接口返回 v1 JSON 密文（`application/vnd.ltx.encrypted+json`）。登录/注册/恢复等接口通过密文响应同时下发 `Set-Cookie`。
- 普通（未带会话头）的 `/api/*` 请求由 `functions/api/[[path]].js` 路由到 `functions/_lib/legacy_api.js`，保证旧版前端继续可用。
- 运行时目录 `data/catalog.json` 由 `scripts/build_catalog.py` 在每次同步工作流中自动重建，字段与前端原始协议保持一致（`actorTotals` / `genreTotals` / `updated_at` 毫秒时间戳等）。
- **简繁检索归一化与屏蔽规则**：与原站 r24_i3 一致，`/api/items*` 的自由搜索、`actor` / `actors` / `genres` / `maker` / `hideActors` 筛选、SSR 演员首屏，以及 `/api/lists` 的片单文字搜索支持中文简体/繁体自动互认；规则使用 `functions/_lib/han-variants.js` 中由 OpenCC `TSCharacters`（Apache-2.0）生成的 3,221 组字符等价映射，只影响匹配，不改写返回的标题、演员名等字段。屏蔽女优遵循原站 r23_i4：只隐藏她的单体作品，多人合演作品不受影响。
- **排序窗口与本地热门**：与原站客户端协议对齐，`/api/items*` 的 `sort.field` 接受 `score` / `trending` / `recommend` / `date` / `added` / `size` / `code` / `comments` / `list`，未知字段返回 400 `invalidQuery`。`score` 排序使用 `scoreWindow`（`24h` / `7d` / `30d`，缺省 `24h`），优先展示窗口内入库作品，再按 rank、评分和 votes 决胜，`asc` 时反转优先顺序；`trending` 使用 `trendWindow`（缺省 `24h`）。活跃窗口取值非法（含显式 `null`）返回 400 `invalidQuery`，非活跃窗口字段被忽略。新前端在用户点击想看/下载时通过 `POST /api/trending/pulse` 批量上报匿名 `{code, action:'want'|'download'}` 事件（每请求最多 500 条，非法事件忽略；非数组/超量返回 400 `invalidEvents`）；克隆按小时桶存入 KV 的 `pulse:d:YYYY-MM-DD` 键（保留 40 天），`trending` 查询汇总对应 24h/7d/30d 窗口的事件，并将 `want×1 + download×3` 与本地 `comments` / `people` / `likers` / `lists` / `votes` 活动计数合并后按窗口衰减计算。`trendSummary.source` 仍为 `local`；前 20 条带 `trend.rank`，`total` 为本地有热度条目的数量。`/api/items/batch` 的 `trending` 排序同样使用这些 pulse 计数。
- **推荐排序与相似作品**：`sort.field:'recommend'` 接受推荐请求对象 `recommend`（`favActors`、`wantCodes`、`addedCodes`、`listCodes`、`dismissedCodes`、`recentCodes`、`dislikedGenres`、`dislikedActors`、`preferredGenres`、`includeWanted`、`includeProfile`、`similarTo`、`seed`，未知字段和类型错误返回 400 `invalidQuery`）。推荐会排除 `wantCodes`（除非 `includeWanted:true`；`hiddenCount` 记录因此隐藏的数量）、`addedCodes`、`dismissedCodes` 与屏蔽的题材/演员，按收藏演员、想看/已下载/片单/偏好题材及稳定文字 `seed` 的抖动做本地近似评分，并给结果附加 `recommendReason`（`fav_actor` / `actor` / `maker` / `genre` / `explore` / `cold` / `similar`）。`includeProfile:true` 返回 `recommendProfile`（`topGenres`、`topActors`、`topMakers`、`seedCount`）；`recommend:{similarTo:'<CODE>'}` 仅保留共享题材/演员/片商的作品并排除自身。评分权重为本项目本地近似值，不保证与原站逐项一致。
- **随机排序（换一批）**：与原站 2026-12-31 实测一致，`/api/items/query` 与 `/api/items` 支持请求字段 `randomSeed`（字符串，最长 256 字符；数字/布尔/对象/数组或超长返回 400 `invalidQuery`；空字符串、`null` 或缺省视为未启用）。启用后按确定的 FNV-1a 哈希（`seededUnit(seed, code)`）对当前匹配结果排序：同一 seed 顺序稳定、不同 seed 重新洗牌；该排序覆盖普通排序、推荐排序与本地热度过滤（不再应用推荐排除/评分或 trending 过滤），仍保留普通筛选、分页、计数与 `snapshot` 校验；结果不附加 `recommendReason` / `recommendProfile` / `hiddenCount`。原版“随机”排序按钮每次点击生成新的 `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}` seed 并携带 `randomSeed` 请求。
- **日期筛选**：`/api/items*` 支持 `dateFrom` / `dateTo`（`YYYY-MM-DD` 闭区间）。默认按发行日期 `date` 过滤；新前端切换“入库日期”时发送 `dateField:'added'` 和 `dateTz`（浏览器 `getTimezoneOffset()` 分钟数，UTC+8 为 -480），服务端将 `added_at` 换算为浏览器本地日历日后再比较。`dateTz` 限幅到 ±840 分钟，非 `added` 时忽略。
- **查询契约（snapshot / locate / 严格校验 / 响应模式）**：与原站 2026-12-31 实测一致，`/api/items/query` 的 `responseMode` 缺省或 `'full'` 返回完整响应；`'page'` 仅在 `metadata:false`、携带当前 `snapshot` 且无 `locate` 时允许，返回分页字段但省略 `statusCounts` / `actorCounts` / `genreCounts` / `makerCounts` / `typeCounts`；`'similar'` 需要 `recommend.similarTo`，只返回 `{snapshot, items}`；`'downloadedCount'` 需要 `downloadedCodes` 数组，只返回 `{snapshot, downloadedCount}`；其它值以及未知排序字段、非法 `dir`、非法 `status`/`type`、类型错误的数组字段、非法日期/日期字段、`limit` 非正整数或 `offset` 非非负整数，统一返回 400 `invalidQuery`。`limit` 最大 100（更大值截断为 100）。请求携带 `snapshot` 时必须为非空字符串且等于响应中的快照，过期或不匹配返回 409 `snapshotExpired`（`/api/items` GET 与 `/api/items/query` POST 一致）。`locate` 为当前匹配结果中的番号时，忽略传入的 `offset`，返回该番号所在页（页首为 `floor(index / limit) * limit`）；番号不在结果中时回退到传入的 `offset`。GET `/api/items` 的 `limit` / `offset` 查询串按数值解析，其余参数走同一套校验。
- **查询 facets 与字典**：与原站 2026-12-31 实测一致，`metadata:false` 仍返回按当前匹配结果统计的 `typeCounts`、`statusCounts`、`subCount`、`soloCount`、`t98Count`、`actorCounts`、`genreCounts`、`makerCounts`（`typeCounts` 固定按 `ed2k`、`magnet` 顺序；`genreCounts` 只统计题材字典中存在的键，条目自带 raw 题材键保持不变），重字段 `actors`/`actorTotals`/`avatars`/`genres` 则留空。`metadata:true` 返回完整演员/头像字典，以及由原站字典补全到 265 条的题材字典（26 条差异在 `scripts/genre-dictionary-extra.json`，构建时并入）。SSR 首屏初始化数据保持原站精简形状：`actors`/`actorTotals`/`avatars` 只有前 48 位演员，`genreCounts`/`makerCounts` 为空，`genres` 仍为完整 265 条字典。
- **批量接口契约**：与原站 2026-12-31 实测一致，`POST /api/items/batch` 接受与 `/api/items/query` 相同的查询过滤对象（含 `wantCodes`、`hideCodes`、排序窗口与 `snapshot`），响应只包含 `{items, snapshot}`，不返回分页/计数等其它字段。未知字段、`responseMode`、非布尔值 `sub`、缺少 `sort.dir` 的排序对象、空/不匹配 `snapshot` 均按查询契约返回 400 `invalidQuery` 或 409 `snapshotExpired`。`limit` / `offset` / `locate` / `metadata` 虽可出现于请求中，但不影响批量结果：批量返回全部匹配（无分页），且始终为完整元数据。匹配总数最多 10,000 条，超过时不截断、不返回部分数据，统一返回 413 `{reason:'batchTooLarge'}`。旧的 `{codes}` / 数组 / `{items}` 批量入参不再接受。
- **演员占位清理与未知演员桶**：同步与构建阶段统一过滤 `N/A`、`A`、`N` 等占位演员名（`scripts/actor_utils.py`）；`scripts/clean_actors.py` 在工作流中清理历史数据。清洗后无有效演员的作品不伪造演员列表，而是归入 `（未知女优）` 桶并排在 `actorTotals` / `actors` 末尾；该桶参与 `actor` 筛选与 `actorCounts`，`items[].actors` 保持为空。`t98` 筛选按原站口径只看 ED2K 资源名（主 `linkName` 与 `resources[].name`，含 pending 资源），不看链接 URL 中的 `98T@` 前缀。
- **有链标记（hasLink）**：有任意真实下载链接（`link` / `links` / `resources`）的条目必须带 `hasLink:true`，否则原版前端会在链接被清空后把卡片判为无链并隐藏复制按钮。镜像补链/新增、Nyaa 补链、liqman 新条目和公开构建均维护该字段；`scripts/normalize_link_flags.py` 在工作流中统一校正历史数据，`audit_catalog.py` 对缺标记的已链条目直接失败。
- **多资源投影（resources）**：原版前端通过 `item.resources` 提供同作品多文件选择，领取时必须按 `resourceId` 精确命中。`scripts/normalize_resources.py` 在工作流中把 `links` 里尚未出现在 `resources` 中的真实文件补成带稳定 `res:` id、显示名、类型、大小与时间的资源条目；已有资源保持不动，并按链接指纹去重（同一文件的别名不算多资源）。当 `links` 中某个文件与顶层 `linkName` 一致、但旧主链仍是另一个文件时，该命名文件提升为主资源，顶层 `linkId`/`linkType`/`size` 保持一致；`linkId` 缺失时生成稳定 id。`audit_catalog.py` 会拒绝主链或额外链接缺少对应资源元数据的条目。

原自建前端仍保留为翻译/备用页：`/v2`（即 `v2.html`）保留 Google 翻译按钮；原 `/playlist` 的旧版页面位于 `/v2playlist`。中文标题（`title_zh`）同时由原版前端按语言设置自动展示。

---

## 🌟 核心功能特性

1. **1:1 暗黑拟物视觉规范**：
   - 极深碳黑底色 (`#0c0c0e`)、高质感卡片 (`#141418`) 与品牌粉红强调色 (`#e83e8c`)。
   - 左侧女优分类抽屉实时统计，右侧自适应栅格卡片流。
2. **纯前端零延迟检索**：
   - 支持番号、女优、片商、日文/中文标题拼音模糊检索。
   - 多维度即时排序（评分/热门的时间窗口 24h、7d、30d，日期、入库时间、体积、番号、随机排序）。
   - 无限滚动触底平滑加载（`IntersectionObserver`）。
3. **下载中枢与集成设置**：
   - 一键复制 ed2k / 磁力链接，支持精简文件名。
   - 批量导出面板（一键复制全部链接、统计累计下载总容量）。
   - 直连 **Aria2 RPC**、**115 云下载**。
4. **全自动云端同步（无需手动干预）**：
   - 主数据来自 LTX 每日全量快照，多镜像补充元数据，JavDB / SubtitleCat / JavFree 按预算补齐空白字段。
   - 内置 `.github/workflows/sync.yml`，在 GitHub Actions 云端**每 6 小时自动巡检一次**，新资源去重入库后自动重建分片并触发 Cloudflare 部署。

---

## 🚀 目录结构

```
jasna-ltx/
├── index.html                  # 1:1 纯前端单页应用
├── css/
│   └── style.css               # 原版 CSS 变量、毛玻璃与暗黑样式
├── js/
│   └── app.js                  # 极速搜索、过滤、排序与下载联动引擎
├── data/
│   ├── movies.json             # 全量源数据（包含资源详情、评分、字幕与时间戳）
│   ├── movies-manifest.json    # 前端加载清单（元数据 / 评分统计 / 分片索引）
│   └── chunks/                 # 前端数据分片（000.json … 每块 600 条）
├── scripts/
│   └── sync.js                 # 全自动数据更新同步引擎
├── .github/
│   └── workflows/
│       └── sync.yml            # GitHub Actions 云端定时作业（每 6 小时自动跑）
├── wrangler.toml               # Cloudflare Pages 配置文件
└── README.md
```

---

## 🛠️ 上线与自动同步配置步骤（大白话教程）

### 第一步：推送到你的 GitHub

1. 在 [GitHub](https://github.com/) 上新建一个空仓库（例如名为 `my-ltx-hub`）。
2. 在本地终端进入本目录，执行以下命令推送到 GitHub：
   ```bash
   git init
   git add .
   git commit -m "feat: init Jasna-LTX replica"
   git branch -M main
   git remote add origin https://github.com/你的用户名/my-ltx-hub.git
   git push -u origin main
   ```

### 第二步：在 Cloudflare Pages 绑定上线（终身免费）

1. 登录 [Cloudflare 控制台](https://dash.cloudflare.com/)。
2. 点击左侧导航栏的 **“Workers 和 Pages”** -> **“创建”** -> 切换到 **“Pages”** 标签页。
3. 选择 **“连接到 Git”**，选中你刚才新建的 `my-ltx-hub` 仓库。
4. 在构建配置中：
   - **框架预设**：选择 `None`（无）
   - **构建输出目录**：填写 `.`（直接留空或输入一个点）
5. 点击 **“保存并部署”**。
   - 约 10 秒后，Cloudflare 就会生成一个属于你的专属公网网址（例如 `https://my-ltx-hub.pages.dev`）。

### 第三步：享受全自动同步

- 从此之后，**你完全不需要任何手动操作**！
- 位于 `.github/workflows/sync.yml` 的 GitHub 定时机器人会在云端每 6 小时运行数据同步、目录构建和质量审计脚本。
- 一旦检测到有新片发布，机器人会自动更新数据并提交到你的 GitHub。
- Cloudflare 会在 10 秒内自动检测到 GitHub 变动，完成新资源的自动上线发布！

---

## 📚 扩展数据来源

2026-12-27 在原有数据基础上，合并了以下公开的同类 Jasna-LTX 数据源（只补充作品元数据与 ed2k / 磁力链接索引，不托管任何文件）：

| 来源 | 数据文件 | 规模 | 本次补充 |
| --- | --- | --- | --- |
| [LargeFace/jasna-ltx](https://github.com/LargeFace/jasna-ltx)（原站 API 快照；`qun950303/jasna-ltx`、`silent1214/jasna-ltx-mirror` 是其子集） | `data/movies.json` | 10,945 部 | 新增 6,259 部；4,686 部重叠作品的确认状态与链接以「任一来源已确认即确认」合并（1,116 部转为已确认、1,000 部补上链接） |
| [liqman/ltx-catalogue](https://github.com/liqman/ltx-catalogue)（MIT，每日全量快照，数据来自 ltxlib.dpdns.org） | `data/ltx_catalogue.csv` | 11,259 行 | 新增 471 部（该 CSV 不含分类/截图字段） |
| [jiangfenggang/my-ltx-site](https://github.com/jiangfenggang/my-ltx-site)（同源复刻） | `data/movies.json` | 5,521 部 | 新增 42 部待确认条目 |

合并后共 **12,299 部**（已确认 10,645 / 待确认 1,654）。合并脚本为 `scripts/merge_extra_sources.py`，各来源的 commit、统计与校验值见 `data/merge-report.json`。

> 说明：以上来源均为第三方公开仓库，仅供个人研究；作品的版权、链接有效性及所在地区法律法规请自行核实，请勿公开传播或用于商业用途。

## ⚡ 前端渐进加载（数据分片）

- `data/movies.json` 仍是构建用全量源数据（同步脚本与 RSS 生成使用）；线上不再直接公开该文件或 `catalog.json`，页面和脚本改用脱敏后的 manifest、分片与 API。
- 页面首次只加载 `data/movies-manifest.json`（元数据 + 评分统计 + 演员/分类计数）和 `data/chunks/000.json`（前 600 条），立即渲染；其余 20 块在后台按顺序拉取，边到边合并并更新列表，全部完成后写入 IndexedDB 作为完整缓存。下次访问直接从 IndexedDB 秒开，只读 manifest 校验 `total` / `updated_at`。
- 新增/更新作品后运行 `python scripts/gen_chunks.py` 重新生成 `data/movies-manifest.json` 与 `data/chunks/`；`.github/workflows/sync.yml` 的「生成前端数据分片」步骤会在每次同步后自动执行并随数据一起提交。
- 公开资源防泄漏审计：`python scripts/audit_public_assets.py` 会检查 manifest、分片、公开映射、RSS、根目录 HTML 和 v2 页面，禁止出现真实 `ed2k://`/`magnet:?` 链接、`data-link` 原链或 RSS `enclosure`，并校验 `_routes.json` 的 `/data/*` 路由、`_headers` 的 `no-store` 和 Functions 的公开文件白名单；`.github/workflows/sync.yml` 在质量审计之后自动运行该步骤，任一检查失败即中止提交。
- 改动后由 Cloudflare Pages 自动部署；已打开的页面刷新后生效（首次需重新完整加载一遍以写入新缓存）。

## 📡 RSS 订阅（最新入库）

站点提供一个自动生成的 RSS：<https://ltx.ltxrl.de/rss.xml>

- 内容：按入库时间倒序的最新 100 个已入库作品，`<link>` 指向作品详情页（`https://ltx.ltxrl.de/movie/<CODE>`），只含标题、番号、演员、发行日期、片商、入库日期等公开元数据；**不含真实下载链接、magnet 或 enclosure**，下载仍需在站内按账号/IP 额度领取。
- 更新：`.github/workflows/sync.yml` 在每次同步任务中运行 `scripts/gen_rss.py` 重新生成并提交 `rss.xml`，也可手动 workflow_dispatch。
- qBittorrent：可以把上述 URL 当作新作通知源阅读标题与作品页链接，但 RSS 不再提供可直接下载的磁力 URI，不能再用它绕过站内领取额度做自动下载。
- 本地重新生成：`python scripts/gen_rss.py`（可设 `LTX_RSS_LIMIT` 控制条数）。

## BitComet 磁力下载

「设置 → 下载设置」新增 BitComet 方式：网页里的 **magnet（磁力）** 作品可直接交给本机运行的 BitComet 下载。

- 前提：BitComet 已开启「远程下载 / Web 界面」（本机地址 `http://127.0.0.1:8080`），并知道用户名 / 密码。
- 在网站「设置 → 下载设置」选 BitComet，填 Web UI 地址、用户名、密码（保存目录可留空，使用 BitComet 的默认下载目录），点「测试连接」通过后勾选「设为默认下载方式」。
- 只有 magnet 链接会走 BitComet；ed2k 链接仍走 115 云下载（BitComet WebUI 不接受 ed2k）。下载记录里方式显示「BitComet」。
- 已安装旧版油猴脚本的，请刷新页面后在「下载设置」里重新下载安装（脚本版本 v2.5）。

## ⚡ 迅雷下载

「设置 → 下载设置」新增「迅雷」方式：由本机安装的迅雷直接接管任务，支持 **ed2k** 和 **magnet** 两种链接。

- 前提：Windows 已安装迅雷，且 `thunder://` 协议关联正常（本机：`D:\Program Files (x86)\Thunder Network\Thunder\Program\Thunder.exe`）。
- 打开「设置 → 下载设置」选「迅雷」，勾选「设为默认下载方式」即可，不需要填地址或密码。
- 点「添加到下载」会生成 `thunder://` 链接唤起迅雷；Chrome 第一次会询问「要打开 Thunder 吗？」，勾选「始终允许」后不再询问。
- 选迅雷后 `ed2k` 和 `magnet` 都交给迅雷（不再固定走 115）；下载记录里的方式显示「迅雷」。
- 需要油猴脚本 v2.4 及以上（当前 v2.5）；旧版脚本会提示重新安装。

## 🛡️ 离线壳与原子缓存更新

- `sw.js` 是 Service Worker 离线壳：安装时预缓存 `/` 与 `xd_plus.js/css`；页面导航网络优先（3 秒无响应回退缓存），断网时仍能打开页面并显示 IndexedDB 里上一次的完整数据。`/api/*`、`/data/*` 不经过 SW 缓存（数据由分片加载 + IndexedDB 自己管理）。
- 缓存更新改为原子替换：manifest 的 `total` / `updated_at` 变新时，后台把 21 个分片全部下载并校验总数后才覆盖 IndexedDB 旧缓存，成功后才刷新页面；失败会提示并保留旧缓存，每 30 秒自动重试，不会再先删缓存。
- 「发现」/详情面板（`xd_plus.js`）优先复用主应用已加载的 `window.__LTX_DATA`，不再额外下载 16.8MB 的 `data/movies.json`；只有等待 20 秒仍拿不到共享数据时才回退直连。


## 💻 本地版（不走 Cloudflare，不用域名）

不想经过 Cloudflare / 域名、想全部吃本机速度：一个只用 Python 标准库的 HTTP 服务把整个仓库直接挂在 `http://127.0.0.1:8787/`，数据、图片缓存全在本地，手动更新即可。

### 启动 / 停止
- 双击仓库根目录 **`启动本地版.cmd`**：自动打开 `http://127.0.0.1:8787/`（只监听本机 127.0.0.1，不暴露局域网，也不需要域名）。
- 停止：关闭弹出的黑色窗口，或在该窗口按 `Ctrl+C`。
- 换端口：`python local/server.py --port 8790`。需要 Python 3（本机已装 `C:\Program Files\Python314\python.exe`）与 Git。

### 手动更新
- 双击 **`更新本地数据.cmd`**：执行 `git pull --ff-only` 拉取 GitHub 最新数据（云端工作流平时自动提交到仓库的数据 / 分片 / RSS / manifest）。
- 或点本地版页面右上角「更新」：走 `/api/sync`，同样执行 `git pull --ff-only`，成功后页面自动刷新。
- 没有 Cloudflare 缓存延迟，拉完即生效；想手动改 `data/` 也可以直接改本地文件后刷新。

### 本地缓存
- 页面数据：manifest + 21 个分片全部从本地目录读取；完整数据还会存进浏览器 IndexedDB（下次秒开），断网也能开（Service Worker 离线壳 + 本地数据）。
- 图片：`/api/img` 首次把图片下载到 **`local\cache\img\`**（在程序目录里，随仓库走、不占 C 盘；清浏览器 / 重启都不丢，永久保留，不会自动过期）。图片按页面实际使用的 w×h 存成 webp；来源优先直连，失败才走系统代理。
- 一次缓存全部图片：启动本地版后双击 **`缓存全部封面.cmd`**，会把全部作品封面 + 女优头像（约 1.3 万张）一次性通过本地 `/api/img` 缓存进 `local\cache\img\`。它会跳过已经缓存的图片，可以随时中断、下次接着跑。需要连剧照（约 1 万张，体积更大）一起缓存：`python local\prefetch_images.py --kind cover,avatar,shot`。缓存目录已写入 `.gitignore`，不会提交进 Git。
- 图片缓存位置可用 `python local/server.py --cache-dir D:\某个目录` 改到别的地方。
- HTML / JS / CSS / RSS 都是本地文件，没有 CDN、没有 Worker、没有 Cloudflare 参与。

### 与在线版的区别
- 评论 / 提交 / 反馈 / 管理接口属于 Cloudflare KV 功能：本地版不提供（列表返回空或提示）；浏览、筛选、搜索、下载、`下载记录`、RSS 查看都可用。
- 下载仍由本机的 115 / aria2 / qBittorrent / BitComet / 迅雷完成；油猴脚本 **v2.5** 已加入 `http://127.0.0.1/*` 和 `http://localhost/*` 的 `@match` / `@include`，第一次在本地版使用前请在「设置 → 下载设置」重新下载安装脚本或更新已装脚本。
- 本地版只监听 `127.0.0.1`，同一局域网的其它设备访问不到（有意为之）。

## 🧪 v2 新首页预览（复刻原站 2026-12）

> 主站现已默认使用原版前端；`/v2` 作为带翻译按钮的备用/预览页保留。

- 入口：<https://ltx.ltxrl.de/v2>（片单广场：<https://ltx.ltxrl.de/v2playlist.html>）；旧版首页 `/` 与下载设置、下载记录、想看、提交等完整功能继续保留。
- 数据：2026-12-29 原站全量快照 14190 条与本站数据合并为 **15566 条（14011 已确认 / 1555 待确认，26 个分片，更新于 2026-12-29T00:26:43.137Z）**；保留本站已有的下载链接与独有数据，并沿用原站快照顺序与评分/评分人数。`/v2` 从 `movies-manifest.json` + 分片加载，不再只显示 SSR 的前 60 条；manifest/分片请求带 cache-bust，数据更新后要重跑 `_gen_v2.py` 以刷新 SSR 顶部总数。
- 界面：原站顶栏（收藏/期待/片单/提交/更新日志/设置/语言/用户）、侧栏女优筛选、快捷栏（评分/热门/推荐/随机/筛选/多选）、收藏心形按钮；`v2playlist` 为原站片单广场（40 个片单）；**更新日志**弹窗为原站 3 个版本 20 条更新；**个人中心**弹窗提供 登录/注册/恢复码 三个 tab（镜像不接原站账号，按钮提示并给出原站链接，账号系统本身由原站 + Cloudflare Turnstile 提供）。
- 设置（齿轮图标，`_gen_v2prefs.py` 生成、偏好存 `localStorage['v2.prefs']`）：主题（深色/浅色/系统）、封面（竖图/横图）、翻页方式（瀑布流/分页，60 条/页）、原标题、入库时间、详情链接、字幕标识、隐藏已下载/隐藏收藏、下载后移除收藏、精简 ed2k 文件名、纯封面（悬停前隐藏编号/徽标/操作按钮，保留评分）。各设置项已本地实测。
- “添加下载”复用本站已有的 115 / aria2 / qBittorrent / BitComet / 迅雷方式；成功/失败会写入 `ltx.dlHistory` 下载记录。
- 暂未做：DMM 封面（原站自身点击后也未生效，快照无 DMM 图源字段，DMM 直链当前返回 noimage）、真正接入原站登录/注册（Cloudflare Turnstile + 原站账号，镜像不保存密码）、提交资源（v2 暂指向旧版首页 `/`，旧版保留完整入口）、设置里的下载设置（跳到旧版 `/` 操作）；原站数据还在持续增长，后续需要再同步。
