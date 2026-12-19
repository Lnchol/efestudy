'use strict';

// Shared by course hubs, lessons, exam questions and slide decks.
window.initCourseSearch = function (escapeHTML) {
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

  let footer = modal.querySelector('.search-footer');
  if (!footer) {
    footer = document.createElement('div');
    footer.className = 'search-footer';
    resultsEl.after(footer);
  }
  if (!countEl) {
    countEl = document.createElement('span');
    countEl.id = 'search-count';
    footer.appendChild(countEl);
  }
  countEl.setAttribute('role', 'status');
  const more = document.createElement('button');
  more.type = 'button';
  more.textContent = 'Show more';
  footer.appendChild(more);
  const pageSize = 30;
  let matches = [];
  const fields = new WeakMap();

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
    let row = fields.get(item);
    if (!row) {
      const title = (item.title || '').toLowerCase();
      const text = (item.text || '').toLowerCase();
      const snippet = item.snippet ? item.snippet.toLowerCase() : text;
      const kind = (item.kind || item.type || '').toLowerCase();
      const tags = Array.isArray(item.tags) ? item.tags.join(' ').toLowerCase() : '';
      row = { title, snippet, kind, tags, text };
      fields.set(item, row);
    }
    const { title, snippet, kind, tags, text } = row;
    var score = 0;
    for (var i = 0; i < tokens.length; i++) {
      var tok = tokens[i];
      let points = 0;
      if (title.includes(tok)) points += 10;
      if (kind.includes(tok)) points += 5;
      if (tags.includes(tok)) points += 4;
      if (snippet.includes(tok)) points += 2;
      if (!points && !text.includes(tok)) return -1;
      score += points;
    }
    return score;
  }

  function renderResults(query) {
    var items = getItems();
    var q = (query || '').trim().toLowerCase();
    var tokens = q ? q.split(/\s+/).filter(Boolean) : [];

    resultsEl.scrollTop = 0;
    more.hidden = true;
    if (!items.length) {
      currentMatches = [];
      resultsEl.innerHTML =
        '<li class="search-empty">' + (loadingIndex ? 'Loading search…' : 'Search index unavailable.') + '</li>';
      if (countEl) countEl.textContent = '';
      return;
    }

    matches = items;
    if (tokens.length) {
      const scored = [];
      for (const item of items) {
        const score = scoreItem(item, tokens);
        if (score >= 0) scored.push({ item, score });
      }
      scored.sort((a, b) => b.score - a.score);
      matches = scored.map(entry => entry.item);
    }
    activeIndex = matches.length ? 0 : -1;
    currentMatches = [];
    resultsEl.replaceChildren();
    appendPage();
    if (!currentMatches.length) {
      resultsEl.innerHTML =
        '<li class="search-empty">No matching entries for "' +
        escapeHTML(query) +
        '".</li>';
    }
  }

  function appendPage() {
    const start = currentMatches.length;
    currentMatches = matches.slice(0, start + pageSize);
    more.hidden = currentMatches.length === matches.length;
    countEl.textContent = (more.hidden ? '' : currentMatches.length + ' of ') +
      matches.length + (matches.length === 1 ? ' result' : ' results');
    var html = '';
    for (var j = start; j < currentMatches.length; j++) {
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
    resultsEl.insertAdjacentHTML('beforeend', html);
  }

  more.addEventListener('click', function () {
    const firstNew = currentMatches.length;
    appendPage();
    activeIndex = firstNew;
    updateHighlight();
    resultsEl.querySelectorAll('.search-item')[firstNew]?.focus({ preventScroll: true });
  });

  resultsEl.addEventListener('click', function (event) {
    const link = event.target.closest('a');
    if (!link || event.ctrlKey || event.metaKey || event.shiftKey) return;
    close();
  });

  function updateHighlight() {
    resultsEl.querySelector('.active')?.classList.remove('active');
    const link = resultsEl.children[activeIndex]?.querySelector('.search-item');
    link?.classList.add('active');
    link?.scrollIntoView({ block: 'nearest' });
  }

  function fitKeyboard() {
    const viewport = window.visualViewport;
    if (!viewport || viewport.scale !== 1) return;
    modal.style.setProperty('--search-height', viewport.height + 'px');
    modal.style.setProperty('--search-top', viewport.offsetTop + 'px');
  }

  function open() {
    modal.hidden = false;
    modal.classList.add('open');
    fitKeyboard();
    window.visualViewport?.addEventListener('resize', fitKeyboard);
    window.visualViewport?.addEventListener('scroll', fitKeyboard);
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
    window.visualViewport?.removeEventListener('resize', fitKeyboard);
    window.visualViewport?.removeEventListener('scroll', fitKeyboard);
    modal.classList.remove('open');
    modal.hidden = true;
    if (openBtn) openBtn.focus({ preventScroll: true });
  }

  if (openBtn) openBtn.addEventListener('click', open);
  var closeBtn = modal.querySelector('#search-close-btn');
  if (closeBtn) closeBtn.addEventListener('click', close);

  modal.addEventListener('click', function (e) {
    if (e.target === modal) close();
  });

  modal.addEventListener('keydown', function (event) {
    if (event.key !== 'Tab') return;
    const last = more.hidden ? resultsEl.querySelector('li:last-child a') || closeBtn : more;
    if (event.shiftKey && event.target === input) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && event.target === last) {
      event.preventDefault();
      input.focus();
    }
  });

  input.addEventListener('input', function () {
    renderResults(input.value);
  });

  input.addEventListener('keydown', function (e) {
    if (e.isComposing) return;
    if (e.key === 'ArrowDown') {
      if (activeIndex === currentMatches.length - 1 && !more.hidden) appendPage();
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
        resultsEl.children[activeIndex].querySelector('a').click();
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
};
