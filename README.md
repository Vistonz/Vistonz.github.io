# Viston's Blog

Hexo 源码仓库。推送到 `main` 后由 GitHub Actions 自动构建并发布到 <https://vistonz.github.io>。

## 技术栈

- Hexo 7.3.0
- 主题：hexo-theme-fluid 1.9.7（npm 安装；站点定制集中在 `_config.fluid.yml`，其余使用主题默认值）
- 评论：Giscus（基于 GitHub Discussions）
- 统计：Vercount（Busuanzi 兼容；因不蒜子上游接口故障，用 `source/js/busuanzi.pure.mini.js` 加载器替代）
- 部署：GitHub Actions（`.github/workflows/pages.yml`，Node 22，见 `.nvmrc`）

## 常用命令

```bash
npm ci
npm run server   # 本地预览 http://localhost:4000
npm run build    # 构建到 public/
npm run clean
```

> **时区很重要**：文章永久链接按本地时区生成。`npm run build` / `npm run server` 已内置 `TZ=Asia/Shanghai`；
> 若直接执行 `npx hexo generate`，请先设置 `TZ=Asia/Shanghai`，否则 00:xx 发布的文章会落到前一天。

## 目录说明

- `source/_posts/`：文章 Markdown 与文章资源目录（图片）
- `source/about|archives|tags|categories|links/`：独立页面
- `source/img/`：站点图片（头像、横幅、二维码、友链头像）
- `source/js/danceline.js`：背景粒子特效（通过主题 `custom_js` 引入）
- `source/js/busuanzi.pure.mini.js`：统计加载器（主题按不蒜子脚本路径引用，实际加载 Vercount）
- `_config.yml`：Hexo 站点配置
- `_config.fluid.yml`：主题覆盖配置

## 评论所需设置

Giscus 需要仓库安装 [giscus GitHub App](https://github.com/apps/giscus) 并启用 Discussions
（当前使用 `Announcements` 分类，配置见 `_config.fluid.yml` 的 `giscus` 段）。
