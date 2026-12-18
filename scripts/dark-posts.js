/* global hexo */
'use strict';

/**
 * 私密博客（暗面）构建脚本
 *
 * - 标记为 `private: true` 的文章：
 *     · 从首页/归档/标签/搜索等公开入口隐藏（hide）
 *     · 正文 HTML 与真实标题用 PRIVATE_BLOG_PASSWORD 做 AES-256-GCM 加密，
 *       页面只留下密文 + 口令输入框（/js/dark-unlock.js 在浏览器端解密）
 *     · 永久链接固定为 /dark/<slug>/（由 tools/import-private-posts.js 注入）
 * - 生成 /dark/ 入口页：口令正确后才解密出私密文章列表
 * - 密码只从环境变量读取（GitHub Actions Secret），不会进入仓库
 */

const crypto = require('crypto');

const ITER = 150000;
const SALT = crypto.randomBytes(16);
const PASSWORD = process.env.PRIVATE_BLOG_PASSWORD || '';

let derivedKey = null;
function getKey() {
  if (!derivedKey) {
    derivedKey = crypto.pbkdf2Sync(PASSWORD, SALT, ITER, 32, 'sha256');
  }
  return derivedKey;
}

function encryptJson(obj) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', getKey(), iv);
  const ct = Buffer.concat([cipher.update(JSON.stringify(obj), 'utf8'), cipher.final()]);
  return {
    v: 1,
    kdf: 'PBKDF2-SHA256',
    iter: ITER,
    salt: SALT.toString('base64'),
    iv: iv.toString('base64'),
    ct: ct.toString('base64'),
    tag: cipher.getAuthTag().toString('base64')
  };
}

function payloadScript(payload, kind) {
  return '<script type="application/json" class="dark-payload" data-dark-kind="' + kind + '">' +
    JSON.stringify(payload).replace(/</g, '\\u003c') +
    '</script>';
}

function stripHtml(html) {
  return String(html || '')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<pre[\s\S]*?<\/pre>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&[a-z#0-9]+;/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function gateHtml(desc) {
  return '' +
    '<div class="dark-gate" data-dark-gate>' +
      '<div class="dark-gate-inner">' +
        '<div class="dark-gate-lock"><i class="iconfont icon-dark" aria-hidden="true"></i></div>' +
        '<h2 class="dark-gate-title">暗面</h2>' +
        '<p class="dark-gate-desc">' + desc + '</p>' +
        '<form class="dark-form" data-dark-form>' +
          '<input class="dark-input" type="password" placeholder="暗面口令" autocomplete="off" required>' +
          '<button class="dark-submit" type="submit">进入</button>' +
        '</form>' +
        '<p class="dark-error" data-dark-error></p>' +
      '</div>' +
    '</div>';
}

const DARK_HEAD = '<link rel="stylesheet" href="/css/dark.css">';
const UNLOCK_SCRIPT = '<script src="/js/dark-unlock.js" defer></script>';

function postPlaceholder(payload) {
  return DARK_HEAD +
    gateHtml('输入口令后查看这篇私密文章') +
    '<div class="dark-content" data-dark-content hidden></div>' +
    payloadScript(payload, 'post') +
    UNLOCK_SCRIPT;
}

function indexPageHtml(payload) {
  let html = DARK_HEAD + gateHtml('输入口令后查看私密文章列表');
  if (payload) {
    html += '<div class="dark-index" data-dark-index hidden></div>' +
      payloadScript(payload, 'index') + UNLOCK_SCRIPT;
  } else {
    html += '<div class="dark-gate-note">暗面尚未启用：请在仓库 Actions Secrets 中设置 ' +
      '<code>PRIVATE_BLOG_PASSWORD</code> 后重新部署。</div>';
  }
  return html;
}

// 私密文章索引（供 /dark/ 加密载荷使用），在 after_post_render 时收集
const darkPosts = [];

// 1) 在 Fluid 的 before_generate（优先级 10）之前把 private 文章标记为 hide，
//    使首页 / 归档 / 标签 / 搜索全部排除它们
hexo.extend.filter.register('before_generate', function () {
  const posts = this.locals.get('posts');
  if (!posts) return;
  posts.forEach(function (post) {
    if (post.private) post.hide = true;
  });
}, 5);

// 2) 文章渲染完成后（在所有主题/插件处理之后，优先级 100）加密正文
hexo.extend.filter.register('after_post_render', function (post) {
  if (!post.private) return post;

  // 防止重复加密
  if (post.content && post.content.indexOf('class="dark-payload"') !== -1) return post;

  if (!PASSWORD) {
    throw new Error('[dark] 发现私密文章，但未设置 PRIVATE_BLOG_PASSWORD，已中止构建以避免私密内容明文泄漏。');
  }

  const originalTitle = post.title;
  const originalSubtitle = post.subtitle || '';
  const originalHtml = post.content;

  let tags = [];
  let tagDocs = [];
  try {
    tagDocs = post.tags.toArray();
    tags = tagDocs.map(function (t) { return t.name; });
  } catch (e) { /* tags not available */ }

  darkPosts.push({
    title: originalTitle,
    date: post.date ? post.date.format('YYYY-MM-DD') : '',
    url: '/' + String(post.path || ('dark/' + post.slug + '/')).replace(/^\/+/, ''),
    tags: tags,
    excerpt: stripHtml(originalHtml).slice(0, 140)
  });

  const payload = encryptJson({
    title: originalTitle,
    subtitle: originalSubtitle,
    html: originalHtml
  });

  post.content = postPlaceholder(payload);
  post.title = '暗面';
  post.subtitle = '暗面';

  // 清除这篇文章的标签关联（避免标签云、article:tag meta 泄漏），
  // 并删除因此变成孤立的 Tag 文档
  let cleanup = Promise.resolve();
  if (typeof post.setTags === 'function') {
    cleanup = Promise.resolve(post.setTags([])).then(function () {
      const PostTag = hexo.model('PostTag');
      const Tag = hexo.model('Tag');
      tagDocs.forEach(function (tag) {
        if (PostTag.find({ tag_id: tag._id }, { lean: true }).length === 0) {
          Tag.removeById(tag._id);
        }
      });
    }).catch(function (err) {
      hexo.log.warn('[dark] failed to clear tags: ' + (err && err.message ? err.message : err));
    });
  }

  return cleanup.then(function () { return post; });
}, 100);

// 3) /dark/ 入口页
hexo.extend.generator.register('dark-index', function () {
  let payload = null;
  if (PASSWORD) {
    const sorted = darkPosts.slice().sort(function (a, b) {
      return String(b.date).localeCompare(String(a.date));
    });
    payload = encryptJson({ posts: sorted });
  }
  return {
    path: 'dark/index.html',
    layout: 'page',
    data: {
      layout: 'page',
      title: '暗面',
      subtitle: '暗面',
      content: indexPageHtml(payload)
    }
  };
});

// 供调试/测试查看（不输出到页面）
hexo.extend.filter.register('after_generate', function () {
  if (darkPosts.length && hexo.log) {
    hexo.log.info('[dark] %d private post(s) encrypted', darkPosts.length);
  }
});
