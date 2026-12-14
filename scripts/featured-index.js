/* global hexo */
'use strict';

/**
 * 首页只展示带有 `featured_tag` 配置标签的文章。
 *
 * Fluid 主题在 before_generate（默认优先级 10）里构造 locals.index_posts，
 * 并由主题自带的 scripts/generators/index-generator.js 生成首页。
 * 这里用更高优先级（20，晚于主题）在主题过滤之后再筛选一次。
 * featured_tag 为空时保持原行为（展示全部文章）。
 */
hexo.extend.filter.register('before_generate', function () {
  const featuredTag = String(this.config.featured_tag || '').trim();
  if (!featuredTag) return;

  const indexPosts = this.locals.get('index_posts');
  if (!indexPosts) return;

  const filtered = indexPosts.filter(function (post) {
    return !!(post.tags && post.tags.toArray().some(function (tag) {
      return tag.name === featuredTag;
    }));
  });

  this.locals.set('index_posts', filtered);
}, 20);

/**
 * 兜底：当 featured_tag 已配置但没有任何文章匹配时，hexo-pagination 对空列表
 * 不返回任何路由（首页会 404）。这里手动产出一个空首页，让首页正常渲染。
 */
hexo.extend.generator.register('featured-index-empty', function (locals) {
  const config = this.config;
  const featuredTag = String(config.featured_tag || '').trim();
  if (!featuredTag) return;

  const indexPosts = locals.index_posts;
  if (!indexPosts || indexPosts.length > 0) return;

  const indexConfig = config.index_generator || {};
  const base = indexConfig.path || '';

  return {
    path: base || '',
    layout: 'index',
    data: {
      base: base,
      total: 0,
      current: 1,
      current_url: base || '/',
      posts: indexPosts,
      prev: 0,
      prev_link: '',
      next: 0,
      next_link: '',
      __index: true
    }
  };
});
