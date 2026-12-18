#!/usr/bin/env node
'use strict';

/**
 * 把私有仓库中的私密文章导入到本次构建的 source/_posts 中。
 *
 * 由 GitHub Actions 在构建前调用：
 *   node tools/import-private-posts.js private-blog/source/_posts
 *
 * - 每个 .md 自动补齐 front-matter：private: true / hide: true / comment: false /
 *   permalink: "dark/<slug>/"
 * - 同名资源目录（文章配图）一起复制
 * - 若与公开文章同名则中止，避免误覆盖
 */

const fs = require('fs');
const path = require('path');

const srcDir = process.argv[2];
if (!srcDir) {
  console.error('usage: node tools/import-private-posts.js <private-posts-dir>');
  process.exit(1);
}
if (!fs.existsSync(srcDir)) {
  console.log('[import-private] directory not found, skip: ' + srcDir);
  process.exit(0);
}

const destRoot = path.join(__dirname, '..', 'source', '_posts');
fs.mkdirSync(destRoot, { recursive: true });

function ensureFrontMatter(text, slug) {
  const m = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(\r?\n|$)/.exec(text);
  let lines = m ? m[1].split(/\r?\n/) : [];
  const body = m ? text.slice(m[0].length) : text;

  const hasKey = (key) => lines.some((line) => new RegExp('^' + key + '\\s*:').test(line));

  if (!hasKey('private')) lines.push('private: true');
  if (!hasKey('hide')) lines.push('hide: true');
  if (!hasKey('comment')) lines.push('comment: false');
  if (!hasKey('permalink')) lines.push('permalink: ' + JSON.stringify('dark/' + slug + '/'));

  return '---\n' + lines.filter((line) => line.trim() !== '').join('\n') + '\n---\n' + body;
}

function copyDir(src, dest) {
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, entry.name);
    const d = path.join(dest, entry.name);
    if (entry.isDirectory()) copyDir(s, d);
    else fs.copyFileSync(s, d);
  }
}

let count = 0;

for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
  if (entry.name.startsWith('.')) continue;
  const srcPath = path.join(srcDir, entry.name);
  const destPath = path.join(destRoot, entry.name);

  if (entry.isDirectory()) {
    copyDir(srcPath, destPath);
    continue;
  }

  if (!/\.md$/i.test(entry.name)) {
    fs.copyFileSync(srcPath, destPath);
    continue;
  }

  const slug = entry.name.replace(/\.md$/i, '');

  if (fs.existsSync(destPath)) {
    const existing = fs.readFileSync(destPath, 'utf8');
    if (!/^private:\s*true\s*$/m.test(existing)) {
      throw new Error('[import-private] filename collision with a public post: ' + entry.name);
    }
  }

  const text = fs.readFileSync(srcPath, 'utf8');
  fs.writeFileSync(destPath, ensureFrontMatter(text, slug), 'utf8');
  count++;
}

console.log('[import-private] imported ' + count + ' private post(s) from ' + srcDir);
