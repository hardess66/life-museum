# 聊天引导记录

## 产品取舍

首页新增“一件小事、学生时代、家人朋友、最近的感悟”四个话题及“继续上次”。聊天帮助开始讲述，时间线和博物馆继续用于浏览；直接写作和录音入口保留。照片识别、实时语音通话、跨故事长期记忆不在本次范围内。

基础引导默认开启，按提纲每次问一个问题，不调用 AI。用户明确开启“智能追问”后，发送回答或点击“换个问题”才请求千问；对话页始终显示当前模式和人物。服务不可用时使用基础问题，已有讲述不丢失。明确的“先不聊了”等暂停请求作为操作处理，不写进故事事实。

## 保存与来源

- 对话存入当前账号、当前人物的现有记录快照，复用操作队列、同步冲突、历史和备份。未发送文字保存为 `guidance.draft`。
- 已发送讲述和助手问题分别保存在 `guidance.messages`。用于整理和证据引用的 `currentText` 只拼接用户已发送的回答，未发送草稿和助手假设不进入原文。
- 语音复用现有录音与转写页：录音、主动转写、核对后点击“作为回答，继续聊聊”。独立原声记录保留，对话回答关联其记录 ID。未完成语音保存所属对话，可以继续处理；对话已变化时拒绝旧版本加入，原声继续保留在我的记录中。
- AI 回复采用对话版本及页面请求代次校验。离页后到达的回复、跨人物上下文、旧版本候选不能覆盖当前内容。
- 聊天最多 80 条消息，已发送讲述合计最多 10000 字；达到边界时先整理或另开一段，已有内容保持不变。

## AI 接入与发布顺序

本机 HTTP 增加 `/api/guide`；云函数增加 `guide` 动作。复用现有千问配置与每日调用额度，无需训练模型。服务端从已同步快照构造对话，忽略客户端提供的姓名和消息；只读或越权账号不能发起追问。同一版本结果缓存，并复用并发租约防止重复调用。

**先部署更新后的 `lifeMuseum` 云函数，再编译/预览新版客户端。** 新增记录操作和 `guide` 动作需要新版服务端；旧云函数无法同步新操作。此分支只准备部署产物，没有自动部署云服务或发布小程序。

```powershell
node scripts/build-cloud.js
node scripts/check.js
node --test tests/*.test.js
node scripts/compile-wechat.js
```

基础模式的本机保存不依赖 AI，但云端同步仍需部署新版本。AI 追问效果、响应时间及费用需在部署后，用取得同意的测试材料评估；确定性测试不代表真实模型质量。

## 隐私说明

开启智能追问前明确告知：每次发送或换问题，会向千问发送本段已发送的对话与当前人物资料；未发送草稿不进入 AI 请求。关闭后停止自动追问调用。平台后台的隐私指引也需增加这一处理用途，见 `privacy-declaration.md` 的新增段落。麦克风及转写授权沿用现有流程。

## 界面验证

`scripts/preview-guidance.js --prepare` 将当前页面复制到 `.checks/guidance-preview`，替换其 App 入口为虚构的内存仓库和 AI 测试替身。它不连接真实云端、不请求麦克风、不发送真实 AI 请求。

```powershell
node scripts/preview-guidance.js --prepare
& 'C:\Program Files (x86)\Tencent\微信web开发者工具\cli.bat' agent start --project "$PWD\.checks\guidance-preview" --auto-port 9430 --trust-project
node scripts/preview-guidance.js
```

结果写入 `.checks/guidance-ui-result.json`，截图为 `.checks/guidance-home.png`、`guidance-chat.png`、`guidance-story-preview.png`。页面入口、发送、故事草稿、核对页和续聊已在独立模拟器验证；这些截图中的追问是测试替身，不能作为真实 AI 效果展示。
