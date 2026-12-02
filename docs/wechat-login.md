# 微信登录与手机号验证

小程序以 pages/login/index 为启动页。新用户看到微信一键登录按钮，授权手机号后将动态 phoneCode 交给云函数，通过 phonenumber.getPhoneNumber 换取并校验手机号。用户身份始终取自云调用上下文的 APPID 与 OPENID，手机号仅用于验证，不作为账号主键。手机号保存在私有 users 记录，客户端仅接收 phoneVerified 状态。

已验证手机号的用户在冷启动时重新验证微信身份，无需重复授权手机号；退出登录后停留在登录页。旧版本账号首次进入 1.4 需要补充手机号验证，原有账号 ID、家族、人物、草稿和同步数据保持关联。客户端缓存不能解锁云端服务，所有业务接口也检查手机号已验证状态。

新用户登录后填写昵称、家族名称、首位人物称呼与可选出生年份，再进入对话首页。已有用户恢复上次有效人物；未选定人物时进入家族选择。邀请链接在登录后继续打开邀请，通知链接在登录后解析原提醒。首次建档继续使用幂等事务。

部署 lifeMuseum 时须同时更新 config.json 的 phonenumber.getPhoneNumber 权限，并在小程序后台确认手机号能力已开通、当前主体具备接口资格和可用额度。新手机号验证需要联网；开发者工具里的模拟手机号结果不能代替真机验收。

参考：[微信手机号快速验证组件](https://developers.weixin.qq.com/miniprogram/dev/framework/open-ability/getPhoneNumber.html)、[微信获取手机号服务端接口](https://developers.weixin.qq.com/miniprogram/dev/OpenApiDoc/user-info/phone-number/getPhoneNumber.html)。

## 2026-11-11 授权不弹窗排查

开发者工具实际捕获：`getPhoneNumber:fail api scope is not declared in the privacy agreement, errno:112`。失败发生在客户端手机号组件，未获得动态 code，未调用云函数登录。原因是微信平台未认可当前小程序对手机号用途的隐私声明；不是用户取消，也不是云函数手机号换取失败。

管理员在同一 AppID 的微信公众平台进入“设置 → 服务内容声明 → 用户隐私保护指引”，补充手机号信息类型及登录验证用途，提交后确认生效；仅修改代码里的提示语或打开隐私指引不等于声明完成。完成后重新编译/生成预览，在真机重新打开验证。若继续报 112，核对声明生效状态与 AppID。

登录页现在通过 getPrivacySetting 检查首次隐私同意，并使用 agreePrivacyAuthorization 官方按钮；同意后再由用户点击微信登录唤起手机号弹窗。未声明、未同意、接口无权限和用户取消分别提示。控制台只保留 errno 和 errMsg，不打印手机号凭证、encryptedData 或号码。
