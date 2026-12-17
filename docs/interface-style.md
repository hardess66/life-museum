# 小程序界面样式

2026-12-17（`1.7_1217`），将全站与关系网主题升级为 **方案 C「暖白画廊 × 克制石板蓝」**，消除冷灰白与黑白头像对长辈的情绪压抑，同时保持低饱和高级感与适老化高对比度（>7:1）。备选预设（方案 A 温润宣纸 × 暖檀陶褐、方案 B 月白绢纸 × 松烟青瓷）集中沉淀在 `miniprogram/services/theme.js`，后续可一键切换。

## 共享样式

主题位于 `miniprogram/app.wxss` 与 `miniprogram/services/theme.js`，页面与组件复用以下变量：

| 用途 | 变量 | 默认值 |
| --- | --- | --- |
| 页面暖白底、纯净卡片 | `--bg`、`--surface` | `#faf9f6`、`#ffffff` |
| 主按钮、选中态、核心焦点 | `--accent`、`--accent-soft` | `#2d5a7b`、`#ebf2f7` |
| 正文、辅助文字 | `--ink`、`--muted` | `#242a30`、`#5c6670` |
| 分区背景、边框 | `--wash`、`--line` | `#f1f3f6`、`#e5e8ec` |
| 无头像暖杏底与文字 | `--avatar-bg`、`--avatar-ink` | `#efe7da`、`#5a4a3a` |
| 已故追思暖香槟米笺 | `--kin-memorial-bg`、`--kin-memorial-line` | `#f5f1e9`、`#d8c7a8` |
| 亲属四分类低饱和矿石色 | `--kin-direct` / `--kin-spouse` / `--kin-collateral` / `--kin-inlaw` | `#2d5a7b` / `#b86058` / `#4b7a62` / `#9e7038` |
| 卡片圆角 | `--radius` | 16 px |
| 页面标题、区块标题 | `--hero-size`、`--body-size` | 26 / 20 px |
| 正文、按钮、辅助标注 | `--small-size`、`--control-size`、`--caption-size` | 18 / 16 / 14 px |

大字设置由 `services/reading.js` 同步更新字号变量。主按钮石板蓝底白字，次按钮浅雾灰底，普通表单输入框高 52 px。页面水平留白 20 px，底部保留安全区。已故亲人卡片取消黑白灰度滤镜，改用温润暖香槟米笺底与柔和「追思」标识。

## 页面与交互

- **家族空间（`pages/relations`）**：收口「族谱 | 成员 | 家庭馆」单行顶栏与治理下沉菜单；族谱采用全屏沉浸无界画布、双指捏合缩放、聚焦直系高亮 + 旁支淡出、按节点 `+N` 局部展开、仅展示例外关系微标、伴侣联图双翼分列，点选人物唤出分层人物名片抽屉。
- **对话首页（`pages/life`）**：侧边栏收口为「家族」，顶栏常驻当前记录对象切换胶囊（代他人记录时显性暖色提醒防错录）。
- **博物馆（`pages/museum`）**：合并为单层展厅导航条，家人视图采用圆形头像筛选圈，语境化 `+` 快捷记录菜单。
- **界面图标**：复用 Iconfont 的 Hippo Design 本地矢量资源（来源见 `icon-sources.md`），经 `scripts/generate-ui-icons.js` 按方案 C 色值重新栅格化为 3x PNG。
