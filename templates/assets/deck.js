/* ==========================================================================
   efestudy — Slide Deck Navigation, Grid Overview & Course Hub Controller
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
        /* Fall back to offline renderer */
      }
    }
    renderOfflineMath(document.body);
  }

  /* --- Image Lightbox (.slide-fig img) --- */

  function initLightbox() {
    var imgs = document.querySelectorAll('.slide-fig img, figure.sci-fig img');
    if (!imgs.length) return null;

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

    function close() {
      box.classList.remove('open');
    }

    function open(src, alt, caption) {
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
          open(
            img.currentSrc || img.src,
            img.alt,
            capEl ? capEl.textContent.trim() : ''
          );
        });
      })(imgs[i]);
    }

    box.addEventListener('click', function (e) {
      if (e.target === box || e.target === closeBtn) close();
    });

    return {
      isOpen: function () {
        return box.classList.contains('open');
      },
      close: close
    };
  }

  /* --- Global Ctrl+K / `/` Search Modal (window.EFESTUDY_INDEX) --- */

  function initSearch() {
    var openBtn = document.getElementById('search-open-btn');
    var modal = document.getElementById('search-modal');

    if (!modal && !openBtn && !window.EFESTUDY_INDEX) return null;

    if (!modal) {
      modal = document.createElement('div');
      modal.id = 'search-modal';
      modal.setAttribute('role', 'dialog');
      modal.setAttribute('aria-modal', 'true');
      modal.setAttribute('aria-label', 'Search course index');
      modal.innerHTML =
        '<div class="search-dialog">' +
        '  <div class="search-header">' +
        '    <input id="search-input" type="search" placeholder="Search lectures, slides, Q&A..." autocomplete="off" />' +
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
    if (!input || !resultsEl) return null;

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

    function open() {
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

    function close() {
      modal.classList.remove('open');
      modal.hidden = true;
      if (openBtn) openBtn.focus();
    }

    if (openBtn) openBtn.addEventListener('click', open);
    var closeBtn = modal.querySelector('#search-close-btn');
    if (closeBtn) closeBtn.addEventListener('click', close);

    modal.addEventListener('click', function (e) {
      if (e.target === modal) close();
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
          var url = currentMatches[activeIndex].url;
          close();
          if (url) window.location.href = url;
        }
      }
    });

    return {
      isOpen: function () {
        return modal.classList.contains('open');
      },
      open: open,
      close: close
    };
  }

  /* --- Slide Deck Controller, TOC Drawer & Grid Overview --- */

  function initPractice(gridBtn) {
    var cards = Array.from(document.querySelectorAll('main.deck .quiz-card'));
    if (!cards.length || !gridBtn || !window.HTMLDialogElement) return;
    var key = 'efestudy-practice-v1:' + location.pathname;
    var saved = storageGetJSON(key, {});
    var day = 86400000;
    var occurrences = new Map();
    var items = cards.map(function (card) {
      var question = card.querySelector('.quiz-q');
      var answer = card.querySelector('.quiz-answer');
      // Keep course text out of storage and preserve ratings when cards move.
      var content = JSON.stringify([question.textContent, answer.textContent]);
      var hash = 0x811c9dc5;
      for (var i = 0; i < content.length; i++) {
        hash = Math.imul(hash ^ content.charCodeAt(i), 0x01000193);
      }
      var count = occurrences.get(hash) || 0;
      occurrences.set(hash, count + 1);
      var id = hash.toString(16) + '-' + count;
      var record = saved && saved[id];
      return { question, answer, id,
        due: Number.isFinite(record?.due) ? record.due : 0,
        missed: record?.missed === true };
    });
    var launch = document.createElement('button');
    launch.type = 'button';
    launch.id = 'practice-btn';
    launch.setAttribute('aria-haspopup', 'dialog');
    gridBtn.before(launch);
    var dialog = document.createElement('dialog');
    dialog.className = 'deck-practice';
    dialog.setAttribute('aria-label', 'Deck practice');
    dialog.innerHTML =
      '<header><strong>Deck practice</strong><button type="button">Close</button></header>' +
      '<div class="practice-body"></div><small role="status"></small>';
    document.body.append(dialog);
    var body = dialog.querySelector('.practice-body');
    dialog.querySelector('button').onclick = function () { dialog.close(); };
    dialog.onkeydown = function (event) { event.stopPropagation(); };
    function due(item) { return item.due <= Date.now(); }
    function missed(item) { return item.missed; }
    function refresh() {
      launch.textContent = 'Practice · ' + items.filter(due).length + ' due';
    }
    function action(label, run) {
      var button = document.createElement('button');
      button.type = 'button';
      button.textContent = label;
      button.onclick = run;
      body.append(button);
      return button;
    }
    function heading(label) {
      var title = document.createElement('h2');
      title.tabIndex = -1;
      title.textContent = label;
      body.replaceChildren(title);
      dialog.scrollTop = 0;
      title.focus();
    }
    function menu() {
      heading('Choose a practice set');
      function option(label, queue) {
        action(label + ' (' + queue.length + ')', function () { start(queue); }).disabled = !queue.length;
      }
      option('Due & new', items.filter(due));
      option('Retry missed', items.filter(missed));
      option('All questions', items);
    }
    function start(queue) {
      var index = 0, recalled = 0;
      function next() {
        if (index === queue.length) {
          heading('Recalled ' + recalled + ' of ' + queue.length);
          var retry = queue.filter(missed);
          if (retry.length) action('Retry missed (' + retry.length + ')', function () { start(retry); });
          action('Choose another set', menu);
          return;
        }
        var item = queue[index];
        heading('Question ' + (index + 1) + ' of ' + queue.length);
        var draft = document.createElement('textarea');
        draft.placeholder = 'Write your reasoning and units (optional)';
        draft.setAttribute('aria-label', 'Your answer, discarded after this question');
        draft.rows = 3;
        body.append(item.question.cloneNode(true), draft);
        var reveal = action('Show model answer', function () {
          reveal.remove();
          draft.readOnly = true;
          var solution = item.answer.cloneNode(true);
          solution.className = 'practice-solution';
          solution.tabIndex = -1;
          body.append(solution);
          solution.focus();
          function rate(label, days) {
            action(label, function () {
              item.missed = days === 0;
              item.due = Date.now() + days * day;
              if (!item.missed) recalled++;
              var progress = {};
              items.forEach(function (entry) {
                if (entry.due) progress[entry.id] = { due: entry.due, missed: entry.missed };
              });
              var value = JSON.stringify(progress);
              storageSet(key, value);
              dialog.querySelector('small').textContent = storageGet(key, null) === value
                ? '' : 'Storage unavailable. Ratings last only while this page stays open.';
              refresh();
              index++;
              next();
            });
          }
          rate('Missed · now', 0);
          rate('Hard · 1 day', 1);
          rate('Good · 3 days', 3);
          rate('Easy · 7 days', 7);
        });
      }
      next();
    }
    launch.onclick = function () { dialog.showModal(); menu(); };
    document.addEventListener('visibilitychange', refresh);
    refresh();
  }

  function initDeck(lightboxApi, searchApi) {
    var slides = Array.prototype.slice.call(
      document.querySelectorAll('main.deck > section.slide')
    );
    if (!slides.length) {
      /* Still bind Ctrl+K / `/` and Escape on Hub pages */
      document.addEventListener('keydown', function (e) {
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
          if (searchApi) {
            e.preventDefault();
            if (searchApi.isOpen()) searchApi.close();
            else searchApi.open();
          }
          return;
        }
        if (
          e.key === '/' &&
          !e.ctrlKey &&
          !e.metaKey &&
          !e.altKey &&
          !isTypingTarget(document.activeElement)
        ) {
          if (searchApi) {
            e.preventDefault();
            searchApi.open();
          }
          return;
        }
        if (e.key === 'Escape') {
          if (lightboxApi && lightboxApi.isOpen()) lightboxApi.close();
          else if (searchApi && searchApi.isOpen()) searchApi.close();
        }
      });
      return;
    }

    var counterEl = document.getElementById('slide-counter');
    var progressFill = document.getElementById('progress-fill');
    var prevBtn = document.getElementById('prev-btn');
    var nextBtn = document.getElementById('next-btn');
    var tocBtn = document.getElementById('toc-btn');
    var tocDrawer = document.getElementById('toc-drawer');
    var gridBtn = document.getElementById('grid-btn');
    initPractice(gridBtn);
    var gridOverlay = document.getElementById('slide-grid-overlay');
    var topbar = document.querySelector('.topbar');
    if (topbar && typeof ResizeObserver === 'function') {
      new ResizeObserver(function () {
        document.documentElement.style.setProperty('--sticky-header-height', topbar.offsetHeight + 'px');
      }).observe(topbar);
    }

    var current = 0;

    function setTocOpen(open) {
      if (!open && tocBtn && tocDrawer.contains(document.activeElement)) tocBtn.focus();
      tocDrawer.classList.toggle('open', open);
      tocDrawer.hidden = !open;
      if (tocBtn) tocBtn.setAttribute('aria-expanded', String(open));
    }

    function setGridOpen(open) {
      if (!open && gridBtn && gridOverlay.contains(document.activeElement)) gridBtn.focus();
      gridOverlay.classList.toggle('open', open);
      gridOverlay.hidden = !open;
      if (gridBtn) gridBtn.setAttribute('aria-expanded', String(open));
    }

    function slideTitle(slide, idx) {
      var h = slide.querySelector('h1, h2, h3');
      if (h && h.textContent.trim()) return h.textContent.trim();
      var attr = slide.getAttribute('data-title');
      return attr || 'Slide ' + (idx + 1);
    }

    function slideExcerpt(slide) {
      var p = slide.querySelector('p, li');
      if (!p) return '';
      var txt = p.textContent.replace(/\s+/g, ' ').trim();
      return txt.length > 110 ? txt.slice(0, 107) + '...' : txt;
    }

    /* Populate TOC drawer if empty, or wire existing links */
    var tocItems = [];
    if (tocDrawer) {
      var existing = tocDrawer.querySelectorAll('[data-slide], a[href^="#slide-"]');
      if (existing.length) {
        tocItems = Array.prototype.slice.call(existing);
        for (var t = 0; t < tocItems.length; t++) {
          (function (item, fallbackIdx) {
            item.addEventListener('click', function (e) {
              e.preventDefault();
              var attr = item.getAttribute('data-slide');
              var targetIdx = fallbackIdx;
              if (attr !== null) {
                targetIdx = parseInt(attr, 10);
              } else {
                var hm = (item.getAttribute('href') || '').match(/#slide-(\d+)/);
                if (hm) targetIdx = parseInt(hm[1], 10) - 1;
              }
              goTo(targetIdx);
              setTocOpen(false);
            });
          })(tocItems[t], t);
        }
      } else {
        tocDrawer.innerHTML = '<div class="toc-drawer-header"><span>Slide contents</span>' +
          '<button type="button" class="toc-close">Close</button></div>';
        tocDrawer.querySelector('.toc-close').addEventListener('click', function () {
          setTocOpen(false);
        });
        var list = document.createElement('ul');
        list.className = 'toc-list';
        for (var i = 0; i < slides.length; i++) {
          (function (idx) {
            var li = document.createElement('li');
            var btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'toc-item';
            btn.innerHTML =
              '<span class="toc-num">' +
              (idx + 1) +
              '</span><span>' +
              escapeHTML(slideTitle(slides[idx], idx)) +
              '</span>';
            btn.addEventListener('click', function () {
              goTo(idx);
              setTocOpen(false);
            });
            li.appendChild(btn);
            list.appendChild(li);
            tocItems.push(btn);
          })(i);
        }
        tocDrawer.appendChild(list);
      }
    }

    /* Create or populate Slide Grid Overview (#slide-grid-overlay) */
    if (!gridOverlay) {
      gridOverlay = document.createElement('div');
      gridOverlay.id = 'slide-grid-overlay';
      gridOverlay.setAttribute('role', 'dialog');
      gridOverlay.setAttribute('aria-modal', 'true');
      gridOverlay.setAttribute('aria-label', 'Slide grid overview');
      gridOverlay.hidden = true;
      document.body.appendChild(gridOverlay);
    }
    if (!gridOverlay.querySelector('.slide-grid-list')) {
      gridOverlay.innerHTML =
        '<div class="grid-header">' +
        '  <h2>Slide Overview</h2>' +
        '  <button type="button" class="grid-close">Close <kbd>Esc</kbd></button>' +
        '</div>' +
        '<div class="slide-grid-list"></div>';
    }

    var gridList = gridOverlay.querySelector('.slide-grid-list');
    var gridClose = gridOverlay.querySelector('.grid-close');
    var gridThumbs = [];

    if (gridList && !gridList.children.length) {
      for (var g = 0; g < slides.length; g++) {
        (function (idx) {
          var card = document.createElement('button');
          card.type = 'button';
          card.className = 'slide-thumb';
          var excerpt = slideExcerpt(slides[idx]);
          card.innerHTML =
            '<span class="slide-thumb-num">Slide ' +
            (idx + 1) +
            ' / ' +
            slides.length +
            '</span>' +
            '<span class="slide-thumb-title">' +
            escapeHTML(slideTitle(slides[idx], idx)) +
            '</span>' +
            (excerpt
              ? '<span class="slide-thumb-excerpt">' +
                escapeHTML(excerpt) +
                '</span>'
              : '');
          card.addEventListener('click', function () {
            goTo(idx);
            setGridOpen(false);
          });
          gridList.appendChild(card);
          gridThumbs.push(card);
        })(g);
      }
    } else if (gridList) {
      gridThumbs = Array.prototype.slice.call(
        gridList.querySelectorAll('.slide-thumb')
      );
    }

    function parseHashSlide() {
      var m = window.location.hash.match(/^#(?:slide-)?(\d+)$/);
      if (!m) return 0;
      var n = parseInt(m[1], 10) - 1;
      if (isNaN(n)) return 0;
      return Math.max(0, Math.min(slides.length - 1, n));
    }

    function goTo(index, skipHash) {
      var previous = current;
      current = Math.max(0, Math.min(slides.length - 1, index));
      var slideChanged = !skipHash && current !== previous;
      if (slideChanged) {
        slides[current].style.setProperty('--slide-offset', current > previous ? '12px' : '-12px');
      }

      for (var i = 0; i < slides.length; i++) {
        slides[i].classList.toggle('active', i === current);
        slides[i].classList.toggle('slide-enter', slideChanged && i === current);
      }
      slides[current].scrollTop = 0;

      if (counterEl) {
        counterEl.textContent = current + 1 + ' / ' + slides.length;
      }

      if (progressFill) {
        var pct =
          slides.length > 1 ? ((current + 1) / slides.length) * 100 : 100;
        progressFill.style.width = pct.toFixed(2) + '%';
      }

      if (prevBtn) prevBtn.disabled = current === 0;
      if (nextBtn) nextBtn.disabled = current === slides.length - 1;

      for (var j = 0; j < tocItems.length; j++) {
        tocItems[j].classList.toggle('active', j === current);
      }

      for (var k = 0; k < gridThumbs.length; k++) {
        gridThumbs[k].classList.toggle('current', k === current);
      }

      if (!skipHash && window.history && window.history.replaceState) {
        try {
          window.history.replaceState(null, '', '#slide-' + (current + 1));
        } catch (_) {
          /* Ignore restricted file:// history errors */
        }
      }
    }

    if (prevBtn) {
      prevBtn.addEventListener('click', function () {
        goTo(current - 1);
      });
    }

    if (nextBtn) {
      nextBtn.addEventListener('click', function () {
        goTo(current + 1);
      });
    }

    if (tocBtn && tocDrawer) {
      tocBtn.addEventListener('click', function () {
        setTocOpen(!tocDrawer.classList.contains('open'));
      });
    }

    if (gridBtn && gridOverlay) {
      gridBtn.addEventListener('click', function () {
        setGridOpen(!gridOverlay.classList.contains('open'));
      });
    }

    if (gridClose) {
      gridClose.addEventListener('click', function () {
        setGridOpen(false);
      });
    }

    window.addEventListener('hashchange', function () {
      goTo(parseHashSlide(), true);
    });

    /* Quiz cards inside slides */
    var quizBtns = document.querySelectorAll('.quiz-card .reveal-btn');
    for (var q = 0; q < quizBtns.length; q++) {
      (function (btn) {
        btn.addEventListener('click', function () {
          var card = btn.closest('.quiz-card');
          var ans = card ? card.querySelector('.quiz-answer') : null;
          if (!ans) return;
          var open = ans.classList.toggle('open');
          btn.setAttribute('aria-expanded', open ? 'true' : 'false');
          btn.textContent = open ? 'Hide Answer' : 'Reveal Answer';
        });
      })(quizBtns[q]);
    }

    /* Keyboard Navigation & Priority Escape Handling */
    document.addEventListener('keydown', function (e) {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        if (searchApi) {
          e.preventDefault();
          if (searchApi.isOpen()) searchApi.close();
          else searchApi.open();
        }
        return;
      }

      var menuDrawer = document.getElementById('main-menu-drawer');
      var menuOpen = Boolean(menuDrawer && !menuDrawer.hidden && menuDrawer.classList.contains('open'));

      if (e.key === 'Escape') {
        if (lightboxApi && lightboxApi.isOpen()) {
          e.preventDefault();
          lightboxApi.close();
        } else if (searchApi && searchApi.isOpen()) {
          e.preventDefault();
          searchApi.close();
        } else if (menuOpen) {
          return;
        } else if (gridOverlay && gridOverlay.classList.contains('open')) {
          e.preventDefault();
          setGridOpen(false);
        } else if (tocDrawer && tocDrawer.classList.contains('open')) {
          e.preventDefault();
          setTocOpen(false);
        }
        return;
      }

      if (isTypingTarget(document.activeElement)) return;
      if (searchApi && searchApi.isOpen()) return;
      if (lightboxApi && lightboxApi.isOpen()) return;
      if (menuOpen) return;

      if (e.key === '/' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        if (searchApi) {
          e.preventDefault();
          searchApi.open();
        }
        return;
      }

      if (e.key === 'g' || e.key === 'G') {
        if (gridOverlay) {
          e.preventDefault();
          setGridOpen(!gridOverlay.classList.contains('open'));
        }
        return;
      }

      if (e.key === 't' || e.key === 'T') {
        if (tocDrawer) {
          e.preventDefault();
          setTocOpen(!tocDrawer.classList.contains('open'));
        }
        return;
      }

      if (gridOverlay && gridOverlay.classList.contains('open')) return;
      if (document.activeElement && document.activeElement.closest('.table-wrap, .katex-display, #toc-drawer')) return;

      if (
        e.key === 'ArrowRight' ||
        e.key === 'PageDown' ||
        (e.key === ' ' &&
          document.activeElement &&
          document.activeElement.tagName !== 'BUTTON' &&
          document.activeElement.tagName !== 'A' &&
          document.activeElement.tagName !== 'SUMMARY')
      ) {
        e.preventDefault();
        goTo(current + 1);
      } else if (e.key === 'ArrowLeft' || e.key === 'PageUp') {
        e.preventDefault();
        goTo(current - 1);
      } else if (e.key === 'Home') {
        e.preventDefault();
        goTo(0);
      } else if (e.key === 'End') {
        e.preventDefault();
        goTo(slides.length - 1);
      }
    });

    goTo(parseHashSlide());
  }

  /* --- Hub Features: Study Checklist, Export/Reset & Live Exam Countdown --- */

  function initHub() {
    /* 1. Persistent Study Checklist ([data-check-id]) */
    var CHECKS_KEY = 'efestudy-checks';
    var checkNodes = Array.prototype.slice.call(
      document.querySelectorAll('[data-check-id]')
    );

    var checksMap = storageGetJSON(CHECKS_KEY, {});
    var progressEl =
      document.getElementById('checklist-progress') ||
      document.querySelector('[data-checklist-progress]') ||
      document.querySelector('.roadmap-progress');

    function resolveCheckbox(node) {
      if (node.tagName === 'INPUT' && node.type === 'checkbox') return node;
      return node.querySelector('input[type="checkbox"]');
    }

    function updateCheckProgress() {
      if (!checkNodes.length) return;
      var done = 0;
      for (var i = 0; i < checkNodes.length; i++) {
        var cb = resolveCheckbox(checkNodes[i]);
        if (cb && cb.checked) done++;
      }
      if (progressEl) {
        var pct = Math.round((done / checkNodes.length) * 100);
        progressEl.textContent =
          done + ' / ' + checkNodes.length + ' completed (' + pct + '%)';
      }
    }

    for (var i = 0; i < checkNodes.length; i++) {
      (function (node) {
        var id = node.getAttribute('data-check-id');
        var cb = resolveCheckbox(node);
        if (!id || !cb) return;
        var wrapper = node.closest('.study-check') || node;
        cb.checked = !!checksMap[id];
        wrapper.classList.toggle('checked', cb.checked);

        cb.addEventListener('change', function () {
          checksMap[id] = cb.checked;
          wrapper.classList.toggle('checked', cb.checked);
          storageSet(CHECKS_KEY, JSON.stringify(checksMap));
          updateCheckProgress();
        });
      })(checkNodes[i]);
    }
    updateCheckProgress();

    /* 2. Export Progress JSON (#export-progress-btn) */
    var exportBtn = document.getElementById('export-progress-btn');
    if (exportBtn) {
      exportBtn.addEventListener('click', function () {
        var data = {};
        try {
          for (var k = 0; k < window.localStorage.length; k++) {
            var key = window.localStorage.key(k);
            if (key && key.indexOf('efestudy-') === 0) {
              var raw = window.localStorage.getItem(key);
              try {
                data[key] = JSON.parse(raw);
              } catch (_) {
                data[key] = raw;
              }
            }
          }
        } catch (_) {
          /* Ignore storage enumeration errors */
        }

        var payload = {
          exportedAt: new Date().toISOString(),
          version: 1,
          data: data
        };
        var blob = new Blob([JSON.stringify(payload, null, 2)], {
          type: 'application/json'
        });
        var url = URL.createObjectURL(blob);
        var a = document.createElement('a');
        var stamp = new Date().toISOString().slice(0, 10);
        a.href = url;
        a.download = 'efestudy-progress-' + stamp + '.json';
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        window.setTimeout(function () {
          URL.revokeObjectURL(url);
        }, 1000);
      });
    }

    /* 3. Reset Progress (#reset-progress-btn) */
    var resetBtn = document.getElementById('reset-progress-btn');
    if (resetBtn) {
      resetBtn.addEventListener('click', function () {
        if (
          !window.confirm(
            'Reset all saved checklist and exam Q&A mastery progress?'
          )
        ) {
          return;
        }
        try {
          var toRemove = [];
          for (var k = 0; k < window.localStorage.length; k++) {
            var key = window.localStorage.key(k);
            if (
              key &&
              key.indexOf('efestudy-') === 0 &&
              key !== 'efestudy-theme' &&
              key !== 'efestudy-focus-timer-v1' &&
              key.indexOf('efestudy-annotations-v1:') !== 0
            ) {
              toRemove.push(key);
            }
          }
          for (var r = 0; r < toRemove.length; r++) {
            window.localStorage.removeItem(toRemove[r]);
          }
        } catch (_) {
          /* Ignore storage errors */
        }

        checksMap = {};
        for (var j = 0; j < checkNodes.length; j++) {
          var cb = resolveCheckbox(checkNodes[j]);
          var wrapper = checkNodes[j].closest('.study-check') || checkNodes[j];
          if (cb) cb.checked = false;
          wrapper.classList.remove('checked');
        }
        updateCheckProgress();
      });
    }

    /* 4. Live Exam Countdown ([data-exam-date]) */
    var countdownHost =
      document.querySelector('[data-exam-date]') ||
      document.getElementById('exam-countdown');
    if (countdownHost) {
      var dateStr = countdownHost.getAttribute('data-exam-date');
      var targetEl = document.getElementById('exam-countdown') || countdownHost;

      if (dateStr) {
        var parsed = new Date(
          dateStr.indexOf('T') === -1 ? dateStr + 'T09:00:00' : dateStr
        );
        if (!isNaN(parsed.getTime())) {
          var renderCountdown = function () {
            var now = new Date();
            var diffMs = parsed.getTime() - now.getTime();
            if (diffMs <= 0) {
              var daysPast = Math.floor(Math.abs(diffMs) / 86400000);
              targetEl.textContent =
                daysPast === 0
                  ? 'Exam day — good luck!'
                  : 'Exam date passed (' + daysPast + 'd ago)';
              return;
            }
            var totalMins = Math.floor(diffMs / 60000);
            var days = Math.floor(totalMins / 1440);
            var hours = Math.floor((totalMins % 1440) / 60);
            var mins = totalMins % 60;
            targetEl.textContent =
              days + 'd ' + hours + 'h ' + mins + 'm until exam';
          };
          renderCountdown();
          window.setInterval(renderCountdown, 60000);
        }
      }
    }
  }

  /* --- Persistent Course Main Menu Drawer (#main-menu-drawer) --- */

  function initMainMenu(lightboxApi, searchApi) {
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
        var tocDrawer = document.getElementById('toc-drawer');
        var tocBtn = document.getElementById('toc-btn');
        if (tocDrawer && tocDrawer.classList.contains('open')) {
          tocDrawer.classList.remove('open');
          tocDrawer.hidden = true;
          if (tocBtn) tocBtn.setAttribute('aria-expanded', 'false');
        }
        var gridOverlay = document.getElementById('slide-grid-overlay');
        var gridBtn = document.getElementById('grid-btn');
        if (gridOverlay && gridOverlay.classList.contains('open')) {
          gridOverlay.classList.remove('open');
          gridOverlay.hidden = true;
          if (gridBtn) gridBtn.setAttribute('aria-expanded', 'false');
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
        if (searchApi) {
          searchApi.open();
        } else {
          var searchOpenBtn = document.getElementById('search-open-btn');
          if (searchOpenBtn) searchOpenBtn.click();
        }
      });
    }

    drawer.addEventListener('click', function (e) {
      var link = e.target && e.target.closest ? e.target.closest('a[href]') : null;
      if (link && (link.getAttribute('href') || '').charAt(0) === '#') {
        setMenuOpen(false, false);
      }
    });

    document.addEventListener('keydown', function (e) {
      var searchOpen = searchApi && searchApi.isOpen();
      var lbOpen = lightboxApi && lightboxApi.isOpen();
      var gridOverlay = document.getElementById('slide-grid-overlay');
      var gridOpen = gridOverlay && gridOverlay.classList.contains('open');

      if (e.key === 'Escape' && isOpen() && !searchOpen && !lbOpen && !gridOpen) {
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
        !lbOpen &&
        !gridOpen
      ) {
        e.preventDefault();
        setMenuOpen(!isOpen());
      }
    });
  }

  /* --- Bootstrap --- */

  function init() {
    initTheme();
    initMath();
    var lightboxApi = initLightbox();
    var searchApi = initSearch();
    initMainMenu(lightboxApi, searchApi);
    initDeck(lightboxApi, searchApi);
    initHub();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
