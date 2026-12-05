# LightSNS 双端论坛大厅 (`usdfan-pc-page-bbs-index`)

基于 LightSNS WebAssembly 模块规范开发的 **PC 端 + 移动端**双端论坛大厅页面模块，完整复刻经典分区列表样式（单包双端共用路由与后台分区配置），并原生对接 [`usdfan/plugin-updater`](https://github.com/usdfan/plugin-updater) 支持站点后台一键在线热更新。

## 核心功能

- **双端统一，一套配置**：单个页面模块（`page-route.platform = "any"`）同时服务 PC 端（`frontend/module.js` + `frontend/module.css`）与移动端（`frontend/controller.js` + `frontend/mobile.css`），共用路由（默认 `/bbs`）与分区设置。
- **PC 端论坛大厅**：
  - 顶部搜索框（名称/简介实时过滤与关键词高亮）+ 全站今日新增 / 总主题 / 论坛总数概况；
  - 「我关注的 / 最近访问」快捷切换卡片（支持展开查看全部、游客登录引导）；
  - 分区卡片（自定义图标、名称、简介、论坛数与今日新增汇总、折叠/展开状态记忆）；
  - 论坛表格行（圆角头像、访问门槛提示点、简介、版主名单、今日/主题/关注数字列对齐、最新主题及作者与相对时间、关注/悬停取消关注按钮）；
  - 受限论坛访问弹窗（支持密码直验、站内货币支付解锁、VIP/认证/登录引导）。
- **移动端论坛大厅**：
  - 支持直接路由访问（`/bbs`）以及挂载至底部 Tab / 顶部子页面（声明 `page.mobile` 且开启 `own-navbar: true`）；
  - 吸顶搜索栏、今日概况行、「我关注的 / 最近访问」横滑图标栏；
  - 分组圆角列表卡片、实时搜索结果视图、关注/取消关注联动、受限论坛底部弹层解锁；
  - 自动适配深色模式（`[data-theme="dark"]`）与安全区高度。
- **在线更新支持（`usdfan/plugin-updater`）**：
  - 内置 `catalog/update.json`（指向 `usdfan/bbs-index`）；
  - 配置 `.github/workflows/build.yml`，推送 `main` 后自动编译 `wasm32-wasip2`、打包 `.lsmod` 并发布 GitHub Release，站点后台「模块更新器」可直接一键检测与热升级。

## 本地构建与打包

```bash
# 1. 运行单元测试
cargo test --lib

# 2. 编译 WebAssembly 组件
cargo build --release --target wasm32-wasip2
mkdir -p backend
cp target/wasm32-wasip2/release/usdfan_pc_page_bbs_index.wasm backend/module.wasm

# 3. 校验前端脚本与 JSON
node --check frontend/module.js
node --check frontend/controller.js

# 4. 打包 LSMOD3 安装包
python3 scripts/pack.py
```

## 安装与在线更新

1. **首次安装**：
   - 在 LightSNS 后台 **「模块更新器」** 点击 **「从 GitHub 安装新模块」**，输入 `usdfan/bbs-index` 一键安装；
   - 或在 **「模块管理 → 本地上传」** 上传 `usdfan-pc-page-bbs-index-<version>.lsmod` 并启用。
2. **后台配置**：
   - 在 **「模块管理」** 点击本模块设置齿轮，可修改页面路由（默认 `/bbs`）、开关各展示模块、配置自定义分区（名称、简介、图标、包含的论坛、可见权限/指定认证类型、默认折叠）与隐藏论坛；
   - 移动端如需作为底部 Tab，可在主题设置的底部 Tab 选项中直接选择 **「论坛大厅」**。
3. **日常升级**：
   - 同步递增 `Cargo.toml` 与 `manifest.json` 中的 `version`，提交并推送到 GitHub `main` 分支；
   - 等待 GitHub Actions 自动生成 Release 后，在站点后台 **「模块更新器」** 点击 **「一键更新」** 即可热升级。
