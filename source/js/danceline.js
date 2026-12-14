/**
 * Danceline — floating particle/line background.
 *
 * Adapted from the original danceline script; colors follow the site's
 * light/dark mode (--color-mode CSS variable): dark lines in light mode,
 * white lines in dark mode so they stay visible.
 */
(function () {
  'use strict';

  var canvas = document.createElement('canvas');
  var ctx = canvas.getContext('2d');
  var config = { zIndex: -1, opacity: 0.5, count: 99 };
  var color = '0,0,0';

  function readColorMode() {
    var mode = getComputedStyle(document.documentElement).getPropertyValue('--color-mode');
    return String(mode).replace(/["'\s]/g, '');
  }

  function refreshColor() {
    color = readColorMode() === 'dark' ? '255,255,255' : '0,0,0';
  }
  refreshColor();

  // Theme toggle changes data-user-color-scheme; system changes fire matchMedia.
  if (window.MutationObserver) {
    new MutationObserver(refreshColor).observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-user-color-scheme', 'data-default-color-scheme']
    });
  }
  if (window.matchMedia) {
    var media = window.matchMedia('(prefers-color-scheme: dark)');
    if (media.addEventListener) media.addEventListener('change', refreshColor);
    else if (media.addListener) media.addListener(refreshColor);
  }

  var width, height;
  function resize() {
    width = canvas.width = window.innerWidth || document.documentElement.clientWidth || document.body.clientWidth;
    height = canvas.height = window.innerHeight || document.documentElement.clientHeight || document.body.clientHeight;
  }

  function requestFrame(cb) {
    var raf = window.requestAnimationFrame || window.webkitRequestAnimationFrame ||
      window.mozRequestAnimationFrame || window.oRequestAnimationFrame ||
      window.msRequestAnimationFrame || function (fn) { window.setTimeout(fn, 1000 / 45); };
    return raf(cb);
  }

  canvas.id = 'c_n' + Date.now();
  canvas.style.cssText = 'position:fixed;top:0;left:0;pointer-events:none;z-index:' + config.zIndex + ';opacity:' + config.opacity + ';';
  document.body.appendChild(canvas);

  resize();
  window.addEventListener('resize', resize);

  var mouse = { x: null, y: null, max: 20000 };
  window.addEventListener('mousemove', function (e) {
    mouse.x = e.clientX;
    mouse.y = e.clientY;
  });
  window.addEventListener('mouseout', function () {
    mouse.x = null;
    mouse.y = null;
  });

  var particles = [];
  for (var i = 0; i < config.count; i++) {
    particles.push({
      x: Math.random() * width,
      y: Math.random() * height,
      xa: 2 * Math.random() - 1,
      ya: 2 * Math.random() - 1,
      max: 6000
    });
  }

  function draw() {
    refreshColor();
    ctx.clearRect(0, 0, width, height);
    ctx.fillStyle = 'rgb(' + color + ')';

    var all = [mouse].concat(particles);
    particles.forEach(function (p) {
      p.x += p.xa;
      p.y += p.ya;
      p.xa *= p.x > width || p.x < 0 ? -1 : 1;
      p.ya *= p.y > height || p.y < 0 ? -1 : 1;
      ctx.fillRect(p.x - 0.5, p.y - 0.5, 1, 1);

      for (var k = 0; k < all.length; k++) {
        var other = all[k];
        if (p !== other && other.x !== null && other.y !== null) {
          var dx = p.x - other.x;
          var dy = p.y - other.y;
          var dist = dx * dx + dy * dy;
          if (dist < other.max) {
            if (other === mouse && dist >= other.max / 2) {
              p.x -= 0.03 * dx;
              p.y -= 0.03 * dy;
            }
            var ratio = (other.max - dist) / other.max;
            ctx.beginPath();
            ctx.lineWidth = ratio / 2;
            ctx.strokeStyle = 'rgba(' + color + ',' + (ratio + 0.2) + ')';
            ctx.moveTo(p.x, p.y);
            ctx.lineTo(other.x, other.y);
            ctx.stroke();
          }
        }
      }
      all.splice(all.indexOf(p), 1);
    });

    requestFrame(draw);
  }

  setTimeout(draw, 100);
})();
