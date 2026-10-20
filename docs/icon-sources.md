# 界面图标来源

本轮从用户指定的 iconfont 图标库选择 **Hippo Design 官方图标库**（作者：常远）中的线性图标：
https://www.iconfont.cn/collections/detail?cid=22664

| 本地名称 | 原图标名称 | iconfont ID |
| --- | --- | --- |
| mic | mic | 15838507 |
| keyboard | keyboard-26 | 15838491 |
| edit | edit | 15838470 |
| more | elipsis | 15838467 |
| refresh | refresh | 15838519 |
| chevron | arrow-right | 15838431 |

来源为 2026-10-20 页面公开展示的 SVG 路径。保留原路径，只调整颜色与导出尺寸；未将“公开库”表述为独立的开源许可证。原图标权利归原作者，使用遵循 iconfont 与作者的适用授权。

`scripts/hippo-icons.json` 保留原始路径与来源编号，`scripts/generate-ui-icons.js` 生成本地 SVG 和 96px PNG。小程序使用 PNG，以便原生 image 组件直接显示，无远程字体请求和字体闪烁。图标显示为 20–32px，按钮点击区仍为 44–48px 或更大。

发送箭头为本项目绘制的 SVG；底部导航沿用本项目绘制的图形，统一为黑灰未选中、蓝色选中。没有添加尚未实现的拍照、通话等按钮。
