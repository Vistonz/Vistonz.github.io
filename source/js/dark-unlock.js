/**
 * 暗面（私密文章）浏览器端解密脚本。
 *
 * 读取页面里的 <script class="dark-payload" type="application/json"> 密文，
 * 用户输入口令后通过 WebCrypto (PBKDF2-SHA256 + AES-256-GCM) 解密。
 * 解出的密钥只保存在当前标签页的 sessionStorage 中，关闭标签页即失效。
 */
(function () {
  'use strict';

  var KEY_STORAGE = 'viston_dark_key';

  function b64ToBytes(b64) {
    var bin = atob(b64);
    var out = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  function bytesToB64(bytes) {
    var bin = '';
    for (var i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin);
  }

  function concatBytes(a, b) {
    var out = new Uint8Array(a.length + b.length);
    out.set(a, 0);
    out.set(b, a.length);
    return out;
  }

  function readStoredKey(saltB64) {
    try {
      var raw = sessionStorage.getItem(KEY_STORAGE);
      if (!raw) return null;
      var obj = JSON.parse(raw);
      if (!obj || obj.salt !== saltB64 || !obj.key) return null;
      return b64ToBytes(obj.key);
    } catch (e) {
      return null;
    }
  }

  function storeKey(saltB64, keyBytes) {
    try {
      sessionStorage.setItem(KEY_STORAGE, JSON.stringify({
        salt: saltB64,
        key: bytesToB64(keyBytes)
      }));
    } catch (e) { /* ignore */ }
  }

  function clearStoredKey() {
    try { sessionStorage.removeItem(KEY_STORAGE); } catch (e) { /* ignore */ }
  }

  function deriveKeyBits(password, saltB64, iterations) {
    if (!window.crypto || !window.crypto.subtle) {
      return Promise.reject(new Error('当前页面不是安全上下文（需 https 或 localhost）'));
    }
    var enc = new TextEncoder();
    return crypto.subtle.importKey(
      'raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']
    ).then(function (baseKey) {
      return crypto.subtle.deriveBits({
        name: 'PBKDF2',
        salt: b64ToBytes(saltB64),
        iterations: iterations,
        hash: 'SHA-256'
      }, baseKey, 256);
    }).then(function (bits) {
      return new Uint8Array(bits);
    });
  }

  function decryptPayload(payload, keyBytes) {
    return crypto.subtle.importKey(
      'raw', keyBytes, { name: 'AES-GCM' }, false, ['decrypt']
    ).then(function (key) {
      var data = concatBytes(b64ToBytes(payload.ct), b64ToBytes(payload.tag));
      return crypto.subtle.decrypt({
        name: 'AES-GCM',
        iv: b64ToBytes(payload.iv),
        tagLength: 128
      }, key, data);
    }).then(function (plain) {
      return JSON.parse(new TextDecoder().decode(plain));
    });
  }

  function renderPost(data) {
    var content = document.querySelector('[data-dark-content]');
    if (content) {
      content.innerHTML = data.html || '';
      content.hidden = false;
    }

    var title = data.title || '暗面';
    var siteName = '';
    var ogSite = document.querySelector('meta[property="og:site_name"]');
    if (ogSite) siteName = ogSite.getAttribute('content') || '';
    document.title = siteName ? title + ' - ' + siteName : title;

    var seo = document.getElementById('seo-header');
    if (seo) seo.textContent = title;

    var sub = document.getElementById('subtitle');
    if (sub) {
      sub.textContent = title;
      sub.setAttribute('data-typed-text', title);
    }

    var ogTitle = document.querySelector('meta[property="og:title"]');
    if (ogTitle) ogTitle.setAttribute('content', title);
  }

  function renderIndex(data) {
    var box = document.querySelector('[data-dark-index]');
    if (!box) return;

    box.innerHTML = '';

    var head = document.createElement('div');
    head.className = 'dark-index-head';
    var heading = document.createElement('h2');
    heading.textContent = '暗面';
    var lock = document.createElement('button');
    lock.type = 'button';
    lock.className = 'dark-lock';
    lock.textContent = '锁定';
    lock.addEventListener('click', function () {
      clearStoredKey();
      window.location.reload();
    });
    head.appendChild(heading);
    head.appendChild(lock);
    box.appendChild(head);

    var posts = (data && data.posts) || [];
    if (!posts.length) {
      var empty = document.createElement('p');
      empty.className = 'dark-empty';
      empty.textContent = '还没有暗面文章。';
      box.appendChild(empty);
    } else {
      var list = document.createElement('div');
      list.className = 'dark-list';
      posts.forEach(function (p) {
        var card = document.createElement('a');
        card.className = 'dark-card';
        card.href = p.url || '#';

        var title = document.createElement('div');
        title.className = 'dark-card-title';
        title.textContent = p.title || '';
        card.appendChild(title);

        if (p.excerpt) {
          var excerpt = document.createElement('div');
          excerpt.className = 'dark-card-excerpt';
          excerpt.textContent = p.excerpt;
          card.appendChild(excerpt);
        }

        var meta = document.createElement('div');
        meta.className = 'dark-card-meta';
        if (p.date) {
          var date = document.createElement('span');
          date.textContent = p.date;
          meta.appendChild(date);
        }
        (p.tags || []).forEach(function (tag) {
          var t = document.createElement('span');
          t.className = 'dark-card-tag';
          t.textContent = '#' + tag;
          meta.appendChild(t);
        });
        card.appendChild(meta);

        list.appendChild(card);
      });
      box.appendChild(list);
    }

    box.hidden = false;
  }

  function init() {
    var payloadEl = document.querySelector('script.dark-payload');
    if (!payloadEl) return;

    var payload;
    try {
      payload = JSON.parse(payloadEl.textContent);
    } catch (e) {
      return;
    }

    var kind = payloadEl.getAttribute('data-dark-kind') || 'post';
    var gate = document.querySelector('[data-dark-gate]');
    var form = gate ? gate.querySelector('[data-dark-form]') : null;
    var input = form ? form.querySelector('.dark-input') : null;
    var errorEl = gate ? gate.querySelector('[data-dark-error]') : null;

    function setError(msg) {
      if (errorEl) errorEl.textContent = msg || '';
    }

    function unlockWith(keyBytes) {
      return decryptPayload(payload, keyBytes).then(function (data) {
        storeKey(payload.salt, keyBytes);
        if (gate) gate.hidden = true;
        if (kind === 'index') renderIndex(data);
        else renderPost(data);
      });
    }

    var stored = readStoredKey(payload.salt);
    if (stored) {
      unlockWith(stored).catch(function () {
        clearStoredKey();
        if (input) input.focus();
      });
    } else if (input) {
      try { input.focus(); } catch (e) { /* ignore */ }
    }

    if (form && input) {
      form.addEventListener('submit', function (ev) {
        ev.preventDefault();
        var pwd = input.value;
        if (!pwd) return;
        setError('');
        deriveKeyBits(pwd, payload.salt, payload.iter).then(function (keyBytes) {
          return unlockWith(keyBytes).catch(function () {
            setError('口令不正确');
          });
        }).catch(function (err) {
          setError('解密失败：' + (err && err.message ? err.message : err));
        });
      });
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
