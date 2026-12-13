/*!
 * Busuanzi-compatible counter loader
 *
 * The upstream busuanzi.ibruce.info API has been unstable (HTTP 502),
 * so this loader pulls in Vercount (https://vercount.one), a free
 * Busuanzi-compatible counter service. Vercount updates the same
 * #busuanzi_container_* / #busuanzi_value_* elements rendered by
 * the Fluid theme, so no markup changes are needed.
 */
(function () {
  var script = document.createElement('script');
  script.src = 'https://events.vercount.one/js';
  script.defer = true;
  document.head.appendChild(script);
})();
