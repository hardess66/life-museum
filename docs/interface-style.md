# 小程序界面样式

2026-12-17，将全站、品牌标识与关系网主题升级为 **「亮白画布 × iOS 液态玻璃晴蓝」（`brightGlass`）**，与蓝白动态「人」字星芒 Logo（`#2994FF` → `#0857F8`）保持一致：纯亮白底 `#FFFFFF` 搭配半透明高饱和毛玻璃（`backdrop-filter: saturate(190%) blur(24px)`）与顶部液态高光描边，应用于顶栏、悬浮输入胶囊、侧边抽屉、族谱画布悬浮控制岛、人物名片抽屉及弹窗。备选预设（`xuanSkyBlue` 宣纸晴蓝、`warmSlate` 暖白石板蓝、`warmParchment` 温润宣纸暖檀、`celadon` 月白绢纸松烟青瓷）保留在 `miniprogram/services/theme.js`，可一键切换。

## 共享样式

主题位于 `miniprogram/app.wxss` 与 `miniprogram/services/theme.js`，页面与组件复用以下变量：

| 用途 | 变量 | 默认值 |
| --- | --- | --- |
| 页面纯亮白底、卡片面 | `--bg`、`--surface` | `#ffffff`、`#ffffff` |
| 液态玻璃材质与模糊 | `--glass-bg`、`--glass-sheet`、`--glass-blur` | 半透明白蓝渐变 + `saturate(190%) blur(24px)` |
| 液态玻璃高光与阴影 | `--glass-border`、`--glass-shadow` | 顶缘白色折射高光 + 轻冷蓝环境阴影 |
| 主按钮、选中态、核心焦点 | `--accent`、`--accent-soft` | `#146eeb`、`#ebf3ff` |
| 正文、辅助文字 | `--ink`、`--muted` | `#1b2430`、`#5b6675` |
| 浅分区背景、细边框 | `--wash`、`--line` | `#f4f6fa`、`rgba(15,28,48,.08)` |
| 无头像浅蓝底与文字 | `--avatar-bg`、`--avatar-ink` | `#eef3fa`、`#2c4a70` |
| 已故追思暖香槟米笺 | `--kin-memorial-bg`、`--kin-memorial-line` | `#f7f4ee`、`#dfd1b8` |
| 亲属四分类矿石色 | `--kin-direct` / `--kin-spouse` / `--kin-collateral` / `--kin-inlaw` | `#146eeb` / `#c85a53` / `#288064` / `#ad742b` |
| 卡片圆角 | `--radius` | 18 px |
| 页面标题、区块标题 | `--hero-size`、`--body-size` | 26 / 20 px |
| 正文、按钮、辅助标注 | `--small-size`、`--control-size`、`--caption-size` | 18 / 16 / 14 px |

大字设置由 `services/reading.js` 同步更新字号变量。主按钮采用晴空亮蓝液态渐变（`#2b92ff` → `#146eeb` → `#0c5be0`）配顶缘折射高光，次按钮浅清灰底，普通表单输入框高 52 px。页面水平留白 20 px，底部保留安全区。已故亲人卡片保留温润暖香槟米笺底与柔和「追思」标识。原生 `<map>` 组件因平台层级限制无法穿透模糊，其余 WebView 浮层均启用液态玻璃；不支持 `backdrop-filter` 的旧机型自动平滑回退为高可读白底半透明卡片。

## 页面与交互

- **家族空间（`pages/relations`）**：收口「族谱 | 成员 | 家庭馆」单行顶栏与治理下沉菜单；族谱采用全屏沉浸无界画布、双指捏合缩放、聚焦直系高亮 + 旁支淡出、按节点 `+N` 局部展开、仅展示例外关系微标、伴侣联图双翼分列，点选人物唤出分层人物名片抽屉。
- **对话首页（`pages/life`）**：侧边栏收口为「家族」，顶栏常驻当前记录对象切换胶囊（代他人记录时显性暖色提醒防错录）。
- **博物馆（`pages/museum`）**：合并为单层展厅导航条，家人视图采用圆形头像筛选圈，语境化 `+` 快捷记录菜单。
- **界面图标**：复用 Iconfont 的 Hippo Design 本地矢量资源（来源见 `icon-sources.md`），经 `scripts/generate-ui-icons.js` 按「宣纸暖白 × 晴空亮蓝」色值重新栅格化为 3x PNG。
- **品牌标识**：采用 `docs/brand/blue-white/` 蓝白动态图标，登录页加载 `miniprogram/assets/brand/logo-mark.gif`（同步提供 3x 静态 `logo-mark.png`）。
