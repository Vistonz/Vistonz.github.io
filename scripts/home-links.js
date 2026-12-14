/* global hexo */
'use strict';

/**
 * 在首页（含分页首页）文章列表下方居中注入「归档 / 标签」两个入口链接。
 * 通过 after_render:html 过滤器只改首页 HTML，不修改主题模板文件。
 */
const SNIPPET = `
<div class="home-index-links">
  <a href="/archives/"><i class="iconfont icon-archive-fill" aria-hidden="true"></i> 归档</a>
  <a href="/tags/"><i class="iconfont icon-tags-fill" aria-hidden="true"></i> 标签</a>
</div>
<style>
.home-index-links {
  display: flex;
  justify-content: center;
  align-items: center;
  gap: 16px;
  margin: 24px 0 8px;
}
.home-index-links a {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 7px 18px;
  border: 1px solid var(--line-color, #eaecef);
  border-radius: 6px;
  color: var(--text-color, #3c4858);
  font-size: 0.9rem;
  text-decoration: none;
  transition: color 0.15s ease, border-color 0.15s ease;
}
.home-index-links a:hover {
  color: var(--link-hover-color, #30a9de);
  border-color: var(--link-hover-color, #30a9de);
}
</style>
`;

function insertBeforeClosingDiv(html, startIndex) {
  const re = /<\/?div\b[^>]*>/g;
  re.lastIndex = startIndex;
  let depth = 1;
  let m;
  while ((m = re.exec(html))) {
    if (m[0].startsWith('</')) {
      depth--;
      if (depth === 0) return m.index;
    } else {
      depth++;
    }
  }
  return -1;
}

hexo.extend.filter.register('after_render:html', function (html, data) {
  if (!data || !data.page || data.page.__index !== true) return html;

  const marker = '<div class="col-12 col-md-10 m-auto">';
  const start = html.indexOf(marker);
  if (start < 0) return html;

  const closeIndex = insertBeforeClosingDiv(html, start + marker.length);
  if (closeIndex < 0) return html;

  return html.slice(0, closeIndex) + SNIPPET + html.slice(closeIndex);
});
