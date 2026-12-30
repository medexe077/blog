/* Small progressive enhancements for the journal design. Everything here is optional:
   the site is fully usable and readable without it. */
(function () {
  'use strict';
  var doc = document;
  var root = doc.documentElement;
  var reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  /* 1. Card spotlight: a soft highlight follows the pointer inside a card */
  if (!reduceMotion) {
    doc.querySelectorAll('.post-card').forEach(function (card) {
      card.addEventListener('pointermove', function (e) {
        var r = card.getBoundingClientRect();
        card.style.setProperty('--mx', (e.clientX - r.left) + 'px');
        card.style.setProperty('--my', (e.clientY - r.top) + 'px');
      }, { passive: true });
    });
  }

  /* 2. Header gets a slightly stronger surface once the page is scrolled */
  var ticking = false;
  var bar = doc.querySelector('.read-progress span');
  var article = doc.querySelector('article.page.single');
  function onScroll() {
    ticking = false;
    var y = window.scrollY || root.scrollTop;
    doc.body.classList.toggle('is-scrolled', y > 12);
    if (bar && article) {
      var top = article.offsetTop;
      var total = article.offsetHeight - window.innerHeight * 0.6;
      var p = total > 0 ? Math.min(1, Math.max(0, (y - top) / total)) : 0;
      bar.style.transform = 'scaleX(' + p.toFixed(4) + ')';
    }
  }
  window.addEventListener('scroll', function () {
    if (!ticking) { ticking = true; window.requestAnimationFrame(onScroll); }
  }, { passive: true });
  onScroll();

  /* 3. Lightbox for screenshots inside writeups */
  var box;
  function closeBox() {
    if (!box) return;
    box.classList.remove('open');
    doc.body.classList.remove('lightbox-open');
    var b = box; box = null;
    window.setTimeout(function () { b.remove(); }, 200);
  }
  doc.addEventListener('keydown', function (e) { if (e.key === 'Escape') closeBox(); });
  doc.querySelectorAll('article.page.single .content img').forEach(function (img) {
    if (img.closest('a')) return;
    img.style.cursor = 'zoom-in';
    img.addEventListener('click', function () {
      var src = img.currentSrc || img.getAttribute('data-src') || img.src;
      if (!src || /loading\.min\.svg$/.test(src)) return;
      box = doc.createElement('div');
      box.className = 'lightbox';
      box.setAttribute('role', 'dialog');
      box.setAttribute('aria-label', 'Image preview');
      var big = doc.createElement('img');
      big.src = src;
      big.alt = img.alt || '';
      box.appendChild(big);
      box.addEventListener('click', closeBox);
      doc.body.appendChild(box);
      doc.body.classList.add('lightbox-open');
      window.requestAnimationFrame(function () { box && box.classList.add('open'); });
    });
  });

  /* 4. Spec sheet: the "Challenge / Event / Category / Difficulty" lines at the top of a
        writeup are re-laid out as a compact key/value panel. The text itself is unchanged. */
  (function () {
    var content = doc.querySelector('article.page.single .content');
    if (!content) return;
    var KEY = /^(Challenge|Event|Category|Difficulty):\s*([\s\S]*)$/;
    var rows = [], used = [];
    var kids = Array.prototype.slice.call(content.children);
    for (var i = 0; i < kids.length; i++) {
      var el = kids[i];
      if (el.tagName !== 'P') break;
      var lines = el.innerHTML.split(/<br\s*\/?>|\n/).map(function (l) { return l.trim(); }).filter(Boolean);
      var ok = lines.length > 0 && lines.every(function (l) { return KEY.test(l.replace(/<[^>]+>/g, '')); });
      if (!ok) break;
      lines.forEach(function (l) { var m = l.match(KEY); if (m) rows.push([m[1], m[2]]); });
      used.push(el);
    }
    if (!rows.length) return;
    var sheet = doc.createElement('div');
    sheet.className = 'spec-sheet';
    rows.forEach(function (r) {
      var row = doc.createElement('div'); row.className = 'spec-row';
      var k = doc.createElement('span'); k.className = 'k'; k.textContent = r[0];
      var v = doc.createElement('span'); v.className = 'v';
      if (r[0] === 'Difficulty') {
        var first = r[1].replace(/<[^>]+>|[^A-Za-z ]/g, '').trim().split(/\s+/)[0].toLowerCase();
        var dot = doc.createElement('i'); dot.className = 'dot diff-' + first; v.appendChild(dot);
      }
      v.insertAdjacentHTML('beforeend', r[1]);
      row.appendChild(k); row.appendChild(v); sheet.appendChild(row);
    });
    var hero = doc.querySelector('article.page.single .post-hero');
    if (hero && hero.parentNode) hero.parentNode.insertBefore(sheet, hero.nextSibling);
    else content.insertBefore(sheet, used[0]);
    used.forEach(function (el) { el.remove(); });
  })();

  /* 4b. Severity badges: table cells that are exactly Critical / High / Medium / Low */
  doc.querySelectorAll('article.page.single .content td').forEach(function (td) {
    var t = td.textContent.trim().toLowerCase();
    if (['critical', 'high', 'medium', 'low'].indexOf(t) > -1) {
      td.innerHTML = '<span class="sev sev-' + t + '">' + td.innerHTML + '</span>';
    }
  });

  /* 5. Flag callouts: click to copy the flag text */
  doc.querySelectorAll('article.page.single .content h2[id^="flag"]').forEach(function (h) {
    h.setAttribute('title', 'Click to copy the flag');
    h.addEventListener('click', function (e) {
      if (e.target.closest('a')) return;
      var m = h.textContent.match(/\b\w+\{.*\}/);
      var text = m ? m[0] : '';
      if (!text || !navigator.clipboard) return;
      navigator.clipboard.writeText(text).then(function () {
        h.classList.add('copied');
        window.setTimeout(function () { h.classList.remove('copied'); }, 1400);
      }).catch(function () {});
    });
  });

  /* 4c. Contents list: highlight the section being read (scroll-spy) */
  (function () {
    var toc = doc.getElementById('toc-static');
    var content = doc.getElementById('content');
    if (!toc || !content) return;
    var links = [].slice.call(toc.querySelectorAll('#TableOfContents a[href^="#"]'));
    if (!links.length) return;
    var items = links.map(function (a) {
      var id = decodeURIComponent(a.getAttribute('href').slice(1));
      return { a: a, el: doc.getElementById(id) };
    }).filter(function (x) { return x.el; });
    var current = null;
    function update() {
      var line = 130, active = items[0];
      for (var i = 0; i < items.length; i++) {
        if (items[i].el.getBoundingClientRect().top <= line) active = items[i]; else break;
      }
      if (window.innerHeight + window.scrollY >= doc.body.scrollHeight - 4) active = items[items.length - 1];
      if (active === current) return;
      if (current) current.a.classList.remove('is-active');
      current = active; active.a.classList.add('is-active');
      if (getComputedStyle(toc).position === 'fixed') {
        var t = active.a.offsetTop - toc.clientHeight / 2;
        toc.scrollTo({ top: t, behavior: reduceMotion ? 'auto' : 'smooth' });
      }
    }
    var pending = false;
    window.addEventListener('scroll', function () {
      if (pending) return; pending = true;
      requestAnimationFrame(function () { pending = false; update(); });
    }, { passive: true });
    window.addEventListener('resize', update);
    update();
  })();
})();
