/* global CodeMirror, markdownit, DOMPurify, hljs */
/**
 * Viston's Blog — in-browser editor.
 *
 * Talks to the GitHub REST API directly from the browser using a
 * fine-grained personal access token supplied by the author. The token
 * never leaves the browser / api.github.com. Preview is rendered with
 * markdown-it + the site's own GitHub-Markdown styles, so it is close
 * to (but not identical with) the final Hexo build.
 */
(function () {
  'use strict';

  var OWNER = 'Vistonz';
  var PUBLIC_REPO = 'Vistonz.github.io';
  var PRIVATE_REPO = 'blog-private';
  var REPOS = {
    public: {
      key: 'public',
      repo: PUBLIC_REPO,
      label: '公开',
      rawBase: 'https://raw.githubusercontent.com/' + OWNER + '/' + PUBLIC_REPO + '/main/'
    },
    private: {
      key: 'private',
      repo: PRIVATE_REPO,
      label: '暗面',
      rawBase: ''
    }
  };
  var activeRepo = 'public';
  var API = 'https://api.github.com';
  var POSTS_DIR = 'source/_posts';
  var TOKEN_KEY = 'viston-editor-token';

  var app = document.getElementById('editor-app');
  if (!app) return;

  if (!window.CodeMirror || !window.markdownit || !window.DOMPurify || !window.hljs) {
    app.innerHTML = '<div class="ed-msg ed-error">编辑器依赖加载失败，请检查网络后刷新页面。</div>';
    return;
  }

  var token = '';
  var login = '';
  var cm = null;
  var md = null;
  var previewEl = null;
  var statusEl = null;
  var currentTags = [];
  var dirty = false;
  var suppressDirty = false;
  var current = { slug: null, title: '' };
  var pendingImages = new Map(); // filename -> { file, url, branches: Set }
  var pendingBanner = null; // { file, name, branches: Set } — 顶部图片（banner_img）
  var extraMeta = {};       // 未在表单中展示的 front-matter 字段，保存时原样写回
  var previewTimer = null;
  var busy = false;
  var colorObserver = null;
  var privateImageCache = new Map();   // repo:slug:name -> objectURL
  var privateImagePending = new Map(); // repo:slug:name -> Promise<objectURL>

  function repoCfg() { return REPOS[activeRepo]; }
  function repoPath() { return '/repos/' + OWNER + '/' + repoCfg().repo; }
  function isPrivateRepo() { return activeRepo === 'private'; }

  /* ------------------------------------------------------------
   * small helpers
   * ---------------------------------------------------------- */
  function $(sel, root) { return (root || document).querySelector(sel); }

  function el(tag, cls, text) {
    var node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text != null) node.textContent = text;
    return node;
  }

  function esc(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function b64utf8(str) {
    var bytes = new TextEncoder().encode(str);
    var bin = '';
    var chunk = 0x8000;
    for (var i = 0; i < bytes.length; i += chunk) {
      bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
    }
    return btoa(bin);
  }

  function utf8FromB64(b64) {
    var bin = atob(String(b64).replace(/\s/g, ''));
    var bytes = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new TextDecoder().decode(bytes);
  }

  function nowInput() {
    var s = new Intl.DateTimeFormat('sv-SE', {
      timeZone: 'Asia/Shanghai',
      year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit',
      hour12: false
    }).format(new Date());
    return s.replace(' ', 'T');
  }

  function dateToInput(value) {
    if (!value) return '';
    var m = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2})(?::(\d{2}))?/.exec(String(value));
    if (!m) return '';
    return m[1] + 'T' + m[2] + ':' + (m[3] || '00');
  }

  function encodePath(path) {
    return path.split('/').map(function (p) { return encodeURIComponent(p); }).join('/');
  }

  function setStatus(message, kind) {
    if (!statusEl) return;
    statusEl.textContent = message || '';
    statusEl.className = 'ed-status' + (kind ? ' ed-' + kind : '');
  }

  function appendStatusLink(url) {
    if (!statusEl) return;
    var a = document.createElement('a');
    a.href = url;
    a.target = '_blank';
    a.rel = 'noopener';
    a.textContent = ' 查看 PR';
    statusEl.appendChild(a);
  }

  /* ------------------------------------------------------------
   * GitHub API
   * ---------------------------------------------------------- */
  async function gh(path, options) {
    options = options || {};
    var headers = {
      'Accept': 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28'
    };
    if (token) headers['Authorization'] = 'Bearer ' + token;
    if (options.body) headers['Content-Type'] = 'application/json';

    var res = await fetch(API + path, {
      method: options.method || 'GET',
      headers: headers,
      body: options.body || null
    });

    var data = null;
    if (res.status !== 204) {
      try { data = await res.json(); } catch (e) { data = null; }
    }

    if (!res.ok) {
      var err = new Error(data && data.message ? data.message : ('HTTP ' + res.status));
      err.status = res.status;
      throw err;
    }
    return data;
  }

  async function getSha(branch, path) {
    try {
      var data = await gh(repoPath() + '/contents/' +
        encodePath(path) + '?ref=' + encodeURIComponent(branch));
      return data && data.sha ? data.sha : null;
    } catch (e) {
      if (e.status === 404) return null;
      throw e;
    }
  }

  async function putFile(branch, path, contentB64, message, sha) {
    var body = { message: message, content: contentB64, branch: branch };
    if (sha) body.sha = sha;
    return gh(repoPath() + '/contents/' + encodePath(path), {
      method: 'PUT',
      body: JSON.stringify(body)
    });
  }

  function fileToBase64(file) {
    return new Promise(function (resolve, reject) {
      var reader = new FileReader();
      reader.onload = function () {
        var bytes = new Uint8Array(reader.result);
        var bin = '';
        var chunk = 0x8000;
        for (var i = 0; i < bytes.length; i += chunk) {
          bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
        }
        resolve(btoa(bin));
      };
      reader.onerror = function () { reject(reader.error || new Error('读取文件失败')); };
      reader.readAsArrayBuffer(file);
    });
  }

  /* ------------------------------------------------------------
   * front-matter
   * ---------------------------------------------------------- */
  function yamlUnquote(value) {
    var v = String(value == null ? '' : value).trim();
    if (v.length >= 2 && v.charAt(0) === '"' && v.charAt(v.length - 1) === '"') {
      try { return JSON.parse(v); } catch (e) { return v.slice(1, -1); }
    }
    if (v.length >= 2 && v.charAt(0) === "'" && v.charAt(v.length - 1) === "'") {
      return v.slice(1, -1).replace(/''/g, "'");
    }
    return v;
  }

  function parseFrontMatter(text) {
    var m = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*\r?\n?/.exec(text);
    if (!m) return { meta: {}, body: text };
    var meta = {};
    var lastKey = null;
    m[1].split(/\r?\n/).forEach(function (line) {
      var item = /^\s+-\s+(.*)$/.exec(line);
      if (item && lastKey) {
        if (!Array.isArray(meta[lastKey])) meta[lastKey] = [];
        meta[lastKey].push(yamlUnquote(item[1]));
        return;
      }
      var kv = /^([A-Za-z0-9_-]+):\s*(.*)$/.exec(line);
      if (kv) {
        lastKey = kv[1];
        var raw = kv[2].trim();
        if (raw === '') {
          meta[kv[1]] = [];
        } else if (/^\[.*\]$/.test(raw)) {
          meta[kv[1]] = raw.slice(1, -1).split(',').map(function (s) {
            return yamlUnquote(s.trim());
          }).filter(Boolean);
        } else {
          meta[kv[1]] = yamlUnquote(raw);
        }
      }
    });
    return { meta: meta, body: text.slice(m[0].length) };
  }

  function yamlStr(value) { return JSON.stringify(String(value)); }

  function yamlScalar(value) {
    if (typeof value === 'number' || typeof value === 'boolean') return String(value);
    if (value && typeof value === 'object') return JSON.stringify(value);
    var s = String(value);
    if (/^-?\d+(\.\d+)?$/.test(s) || /^(true|false)$/.test(s)) return s;
    return JSON.stringify(s);
  }

  function buildFrontMatter(meta) {
    var out = '---\n';
    out += 'title: ' + yamlStr(meta.title) + '\n';
    out += 'date: ' + meta.date + '\n';
    if (meta.updated) out += 'updated: ' + meta.updated + '\n';
    if (meta.tags && meta.tags.length) {
      out += 'tags:\n';
      meta.tags.forEach(function (tag) { out += '  - ' + yamlStr(tag) + '\n'; });
    }
    if (meta.banner_img) out += 'banner_img: ' + yamlStr(meta.banner_img) + '\n';
    var extra = meta.extra || {};
    Object.keys(extra).forEach(function (key) {
      if (key === 'title' || key === 'date' || key === 'updated' || key === 'tags' || key === 'banner_img') return;
      var value = extra[key];
      if (Array.isArray(value)) {
        if (!value.length) return;
        out += key + ':\n';
        value.forEach(function (item) { out += '  - ' + yamlStr(item) + '\n'; });
      } else {
        out += key + ': ' + yamlScalar(value) + '\n';
      }
    });
    out += '---\n\n';
    return out;
  }

  function pickExtraMeta(meta) {
    var extra = {};
    Object.keys(meta || {}).forEach(function (key) {
      if (key !== 'title' && key !== 'date' && key !== 'updated' && key !== 'tags' && key !== 'banner_img') {
        extra[key] = meta[key];
      }
    });
    return extra;
  }

  /* ------------------------------------------------------------
   * preview
   * ---------------------------------------------------------- */
  function createMarkdown() {
    md = window.markdownit({
      html: true,
      linkify: true,
      breaks: true,
      highlight: function (str, lang) {
        if (lang && window.hljs.getLanguage(lang)) {
          try {
            return '<pre class="hljs"><code>' +
              window.hljs.highlight(str, { language: lang, ignoreIllegals: true }).value +
              '</code></pre>';
          } catch (e) { /* fall through to plain text */ }
        }
        return '<pre class="hljs"><code>' + md.utils.escapeHtml(str) + '</code></pre>';
      }
    });
  }

  function renderPreview() {
    if (!previewEl || !cm || !md) return;
    var rendered = md.render(cm.getValue());
    var clean = window.DOMPurify.sanitize(rendered, {
      ADD_TAGS: ['style'],
      ADD_ATTR: ['target']
    });
    previewEl.innerHTML = clean;

    previewEl.querySelectorAll('pre').forEach(function (pre) {
      pre.classList.add('code-wrapper');
    });

    previewEl.querySelectorAll('img').forEach(function (img) {
      var src = img.getAttribute('src') || '';
      if (!src || /^(https?:|data:|blob:)/i.test(src)) return;
      var name = decodeURIComponent(src.replace(/^\.\//, ''));
      var pending = pendingImages.get(name);
      if (pending) {
        img.src = pending.url;
        return;
      }
      // Existing post: public repo uses raw.githubusercontent.com;
      // private repo needs an authenticated Contents API fetch.
      if (current.slug) {
        if (isPrivateRepo()) {
          loadPrivateImage(current.slug, name, img);
        } else {
          img.src = repoCfg().rawBase + POSTS_DIR + '/' + encodeURIComponent(current.slug) + '/' + encodeURIComponent(name);
        }
      }
    });
  }

  function loadPrivateImage(slug, name, img) {
    var repoName = repoCfg().repo;
    var key = repoName + ':' + slug + ':' + name;
    var cached = privateImageCache.get(key);
    if (cached) {
      img.src = cached;
      return;
    }
    var pending = privateImagePending.get(key);
    if (pending) {
      pending.then(function (url) { img.src = url; }).catch(function () { /* ignore */ });
      return;
    }
    var url = '/repos/' + OWNER + '/' + repoName + '/contents/' +
      encodePath(POSTS_DIR + '/' + slug + '/' + name) + '?ref=main';
    var promise = fetch(API + url, {
      headers: {
        'Authorization': 'Bearer ' + token,
        'Accept': 'application/vnd.github.raw',
        'X-GitHub-Api-Version': '2022-11-28'
      }
    }).then(function (res) {
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return res.blob();
    }).then(function (blob) {
      var objUrl = URL.createObjectURL(blob);
      privateImageCache.set(key, objUrl);
      privateImagePending.delete(key);
      return objUrl;
    }).catch(function (err) {
      privateImagePending.delete(key);
      throw err;
    });
    privateImagePending.set(key, promise);
    promise.then(function (u) { img.src = u; }).catch(function () { /* ignore */ });
  }

  function schedulePreview() {
    clearTimeout(previewTimer);
    previewTimer = setTimeout(renderPreview, 250);
  }

  function applyEditorTheme() {
    if (!cm) return;
    var dark = document.documentElement.getAttribute('data-user-color-scheme') === 'dark';
    cm.setOption('theme', dark ? 'material-darker' : 'default');
  }

  /* ------------------------------------------------------------
   * images
   * ---------------------------------------------------------- */
  function sanitizeFileName(name) {
    var cleaned = String(name)
      .replace(/\s+/g, '-')
      .replace(/[^\p{L}\p{N}._-]/gu, '');
    if (!cleaned) cleaned = 'image-' + Date.now();
    return cleaned;
  }

  function onImagesChosen(files) {
    var inserted = [];
    Array.prototype.forEach.call(files, function (file) {
      if (!/^image\//.test(file.type)) return;
      if (file.size > 20 * 1024 * 1024) {
        setStatus('图片 ' + file.name + ' 超过 20MB，已跳过', 'error');
        return;
      }
      var name = sanitizeFileName(file.name);
      var n = 1;
      while (pendingImages.has(name)) {
        var suffix = '-' + n;
        name = sanitizeFileName(file.name.replace(/(\.[^.]+)$/, suffix + '$1'));
        n++;
      }
      pendingImages.set(name, {
        file: file,
        url: URL.createObjectURL(file),
        branches: new Set()
      });
      inserted.push('![' + name.replace(/\.[^.]+$/, '') + '](' + name + ')');
    });
    if (inserted.length) {
      var prefix = cm.getSelection() ? '\n' : '';
      cm.replaceSelection(prefix + inserted.join('\n') + '\n');
      renderPreview();
    }
  }

  /* ------------------------------------------------------------
   * toolbar
   * ---------------------------------------------------------- */
  function wrapSelection(before, after, placeholder) {
    var selection = cm.getSelection() || placeholder || '';
    cm.replaceSelection(before + selection + after);
    cm.focus();
  }

  function applyToolbar(action) {
    if (!cm) return;
    if (action === 'bold') wrapSelection('**', '**', '加粗文字');
    else if (action === 'italic') wrapSelection('*', '*', '斜体文字');
    else if (action === 'code') wrapSelection('`', '`', 'code');
    else if (action === 'link') wrapSelection('[', '](https://)', '链接文字');
    else if (action === 'image') $('#ed-image-input').click();
  }

  /* ------------------------------------------------------------
   * tags (chips)
   * ---------------------------------------------------------- */
  function renderTags() {
    var box = $('#ed-tag-box');
    if (!box) return;
    var input = $('#ed-tag-input');
    box.querySelectorAll('.ed-tag').forEach(function (node) { node.remove(); });
    currentTags.forEach(function (tag) {
      var chip = el('span', 'ed-tag');
      chip.appendChild(el('span', 'ed-tag-text', tag));
      var x = el('button', 'ed-tag-x', '×');
      x.type = 'button';
      x.title = '删除标签';
      x.addEventListener('click', function (e) {
        e.preventDefault();
        e.stopPropagation();
        removeTag(tag);
      });
      chip.appendChild(x);
      box.insertBefore(chip, input);
    });
  }

  function addTag(raw) {
    String(raw).split(/[,，]/).forEach(function (part) {
      var tag = part.trim();
      if (tag && currentTags.indexOf(tag) < 0) currentTags.push(tag);
    });
    renderTags();
  }

  function removeTag(tag) {
    var idx = currentTags.indexOf(tag);
    if (idx >= 0) currentTags.splice(idx, 1);
    renderTags();
    var input = $('#ed-tag-input');
    if (input) input.focus();
  }

  function setTags(list) {
    currentTags = Array.isArray(list) ? list.slice() : (list ? [list] : []);
    renderTags();
    var input = $('#ed-tag-input');
    if (input) input.value = '';
  }

  function commitTagInput() {
    var input = $('#ed-tag-input');
    if (input && input.value.trim()) {
      addTag(input.value);
      input.value = '';
    }
    return currentTags.slice();
  }

  function wireTagInput() {
    var box = $('#ed-tag-box');
    var input = $('#ed-tag-input');
    if (!box || !input) return;
    box.addEventListener('click', function () { input.focus(); });
    input.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' || e.key === ',' || e.key === '，') {
        e.preventDefault();
        addTag(input.value);
        input.value = '';
      } else if (e.key === 'Backspace' && !input.value && currentTags.length) {
        currentTags.pop();
        renderTags();
      }
    });
    input.addEventListener('input', function () {
      if (/[,，]$/.test(input.value)) {
        addTag(input.value);
        input.value = '';
      }
    });
  }

  /* ------------------------------------------------------------
   * post index + picker
   * ---------------------------------------------------------- */
  function excerptOf(md) {
    var text = String(md || '');
    text = text.replace(/```[\s\S]*?```/g, ' ');
    text = text.replace(/<style[\s\S]*?<\/style>/gi, ' ');
    text = text.replace(/<[^>]+>/g, ' ');
    text = text.replace(/!\[[^\]]*\]\([^)]*\)/g, ' ');
    text = text.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1');
    text = text.replace(/^#{1,6}\s+/gm, '');
    text = text.replace(/[*_~`>#|]/g, ' ');
    text = text.replace(/\s+/g, ' ').trim();
    return text.length > 150 ? text.slice(0, 150) + '…' : text;
  }

  async function fetchPostIndex() {
    var items;
    try {
      items = await gh(repoPath() + '/contents/' + encodePath(POSTS_DIR) + '?ref=main');
    } catch (e) {
      if (e.status === 404) {
        if (isPrivateRepo()) {
          try {
            await gh('/repos/' + OWNER + '/' + PRIVATE_REPO);
            return [];
          } catch (e2) {
            throw new Error('无法访问私有仓库 ' + OWNER + '/' + PRIVATE_REPO + '：请确认令牌已授权该仓库（Contents 读写）');
          }
        }
        return [];
      }
      throw e;
    }
    var files = (items || []).filter(function (item) {
      return item.type === 'file' && /\.md$/i.test(item.name);
    });

    var posts = await Promise.all(files.map(function (file) {
      var slug = file.name.replace(/\.md$/i, '');
      return gh(repoPath() + '/contents/' +
        encodePath(POSTS_DIR + '/' + slug + '.md') + '?ref=main')
        .then(function (data) {
          var parsed = parseFrontMatter(utf8FromB64(data.content));
          var meta = parsed.meta;
          return {
            slug: slug,
            title: meta.title || slug,
            date: meta.date || '',
            tags: Array.isArray(meta.tags) ? meta.tags : (meta.tags ? [meta.tags] : []),
            excerpt: excerptOf(parsed.body)
          };
        })
        .catch(function () {
          return { slug: slug, title: slug, date: '', tags: [], excerpt: '' };
        });
    }));

    posts.sort(function (a, b) {
      return String(b.date).localeCompare(String(a.date)) || a.slug.localeCompare(b.slug);
    });
    return posts;
  }

  async function loadPicker() {
    var grid = $('#ed-picker-grid');
    if (!grid) return;
    grid.innerHTML = '<div class="ed-msg">加载中…</div>';
    try {
      var posts = await fetchPostIndex();
      grid.innerHTML = '';
      if (!posts.length) {
        grid.appendChild(el('div', 'ed-msg', '还没有文章'));
        return;
      }
      posts.forEach(function (post) {
        var card = document.createElement('button');
        card.type = 'button';
        card.className = 'ed-card';
        card.appendChild(el('div', 'ed-card-title', post.title));
        card.appendChild(el('div', 'ed-card-excerpt', post.excerpt || '（无摘要）'));
        var meta = el('div', 'ed-card-meta');
        if (post.date) meta.appendChild(el('span', 'ed-card-date', String(post.date).slice(0, 10)));
        post.tags.forEach(function (tag) {
          meta.appendChild(el('span', 'ed-card-tag', '#' + tag));
        });
        card.appendChild(meta);
        card.addEventListener('click', function () {
          openPost(post.slug).catch(function (e) { setStatus('加载失败：' + e.message, 'error'); });
        });
        grid.appendChild(card);
      });
    } catch (e) {
      grid.innerHTML = '<div class="ed-msg ed-error">' + esc(e.message) + '</div>';
    }
  }

  // 切换视图时保持滚动位置：记录顶栏在视口中的位置，切换后把它挪回原位。
  // 同时给选择页设置至少与编辑器同高的最小高度，避免隐藏编辑器后页面瞬间变短、
  // 导致浏览器把滚动位置钳制回顶部。
  function scrollAnchorTop() {
    var anchor = $('.ed-topbar');
    return anchor ? anchor.getBoundingClientRect().top : null;
  }

  function keepAnchorTop(beforeTop) {
    if (beforeTop == null) return;
    var anchor = $('.ed-topbar');
    if (!anchor) return;
    window.scrollBy(0, anchor.getBoundingClientRect().top - beforeTop);
  }

  function showPicker() {
    var editor = $('#ed-editor');
    var picker = $('#ed-picker');
    if (!editor || !picker) return;
    var beforeTop = scrollAnchorTop();
    var editorHeight = editor.offsetHeight;
    editor.hidden = true;
    picker.hidden = false;
    picker.style.minHeight = editorHeight + 'px';
    keepAnchorTop(beforeTop);
    loadPicker().then(function () { keepAnchorTop(beforeTop); });
  }

  function showEditor() {
    var editor = $('#ed-editor');
    var picker = $('#ed-picker');
    if (!editor || !picker) return;
    var beforeTop = scrollAnchorTop();
    picker.style.minHeight = '';
    picker.hidden = true;
    editor.hidden = false;
    if (cm) setTimeout(function () { cm.refresh(); }, 0);
    keepAnchorTop(beforeTop);
  }

  function setCurrentLabel(text) {
    var node = $('#ed-current');
    if (node) node.textContent = text;
  }

  function setEditorValue(text) {
    suppressDirty = true;
    cm.setValue(text);
    suppressDirty = false;
    dirty = false;
  }

  function confirmDiscard() {
    if (!dirty) return true;
    return window.confirm('当前内容尚未保存，确定放弃吗？');
  }

  async function openPost(slug) {
    if (busy) return;
    if (!confirmDiscard()) return;
    setStatus('加载 ' + slug + '…');
    var data = await gh(repoPath() + '/contents/' +
      encodePath(POSTS_DIR + '/' + slug + '.md') + '?ref=main');
    var parsed = parseFrontMatter(utf8FromB64(data.content));

    $('#ed-title').value = parsed.meta.title || slug;
    $('#ed-slug').value = slug;
    $('#ed-date').value = dateToInput(parsed.meta.date) || nowInput();
    setTags(parsed.meta.tags);
    $('#ed-banner').value = parsed.meta.banner_img || '';
    $('#ed-banner').placeholder = '/img/xxx.png 或 https://…（留空用默认横幅）';
    pendingBanner = null;
    extraMeta = pickExtraMeta(parsed.meta);

    pendingImages.clear();
    current = { slug: slug, title: parsed.meta.title || slug };
    setEditorValue(parsed.body.replace(/^\n+/, ''));
    renderPreview();
    setCurrentLabel('正在编辑：' + slug);
    showEditor();
    setStatus('已载入 ' + slug, 'ok');
  }

  var FALLBACK_TEMPLATE = '<!-- 在这里写正文（本注释不会显示在页面上） -->\n';

  async function loadTemplate() {
    try {
      var res = await fetch('/editor/template.txt', { cache: 'no-store' });
      if (res.ok) return await res.text();
    } catch (e) { /* fall back to the built-in template */ }
    return FALLBACK_TEMPLATE;
  }

  async function newPost() {
    if (busy) return;
    if (!confirmDiscard()) return;
    current = { slug: null, title: '' };
    pendingImages.clear();
    $('#ed-title').value = '';
    $('#ed-slug').value = '';
    $('#ed-date').value = nowInput();
    setTags([]);
    $('#ed-banner').value = '';
    $('#ed-banner').placeholder = '/img/xxx.png 或 https://…（留空用默认横幅）';
    pendingBanner = null;
    extraMeta = {};
    var template = await loadTemplate();
    setEditorValue(template.replace(/^\n+/, ''));
    renderPreview();
    setCurrentLabel('新文章');
    showEditor();
    setStatus('新文章');
    $('#ed-title').focus();
  }

  /* ------------------------------------------------------------
   * save / publish
   * ---------------------------------------------------------- */
  function setBusy(value) {
    busy = value;
    ['#ed-publish', '#ed-draft', '#ed-new', '#ed-pick'].forEach(function (sel) {
      var node = $(sel);
      if (node) node.disabled = value;
    });
  }

  async function ensureBranch(branch) {
    try {
      await gh(repoPath() + '/git/ref/heads/' + encodeURIComponent(branch));
      return;
    } catch (e) {
      if (e.status !== 404) throw e;
    }
    var mainRef = await gh(repoPath() + '/git/ref/heads/main');
    try {
      await gh(repoPath() + '/git/refs', {
        method: 'POST',
        body: JSON.stringify({ ref: 'refs/heads/' + branch, sha: mainRef.object.sha })
      });
    } catch (e2) {
      if (e2.status !== 422) throw e2; // branch created concurrently
    }
  }

  async function openPullRequest(branch, title) {
    var head = OWNER + ':' + branch;
    var pulls = await gh(repoPath() + '/pulls?state=open&base=main&head=' +
      encodeURIComponent(head));
    if (Array.isArray(pulls) && pulls.length) return pulls[0].html_url;
    var pr = await gh(repoPath() + '/pulls', {
      method: 'POST',
      body: JSON.stringify({
        title: 'Draft: ' + title,
        head: branch,
        base: 'main',
        body: '由博客编辑器提交的草稿，合并后自动发布。'
      })
    });
    return pr.html_url;
  }

  async function triggerPublicDeploy() {
    try {
      await gh('/repos/' + OWNER + '/' + PUBLIC_REPO + '/actions/workflows/pages.yml/dispatches', {
        method: 'POST',
        body: JSON.stringify({ ref: 'main' })
      });
      return true;
    } catch (e) {
      return false;
    }
  }

  async function save(mode) {
    if (busy) return;

    var title = $('#ed-title').value.trim();
    var slug = $('#ed-slug').value.trim().replace(/\.md$/i, '').replace(/^\/+|\/+$/g, '');
    var dateInput = $('#ed-date').value;
    var tags = commitTagInput();

    if (!title) return setStatus('请填写标题', 'error');
    if (!slug) return setStatus('请填写 Slug（文件名）', 'error');
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(slug) || slug.indexOf('..') >= 0) {
      return setStatus('Slug 不合法：只能包含字母、数字、点、下划线、连字符，且不能含 ".."', 'error');
    }
    if (!dateInput) return setStatus('请选择日期', 'error');

    var date = dateInput.replace('T', ' ');
    if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(date)) date += ':00';
    var updated = nowInput().replace('T', ' ');
    var bannerValue = $('#ed-banner').value.trim();
    if (pendingBanner) {
      if (isPrivateRepo()) {
        bannerValue = '/dark/' + slug + '/' + pendingBanner.name;
      } else {
        var dp = date.slice(0, 10).split('-');
        bannerValue = '/' + dp[0] + '/' + dp[1] + '/' + dp[2] + '/' + slug + '/' + pendingBanner.name;
      }
    }
    var content = buildFrontMatter({
      title: title, date: date, updated: updated, tags: tags,
      banner_img: bannerValue, extra: extraMeta
    }) + cm.getValue().replace(/^\n+/, '');
    var branch = mode === 'draft' ? 'draft/' + slug : 'main';

    setBusy(true);
    setStatus(mode === 'draft' ? '正在保存草稿…' : '正在发布…');

    try {
      if (mode === 'draft') await ensureBranch(branch);

      var names = Array.from(pendingImages.keys());
      for (var i = 0; i < names.length; i++) {
        var name = names[i];
        var item = pendingImages.get(name);
        if (item.branches.has(branch)) continue;
        setStatus('上传图片 ' + name + ' …');
        var imgPath = POSTS_DIR + '/' + slug + '/' + name;
        var imgSha = await getSha(branch, imgPath);
        await putFile(branch, imgPath, await fileToBase64(item.file), 'assets: upload ' + name, imgSha);
        item.branches.add(branch);
      }

      if (pendingBanner && !pendingBanner.branches.has(branch)) {
        setStatus('上传顶部图片 ' + pendingBanner.name + ' …');
        var bPath = POSTS_DIR + '/' + slug + '/' + pendingBanner.name;
        var bSha = await getSha(branch, bPath);
        await putFile(branch, bPath, await fileToBase64(pendingBanner.file), 'assets: upload banner ' + pendingBanner.name, bSha);
        pendingBanner.branches.add(branch);
      }

      setStatus(mode === 'draft' ? '提交草稿…' : '提交文章…');
      var mdPath = POSTS_DIR + '/' + slug + '.md';
      var mdSha = await getSha(branch, mdPath);
      if (mdSha && current.slug !== slug) {
        if (!window.confirm('文章 ' + slug + '.md 已存在，确定覆盖吗？')) {
          setBusy(false);
          setStatus('已取消');
          return;
        }
      }
      await putFile(branch, mdPath, b64utf8(content), 'post: ' + title, mdSha);

      current = { slug: slug, title: title };
      $('#ed-slug').value = slug;
      $('#ed-banner').value = bannerValue;
      $('#ed-banner').placeholder = '/img/xxx.png 或 https://…（留空用默认横幅）';
      pendingBanner = null;
      dirty = false;
      setCurrentLabel('正在编辑：' + slug);

      if (mode === 'draft') {
        setStatus('草稿已保存', 'ok');
        try {
          var prUrl = await openPullRequest(branch, title);
          if (prUrl) appendStatusLink(prUrl);
        } catch (prErr) {
          setStatus('草稿已保存，但 PR 创建失败：' + prErr.message, 'error');
        }
      } else if (isPrivateRepo()) {
        var dispatched = await triggerPublicDeploy();
        if (dispatched) {
          setStatus('已保存到暗面仓库，已触发部署（约 1 分钟后上线）', 'ok');
        } else {
          setStatus('已保存到暗面仓库（未能自动触发部署，请到公开仓库 Actions 手动 Run workflow）', 'ok');
        }
      } else {
        setStatus('已发布到 main，约 1 分钟后上线', 'ok');
      }

    } catch (e) {
      setStatus('保存失败：' + e.message, 'error');
    } finally {
      setBusy(false);
    }
  }

  /* ------------------------------------------------------------
   * token
   * ---------------------------------------------------------- */
  function saveToken(value, remember) {
    token = value;
    try { sessionStorage.setItem(TOKEN_KEY, value); } catch (e) { /* ignore */ }
    try {
      if (remember) localStorage.setItem(TOKEN_KEY, value);
      else localStorage.removeItem(TOKEN_KEY);
    } catch (e) { /* ignore */ }
  }

  function loadToken() {
    try {
      return sessionStorage.getItem(TOKEN_KEY) || localStorage.getItem(TOKEN_KEY) || '';
    } catch (e) {
      return '';
    }
  }

  function clearToken() {
    token = '';
    try {
      sessionStorage.removeItem(TOKEN_KEY);
      localStorage.removeItem(TOKEN_KEY);
    } catch (e) { /* ignore */ }
  }

  async function connect() {
    var input = $('#ed-token');
    var value = input ? input.value.trim() : '';
    if (!value) return;
    var button = $('#ed-connect');
    button.disabled = true;
    $('#ed-login-msg').textContent = '正在验证…';
    token = value;
    try {
      var user = await gh('/user');
      saveToken(value, $('#ed-remember').checked);
      renderApp(user.login);
    } catch (e) {
      token = '';
      button.disabled = false;
      $('#ed-login-msg').textContent = '连接失败：' + e.message;
      input.focus();
    }
  }

  function logout() {
    clearToken();
    if (colorObserver) colorObserver.disconnect();
    renderLogin('已断开连接');
  }

  /* ------------------------------------------------------------
   * views
   * ---------------------------------------------------------- */
  function renderLogin(message) {
    app.innerHTML =
      '<div class="ed-login">' +
        '<h2>博客编辑器</h2>' +
        '<p class="ed-hint">连接 <code>' + OWNER + '/' + PUBLIC_REPO + '</code>（公开）与 <code>' + OWNER + '/' + PRIVATE_REPO + '</code>（暗面），在浏览器里写文章、实时预览并发布。</p>' +
        '<ol class="ed-hint">' +
          '<li>打开 GitHub → Settings → Developer settings → <a href="https://github.com/settings/personal-access-tokens/new" target="_blank" rel="noopener">Fine-grained personal access tokens</a></li>' +
          '<li>Repository access 同时选择 <code>' + PUBLIC_REPO + '</code> 和 <code>' + PRIVATE_REPO + '</code></li>' +
          '<li>Permissions：<code>Contents: Read and write</code>；草稿 PR 再加 <code>Pull requests: Read and write</code>；可选 <code>Actions: Read and write</code>（暗面保存后自动触发部署）</li>' +
          '<li>生成令牌（<code>github_pat_…</code>）并粘贴到下方</li>' +
        '</ol>' +
        '<label class="ed-field">GitHub 令牌' +
          '<input id="ed-token" type="password" autocomplete="off" spellcheck="false" placeholder="github_pat_…">' +
        '</label>' +
        '<label class="ed-check"><input id="ed-remember" type="checkbox"> 在此浏览器记住令牌（localStorage；公用电脑请勿勾选）</label>' +
        '<div class="ed-login-actions">' +
          '<button id="ed-connect" class="ed-btn ed-primary" type="button">连接</button>' +
          '<a class="ed-link" href="https://github.com/settings/personal-access-tokens" target="_blank" rel="noopener">管理令牌</a>' +
        '</div>' +
        '<p id="ed-login-msg" class="ed-msg ed-error">' + esc(message || '') + '</p>' +
        '<p class="ed-hint ed-warn">令牌只保存在你的浏览器中，且只会发送给 api.github.com。编辑器页面本身是公开的，但没有令牌无法读取或修改任何内容。</p>' +
      '</div>';

    $('#ed-connect').addEventListener('click', connect);
    $('#ed-token').addEventListener('keydown', function (e) {
      if (e.key === 'Enter') connect();
    });
    if (message) setTimeout(function () { $('#ed-token').focus(); }, 50);
  }

  function updateModeUi() {
    var pub = $('#ed-mode-public');
    var prv = $('#ed-mode-private');
    if (pub) pub.classList.toggle('active', !isPrivateRepo());
    if (prv) prv.classList.toggle('active', isPrivateRepo());
    var publishBtn = $('#ed-publish');
    if (publishBtn) publishBtn.textContent = isPrivateRepo() ? '保存到暗面仓库 (main)' : '发布到 main';
  }

  function switchRepo(key) {
    if (busy || key === activeRepo || !REPOS[key]) return;
    if (!confirmDiscard()) return;
    activeRepo = key;
    dirty = false;
    pendingImages.clear();
    pendingBanner = null;
    updateModeUi();
    newPost();
  }

  function renderApp(userLogin) {
    login = userLogin;
    app.innerHTML =
      '<div class="ed-topbar">' +
        '<div class="ed-topbar-left">' +
          '<div class="ed-mode" role="group" aria-label="文章仓库">' +
            '<button id="ed-mode-public" class="ed-mode-btn active" type="button" title="公开博客 Vistonz.github.io">公开</button>' +
            '<button id="ed-mode-private" class="ed-mode-btn" type="button" title="私密博客 blog-private">暗面</button>' +
          '</div>' +
          '<button id="ed-new" class="ed-btn" type="button">新建文章</button>' +
          '<button id="ed-pick" class="ed-btn" type="button">选择已有文章</button>' +
        '</div>' +
        '<div class="ed-topbar-right">' +
          '<span id="ed-current" class="ed-current">新文章</span>' +
          '<span id="ed-user">@' + esc(login) + '</span>' +
          '<button id="ed-logout" class="ed-btn ed-small" type="button">断开</button>' +
        '</div>' +
      '</div>' +
      '<section id="ed-picker" class="ed-picker" hidden>' +
        '<div class="ed-picker-head">' +
          '<button id="ed-picker-back" class="ed-btn ed-small" type="button">← 返回编辑</button>' +
          '<h2>选择文章</h2>' +
          '<button id="ed-picker-new" class="ed-btn ed-small" type="button">新建文章</button>' +
        '</div>' +
        '<div id="ed-picker-grid" class="ed-picker-grid"></div>' +
      '</section>' +
      '<section id="ed-editor" class="ed-editor">' +
        '<div class="ed-meta">' +
          '<label class="ed-field">标题<input id="ed-title" type="text" placeholder="文章标题"></label>' +
          '<label class="ed-field">Slug<input id="ed-slug" type="text" placeholder="english-slug"></label>' +
          '<label class="ed-field">日期<input id="ed-date" type="datetime-local" step="1"></label>' +
          '<label class="ed-field">标签' +
            '<div id="ed-tag-box" class="ed-tag-box">' +
              '<input id="ed-tag-input" type="text" placeholder="输入标签后回车" autocomplete="off">' +
            '</div>' +
          '</label>' +
          '<label class="ed-field ed-field-wide">顶部图片' +
            '<div class="ed-banner-row">' +
              '<input id="ed-banner" type="text" placeholder="/img/xxx.png 或 https://…（留空用默认横幅）">' +
              '<button id="ed-banner-btn" class="ed-btn ed-small" type="button">上传</button>' +
              '<input id="ed-banner-file" type="file" accept="image/*" hidden>' +
            '</div>' +
          '</label>' +
        '</div>' +
        '<div class="ed-toolbar">' +
          '<button class="ed-btn ed-small" data-md="bold" type="button" title="加粗">B</button>' +
          '<button class="ed-btn ed-small" data-md="italic" type="button" title="斜体">I</button>' +
          '<button class="ed-btn ed-small" data-md="code" type="button" title="行内代码">&lt;/&gt;</button>' +
          '<button class="ed-btn ed-small" data-md="link" type="button" title="链接">链接</button>' +
          '<button class="ed-btn ed-small" data-md="image" type="button" title="上传图片">图片</button>' +
          '<span id="ed-status" class="ed-status"></span>' +
        '</div>' +
        '<input id="ed-image-input" type="file" accept="image/*" multiple hidden>' +
        '<div class="ed-panes">' +
          '<div class="ed-pane"><textarea id="ed-source"></textarea></div>' +
          '<div class="ed-pane"><div id="ed-preview" class="markdown-body ed-preview"></div></div>' +
        '</div>' +
        '<div class="ed-actions">' +
          '<button id="ed-publish" class="ed-btn ed-primary" type="button">发布到 main</button>' +
          '<button id="ed-draft" class="ed-btn" type="button">存为草稿 (PR)</button>' +
        '</div>' +
      '</section>';

    statusEl = $('#ed-status');
    previewEl = $('#ed-preview');
    wireTagInput();

    cm = CodeMirror.fromTextArea($('#ed-source'), {
      mode: 'markdown',
      lineNumbers: true,
      lineWrapping: true,
      tabSize: 2,
      indentUnit: 2
    });
    cm.on('change', function () {
      if (!suppressDirty) dirty = true;
      schedulePreview();
    });

    createMarkdown();
    applyEditorTheme();
    if (window.MutationObserver) {
      colorObserver = new MutationObserver(applyEditorTheme);
      colorObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['data-user-color-scheme'] });
    }

    $('#ed-mode-public').addEventListener('click', function () { switchRepo('public'); });
    $('#ed-mode-private').addEventListener('click', function () { switchRepo('private'); });
    $('#ed-new').addEventListener('click', function () { newPost(); });
    $('#ed-pick').addEventListener('click', showPicker);
    $('#ed-picker-back').addEventListener('click', showEditor);
    $('#ed-picker-new').addEventListener('click', function () { newPost(); });
    $('#ed-logout').addEventListener('click', logout);
    $('#ed-publish').addEventListener('click', function () { save('main'); });
    $('#ed-draft').addEventListener('click', function () { save('draft'); });
    $('#ed-image-input').addEventListener('change', function (e) {
      onImagesChosen(e.target.files);
      e.target.value = '';
    });
    $('#ed-banner-btn').addEventListener('click', function () { $('#ed-banner-file').click(); });
    $('#ed-banner-file').addEventListener('change', function (e) {
      var file = e.target.files && e.target.files[0];
      if (file) {
        if (file.size > 20 * 1024 * 1024) {
          setStatus('顶部图片超过 20MB', 'error');
        } else {
          pendingBanner = { file: file, name: sanitizeFileName(file.name), branches: new Set() };
          $('#ed-banner').value = '';
          $('#ed-banner').placeholder = '待上传：' + pendingBanner.name;
          setStatus('已选择顶部图片：' + pendingBanner.name + '（保存时上传）');
        }
      }
      e.target.value = '';
    });
    $('#ed-banner').addEventListener('input', function () {
      pendingBanner = null;
      $('#ed-banner').placeholder = '/img/xxx.png 或 https://…（留空用默认横幅）';
    });
    document.querySelectorAll('[data-md]').forEach(function (button) {
      button.addEventListener('click', function () {
        applyToolbar(button.getAttribute('data-md'));
      });
    });

    setTags([]);
    updateModeUi();
    newPost();
  }

  /* ------------------------------------------------------------
   * boot
   * ---------------------------------------------------------- */
  async function boot() {
    var saved = loadToken();
    if (!saved) {
      renderLogin('');
      return;
    }
    token = saved;
    try {
      var user = await gh('/user');
      renderApp(user.login);
    } catch (e) {
      clearToken();
      renderLogin('保存的令牌已失效，请重新连接');
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
