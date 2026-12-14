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

2026-11-12：侧栏导航、菜单、通知、照片、关闭和发送箭头统一采用上述 Iconfont 图标集；已移除 Unicode 导航符号和手绘替代图形。后续界面图标固定从 Iconfont 选择。

| 新增本地名称 | 原图标名称 | iconfont ID |
| --- | --- | --- |
| add | add | 15838424 |
| museum | column-4 | 15838423 |
| relations | link | 15838493 |
| records | file-common | 15838475 |
| family | home | 15838485 |
| user | user | 15838547 |
| menu | menu | 15838501 |
| bell | notification | 15838506 |
| photo | picture | 15838521 |
| close | close | 15838444 |
| send | direction-up | 15838461 |
| comment | comment | 15838447 |
| good | good | 15838483 |
| success | success | 15838532 |

2026-12-14：v1.6 附件、影音、文档、迁徙图、播放、收藏与私密线索等功能继续从同一套 Hippo Design 官方图标库（`cid=22664`）补充线性图标。

| 新增本地名称 | 原图标名称 | iconfont ID |
| --- | --- | --- |
| attachment | attachment | 15838442 |
| film | film | 15838478 |
| file | file | 15838480 |
| map | map | 15838499 |
| play | play | 15838511 |
| stop | stop | 15838531 |
| favorite | favorite | 15838474 |
| history | history | 15838486 |
| lock | lock | 15838497 |
| ashbin | ashbin | 15838430 |
