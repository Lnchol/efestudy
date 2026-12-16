/* ==========================================================================
   efestudy — Report, Exam Q&A Drill & Interactive Physics Widgets
   Zero external dependencies; 100% file:// offline safe.
   ========================================================================== */

(function () {
  'use strict';

  /* --- Safe Storage Helpers (file:// resilient) --- */

  function storageGet(key, fallback) {
    try {
      var val = window.localStorage.getItem(key);
      return val === null ? fallback : val;
    } catch (_) {
      return fallback;
    }
  }

  function storageSet(key, value) {
    try {
      window.localStorage.setItem(key, value);
    } catch (_) {
      /* Ignore quota or restricted file:// storage errors */
    }
  }

  function storageGetJSON(key, fallback) {
    var raw = storageGet(key, null);
    if (!raw) return fallback;
    try {
      return JSON.parse(raw);
    } catch (_) {
      return fallback;
    }
  }

  function escapeHTML(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function isTypingTarget(el) {
    if (!el) return false;
    var tag = el.tagName;
    return (
      tag === 'INPUT' ||
      tag === 'TEXTAREA' ||
      tag === 'SELECT' ||
      el.isContentEditable
    );
  }

  /* --- Theme Toggle (efestudy-theme) --- */

  function initTheme() {
    var saved = storageGet('efestudy-theme', null);
    var prefersDark =
      window.matchMedia &&
      window.matchMedia('(prefers-color-scheme: dark)').matches;
    var current = saved || (prefersDark ? 'dark' : 'light');

    function applyTheme(theme) {
      document.documentElement.setAttribute('data-theme', theme);
      var btn = document.getElementById('theme-toggle');
      if (btn) {
        btn.setAttribute('aria-pressed', theme === 'dark' ? 'true' : 'false');
        btn.textContent = theme === 'dark' ? 'Light' : 'Dark';
        btn.title =
          theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme';
      }
    }

    applyTheme(current);

    var toggleBtn = document.getElementById('theme-toggle');
    if (toggleBtn) {
      toggleBtn.addEventListener('click', function () {
        current =
          document.documentElement.getAttribute('data-theme') === 'dark'
            ? 'light'
            : 'dark';
        storageSet('efestudy-theme', current);
        applyTheme(current);
      });
    }
  }

  /* --- Print Button & Details Auto-Expand for Print --- */

  function initPrint() {
    var printBtn = document.getElementById('print-btn');
    if (printBtn) {
      printBtn.addEventListener('click', function () {
        window.print();
      });
    }

    var reopenedForPrint = [];
    var reopenedQuizAnswers = [];
    window.addEventListener('beforeprint', function () {
      reopenedForPrint = [];
      reopenedQuizAnswers = [];
      var list = document.querySelectorAll('details');
      for (var i = 0; i < list.length; i++) {
        if (!list[i].open) {
          list[i].open = true;
          reopenedForPrint.push(list[i]);
        }
      }
      var quizAnswers = document.querySelectorAll('.report-quiz-answer');
      for (var j = 0; j < quizAnswers.length; j++) {
        if (quizAnswers[j].hidden) {
          quizAnswers[j].hidden = false;
          reopenedQuizAnswers.push(quizAnswers[j]);
        }
      }
    });

    window.addEventListener('afterprint', function () {
      for (var i = 0; i < reopenedForPrint.length; i++) {
        reopenedForPrint[i].open = false;
      }
      for (var j = 0; j < reopenedQuizAnswers.length; j++) {
        reopenedQuizAnswers[j].hidden = true;
      }
      reopenedForPrint = [];
      reopenedQuizAnswers = [];
    });
  }

  /* --- KaTeX Auto-Render + Pure-JS Offline Math Fallback --- */

  var GREEK_AND_SYMBOLS = {
    alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', epsilon: 'ϵ',
    varepsilon: 'ε', zeta: 'ζ', eta: 'η', theta: 'θ', vartheta: 'ϑ',
    iota: 'ι', kappa: 'κ', lambda: 'λ', mu: 'μ', nu: 'ν', xi: 'ξ',
    pi: 'π', varpi: 'ϖ', rho: 'ρ', varrho: 'ϱ', sigma: 'σ', tau: 'τ',
    upsilon: 'υ', phi: 'ϕ', varphi: 'φ', chi: 'χ', psi: 'ψ', omega: 'ω',
    Gamma: 'Γ', Delta: 'Δ', Theta: 'Θ', Lambda: 'Λ', Xi: 'Ξ', Pi: 'Π',
    Sigma: 'Σ', Phi: 'Φ', Psi: 'Ψ', Omega: 'Ω',
    cdot: '·', times: '×', div: '÷', pm: '±', mp: '∓',
    le: '≤', leq: '≤', ge: '≥', geq: '≥', ne: '≠', neq: '≠',
    approx: '≈', equiv: '≡', sim: '∼', simeq: '≃', propto: '∝',
    infty: '∞', partial: '∂', nabla: '∇', int: '∫', iint: '∬',
    oint: '∮', sum: '∑', prod: '∏', to: '→', rightarrow: '→',
    leftarrow: '←', Rightarrow: '⇒', Leftarrow: '⇐', leftrightarrow: '↔',
    Leftrightarrow: '⇔', in: '∈', notin: '∉', subset: '⊂', subseteq: '⊆',
    cup: '∪', cap: '∩', forall: '∀', exists: '∃', circ: '°',
    degree: '°', ldots: '…', cdots: '⋯', perp: '⊥', parallel: '∥',
    angle: '∠', Re: 'Re', Im: 'Im'
  };

  function extractBraceGroup(str, startIdx) {
    if (str[startIdx] !== '{') return null;
    var depth = 0;
    for (var i = startIdx; i < str.length; i++) {
      if (str[i] === '{') depth++;
      else if (str[i] === '}') {
        depth--;
        if (depth === 0) {
          return { content: str.slice(startIdx + 1, i), end: i + 1 };
        }
      }
    }
    return null;
  }

  function texToHTML(tex) {
    var s = String(tex).trim();
    s = s.replace(/\\left\s*/g, '').replace(/\\right\s*/g, '');
    s = s.replace(/\\(?:quad|qquad)/g, '  ').replace(/\\[,;:!]/g, ' ');

    function transform(input) {
      var out = '';
      var i = 0;
      while (i < input.length) {
        var ch = input[i];

        if (ch === '\\') {
          var cmdMatch = input.slice(i + 1).match(/^([a-zA-Z]+|[^a-zA-Z\s])/);
          if (!cmdMatch) {
            i++;
            continue;
          }
          var cmd = cmdMatch[1];
          var nextIdx = i + 1 + cmd.length;
          while (input[nextIdx] === ' ') nextIdx++;

          if (cmd === 'frac' || cmd === 'dfrac' || cmd === 'tfrac') {
            var num = extractBraceGroup(input, nextIdx);
            if (num) {
              var denStart = num.end;
              while (input[denStart] === ' ') denStart++;
              var den = extractBraceGroup(input, denStart);
              if (den) {
                out +=
                  '<span class="om-frac"><span class="om-num">' +
                  transform(num.content) +
                  '</span><span class="om-den">' +
                  transform(den.content) +
                  '</span></span>';
                i = den.end;
                continue;
              }
            }
          } else if (cmd === 'sqrt') {
            if (input[nextIdx] === '[') {
              var closeBr = input.indexOf(']', nextIdx);
              if (closeBr !== -1) nextIdx = closeBr + 1;
            }
            var rad = extractBraceGroup(input, nextIdx);
            if (rad) {
              out +=
                '<span class="om-sqrt"><span class="om-rad-sign">√</span><span class="om-rad">' +
                transform(rad.content) +
                '</span></span>';
              i = rad.end;
              continue;
            }
          } else if (
            cmd === 'text' ||
            cmd === 'mathrm' ||
            cmd === 'operatorname'
          ) {
            var txt = extractBraceGroup(input, nextIdx);
            if (txt) {
              out += '<span>' + escapeHTML(txt.content) + '</span>';
              i = txt.end;
              continue;
            }
          } else if (cmd === 'mathbf' || cmd === 'boldsymbol' || cmd === 'bm') {
            var bf = extractBraceGroup(input, nextIdx);
            if (bf) {
              out += '<strong>' + transform(bf.content) + '</strong>';
              i = bf.end;
              continue;
            }
          } else if (cmd === 'vec' || cmd === 'bar' || cmd === 'overline') {
            var vb = extractBraceGroup(input, nextIdx);
            if (vb) {
              out +=
                '<span class="' +
                (cmd === 'vec' ? 'om-vec' : 'om-bar') +
                '">' +
                transform(vb.content) +
                '</span>';
              i = vb.end;
              continue;
            }
          } else if (cmd === 'hat') {
            var ht = extractBraceGroup(input, nextIdx);
            if (ht) {
              out += transform(ht.content) + '\u0302';
              i = ht.end;
              continue;
            }
          } else if (GREEK_AND_SYMBOLS[cmd]) {
            out += GREEK_AND_SYMBOLS[cmd];
            i = i + 1 + cmd.length;
            continue;
          } else if (cmd === '%' || cmd === '{' || cmd === '}' || cmd === '_') {
            out += escapeHTML(cmd);
            i = i + 1 + cmd.length;
            continue;
          } else {
            out += escapeHTML(cmd);
            i = i + 1 + cmd.length;
            continue;
          }
        }

        if (ch === '^' || ch === '_') {
          var tag = ch === '^' ? 'sup' : 'sub';
          var argStart = i + 1;
          var grp = extractBraceGroup(input, argStart);
          if (grp) {
            out += '<' + tag + '>' + transform(grp.content) + '</' + tag + '>';
            i = grp.end;
            continue;
          }
          if (argStart < input.length) {
            out += '<' + tag + '>' + escapeHTML(input[argStart]) + '</' + tag + '>';
            i = argStart + 1;
            continue;
          }
        }

        if (ch === '{' || ch === '}') {
          i++;
          continue;
        }

        out += escapeHTML(ch);
        i++;
      }
      return out;
    }

    return transform(s);
  }

  function renderOfflineMath(root) {
    if (!root) return;
    var SKIP_TAGS = {
      SCRIPT: true,
      NOSCRIPT: true,
      STYLE: true,
      TEXTAREA: true,
      PRE: true,
      CODE: true,
      SVG: true
    };
    var walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode: function (node) {
        var p = node.parentNode;
        while (p && p !== root) {
          if (SKIP_TAGS[p.nodeName]) return NodeFilter.FILTER_REJECT;
          if (
            p.classList &&
            (p.classList.contains('katex') ||
              p.classList.contains('om-inline') ||
              p.classList.contains('om-display'))
          ) {
            return NodeFilter.FILTER_REJECT;
          }
          p = p.parentNode;
        }
        return /\$|\\\(|\\\[/.test(node.nodeValue)
          ? NodeFilter.FILTER_ACCEPT
          : NodeFilter.FILTER_REJECT;
      }
    });

    var nodes = [];
    var current;
    while ((current = walker.nextNode())) nodes.push(current);

    var MATH_RE =
      /\$\$([\s\S]+?)\$\$|\\\[([\s\S]+?)\\\]|\\\(([\s\S]+?)\\\)|(?<!\\)\$([^\$\n]+?)(?<!\\)\$/g;

    for (var i = 0; i < nodes.length; i++) {
      var textNode = nodes[i];
      var text = textNode.nodeValue;
      MATH_RE.lastIndex = 0;
      if (!MATH_RE.test(text)) continue;

      MATH_RE.lastIndex = 0;
      var frag = document.createDocumentFragment();
      var lastIdx = 0;
      var m;
      while ((m = MATH_RE.exec(text)) !== null) {
        if (m.index > lastIdx) {
          frag.appendChild(
            document.createTextNode(text.slice(lastIdx, m.index))
          );
        }
        var isDisplay = m[1] !== undefined || m[2] !== undefined;
        var expr =
          m[1] !== undefined
            ? m[1]
            : m[2] !== undefined
            ? m[2]
            : m[3] !== undefined
            ? m[3]
            : m[4];
        var span = document.createElement('span');
        span.className = isDisplay ? 'om-display' : 'om-inline';
        span.innerHTML = texToHTML(expr);
        frag.appendChild(span);
        lastIdx = MATH_RE.lastIndex;
      }
      if (lastIdx < text.length) {
        frag.appendChild(document.createTextNode(text.slice(lastIdx)));
      }
      if (textNode.parentNode) {
        textNode.parentNode.replaceChild(frag, textNode);
      }
    }
  }

  function initMath() {
    if (typeof window.renderMathInElement === 'function') {
      try {
        window.renderMathInElement(document.body, {
          delimiters: [
            { left: '$$', right: '$$', display: true },
            { left: '$', right: '$', display: false },
            { left: '\\[', right: '\\]', display: true },
            { left: '\\(', right: '\\)', display: false }
          ],
          ignoredTags: [
            'script',
            'noscript',
            'style',
            'textarea',
            'pre',
            'code'
          ],
          throwOnError: false
        });
        return;
      } catch (_) {
        /* Fall back to offline renderer if KaTeX throws */
      }
    }
    renderOfflineMath(document.body);
  }

  /* --- Mobile TOC Toggle & Scroll-Spy --- */

  function initTOC() {
    var topbar = document.querySelector('.report-topbar');
    if (topbar && typeof ResizeObserver === 'function') {
      new ResizeObserver(function () {
        document.documentElement.style.setProperty('--sticky-header-height', topbar.offsetHeight + 'px');
      }).observe(topbar);
    }

    var toc = document.querySelector('.report-toc');
    var mobileBtn = document.getElementById('toc-mobile-btn');
    function setContentsOpen(open) {
      toc.classList.toggle('open', open);
      if (mobileBtn) mobileBtn.setAttribute('aria-expanded', String(open));
    }

    if (mobileBtn && toc) {
      mobileBtn.addEventListener('click', function () {
        setContentsOpen(!toc.classList.contains('open'));
      });
      document.addEventListener('click', function (e) {
        if (toc.classList.contains('open') && !toc.contains(e.target) && !mobileBtn.contains(e.target)) {
          setContentsOpen(false);
        }
      });
      document.addEventListener('keydown', function (e) {
        if (!e.defaultPrevented && e.key === 'Escape' && toc.classList.contains('open')) {
          mobileBtn.focus();
          setContentsOpen(false);
        }
      });
    }

    if (!toc) return;
    var links = Array.prototype.slice.call(toc.querySelectorAll('a[href^="#"]'));
    if (!links.length) return;

    var linkById = {};
    var targets = [];
    for (var i = 0; i < links.length; i++) {
      var id = decodeURIComponent(links[i].getAttribute('href').slice(1));
      var target = document.getElementById(id);
      if (target) {
        linkById[id] = links[i];
        targets.push(target);
      }
      links[i].addEventListener('click', function () {
        var heading = document.getElementById(decodeURIComponent(this.hash.slice(1)));
        if (heading && heading.closest('.qa-card.hidden-by-filter')) {
          var allTiers = document.querySelector('.tier-btn[data-tier="all"]');
          if (allTiers) allTiers.click();
          var unmastered = document.querySelector('#unmastered-btn[aria-pressed="true"]');
          if (unmastered && heading.closest('.qa-card.hidden-by-filter')) unmastered.click();
        }
        setContentsOpen(false);
      });
    }

    if (!targets.length || typeof window.IntersectionObserver !== 'function') {
      return;
    }

    function setActive(id) {
      for (var j = 0; j < links.length; j++) {
        var active = links[j] === linkById[id];
        links[j].classList.toggle('active', active);
        if (active) links[j].setAttribute('aria-current', 'location');
        else links[j].removeAttribute('aria-current');
      }
    }

    var observer = new IntersectionObserver(
      function (entries) {
        for (var k = 0; k < entries.length; k++) {
          if (entries[k].isIntersecting) {
            setActive(entries[k].target.id);
            break;
          }
        }
      },
      { rootMargin: '-12% 0px -72% 0px', threshold: 0 }
    );

    for (var t = 0; t < targets.length; t++) {
      observer.observe(targets[t]);
    }
  }

  /* --- Image Lightbox (#img-lightbox) --- */

  function initLightbox() {
    var imgs = document.querySelectorAll('figure.sci-fig img');
    if (!imgs.length) return;

    var box = document.getElementById('img-lightbox');
    if (!box) {
      box = document.createElement('div');
      box.id = 'img-lightbox';
      box.setAttribute('role', 'dialog');
      box.setAttribute('aria-modal', 'true');
      box.setAttribute('aria-label', 'Expanded figure');
      box.innerHTML =
        '<button type="button" class="lightbox-close" aria-label="Close figure">&times;</button>' +
        '<img alt="" />' +
        '<div class="lightbox-caption" hidden></div>';
      document.body.appendChild(box);
    }

    var lbImg = box.querySelector('img');
    var lbCap = box.querySelector('.lightbox-caption');
    var closeBtn = box.querySelector('.lightbox-close');

    function closeLightbox() {
      box.classList.remove('open');
    }

    function openLightbox(src, alt, caption) {
      if (lbImg) {
        lbImg.src = src;
        lbImg.alt = alt || '';
      }
      if (lbCap) {
        var text = caption || alt || '';
        lbCap.textContent = text;
        lbCap.hidden = !text;
      }
      box.classList.add('open');
    }

    for (var i = 0; i < imgs.length; i++) {
      (function (img) {
        img.addEventListener('click', function () {
          var fig = img.closest('figure');
          var capEl = fig ? fig.querySelector('figcaption') : null;
          openLightbox(
            img.currentSrc || img.src,
            img.alt,
            capEl ? capEl.textContent.trim() : ''
          );
        });
      })(imgs[i]);
    }

    box.addEventListener('click', function (e) {
      if (e.target === box || e.target === closeBtn) {
        closeLightbox();
      }
    });

    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && box.classList.contains('open')) {
        closeLightbox();
      }
    });
  }

  /* --- Global Ctrl+K / `/` Search Modal (window.EFESTUDY_INDEX) --- */

  function initSearch() {
    var openBtn = document.getElementById('search-open-btn');
    var modal = document.getElementById('search-modal');

    if (!modal && !openBtn && !window.EFESTUDY_INDEX) return;

    if (!modal) {
      modal = document.createElement('div');
      modal.id = 'search-modal';
      modal.setAttribute('role', 'dialog');
      modal.setAttribute('aria-modal', 'true');
      modal.setAttribute('aria-label', 'Search course index');
      modal.innerHTML =
        '<div class="search-dialog">' +
        '  <div class="search-header">' +
        '    <input id="search-input" type="search" placeholder="Search lectures, equations, Q&A..." autocomplete="off" />' +
        '    <button type="button" id="search-close-btn" aria-label="Close search">&times;</button>' +
        '  </div>' +
        '  <ul id="search-results" role="listbox"></ul>' +
        '  <div class="search-footer">' +
        '    <span class="search-hints"><kbd>↑</kbd><kbd>↓</kbd> Navigate <kbd>Enter</kbd> Open</span>' +
        '    <span id="search-count"></span>' +
        '  </div>' +
        '</div>';
      document.body.appendChild(modal);
    }

    var input = modal.querySelector('#search-input');
    var resultsEl = modal.querySelector('#search-results');
    var countEl = modal.querySelector('#search-count');
    if (!input || !resultsEl) return;

    var activeIndex = -1;
    var currentMatches = [];
    var loadingIndex = false;

    function getItems() {
      var idx = window.EFESTUDY_INDEX;
      if (Array.isArray(idx)) return idx;
      if (idx && Array.isArray(idx.items)) return idx.items;
      return [];
    }

    function scoreItem(item, tokens) {
      var title = (item.title || '').toLowerCase();
      var snippet = (item.snippet || item.text || '').toLowerCase();
      var fullText = (item.text || '').toLowerCase();
      var kind = (item.kind || item.type || '').toLowerCase();
      var tags = Array.isArray(item.tags) ? item.tags.join(' ').toLowerCase() : '';
      var haystack = title + ' ' + snippet + ' ' + kind + ' ' + tags + ' ' + fullText;
      var score = 0;
      for (var i = 0; i < tokens.length; i++) {
        var tok = tokens[i];
        if (haystack.indexOf(tok) === -1) return -1;
        if (title.indexOf(tok) !== -1) score += 10;
        if (kind.indexOf(tok) !== -1) score += 5;
        if (tags.indexOf(tok) !== -1) score += 4;
        if (snippet.indexOf(tok) !== -1) score += 2;
      }
      return score;
    }

    function renderResults(query) {
      var items = getItems();
      var q = (query || '').trim().toLowerCase();
      var tokens = q ? q.split(/\s+/).filter(Boolean) : [];

      if (!items.length) {
        currentMatches = [];
        resultsEl.innerHTML =
          '<li class="search-empty">' + (loadingIndex ? 'Loading search…' : 'Search index unavailable.') + '</li>';
        if (countEl) countEl.textContent = '';
        return;
      }

      var scored = [];
      for (var i = 0; i < items.length; i++) {
        if (!tokens.length) {
          scored.push({ item: items[i], score: 1 });
        } else {
          var sc = scoreItem(items[i], tokens);
          if (sc >= 0) scored.push({ item: items[i], score: sc });
        }
      }

      if (tokens.length) {
        scored.sort(function (a, b) {
          return b.score - a.score;
        });
      }

      currentMatches = scored.slice(0, 30).map(function (s) {
        return s.item;
      });
      activeIndex = currentMatches.length ? 0 : -1;

      if (countEl) {
        countEl.textContent =
          scored.length + ' result' + (scored.length === 1 ? '' : 's');
      }

      if (!currentMatches.length) {
        resultsEl.innerHTML =
          '<li class="search-empty">No matching entries for "' +
          escapeHTML(query) +
          '".</li>';
        return;
      }

      var html = '';
      for (var j = 0; j < currentMatches.length; j++) {
        var it = currentMatches[j];
        var kind = (it.kind || it.type || 'note').toLowerCase();
        var href = it.url || '#';
        html +=
          '<li role="option">' +
          '<a class="search-item' +
          (j === activeIndex ? ' active' : '') +
          '" href="' +
          escapeHTML(href) +
          '" data-idx="' +
          j +
          '">' +
          '<span class="search-item-head">' +
          '<span class="search-item-title">' +
          escapeHTML(it.title || 'Untitled') +
          '</span>' +
          '<span class="search-kind" data-kind="' +
          escapeHTML(kind) +
          '">' +
          escapeHTML(kind) +
          '</span>' +
          '</span>' +
          (it.snippet || it.text
            ? '<span class="search-item-snippet">' +
              escapeHTML(it.snippet || it.text) +
              '</span>'
            : '') +
          '</a>' +
          '</li>';
      }
      resultsEl.innerHTML = html;
    }

    function updateHighlight() {
      var links = resultsEl.querySelectorAll('.search-item');
      for (var i = 0; i < links.length; i++) {
        var isAct = i === activeIndex;
        links[i].classList.toggle('active', isAct);
        if (isAct && typeof links[i].scrollIntoView === 'function') {
          links[i].scrollIntoView({ block: 'nearest' });
        }
      }
    }

    function openSearch() {
      modal.hidden = false;
      modal.classList.add('open');
      if (!window.EFESTUDY_INDEX && !loadingIndex) {
        loadingIndex = true;
        var indexScript = document.createElement('script');
        indexScript.src = 'assets/search-index.js';
        indexScript.onload = indexScript.onerror = function () {
          loadingIndex = false;
          indexScript.remove();
          if (!modal.hidden) renderResults(input.value);
        };
        document.head.appendChild(indexScript);
      }
      renderResults(input.value);
      input.focus();
      input.select();
    }

    function closeSearch() {
      modal.classList.remove('open');
      modal.hidden = true;
      if (openBtn) openBtn.focus();
    }

    if (openBtn) {
      openBtn.addEventListener('click', openSearch);
    }
    var closeBtn = modal.querySelector('#search-close-btn');
    if (closeBtn) closeBtn.addEventListener('click', closeSearch);

    modal.addEventListener('click', function (e) {
      if (e.target === modal) closeSearch();
    });

    input.addEventListener('input', function () {
      renderResults(input.value);
    });

    input.addEventListener('keydown', function (e) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        if (currentMatches.length) {
          activeIndex = (activeIndex + 1) % currentMatches.length;
          updateHighlight();
        }
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        if (currentMatches.length) {
          activeIndex =
            (activeIndex - 1 + currentMatches.length) % currentMatches.length;
          updateHighlight();
        }
      } else if (e.key === 'Enter') {
        if (activeIndex >= 0 && currentMatches[activeIndex]) {
          e.preventDefault();
          var targetUrl = currentMatches[activeIndex].url;
          closeSearch();
          if (targetUrl) window.location.href = targetUrl;
        }
      } else if (e.key === 'Escape') {
        e.preventDefault();
        closeSearch();
      }
    });

    document.addEventListener('keydown', function (e) {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        if (modal.classList.contains('open')) closeSearch();
        else openSearch();
        return;
      }
      if (
        e.key === '/' &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey &&
        !isTypingTarget(document.activeElement)
      ) {
        e.preventDefault();
        openSearch();
        return;
      }
      if (e.key === 'Escape' && modal.classList.contains('open')) {
        var lb = document.getElementById('img-lightbox');
        if (!lb || !lb.classList.contains('open')) {
          closeSearch();
        }
      }
    });
  }

  /* --- Upgraded Exam Q&A Controller (.qa-card) --- */

  function initQA() {
    var cards = Array.prototype.slice.call(
      document.querySelectorAll('.qa-card')
    );
    if (!cards.length) return;

    var STORAGE_KEY = 'efestudy-mastery';
    var pagePrefix =
      window.location.pathname.split('/').pop() || 'report';
    var masteryMap = storageGetJSON(STORAGE_KEY, {});

    var tierBtns = Array.prototype.slice.call(
      document.querySelectorAll('.tier-btn')
    );
    var unmasteredBtn = document.getElementById('unmastered-btn');
    var shuffleBtn = document.getElementById('shuffle-btn');
    var revealAllBtn = document.getElementById('reveal-all-btn');
    var counterEl = document.getElementById('mastery-counter');
    var toolbar = document.querySelector('.qa-toolbar');

    var activeTier = 'all';
    var unmasteredOnly = false;
    var allRevealed = false;
    var lastShuffledCard = null;

    var shuffleBanner = document.getElementById('shuffle-banner');
    if (!shuffleBanner && toolbar && toolbar.parentNode) {
      shuffleBanner = document.createElement('div');
      shuffleBanner.id = 'shuffle-banner';
      shuffleBanner.className = 'shuffle-banner';
      shuffleBanner.innerHTML =
        '<span class="shuffle-status">Oral drill active — answer aloud before revealing.</span>' +
        '<span class="shuffle-actions">' +
        '  <button type="button" data-shuffle-next>Next Random Question</button>' +
        '  <button type="button" data-shuffle-exit>Exit Shuffle</button>' +
        '</span>';
      toolbar.parentNode.insertBefore(shuffleBanner, toolbar.nextSibling);
    }

    function cardKey(card, idx) {
      return (
        card.getAttribute('data-qa-id') ||
        card.id ||
        pagePrefix + ':qa-' + idx
      );
    }

    function setCardBodyOpen(card, open) {
      var body = card.querySelector('.qa-body');
      var btn = card.querySelector('.qa-reveal-btn');
      if (body) body.classList.toggle('open', open);
      if (btn) {
        btn.setAttribute('aria-expanded', open ? 'true' : 'false');
        btn.textContent = open ? 'Hide Answer' : 'Reveal Answer';
      }
    }

    function updateCounter() {
      var masteredCount = 0;
      for (var i = 0; i < cards.length; i++) {
        var cb = cards[i].querySelector('.mastery-check input');
        if (cb && cb.checked) masteredCount++;
      }
      if (counterEl) {
        counterEl.textContent =
          masteredCount + ' / ' + cards.length + ' mastered';
      }
    }

    function applyFilters() {
      for (var i = 0; i < cards.length; i++) {
        var card = cards[i];
        var tier = card.getAttribute('data-tier') || '';
        var cb = card.querySelector('.mastery-check input');
        var isMastered = !!(cb && cb.checked);
        var tierMatch = activeTier === 'all' || tier === activeTier;
        var masteryMatch = !unmasteredOnly || !isMastered;
        card.classList.toggle('hidden-by-filter', !(tierMatch && masteryMatch));
      }
    }

    for (var i = 0; i < cards.length; i++) {
      (function (card, idx) {
        var key = cardKey(card, idx);
        var cb = card.querySelector('.mastery-check input');
        if (cb) {
          var checked = !!masteryMap[key];
          cb.checked = checked;
          card.classList.toggle('mastered', checked);
          cb.addEventListener('change', function () {
            masteryMap[key] = cb.checked;
            card.classList.toggle('mastered', cb.checked);
            storageSet(STORAGE_KEY, JSON.stringify(masteryMap));
            updateCounter();
            if (unmasteredOnly) applyFilters();
          });
        }

        var revBtn = card.querySelector('.qa-reveal-btn');
        var body = card.querySelector('.qa-body');
        if (revBtn && body) {
          revBtn.addEventListener('click', function () {
            var open = !body.classList.contains('open');
            setCardBodyOpen(card, open);
          });
        }
      })(cards[i], i);
    }

    for (var t = 0; t < tierBtns.length; t++) {
      (function (btn) {
        btn.addEventListener('click', function () {
          activeTier = btn.getAttribute('data-tier') || 'all';
          for (var k = 0; k < tierBtns.length; k++) {
            var isAct = tierBtns[k] === btn;
            tierBtns[k].classList.toggle('active', isAct);
            tierBtns[k].setAttribute('aria-pressed', isAct ? 'true' : 'false');
          }
          applyFilters();
        });
      })(tierBtns[t]);
    }

    if (unmasteredBtn) {
      unmasteredBtn.addEventListener('click', function () {
        unmasteredOnly = !unmasteredOnly;
        unmasteredBtn.classList.toggle('active', unmasteredOnly);
        unmasteredBtn.setAttribute(
          'aria-pressed',
          unmasteredOnly ? 'true' : 'false'
        );
        applyFilters();
      });
    }

    if (revealAllBtn) {
      revealAllBtn.addEventListener('click', function () {
        allRevealed = !allRevealed;
        for (var j = 0; j < cards.length; j++) {
          if (!cards[j].classList.contains('hidden-by-filter')) {
            setCardBodyOpen(cards[j], allRevealed);
          }
        }
        revealAllBtn.textContent = allRevealed ? 'Hide All' : 'Reveal All';
      });
    }

    function clearShuffleHighlight() {
      for (var j = 0; j < cards.length; j++) {
        cards[j].classList.remove('shuffle-highlight');
      }
      lastShuffledCard = null;
      if (shuffleBanner) shuffleBanner.classList.remove('visible');
      if (shuffleBtn) shuffleBtn.classList.remove('active');
    }

    function pickRandomQuestion() {
      var visible = cards.filter(function (c) {
        return !c.classList.contains('hidden-by-filter');
      });
      var unmasteredVisible = visible.filter(function (c) {
        var cb = c.querySelector('.mastery-check input');
        return !(cb && cb.checked);
      });
      var pool = unmasteredVisible.length ? unmasteredVisible : visible;
      if (!pool.length) return;

      var candidates =
        pool.length > 1 && lastShuffledCard
          ? pool.filter(function (c) {
              return c !== lastShuffledCard;
            })
          : pool;

      var picked = candidates[Math.floor(Math.random() * candidates.length)];
      for (var j = 0; j < cards.length; j++) {
        cards[j].classList.remove('shuffle-highlight');
      }

      setCardBodyOpen(picked, false);
      picked.classList.add('shuffle-highlight');
      lastShuffledCard = picked;

      if (shuffleBtn) shuffleBtn.classList.add('active');
      if (shuffleBanner) {
        shuffleBanner.classList.add('visible');
        var status = shuffleBanner.querySelector('.shuffle-status');
        if (status) {
          status.textContent =
            'Oral drill active (' +
            pool.length +
            ' in pool) — answer aloud, then reveal.';
        }
      }

      if (typeof picked.scrollIntoView === 'function') {
        picked.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    }

    if (shuffleBtn) {
      shuffleBtn.addEventListener('click', pickRandomQuestion);
    }

    if (shuffleBanner) {
      var nextBtn = shuffleBanner.querySelector('[data-shuffle-next]');
      var exitBtn = shuffleBanner.querySelector('[data-shuffle-exit]');
      if (nextBtn) nextBtn.addEventListener('click', pickRandomQuestion);
      if (exitBtn) exitBtn.addEventListener('click', clearShuffleHighlight);
    }

    updateCounter();
    applyFilters();
  }

  /* --- Built-in Generic Interactive Physics Widgets ([data-widget]) --- */

  function mountPressureMachWidget(el) {
    var GAMMA = 1.4;
    var R_AIR = 287.05;

    el.classList.add('sim-panel');
    el.innerHTML =
      '<div class="sim-header">' +
      '  <h3 class="sim-title">Compressible vs. Incompressible Pressure Explorer</h3>' +
      '  <span class="sim-badge" data-pm-badge>Incompressible (Ma &lt; 0.30)</span>' +
      '</div>' +
      '<div class="sim-controls">' +
      '  <div class="sim-control">' +
      '    <div class="sim-control-head"><label for="pm-u">Flow speed u</label><output data-pm-u-out>60 m/s</output></div>' +
      '    <input id="pm-u" type="range" min="0" max="180" step="1" value="60" />' +
      '  </div>' +
      '  <div class="sim-control">' +
      '    <div class="sim-control-head"><label for="pm-p">Ambient pressure p_amb</label><output data-pm-p-out>101.3 kPa</output></div>' +
      '    <input id="pm-p" type="range" min="95" max="105" step="0.1" value="101.3" />' +
      '  </div>' +
      '  <div class="sim-control">' +
      '    <div class="sim-control-head"><label for="pm-t">Temperature T</label><output data-pm-t-out>293 K</output></div>' +
      '    <input id="pm-t" type="range" min="273" max="313" step="1" value="293" />' +
      '  </div>' +
      '</div>' +
      '<div class="sim-metrics">' +
      '  <div class="sim-metric"><span class="sim-metric-label">Speed of Sound a</span><span class="sim-metric-value" data-pm-a>—</span></div>' +
      '  <div class="sim-metric"><span class="sim-metric-label">Mach Number Ma</span><span class="sim-metric-value" data-pm-ma>—</span></div>' +
      '  <div class="sim-metric"><span class="sim-metric-label">Incomp. Dyn. q</span><span class="sim-metric-value" data-pm-q>—</span></div>' +
      '  <div class="sim-metric"><span class="sim-metric-label">Total Pressure p_t</span><span class="sim-metric-value" data-pm-pt>—</span></div>' +
      '  <div class="sim-metric"><span class="sim-metric-label">Density Ratio ρ/ρ_t</span><span class="sim-metric-value" data-pm-rr>—</span></div>' +
      '</div>' +
      '<div class="sim-visual">' +
      '  <svg viewBox="0 0 520 74" role="img" aria-label="Mach number compressibility bar">' +
      '    <rect x="16" y="24" width="488" height="18" rx="3" fill="var(--border)" />' +
      '    <rect data-pm-bar x="16" y="24" width="0" height="18" rx="3" fill="var(--teal)" />' +
      '    <line x1="260" y1="16" x2="260" y2="50" stroke="var(--trap)" stroke-width="2" stroke-dasharray="4 3" />' +
      '    <text x="16" y="64" fill="var(--ink-muted)" font-family="var(--font-mono)" font-size="11">Ma = 0.00</text>' +
      '    <text x="260" y="13" text-anchor="middle" fill="var(--trap)" font-family="var(--font-mono)" font-size="11" font-weight="600">Ma = 0.30 threshold</text>' +
      '    <text x="504" y="64" text-anchor="end" fill="var(--ink-muted)" font-family="var(--font-mono)" font-size="11">Ma = 0.60</text>' +
      '    <text data-pm-svg-val x="260" y="64" text-anchor="middle" fill="var(--ink)" font-family="var(--font-mono)" font-size="11" font-weight="600"></text>' +
      '  </svg>' +
      '</div>';

    var uIn = el.querySelector('#pm-u');
    var pIn = el.querySelector('#pm-p');
    var tIn = el.querySelector('#pm-t');

    function update() {
      var u = parseFloat(uIn.value);
      var pAmb = parseFloat(pIn.value);
      var T = parseFloat(tIn.value);

      var a = Math.sqrt(GAMMA * R_AIR * T);
      var ma = u / a;
      var rho = (pAmb * 1000) / (R_AIR * T);
      var qKPa = (0.5 * rho * u * u) / 1000;
      var factor = 1 + ((GAMMA - 1) / 2) * ma * ma;
      var ptKPa = pAmb * Math.pow(factor, GAMMA / (GAMMA - 1));
      var rhoRatio = Math.pow(factor, -1 / (GAMMA - 1));
      var isComp = ma >= 0.3;

      el.querySelector('[data-pm-u-out]').textContent = u.toFixed(0) + ' m/s';
      el.querySelector('[data-pm-p-out]').textContent = pAmb.toFixed(1) + ' kPa';
      el.querySelector('[data-pm-t-out]').textContent = T.toFixed(0) + ' K';

      el.querySelector('[data-pm-a]').textContent = a.toFixed(1) + ' m/s';
      el.querySelector('[data-pm-ma]').textContent = ma.toFixed(3);
      el.querySelector('[data-pm-q]').textContent = qKPa.toFixed(2) + ' kPa';
      el.querySelector('[data-pm-pt]').textContent = ptKPa.toFixed(2) + ' kPa';
      el.querySelector('[data-pm-rr]').textContent = rhoRatio.toFixed(4);

      var badge = el.querySelector('[data-pm-badge]');
      badge.classList.toggle('warn', isComp);
      badge.textContent = isComp
        ? 'Compressible (Ma >= 0.30)'
        : 'Incompressible (Ma < 0.30)';

      var frac = Math.min(ma / 0.6, 1);
      var bar = el.querySelector('[data-pm-bar]');
      bar.setAttribute('width', (488 * frac).toFixed(1));
      bar.setAttribute('fill', isComp ? 'var(--trap)' : 'var(--teal)');

      var compErr =
        qKPa > 0.0001 ? (((ptKPa - pAmb - qKPa) / qKPa) * 100).toFixed(1) : '0.0';
      el.querySelector('[data-pm-svg-val]').textContent =
        'Ma = ' + ma.toFixed(3) + ' | (p_t - p_amb) vs q: +' + compErr + '%';
    }

    uIn.addEventListener('input', update);
    pIn.addEventListener('input', update);
    tIn.addEventListener('input', update);
    update();
  }

  function mountKarmanSheddingWidget(el) {
    var NU_AIR = 1.516e-5;
    var RE_CRIT = 3e5;

    el.classList.add('sim-panel');
    el.innerHTML =
      '<div class="sim-header">' +
      '  <h3 class="sim-title">Kármán Vortex Shedding &amp; Nyquist Sampling Calculator</h3>' +
      '  <span class="sim-badge" data-ks-badge>Subcritical Regime</span>' +
      '</div>' +
      '<div class="sim-controls">' +
      '  <div class="sim-control">' +
      '    <div class="sim-control-head"><label for="ks-u">Freestream U</label><output data-ks-u-out>35 m/s</output></div>' +
      '    <input id="ks-u" type="range" min="10" max="120" step="1" value="35" />' +
      '  </div>' +
      '  <div class="sim-control">' +
      '    <div class="sim-control-head"><label for="ks-d">Cylinder diameter D</label><output data-ks-d-out>20 mm</output></div>' +
      '    <input id="ks-d" type="range" min="10" max="50" step="1" value="20" />' +
      '  </div>' +
      '  <div class="sim-control">' +
      '    <div class="sim-control-head"><label for="ks-st">Strouhal number St</label><output data-ks-st-out>0.200</output></div>' +
      '    <input id="ks-st" type="range" min="0.18" max="0.22" step="0.005" value="0.20" />' +
      '  </div>' +
      '</div>' +
      '<div class="sim-metrics">' +
      '  <div class="sim-metric"><span class="sim-metric-label">Reynolds Re_D</span><span class="sim-metric-value" data-ks-re>—</span></div>' +
      '  <div class="sim-metric"><span class="sim-metric-label">Shedding f</span><span class="sim-metric-value" data-ks-f>—</span></div>' +
      '  <div class="sim-metric"><span class="sim-metric-label">Nyquist Min f_s</span><span class="sim-metric-value" data-ks-nyq>—</span></div>' +
      '  <div class="sim-metric"><span class="sim-metric-label">Period T = 1/f</span><span class="sim-metric-value" data-ks-per>—</span></div>' +
      '</div>' +
      '<div class="sim-visual">' +
      '  <svg viewBox="0 0 520 76" role="img" aria-label="Reynolds regime gauge">' +
      '    <rect x="16" y="26" width="488" height="16" rx="3" fill="var(--border)" />' +
      '    <rect x="16" y="26" width="360" height="16" rx="3" fill="var(--teal-soft)" />' +
      '    <rect x="376" y="26" width="128" height="16" rx="3" fill="var(--trap-soft)" />' +
      '    <line x1="376" y1="16" x2="376" y2="50" stroke="var(--trap)" stroke-width="2" stroke-dasharray="4 3" />' +
      '    <circle data-ks-pin cx="100" cy="34" r="7" fill="var(--accent)" stroke="var(--surface)" stroke-width="2" />' +
      '    <text x="16" y="64" fill="var(--ink-muted)" font-family="var(--font-mono)" font-size="11">10⁴</text>' +
      '    <text x="260" y="64" text-anchor="middle" fill="var(--ink-muted)" font-family="var(--font-mono)" font-size="11">10⁵</text>' +
      '    <text x="376" y="13" text-anchor="middle" fill="var(--trap)" font-family="var(--font-mono)" font-size="11" font-weight="600">Re_crit = 3×10⁵</text>' +
      '    <text x="504" y="64" text-anchor="end" fill="var(--ink-muted)" font-family="var(--font-mono)" font-size="11">10⁶</text>' +
      '  </svg>' +
      '</div>';

    var uIn = el.querySelector('#ks-u');
    var dIn = el.querySelector('#ks-d');
    var stIn = el.querySelector('#ks-st');

    function update() {
      var U = parseFloat(uIn.value);
      var Dmm = parseFloat(dIn.value);
      var St = parseFloat(stIn.value);
      var Dm = Dmm / 1000;

      var re = (U * Dm) / NU_AIR;
      var f = (St * U) / Dm;
      var nyq = 2 * f;
      var periodMs = 1000 / f;
      var isSuper = re > RE_CRIT;

      el.querySelector('[data-ks-u-out]').textContent = U.toFixed(0) + ' m/s';
      el.querySelector('[data-ks-d-out]').textContent = Dmm.toFixed(0) + ' mm';
      el.querySelector('[data-ks-st-out]').textContent = St.toFixed(3);

      el.querySelector('[data-ks-re]').textContent = re.toExponential(2);
      el.querySelector('[data-ks-f]').textContent = f.toFixed(1) + ' Hz';
      el.querySelector('[data-ks-nyq]').textContent = nyq.toFixed(1) + ' Hz';
      el.querySelector('[data-ks-per]').textContent = periodMs.toFixed(2) + ' ms';

      var badge = el.querySelector('[data-ks-badge]');
      badge.classList.toggle('warn', isSuper);
      badge.textContent = isSuper
        ? 'Supercritical (Re > 3×10⁵)'
        : 'Subcritical (Re ≤ 3×10⁵)';

      /* Log10 scale from 10^4 (4) to 10^6 (6) */
      var logRe = Math.log10(Math.max(re, 1e4));
      var norm = Math.max(0, Math.min(1, (logRe - 4) / 2));
      var pin = el.querySelector('[data-ks-pin]');
      pin.setAttribute('cx', (16 + norm * 488).toFixed(1));
      pin.setAttribute('fill', isSuper ? 'var(--trap)' : 'var(--accent)');
    }

    uIn.addEventListener('input', update);
    dIn.addEventListener('input', update);
    stIn.addEventListener('input', update);
    update();
  }

  function initWidgets() {
    var widgets = document.querySelectorAll('[data-widget]');
    for (var i = 0; i < widgets.length; i++) {
      var kind = widgets[i].getAttribute('data-widget');
      if (kind === 'pressure-mach') {
        mountPressureMachWidget(widgets[i]);
      } else if (kind === 'karman-shedding') {
        mountKarmanSheddingWidget(widgets[i]);
      }
    }
  }

  /* --- Inline Report Revealable Exam Checks (.report-quiz) --- */

  function initReportQuiz() {
    var quizzes = document.querySelectorAll('.report-quiz');
    for (var i = 0; i < quizzes.length; i++) {
      (function (card) {
        var btn = card.querySelector('.report-quiz-btn');
        var answer = card.querySelector('.report-quiz-answer');
        if (!btn || !answer) return;
        btn.addEventListener('click', function () {
          var willOpen = answer.hidden;
          answer.hidden = !willOpen;
          card.classList.toggle('is-revealed', willOpen);
          btn.setAttribute('aria-expanded', willOpen ? 'true' : 'false');
          btn.textContent = willOpen ? 'Hide model answer' : 'Show model answer';
        });
      })(quizzes[i]);
    }
  }

  /* --- Persistent Course Main Menu Drawer (#main-menu-drawer) --- */

  function initMainMenu() {
    var toggleBtn = document.getElementById('main-menu-btn');
    var drawer = document.getElementById('main-menu-drawer');
    var backdrop = document.getElementById('main-menu-backdrop');
    var closeBtn = document.getElementById('main-menu-close-btn');
    var searchTrigger = document.getElementById('main-menu-search-btn');
    if (!toggleBtn || !drawer) return;

    function isOpen() {
      return !drawer.hidden && drawer.classList.contains('open');
    }

    function setMenuOpen(open, restoreFocus) {
      if (open) {
        var toc = document.querySelector('.report-toc');
        var mobileBtn = document.getElementById('toc-mobile-btn');
        if (toc && toc.classList.contains('open')) {
          toc.classList.remove('open');
          if (mobileBtn) mobileBtn.setAttribute('aria-expanded', 'false');
        }
      }
      drawer.hidden = !open;
      drawer.classList.toggle('open', open);
      if (backdrop) {
        backdrop.hidden = !open;
        backdrop.classList.toggle('open', open);
      }
      toggleBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
      if (open) {
        if (closeBtn) closeBtn.focus();
      } else if (restoreFocus !== false) {
        toggleBtn.focus();
      }
    }

    toggleBtn.addEventListener('click', function () {
      setMenuOpen(!isOpen());
    });

    if (closeBtn) {
      closeBtn.addEventListener('click', function () {
        setMenuOpen(false);
      });
    }

    if (backdrop) {
      backdrop.addEventListener('click', function () {
        setMenuOpen(false);
      });
    }

    if (searchTrigger) {
      searchTrigger.addEventListener('click', function () {
        setMenuOpen(false, false);
        var searchOpenBtn = document.getElementById('search-open-btn');
        if (searchOpenBtn) searchOpenBtn.click();
      });
    }

    drawer.addEventListener('click', function (e) {
      var link = e.target && e.target.closest ? e.target.closest('a[href]') : null;
      if (link && (link.getAttribute('href') || '').charAt(0) === '#') {
        setMenuOpen(false, false);
      }
    });

    document.addEventListener('keydown', function (e) {
      var searchModal = document.getElementById('search-modal');
      var lightbox = document.getElementById('img-lightbox');
      var searchOpen = searchModal && searchModal.classList.contains('open');
      var lbOpen = lightbox && lightbox.classList.contains('open');

      if (e.key === 'Escape' && isOpen() && !searchOpen && !lbOpen) {
        e.preventDefault();
        if (typeof e.stopImmediatePropagation === 'function') e.stopImmediatePropagation();
        setMenuOpen(false);
        return;
      }

      if (
        (e.key === 'm' || e.key === 'M') &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey &&
        !isTypingTarget(document.activeElement) &&
        !searchOpen &&
        !lbOpen
      ) {
        e.preventDefault();
        setMenuOpen(!isOpen());
      }
    });
  }

  /* --- Bootstrap --- */

  function init() {
    initTheme();
    initPrint();
    initMath();
    initMainMenu();
    initTOC();
    initLightbox();
    initSearch();
    initReportQuiz();
    initQA();
    initWidgets();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
