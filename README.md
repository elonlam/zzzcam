<div align="center">

<img src="icons/icon-512.png" width="112" alt="ZZZ CAM 图标">

# ZZZ CAM · 新艾利都冲洗台

**绝区零 × 柯达风味的复古相机 PWA** —— 38 款滤镜 · 20 款相框 · 4K 录像 · 真·闪光灯 · 100% 本地处理

[![国内直达](https://img.shields.io/badge/%E5%9B%BD%E5%86%85%E7%9B%B4%E8%BE%BE-zzzcam.pages.dev-FFC83D?style=for-the-badge&labelColor=14141c)](https://zzzcam.pages.dev/)
[![GitHub镜像](https://img.shields.io/badge/GitHub%E9%95%9C%E5%83%8F-elonlam.github.io%2Fzzzcam-F38020?style=for-the-badge&labelColor=14141c)](https://elonlam.github.io/zzzcam/)
[![Version](https://img.shields.io/badge/version-v2.0.5-E23B3B?style=for-the-badge&labelColor=14141c)](#版本)
[![License](https://img.shields.io/badge/license-MIT-2EA44F?style=for-the-badge&labelColor=14141c)](LICENSE)

</div>

---

## 📸 预览

| 取景 · 相框（原版 HOLLOW 黄底镂空复刻） | 冲洗完成 · 回看 | 横屏两栏布局 |
| :---: | :---: | :---: |
| <img src="screenshots/shot-2-framed.jpg" width="250" alt="取景界面"> | <img src="screenshots/shot-3-review.jpg" width="250" alt="成片回看"> | <img src="screenshots/shot-4-landscape.jpg" width="560" alt="横屏布局"> |

> 截图为手机竖屏 / 横屏实际界面（393×852 @2x 与 844×390），样片模式下拍摄。

## 🕹️ 它是什么

一个在手机浏览器里打开的「新艾利都冲洗台」：开机有 CRT 开机动画和 ZZZ 音效，取景窗像小相机一样躺在暗色铭牌里，按快门是一圈螺旋叶片光圈合拢再张开的机械仪式感。**纯静态 PWA，没有后端、没有账号、不联网上传**，取景、滤镜、相框、时间戳、调色、录像、冲洗、保存全部在你手机本机完成。

- 为 iPhone 优化（Safari，可「添加到主屏幕」全屏运行），Android Chrome / Edge 同样可用；电脑浏览器也能直接开摄像头玩。
- 拿起就能拍：**LIVE 拍照** · **PRO 导入原片**（把相册里的照片/原片拖进来套同一套滤镜与相框）。

## ✨ 功能

| | |
| --- | --- |
| 📷 **取景** | 后置 ⇄ 前置一键切换（自拍自动镜像）、1–4× 数码变焦、7 种画幅 `16:9 · 3:2 · 4:3 · 1:1 · 3:4 · 2:3 · 9:16`（相框按画幅自动适配）、HUD（分辨率 / 计时 / 电量） |
| 🎞️ **38 款滤镜** | `ZZZ` 12 款（新艾利都 · 复古暖阳、霓虹残响、以太 · 荧光绿…）· `KODAK` 11 款（GOLD 200、PORTRA 400、EKTAR 100、TRI-X 400…）· `CHARMERA` 3 款像素风 · `FILM` 12 款（CLASSIC CHROME、SUPERIA 400、CINESTILL 800T…） |
| 🖼️ **20 款相框** | 相机 RAW 系列（暗房红晕 / HOLLOW 字卡 / **HOLLOW 黄底镂空原版复刻** / 黑胶唱片）、3Z 杂志封面、拍立得相纸（下沿带模拟拍摄参数）、Random Play 海报、胶卷齿孔带、空洞电影海报… 预览与成片按 4K / 8K 精度分层输出 |
| 🎛️ **调色台** | 曝光 · 对比度 · 饱和 · 色温 · 颗粒 · 暗角 · 锐化；P / A / S / M 挡位模拟（P 挡自动测光、A 光圈、S 快门、M ISO）与 EV 滑杆，参数写进成片信息 |
| ⚡ **闪光灯** | 真·LED：短按 ⚡ 拍照瞬间点亮镜头旁 LED 补光再抓帧；长按 520ms 手电筒常亮；前置用整屏暖光补光；成片再叠分档闪光风格 |
| ⏱️ **时间戳** | 关闭 / 多种样式，含老式 CCD 日期水印 |
| 🎬 **录像** | 720P / 1080P / 2K / MAX × 30 / 60 fps（默认 1080P30），同一套滤镜 + 相框 + 时间戳实时画进录制画面，结束进回看 |
| 🖨️ **成片** | 取景流原始分辨率冲洗（最高 4K；PRO 导入可到 8K 超清）、×2 超采样、胶片显影动画、成片元信息、存到相册 / 下载文件、本次胶卷 |
| 🔊 **音效** | 录屏提取的 ZZZ 开机音、5 种快门声（含静音；默认 LONG 缩短版） |
| 🧩 **PWA** | 可安装到主屏幕、Service Worker 离线缓存核心资源；代码网络优先，永远拿最新版 |

## 📱 快速开始 · 把网页「变成 App」

> 两个入口，同一份 v2.0.5，随便用哪个都行：
>
> - 🇨🇳 **国内直达（推荐）** 👉 **https://zzzcam.pages.dev** —— Cloudflare Pages，国内直连更稳
> - 🐙 **GitHub 镜像（备用）** 👉 **https://elonlam.github.io/zzzcam/** —— github.io 在国内有时会抽风，打不开就换上面那个

### 📲 点击「添加到桌面」= 直接得到一个 App

ZZZ CAM 是 **PWA（渐进式 Web 应用）**：不用去 App Store 下载，在浏览器里点一下「添加到主屏幕 / 安装」，桌面上就会多出一个 **ZZZ CAM 图标**。之后从图标打开：**没有地址栏、没有浏览器按钮、全屏运行**，跟原生 App 用起来一模一样；核心资源被 Service Worker 缓存在本机，弱网也能开机。

| 设备 | 怎么加 | 加完是什么样 |
| --- | --- | --- |
| **iPhone / iPad**（Safari） | 打开链接 → 底部「分享 ⬆️」→ **添加到主屏幕** → 右上角「添加」 | 桌面多出 ZZZ CAM 图标，点开全屏启动（独立于 Safari 标签页，像原生 App） |
| **Android**（Chrome / Edge） | 打开链接 → 右上「⋮」→ **安装应用 / 添加到主屏幕** → 安装 | 桌面图标 + 独立窗口运行，也出现在应用列表里 |
| **电脑**（Chrome / Edge） | 打开链接 → 地址栏右侧的「安装」图标（或 ⋮ → 安装 ZZZ CAM） | 独立窗口的桌面应用，任务栏 / 开始菜单都有图标 |

> 💡 iPhone 请用 **Safari** 打开再添加（微信 / 抖音内置浏览器里没有「添加到主屏幕」）；从桌面图标首次打开会请求 **允许相机**，点允许即可。
>
> 📌 主屏图标用的是「添加那一刻」的快照（图标 + 名字 + 缓存版本）；以后我们更新版本，从图标打开会自动拿到新版，不用重新添加（除非图标本身改了 → 删掉旧图标重新添加一次）。

### 🕹️ 三步开机拍照

1. 从桌面图标打开 ZZZ CAM → 点电源键开机（CRT 开机动画 + ZZZ 音效）
2. 允许相机权限 → 选滤镜 / 相框 / 画幅（或切到 **PRO** 导入相册原片，套同一套滤镜和相框）
3. 按中间的光圈快门 → 显影 → **存到相册**（或下载文件）

> 摄像头 API 需要 HTTPS 安全上下文：Cloudflare Pages 与 GitHub Pages 都天然满足；本地调试可用 `http://localhost`（同样被视为安全上下文）。

## 🚀 部署你自己的副本

站点是纯静态文件，仓库根目录就是站点根目录（已放 `.nojekyll`）：

- **GitHub Pages**：Fork 本仓库 → Settings → Pages → Source 选 `Deploy from a branch` → `main` / `/ (root)` → 得到 `https://<你的用户名>.github.io/zzzcam/`
- **Cloudflare Pages**：Workers & Pages → Create → Pages → Direct Upload → 上传 `app/` 打包的 zip 即可，`https://<项目>.pages.dev`
- **本地跑**：

  ```bash
  python -m http.server 8137 --bind 127.0.0.1
  # 浏览器打开 http://127.0.0.1:8137/
  ```

## 🗂️ 目录结构

```
index.html            单页外壳（开机屏 / 取景 / 调色台 / 回看 / 胶卷 / 各种弹层）
app.css               全部样式（主题变量 + 组件，无外部依赖）
app.js                全部逻辑（单文件原生 JS：相机、像素管线、成片、录像、音效、开机动画）
sw.js                 Service Worker（代码网络优先、媒体缓存优先 + 后台刷新）
manifest.webmanifest  PWA 清单（name / icons / standalone / 主题色）
data/filters.js       38 款滤镜定义（3×3 色彩矩阵 + 256 项曲线 LUT）
data/frames.js        20 款相框定义
assets/frames/hi|ultra  相框素材（4K / 8K WebP 带透明通道，raw04 另有 6 个画幅变体）
assets/filters/       滤镜缩略图 ·  assets/audio/ 音效 ·  assets/sample_lake.jpg 样片
icons/                图标（192 / 512 / apple-touch）
screenshots/          README 截图
```

## 🛠️ 技术要点

- **零依赖**：没有框架、没有构建步骤、没有第三方脚本 / 字体 / 统计，打开即用。
- **成片同源**：拍照直接用同一路 `<video>` 的当前帧按画幅裁切，再在高分辨率离屏画布上按 `imageSmoothingQuality:'high'` 冲洗 —— 预览怎么裁、成片就怎么裁，横竖屏方向永远一致；滤镜是 256 项 LUT + 3×3 矩阵的纯像素管线，相框素材带 alpha 以 4K/8K WebP 叠在最上层。
- **省电调度（v2.0.5）**：取景预览不用 `requestAnimationFrame` 死循环空转，而是「睡到下一帧该画的时间 → 借一次 rAF 对齐刷新 → 画完再睡」；动态按整帧耗时自适应降预览档位；P 挡测光读预览画布而不是 4K 原帧；取景流只向摄像头要 `ideal 15fps`（成片分辨率不变）。回看 / 胶卷盖住时暂停 `<video>` 解码，切后台释放摄像头。
- **录像**：同一套滤镜 + 调色 + 相框 + 时间戳绘制到离屏录制画布，`captureStream` → `MediaRecorder` 输出。
- **PWA**：`sw.js` 对页面/代码网络优先（永远最新），对图片/音频缓存优先 + 后台刷新（秒开省流量），离线回退缓存；检测到新版本自动提示刷新。

## 📌 版本

- **v2.0.5**（2026-12-30）省电 / 性能 2.0「按需唤醒」——功能与成片画质不变，只砍空转。
- **v2.0.4** 真·闪光灯 / 手电筒（LED torch）
- **v2.0.3** 控制栏平衡
- **v2.0.2** 布局微调
- **v2.0.0** 镜头切换 + 录像 + 前置自拍。

## 📄 许可证

[MIT](LICENSE) © 2026 elonlam —— 可自由使用、复制、修改、分发（保留版权与许可声明即可），按「现状」提供、不附任何担保。此许可仅覆盖本仓库中的代码与原创素材，文中提及的游戏 / 品牌名称与标识归各自权利人所有。

## ⚠️ 说明与边界

- 这是一个**个人爱好项目**，与米哈游 / 《绝区零》/ Kodak / Charmera 官方没有任何关系；相关名称与标识仅作风格致敬，版权归各自权利人所有。
- 成片像素取决于摄像头流：浏览器拿到的通常最高是 4K 档（如 iPhone 4K 流），「MAX / 4K」即此上限；PRO 导入原片可冲洗到 8K 档。
- 建议 iOS 16+ Safari / 新版 Chrome / Edge；桌面浏览器需要有摄像头（可用假设备或样片模式体验）。
- 所有处理都在浏览器本地完成，不会上传任何照片或数据；没有埋点、没有外链请求。

---

<div align="center"><sub>ZZZ CAM · 新艾利都冲洗台 · 38 FILTERS · 20 FRAMES · 4K / 8K ULTRA · REC · FLASH · 100% LOCAL</sub></div>
