# 🌍 Night Globe Route Skill

一句话把你的**追星巡演足迹**或**全球旅行路线**，变成电影级 **3D 深空夜光地球航线动画**（1080×1920 竖屏 · 30fps 丝滑运镜 · 纯本地免费渲染）。

兼容 **Antigravity / Codex / Claude Code / Cursor** 等所有支持 `SKILL.md` 的 AI Agent。

---

## 🎬 效果预览

<p align="center">
  <img src="assets/preview-rose-gold.png" width="22%" alt="Rose Gold Theme" />
  <img src="assets/preview-aurora.png" width="22%" alt="Aurora Purple Theme" />
  <img src="assets/preview-ocean.png" width="22%" alt="Ocean Cyan Theme" />
  <img src="assets/preview-world-10-stops.png" width="22%" alt="10-Stop World Tour" />
</p>

---

## ✨ 亮点特性

- **真 3D 夜光地球 + 大气层光晕**：基于 Three.js + 自定义 GLSL Fresnel 大气层 Shader，内置 NASA 全球夜光与地形凹凸贴图，**无需任何付费地图 API Key**。
- **全球任意路线丝滑运镜**：采用 3D 球面最短路径（`slerp`）与柔缓加减速，支持 3~20+ 全球跨洲站点、往返双弧线自动分离、跨太平洋/大西洋高弧线以及上下安全区文字自动淡出。
- **内置 5 套高审美应援色/氛围主题**：支持 `rose-gold`（玫瑰暖金）、`aurora-purple`（极光星紫）、`ocean-cyan`（深海冰蓝）、`champagne`（香槟鎏金）、`crimson`（炽烈绯红），也支持自定义十六进制应援色。
- **优雅衬线排版**：中英文杂志感衬线字体搭配无框通透渐变 UI，直接适配小红书、抖音与 Reels。
- **跨平台开箱即用**：自动检测 macOS / Windows / Linux 本机 Chrome/Edge，省去重复下载浏览器。

---

## 🚀 快速开始

### 方式一：交给 AI Agent 自动运行（推荐）
把本仓库作为 Skill 安装或克隆到本地后，直接对你的 AI（Antigravity / Codex / Claude Code）说：
> 「用 `night-globe-route` Skill，帮我生成一条 `北京 → 首尔 → 东京 → 巴黎 → 纽约` 的 3D 夜光地球航线视频，主题用极光紫（`aurora-purple`）。」

### 方式二：手动运行
1. 安装依赖（需 Node.js 18+）：
   ```bash
   npm install
   ```
2. 修改根目录的 `route.json`（填入你的标题、主题名和城市列表）：
   ```json
   {
     "title": "2026 追星与旅行足迹",
     "subtitle": "NIGHT FLIGHT LOG · WORLDWIDE",
     "theme": "rose-gold",
     "stops": [
       { "name": "北京", "en": "BEIJING", "lng": 116.4074, "lat": 39.9042, "tag": "启程", "holdSec": 1.3 },
       { "name": "首尔", "en": "SEOUL", "lng": 126.9780, "lat": 37.5665, "tag": "第一站", "holdSec": 2.0 }
     ]
   }
   ```
3. 一键渲染 30fps 高清 MP4：
   ```bash
   npm run render
   ```
   成片会输出到 `out/night-globe.mp4`！

---

## 🎨 5 套内置主题预设

| `theme` | 风格 |
| :--- | :--- |
| `rose-gold` | 玫瑰暖金 + 蓝紫星海（默认） |
| `aurora-purple` | 极光星紫 + 银蓝星芒 |
| `ocean-cyan` | 深海冰蓝 + 霜白微光 |
| `champagne` | 香槟鎏金 + 珍珠暖白 |
| `crimson` | 炽烈绯红 + 暮色暖橙 |

---

## 📄 License
MIT License — 欢迎自由使用、二次创作与分享！
