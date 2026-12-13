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
  var REPO = 'Vistonz.github.io';
  var API = 'https://api.github.com';
  var RAW = 'https://raw.githubusercontent.com/' + OWNER + '/' + REPO + '/main/';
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
  var listEl = null;
  var statusEl = null;
  var current = { slug: null, title: '' };
  var pendingImages = new Map(); // filename -> { file, url, branches: Set }
  var previewTimer = null;
  var busy = false;
  var colorObserver = null;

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
      var data = await gh('/repos/' + OWNER + '/' + REPO + '/contents/' +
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
    return gh('/repos/' + OWNER + '/' + REPO + '/contents/' + encodePath(path), {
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

  function buildFrontMatter(meta) {
    var out = '---\n';
    out += 'title: ' + yamlStr(meta.title) + '\n';
    out += 'date: ' + meta.date + '\n';
    if (meta.updated) out += 'updated: ' + meta.updated + '\n';
    if (meta.tags && meta.tags.length) {
      out += 'tags:\n';
      meta.tags.forEach(function (tag) { out += '  - ' + yamlStr(tag) + '\n'; });
    }
    out += '---\n\n';
    return out;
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
      // Existing post: load the asset from the published site.
      if (current.slug) {
        img.src = RAW + POSTS_DIR + '/' + encodeURIComponent(current.slug) + '/' + encodeURIComponent(name);
      }
    });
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
   * post list
   * ---------------------------------------------------------- */
  function markActive(slug) {
    if (!listEl) return;
    listEl.querySelectorAll('.ed-post').forEach(function (node) {
      node.classList.toggle('active', node.getAttribute('data-slug') === slug);
    });
  }

  async function loadPosts() {
    listEl.innerHTML = '<div class="ed-post" style="cursor:default">加载中…</div>';
    var items;
    try {
      items = await gh('/repos/' + OWNER + '/' + REPO + '/contents/' + encodePath(POSTS_DIR) + '?ref=main');
    } catch (e) {
      if (e.status === 404) {
        items = [];
      } else {
        listEl.innerHTML = '<div class="ed-error" style="padding:8px 10px">' + esc(e.message) + '</div>';
        return;
      }
    }
    var files = (items || []).filter(function (item) {
      return item.type === 'file' && /\.md$/i.test(item.name);
    });
    files.sort(function (a, b) { return a.name.localeCompare(b.name); });

    listEl.innerHTML = '';
    if (!files.length) {
      listEl.appendChild(el('div', 'ed-post', '还没有文章'));
      return;
    }
    files.forEach(function (file) {
      var slug = file.name.replace(/\.md$/i, '');
      var button = el('button', 'ed-post', slug);
      button.type = 'button';
      button.title = slug;
      button.setAttribute('data-slug', slug);
      button.addEventListener('click', function () {
        openPost(slug).catch(function (e) { setStatus('加载失败：' + e.message, 'error'); });
      });
      listEl.appendChild(button);
    });
  }

  async function openPost(slug) {
    if (busy) return;
    setStatus('加载 ' + slug + '…');
    var data = await gh('/repos/' + OWNER + '/' + REPO + '/contents/' +
      encodePath(POSTS_DIR + '/' + slug + '.md') + '?ref=main');
    var parsed = parseFrontMatter(utf8FromB64(data.content));

    $('#ed-title').value = parsed.meta.title || slug;
    $('#ed-slug').value = slug;
    $('#ed-date').value = dateToInput(parsed.meta.date) || nowInput();
    $('#ed-tags').value = Array.isArray(parsed.meta.tags) ? parsed.meta.tags.join(', ') : (parsed.meta.tags || '');

    pendingImages.clear();
    current = { slug: slug, title: parsed.meta.title || slug };
    cm.setValue(parsed.body.replace(/^\n+/, ''));
    renderPreview();
    markActive(slug);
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
    if (cm && cm.getValue().trim() && !window.confirm('当前内容尚未保存，确定新建文章吗？')) return;
    current = { slug: null, title: '' };
    pendingImages.clear();
    $('#ed-title').value = '';
    $('#ed-slug').value = '';
    $('#ed-date').value = nowInput();
    $('#ed-tags').value = '';
    var template = await loadTemplate();
    cm.setValue(template.replace(/^\n+/, ''));
    renderPreview();
    markActive(null);
    setStatus('新文章');
    $('#ed-title').focus();
  }

  /* ------------------------------------------------------------
   * save / publish
   * ---------------------------------------------------------- */
  function setBusy(value) {
    busy = value;
    ['#ed-publish', '#ed-draft', '#ed-reload', '#ed-new'].forEach(function (sel) {
      var node = $(sel);
      if (node) node.disabled = value;
    });
  }

  async function ensureBranch(branch) {
    try {
      await gh('/repos/' + OWNER + '/' + REPO + '/git/ref/heads/' + encodeURIComponent(branch));
      return;
    } catch (e) {
      if (e.status !== 404) throw e;
    }
    var mainRef = await gh('/repos/' + OWNER + '/' + REPO + '/git/ref/heads/main');
    try {
      await gh('/repos/' + OWNER + '/' + REPO + '/git/refs', {
        method: 'POST',
        body: JSON.stringify({ ref: 'refs/heads/' + branch, sha: mainRef.object.sha })
      });
    } catch (e2) {
      if (e2.status !== 422) throw e2; // branch created concurrently
    }
  }

  async function openPullRequest(branch, title) {
    var head = OWNER + ':' + branch;
    var pulls = await gh('/repos/' + OWNER + '/' + REPO + '/pulls?state=open&base=main&head=' +
      encodeURIComponent(head));
    if (Array.isArray(pulls) && pulls.length) return pulls[0].html_url;
    var pr = await gh('/repos/' + OWNER + '/' + REPO + '/pulls', {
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

  async function save(mode) {
    if (busy) return;

    var title = $('#ed-title').value.trim();
    var slug = $('#ed-slug').value.trim().replace(/\.md$/i, '').replace(/^\/+|\/+$/g, '');
    var dateInput = $('#ed-date').value;
    var tags = $('#ed-tags').value.split(/[,，]/).map(function (s) {
      return s.trim();
    }).filter(Boolean);

    if (!title) return setStatus('请填写标题', 'error');
    if (!slug) return setStatus('请填写 Slug（文件名）', 'error');
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(slug) || slug.indexOf('..') >= 0) {
      return setStatus('Slug 不合法：只能包含字母、数字、点、下划线、连字符，且不能含 ".."', 'error');
    }
    if (!dateInput) return setStatus('请选择日期', 'error');

    var date = dateInput.replace('T', ' ');
    if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(date)) date += ':00';
    var updated = nowInput().replace('T', ' ');
    var content = buildFrontMatter({ title: title, date: date, updated: updated, tags: tags }) +
      cm.getValue().replace(/^\n+/, '');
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

      if (mode === 'draft') {
        setStatus('草稿已保存', 'ok');
        try {
          var prUrl = await openPullRequest(branch, title);
          if (prUrl) appendStatusLink(prUrl);
        } catch (prErr) {
          setStatus('草稿已保存，但 PR 创建失败：' + prErr.message, 'error');
        }
      } else {
        setStatus('已发布到 main，约 1 分钟后上线', 'ok');
      }

      await loadPosts();
      markActive(slug);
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
        '<p class="ed-hint">连接仓库 <code>' + OWNER + '/' + REPO + '</code>，在浏览器里写文章、实时预览并发布。</p>' +
        '<ol class="ed-hint">' +
          '<li>打开 GitHub → Settings → Developer settings → <a href="https://github.com/settings/personal-access-tokens/new" target="_blank" rel="noopener">Fine-grained personal access tokens</a></li>' +
          '<li>Repository access 只选择 <code>' + REPO + '</code></li>' +
          '<li>Permissions：<code>Contents: Read and write</code>；如需草稿 PR，再加 <code>Pull requests: Read and write</code></li>' +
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

  function renderApp(userLogin) {
    login = userLogin;
    app.innerHTML =
      '<div class="ed-shell">' +
        '<aside class="ed-side">' +
          '<div class="ed-side-head"><strong>文章</strong><button id="ed-new" class="ed-btn ed-small" type="button">新建</button></div>' +
          '<div id="ed-post-list" class="ed-post-list"></div>' +
          '<div class="ed-side-foot"><span id="ed-user">@' + esc(login) + '</span><button id="ed-logout" class="ed-btn ed-small" type="button">断开</button></div>' +
        '</aside>' +
        '<section class="ed-main">' +
          '<div class="ed-meta">' +
            '<label class="ed-field">标题<input id="ed-title" type="text" placeholder="文章标题"></label>' +
            '<label class="ed-field">Slug<input id="ed-slug" type="text" placeholder="english-slug"></label>' +
            '<label class="ed-field">日期<input id="ed-date" type="datetime-local" step="1"></label>' +
            '<label class="ed-field">标签<input id="ed-tags" type="text" placeholder="Trips, Thoughts"></label>' +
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
            '<button id="ed-reload" class="ed-btn" type="button">重新加载列表</button>' +
          '</div>' +
        '</section>' +
      '</div>';

    listEl = $('#ed-post-list');
    statusEl = $('#ed-status');
    previewEl = $('#ed-preview');

    cm = CodeMirror.fromTextArea($('#ed-source'), {
      mode: 'markdown',
      lineNumbers: true,
      lineWrapping: true,
      tabSize: 2,
      indentUnit: 2
    });
    cm.on('change', schedulePreview);

    createMarkdown();
    applyEditorTheme();
    if (window.MutationObserver) {
      colorObserver = new MutationObserver(applyEditorTheme);
      colorObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['data-user-color-scheme'] });
    }

    $('#ed-new').addEventListener('click', newPost);
    $('#ed-logout').addEventListener('click', logout);
    $('#ed-publish').addEventListener('click', function () { save('main'); });
    $('#ed-draft').addEventListener('click', function () { save('draft'); });
    $('#ed-reload').addEventListener('click', function () {
      loadPosts().catch(function (e) { setStatus(e.message, 'error'); });
    });
    $('#ed-image-input').addEventListener('change', function (e) {
      onImagesChosen(e.target.files);
      e.target.value = '';
    });
    document.querySelectorAll('[data-md]').forEach(function (button) {
      button.addEventListener('click', function () {
        applyToolbar(button.getAttribute('data-md'));
      });
    });

    newPost();
    loadPosts().catch(function (e) { setStatus(e.message, 'error'); });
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
