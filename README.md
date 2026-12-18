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

## 在线编辑器

访问 `/editor/`（<https://vistonz.github.io/editor/>），粘贴一个仅授权本仓库的细粒度 GitHub 令牌即可在线写作：

- 实时预览（浏览器端 markdown-it 渲染，复用主题排版与代码高亮；最终效果以 Hexo 构建为准）
- 图片上传到 `source/_posts/<slug>/`
- 「发布到 main」直接上线；「存为草稿 (PR)」会创建 `draft/<slug>` 分支并自动开 PR
- 默认进入新建文章；顶部「选择已有文章」打开卡片式文章选择页（标题/摘要/日期/标签）
- 标签使用 chip 输入：输入后回车固化，点 × 删除
- 顶部图片（`banner_img`）：可填图片 URL，或点「上传」存进文章资源目录；留空则用全站默认横幅
- 表单未展示的其他 front-matter 字段（如 `index_img`、`sticky`）保存时原样保留
- 顶栏「公开 / 暗面」切换仓库：暗面模式读写私有仓库 `Vistonz/blog-private`（文章与图片都上传到私有仓库）；保存到暗面 main 后会尝试自动触发公开仓库部署（需令牌有 Actions 读写权限，否则手动 Run workflow）
- 令牌需同时授权 `Vistonz/Vistonz.github.io` 与 `Vistonz/blog-private` 两个仓库（Contents 读写；草稿 PR 需 Pull requests 读写；Actions 读写为可选）
- 「新建」会加载 `source/editor/template.txt` 中的默认模板（可直接编辑该文件自定义）

令牌权限：`Contents: Read and write`；草稿 PR 另需 `Pull requests: Read and write`。
令牌默认只保存在当前标签页（sessionStorage），勾选"记住"才写入 localStorage，且只会发送给 `api.github.com`。

## 评论所需设置

Giscus 需要仓库安装 [giscus GitHub App](https://github.com/apps/giscus) 并启用 Discussions
（当前使用 `Announcements` 分类，配置见 `_config.fluid.yml` 的 `giscus` 段）。

## 私密博客（暗面）

- 私密文章源稿放在**私有仓库** `Vistonz/blog-private` 的 `source/_posts/`（图片放同名目录）
- 构建时 Actions 用 Deploy Key（Secret `PRIVATE_REPO_DEPLOY_KEY`）拉取私有仓库，
  `tools/import-private-posts.js` 自动补齐 `private: true` / `hide: true` / `comment: false` /
  `permalink: "dark/<slug>/"`
- 正文与标题在构建时用全局口令 `PRIVATE_BLOG_PASSWORD`（Actions Secret）做 AES-256-GCM 加密；
  页面只有密文，输入口令后在浏览器端解密（`source/js/dark-unlock.js`）
- 入口：导航栏「暗面」→ `/dark/`；解锁后显示私密文章列表，同一标签页内记住解密密钥（sessionStorage）
- 私密文章不会出现在首页、归档、标签云、标签页和 `local-search.xml` 中
- 配置口令：`gh secret set PRIVATE_BLOG_PASSWORD -R Vistonz/Vistonz.github.io`
- 注意：存在私密文章但未设置 `PRIVATE_BLOG_PASSWORD` 时构建会失败（避免明文泄漏）；
  私密文章的图片会随站点发布（路径不可枚举，但知道确切路径可直接访问）
