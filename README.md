# 人生博物馆

原生微信小程序与微信云开发。进入时自动验证微信身份，新用户建档后即可用文字或语音记录家人故事，经千问整理、本人核对后保存为人生节点。

## 目录

- miniprogram/：正式页面、组件、资源及客户端业务代码。
- cloudfunctions/lifeMuseum/：唯一业务云函数；ai/ 是千问适配与提示词的源码，shared/ 由构建脚本生成。
- deploy/：数据库集合、安全规则及本机部署配置示例。
- scripts/：共享代码构建、静态检查、微信编译、部署与图标生成工具。
- docs/：登录、部署、隐私、功能与图标来源说明。

## 使用与维护

1. 微信开发者工具打开项目根目录；云环境配置在 miniprogram/config.js。
2. 按 [部署说明](docs/cloud-deployment.md) 安装依赖并部署 lifeMuseum。密钥只放云函数环境变量；本机可使用已忽略的 deploy/.env 管理部署配置。
3. 修改小程序共享业务规则后先构建，再部署。修改 AI 逻辑直接编辑 cloudfunctions/lifeMuseum/ai/。
4. 重新编译并预览小程序。登录流程见 [登录说明](docs/wechat-login.md)，上线前检查 [隐私指引](docs/privacy-declaration.md)。

本项目需要 Node.js 22+ 与 pnpm。日常检查：

```powershell
node scripts/build-cloud.js
node scripts/check.js
node scripts/compile-wechat.js
```

已移除测试套件、模拟数据、界面预览替身、微信模板示例与本机 HTTP 调试服务。正式代码统一调用已鉴权云函数。上述检查只验证源文件和页面编译，不替代真机验证。

17 个正式页面保留；账号、家族、录音、聊天、整理、同步、备份及恢复功能保留。当前进程已验证身份后可离线编辑已缓存资料，冷启动登录需要联网。云端历史、备份与原声的存储策略见 [存储说明](docs/storage-sync-plan.md)。
