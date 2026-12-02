# 微信云开发部署与联调

## 1. 环境 ID 与函数

`miniprogram/config.js` 已填入完整环境 ID `cloud1-d3gavh6hq88c38522`。AppID 为 `wx1ed9f3475de98eb7`。2026-10-12 已实际部署 `lifeMuseum`、创建 12 个集合与两个索引、配置千问并启用定时备份。真实微信登录、文字整理、入馆、云同步与备份恢复已通过。

Node.js 22+ 需随部署包上传本地安装的依赖，不选择“云端安装依赖”。使用独立暂存目录，避免将 pnpm 符号链接或本机密钥带入包中。当前官方 CLI 安装在被忽略的 `.checks/cloud-admin`，CLI 登录态由官方工具管理。

```powershell
# 首次准备官方 CLI，随后按其提示在浏览器完成账号授权。
pnpm --dir .checks/cloud-admin add --save-exact --ignore-scripts @cloudbase/cli@3.8.6
& .checks/cloud-admin/node_modules/.bin/tcb.cmd login --flow device

node scripts/build-cloud.js
node scripts/prepare-cloud.js
$deployStage = Get-Content -LiteralPath .checks/cloud-deploy-current.json -Raw | ConvertFrom-Json
pnpm --dir $deployStage.functionDir install --prod --frozen-lockfile --ignore-scripts --node-linker hoisted

# 新环境首次创建函数使用此命令；当前环境已完成，无需重复创建。
node scripts/cloud-command.js .checks/cloud-deploy-args.json
# 后续更新代码使用此命令，保留云端千问环境变量。
node scripts/cloud-command.js .checks/cloud-update-args.json
```

依赖固定在 package.json/pnpm-lock.yaml。AI 源码直接维护于 `cloudfunctions/lifeMuseum/ai/`。`.checks` 为本机部署和验证产物，不提交；重新运行准备脚本会生成新的独立目录，保留旧目录以便核对。

当前云端已核验：`Nodejs22.21`、超时 120 秒、内存 256MB、状态 Active。兼容 SDK 要求 Node.js ≥22。AI SDK 超时默认 90 秒，无自动重试；如客户端先超时，稍后重试会复用云端结果，正在处理时会提示等待。按真实函数耗时调整规格，不预置常驻实例。[CloudBase 运行环境支持](https://docs.cloudbase.net/cloud-function/runtime-support)。

## 2. 数据库集合

清单见 [collections.json](../deploy/collections.json)：

```text
lm_users        lm_families     lm_memberships  lm_people
lm_chunks       lm_history      lm_receipts     lm_assets
lm_aiResults    lm_usage        lm_backups      lm_maintenance
lm_reminders
```

每个集合设为**仅管理端可读写**，或使用 [database.rules.json](../deploy/database.rules.json) 的规则：read=false、write=false。小程序通过云函数访问数据，云函数会核对微信身份和家族权限；不直接开放集合给客户端。

建立以下组合索引，用于版本列表（普通非唯一索引）：

| 集合 | 字段及方向 |
| --- | --- |
| lm_history | id 升序，preservedAt 降序 |
| lm_backups | personId 升序，preservedAt 降序 |
| lm_reminders | status 升序，dueAt 升序 |
| lm_reminders | userId 升序，personId 升序，_id 升序 |
| lm_reminders | personId 升序，_id 升序 |

2026-11-12 已创建 `lm_reminders`（仅管理端可读写）及以上提醒索引，另建 userId + _id 查询索引用于跨人物通知列表。`lm_people` 的分页使用默认 `_id` 索引。不要为当前工程开启客户端全库读取权限。

## 3. 私有云存储

云存储使用基本权限 **ADMINONLY（仅管理端可读写）**，当前环境已生效。对应 [storage.rules.json](../deploy/storage.rules.json) 为 read=false、write=false，无需付费自定义规则。不要改成公开读取或 PRIVATE：真实测试发现 PRIVATE 下调用者仍可直接访问服务端创建的副本。

```powershell
& .checks/cloud-admin/node_modules/.bin/tcb.cmd storage rules update --acl ADMINONLY --json -e cloud1-d3gavh6hq88c38522
```

原声流程：云函数预留路径 → 核对用户和家族权限，签发**仅该暂存对象**的临时上传凭证 → 客户端直接 PUT 上传 → 服务端检查环境、路径、文件头和大小 → 复制到 `life-private/` → 保存资产 ID。已归档素材不再签发上传凭证。旧资料迁移同样只授权 `life-imports/` 中的指定暂存文件。凭证不写入本地配置、日志或长期缓存。暂存文件完成后尝试删除，失败不影响已验证原件。

读取素材时，云函数核对家族权限并生成 10 分钟有效的临时链接。实际测试：正确路径 PUT 200，持同一凭证改换路径 403；客户端直接读/写归档文件与直接读数据库均拒绝，经过云函数授权的下载为 200。临时上传元数据使用 [官方服务端存储接口](https://docs.cloudbase.net/api-reference/server/node-sdk/storage)，直接上传方式与 [官方上传示例](https://docs.cloudbase.net/api-reference/openapi/storage) 一致。

在微信公众平台 → 开发管理 → 开发设置 → 服务器域名中配置：

| 类型 | 本环境实际使用的域名 |
| --- | --- |
| request 合法域名（签名 PUT 上传） | https://636c-cloud1-d3gavh6hq88c38522-1435471539.cos.ap-shanghai.myqcloud.com |
| downloadFile 合法域名（授权回听） | https://636c-cloud1-d3gavh6hq88c38522-1435471539.tcb.qcloud.la |

换环境后须用新环境真实返回的上传和下载域名。模拟器当前允许跳过域名校验，测试成功不能替代真机域名配置。AI 请求使用 wx.cloud.callFunction。

规则与服务端绕过客户端规则的行为依据：[CloudBase 云存储安全规则](https://docs.cloudbase.net/storage/security-rules)、[规则变量说明](https://docs.cloudbase.net/rule/learn-rules)。

## 4. 云端千问环境变量

在 lifeMuseum **云函数后台**填写，不要发到聊天，也不要放入小程序 config.js：

| 变量 | 配置 |
| --- | --- |
| AI_API_KEY | 现有百炼 API Key |
| AI_BASE_URL | https://dashscope.aliyuncs.com/compatible-mode/v1 |
| AI_TEXT_MODEL | deepseek-v4.1-flash-1017 |
| AI_ASR_MODEL | qwen-audio-3.1-asr-flash |
| AI_TIMEOUT_MS | 90000 |

密钥、服务地址与模型权限须属于同地域；上表使用北京。当前已在用户授权下将本机五个 AI 配置项写入云函数，health 已返回 AI 可用。`deploy/.env` 不会被自动打包；修改本机文件也不会自动更改云端。

需要更新云端 AI 配置时，可明确执行 `node scripts/cloud-command.js --configure-ai`。该命令在内存中读取 `deploy/.env` 并通过官方 CLI 配置，不把密钥写入命令参数文本或临时 JSON，输出会脱敏。它更新整个 Environment 列表；若未来新增其他自定义云端变量，应先修改工具合并保留这些变量，再执行。代码更新命令不改环境变量。

后台配置小程序隐私保护指引，声明录音保存、云端存储及主动调用千问转写/整理的用途。录音拒绝授权后仍可选择文字输入。

2026-10-14 用户确认尚未声明录音用途。具体填写稿与照片选择/相册写入的区别见 [privacy-declaration.md](privacy-declaration.md)。麦克风用途在后台生效后重新预览验证；照片上传目前尚未实现，照片声明为后续功能的准备稿。

## 5. 自动备份

`lifeBackupSweep` 定时触发器已实际创建并核验，cron 为 `0 */5 * * * * *`。每 5 分钟扫描 20 位人物，使用游标继续。相同人物版本不会重复上传 gzip 文件。约 5,000 位人物完整轮询约 21 小时，属于周期备份；刚编辑后的备份可用页面按钮立即触发。新环境可执行：

```powershell
& .checks/cloud-admin/node_modules/.bin/tcb.cmd fn trigger create lifeMuseum --trigger-name lifeBackupSweep --cron '0 */5 * * * * *' --json -e cloud1-d3gavh6hq88c38522
```

每次业务变更同时保留前一版本清单，供历史恢复。定时备份将完整人物业务快照压缩到独立的私有云文件；原声仍由私有媒体存储保留。备份并非跨地域灾备，也不包含另一份原声音频副本。管理员可从云控制台手动测试 `{"Type":"Timer"}`；代码拒绝客户端伪造定时任务（客户端调用带微信 OPENID，不进入管理分支）。

单份资料备份失败会在 lm_maintenance 的 backup_error_* 留下人物、版本和失败时间，下轮重试，不阻塞其他家族。管理员检查函数失败告警和这些索引，历史失败索引保留用于排查，管理员以最新备份版本与时间确认问题是否恢复。函数超时也应在控制台告警。

当前没有自动删除历史、回执、备份或原声的任务。页面显示最近 30 个历史版本和最近 30 份备份，数据库仍保留更早材料。500 人内测期间监测增长，再制定保留周期；不要直接给 lm_chunks 或 lm_assets 配 TTL，否则历史来源可能失效。

官方触发器配置与上传步骤：[定时触发器](https://docs.cloudbase.net/cloud-function/timer-trigger)。

## 上线前验证

在正式工程重新编译，检查自动登录、新用户建档、文字和语音记录、整理核对、云同步、退出重登及跨设备读取。不要在正式环境自动生成测试故事。测试脚本已从项目源文件移除。

## 体验版入口

微信公众平台“版本管理”中，体验版的页面路径应填写 `pages/login/index`。这是 app.json 的首个页面，进入后自动验证微信身份。不要沿用其他项目的 `pages/overview/overview`。已上传正确代码但显示“页面不存在”时，先修改体验版入口并重新生成二维码，无需仅为改路径再次上传。

应用已添加 `onPageNotFound`：新版代码遇到失效启动路径时，同步跳转到登录页；此兼容处理需随新版代码上传后生效。

语音识别使用 `qwen-audio-3.1-asr-flash`，通过官方 DashScope 语音接口 `https://dashscope.aliyuncs.com/api/v1/services/aigc/multimodal-generation/generation` 调用，共用原 AI_API_KEY；文本生成的 AI_BASE_URL 保持不变。该语音模型不支持 OpenAI 兼容转写接口。小程序录音为 16kHz 单声道 MP3，服务端以内存中的 Base64 发送并读取 output.text。

## 2026-11-12 登录部署修复

云端旧包未实现手机号验证，导致新版客户端收到缺少 phoneVerified 的登录响应。经用户授权，已部署 1.4 云函数，并使用微信开发者工具 CLI 上传相同的本地依赖包以同步 phonenumber.getPhoneNumber、subscribeMessage.send 等云调用权限。保留原有云环境变量。lifeMuseum 状态 Active；lifeReminderSweep 每分钟执行，原 lifeBackupSweep 保留。旧包存于本机忽略目录 .checks/cloud-inspect-20261112。
