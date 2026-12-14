/* ==========================================================================
   efestudy — Optional Lesson Annotation Toolbar & Bounded Pencil Ink Layer
   CSP-safe, offline-first, file:// safe, zero external dependencies.
   Activates ONLY on <main class="report-main" data-page-kind="report">.
   ========================================================================== */
(function (root) {
  'use strict';

  const SCHEMA_VERSION = 1;
  const STORAGE_PREFIX = 'efestudy-annotations-v1:';
  const VALID_MARK_KINDS = new Set(['highlight', 'underline']);
  const VALID_TARGET_KINDS = new Set(['paragraph', 'equation', 'figure']);
  const VALID_INK_COLORS = new Set(['ink', 'accent', 'trap']);
  const EXCLUDED_ANCESTOR_SELECTOR = [
    '.recall-entry',
    '.recall-return',
    '.study-grade',
    '.source-provenance',
    '.annot-root',
    'header.report-header',
    '.related-nav'
  ].join(', ');

  /* --- Pure Helpers --- */

  function normalizeText(str) {
    if (typeof str !== 'string') return '';
    return str.replace(/\s+/g, ' ').trim();
  }

  function fnv1aHex(str) {
    const input = typeof str === 'string' ? str : String(str || '');
    let hash = 0x811c9dc5;
    for (let i = 0; i < input.length; i += 1) {
      hash ^= input.charCodeAt(i);
      hash = Math.imul(hash, 0x01000193);
    }
    return (hash >>> 0).toString(16).padStart(8, '0');
  }

  function slugify(str) {
    const cleaned = normalizeText(str)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '');
    return cleaned || 'section';
  }

  function fallbackLessonId(pathname) {
    const raw = typeof pathname === 'string' ? pathname : '';
    const stripped = raw.split(/[?#]/)[0].replace(/\.html?$/i, '');
    const parts = stripped.split('/').filter(Boolean);
    const tail = parts.slice(-2).join('-');
    return slugify(tail || 'lesson');
  }

  function storageKeyForLesson(lessonId) {
    return STORAGE_PREFIX + String(lessonId || 'lesson');
  }

  function round4(n) {
    const num = Number(n);
    if (!Number.isFinite(num)) return 0;
    return Math.round(num * 10000) / 10000;
  }

  function clamp01(n) {
    const num = Number(n);
    if (!Number.isFinite(num)) return 0;
    if (num < 0) return 0;
    if (num > 1) return 1;
    return round4(num);
  }

  function makeId(prefix) {
    const rand = Math.random().toString(36).slice(2, 8);
    return prefix + '-' + Date.now().toString(36) + '-' + rand;
  }

  function createEmptyRecord(lessonId, contentHash) {
    const lid = String(lessonId || 'lesson');
    const hash = String(contentHash || '');
    return {
      schemaVersion: SCHEMA_VERSION,
      lessonId: lid,
      contentHash: hash,
      updatedAt: new Date().toISOString(),
      hidden: false,
      marks: [],
      stars: [],
      ink: {
        contentHash: hash,
        aspectRatio: 1.6,
        strokes: []
      }
    };
  }

  function sanitizeMark(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const kind = VALID_MARK_KINDS.has(raw.kind) ? raw.kind : null;
    const quote = typeof raw.quote === 'string' ? raw.quote : '';
    const blockId = typeof raw.blockId === 'string' ? raw.blockId : '';
    const blockHash = typeof raw.blockHash === 'string' ? raw.blockHash : '';
    if (!kind || !quote || !blockId || !blockHash) return null;
    return {
      id: typeof raw.id === 'string' && raw.id ? raw.id : makeId('m'),
      kind: kind,
      blockId: blockId,
      blockHash: blockHash,
      quote: quote,
      prefix: typeof raw.prefix === 'string' ? raw.prefix.slice(-64) : '',
      suffix: typeof raw.suffix === 'string' ? raw.suffix.slice(0, 64) : '',
      note: typeof raw.note === 'string' ? raw.note : '',
      createdAt: typeof raw.createdAt === 'string' && raw.createdAt
        ? raw.createdAt
        : new Date().toISOString()
    };
  }

  function sanitizeStar(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const blockId = typeof raw.blockId === 'string' ? raw.blockId : '';
    const blockHash = typeof raw.blockHash === 'string' ? raw.blockHash : '';
    if (!blockId || !blockHash) return null;
    const targetKind = VALID_TARGET_KINDS.has(raw.targetKind) ? raw.targetKind : 'paragraph';
    return {
      id: typeof raw.id === 'string' && raw.id ? raw.id : makeId('s'),
      blockId: blockId,
      blockHash: blockHash,
      targetKind: targetKind,
      excerpt: typeof raw.excerpt === 'string' ? raw.excerpt.slice(0, 160) : '',
      createdAt: typeof raw.createdAt === 'string' && raw.createdAt
        ? raw.createdAt
        : new Date().toISOString()
    };
  }

  function sanitizeStroke(raw) {
    if (!raw || typeof raw !== 'object' || !Array.isArray(raw.points)) return null;
    const points = [];
    for (let i = 0; i < raw.points.length; i += 1) {
      const pt = raw.points[i];
      if (!Array.isArray(pt) || pt.length < 2) continue;
      const x = Number(pt[0]);
      const y = Number(pt[1]);
      if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
      const p = pt.length >= 3 && Number.isFinite(Number(pt[2])) ? clamp01(pt[2]) : 0.5;
      points.push([clamp01(x), clamp01(y), p]);
    }
    if (points.length === 0) return null;
    const widthNum = Number(raw.width);
    return {
      id: typeof raw.id === 'string' && raw.id ? raw.id : makeId('k'),
      color: VALID_INK_COLORS.has(raw.color) ? raw.color : 'ink',
      width: Number.isFinite(widthNum) && widthNum > 0 && widthNum <= 20 ? round4(widthNum) : 2.5,
      points: points
    };
  }

  function sanitizeRecord(raw, lessonId, contentHash) {
    const empty = createEmptyRecord(lessonId, contentHash);
    if (!raw || typeof raw !== 'object') return empty;
    if (raw.schemaVersion !== SCHEMA_VERSION) return empty;

    const marks = Array.isArray(raw.marks)
      ? raw.marks.map(sanitizeMark).filter(Boolean)
      : [];
    const stars = Array.isArray(raw.stars)
      ? raw.stars.map(sanitizeStar).filter(Boolean)
      : [];

    const rawInk = raw.ink && typeof raw.ink === 'object' ? raw.ink : {};
    const strokes = Array.isArray(rawInk.strokes)
      ? rawInk.strokes.map(sanitizeStroke).filter(Boolean)
      : [];
    const ratioNum = Number(rawInk.aspectRatio);
    const aspectRatio = Number.isFinite(ratioNum) && ratioNum > 0.2 && ratioNum < 10
      ? round4(ratioNum)
      : 1.6;
    const inkHash = typeof rawInk.contentHash === 'string'
      ? rawInk.contentHash
      : (typeof raw.contentHash === 'string' ? raw.contentHash : empty.contentHash);

    return {
      schemaVersion: SCHEMA_VERSION,
      lessonId: typeof raw.lessonId === 'string' && raw.lessonId ? raw.lessonId : empty.lessonId,
      contentHash: typeof raw.contentHash === 'string' ? raw.contentHash : empty.contentHash,
      updatedAt: typeof raw.updatedAt === 'string' && raw.updatedAt ? raw.updatedAt : empty.updatedAt,
      hidden: Boolean(raw.hidden),
      marks: marks,
      stars: stars,
      ink: {
        contentHash: inkHash,
        aspectRatio: aspectRatio,
        strokes: strokes
      }
    };
  }

  function findQuoteRange(text, quote, prefix, suffix) {
    if (typeof text !== 'string' || typeof quote !== 'string' || !text || !quote) {
      return null;
    }
    const pre = typeof prefix === 'string' ? prefix : '';
    const suf = typeof suffix === 'string' ? suffix : '';

    const matches = [];
    let pos = text.indexOf(quote);
    while (pos !== -1) {
      matches.push(pos);
      pos = text.indexOf(quote, pos + 1);
    }
    if (matches.length === 0) return null;
    if (matches.length === 1) {
      return { start: matches[0], end: matches[0] + quote.length };
    }

    let bestIndex = matches[0];
    let bestScore = -1;

    for (let i = 0; i < matches.length; i += 1) {
      const idx = matches[i];
      let score = 0;

      if (pre) {
        const before = text.slice(Math.max(0, idx - pre.length), idx);
        let preMatch = 0;
        for (let k = 1; k <= Math.min(before.length, pre.length); k += 1) {
          if (before[before.length - k] === pre[pre.length - k]) {
            preMatch += 1;
          } else {
            break;
          }
        }
        score += preMatch;
        if (before === pre) score += pre.length + 10;
      }

      if (suf) {
        const afterStart = idx + quote.length;
        const after = text.slice(afterStart, afterStart + suf.length);
        let sufMatch = 0;
        for (let k = 0; k < Math.min(after.length, suf.length); k += 1) {
          if (after[k] === suf[k]) {
            sufMatch += 1;
          } else {
            break;
          }
        }
        score += sufMatch;
        if (after === suf) score += suf.length + 10;
      }

      if (score > bestScore) {
        bestScore = score;
        bestIndex = idx;
      }
    }

    return { start: bestIndex, end: bestIndex + quote.length };
  }

  function reconcileAnnotations(record, blocks, currentContentHash) {
    const safeBlocks = Array.isArray(blocks) ? blocks : [];
    const byId = new Map();
    const byHash = new Map();

    for (let i = 0; i < safeBlocks.length; i += 1) {
      const blk = safeBlocks[i];
      if (!blk || !blk.id || !blk.hash) continue;
      byId.set(blk.id, blk);
      if (!byHash.has(blk.hash)) byHash.set(blk.hash, []);
      byHash.get(blk.hash).push(blk);
    }

    function matchBlock(blockId, blockHash) {
      if (!blockHash) return null;
      const direct = byId.get(blockId);
      if (direct && direct.hash === blockHash) return direct;
      const fallback = byHash.get(blockHash);
      if (fallback && fallback.length === 1) return fallback[0];
      return null;
    }

    const anchoredMarks = [];
    const detachedMarks = [];
    const marks = record && Array.isArray(record.marks) ? record.marks : [];

    for (let i = 0; i < marks.length; i += 1) {
      const mark = marks[i];
      const block = matchBlock(mark.blockId, mark.blockHash);
      if (!block) {
        detachedMarks.push({ mark: mark, reason: 'block-changed' });
        continue;
      }
      const range = findQuoteRange(block.text || '', mark.quote, mark.prefix, mark.suffix);
      if (!range) {
        detachedMarks.push({ mark: mark, reason: 'quote-not-found' });
        continue;
      }
      anchoredMarks.push({
        mark: mark,
        blockId: block.id,
        start: range.start,
        end: range.end
      });
    }

    const anchoredStars = [];
    const detachedStars = [];
    const stars = record && Array.isArray(record.stars) ? record.stars : [];

    for (let i = 0; i < stars.length; i += 1) {
      const star = stars[i];
      const block = matchBlock(star.blockId, star.blockHash);
      if (!block) {
        detachedStars.push({ star: star, reason: 'block-changed' });
        continue;
      }
      anchoredStars.push({ star: star, blockId: block.id });
    }

    const strokes = record && record.ink && Array.isArray(record.ink.strokes)
      ? record.ink.strokes
      : [];
    const inkHash = record && record.ink && typeof record.ink.contentHash === 'string'
      ? record.ink.contentHash
      : '';
    const currHash = typeof currentContentHash === 'string' ? currentContentHash : '';
    const inkContentChanged = Boolean(
      strokes.length > 0 && inkHash && currHash && inkHash !== currHash
    );

    return {
      anchoredMarks: anchoredMarks,
      detachedMarks: detachedMarks,
      anchoredStars: anchoredStars,
      detachedStars: detachedStars,
      inkContentChanged: inkContentChanged
    };
  }

  function distToSegment(px, py, ax, ay, bx, by) {
    const dx = bx - ax;
    const dy = by - ay;
    const lenSq = dx * dx + dy * dy;
    if (lenSq === 0) {
      return Math.hypot(px - ax, py - ay);
    }
    let t = ((px - ax) * dx + (py - ay) * dy) / lenSq;
    if (t < 0) t = 0;
    if (t > 1) t = 1;
    return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
  }

  function hitTestStroke(stroke, xNorm, yNorm, threshold) {
    if (!stroke || !Array.isArray(stroke.points) || stroke.points.length === 0) {
      return false;
    }
    const tol = Number.isFinite(Number(threshold)) ? Number(threshold) : 0.025;
    const pts = stroke.points;
    if (pts.length === 1) {
      return Math.hypot(xNorm - pts[0][0], yNorm - pts[0][1]) <= tol;
    }
    for (let i = 0; i < pts.length - 1; i += 1) {
      const d = distToSegment(
        xNorm, yNorm,
        pts[i][0], pts[i][1],
        pts[i + 1][0], pts[i + 1][1]
      );
      if (d <= tol) return true;
    }
    return false;
  }

  function shouldCapturePointer(eventLike, fingerDrawEnabled) {
    if (!eventLike || typeof eventLike !== 'object') return false;
    const type = eventLike.pointerType || '';
    if (type === 'pen') return true;
    if (type === 'mouse') {
      return eventLike.button === 0 || eventLike.button === undefined;
    }
    if (type === 'touch') {
      return Boolean(fingerDrawEnabled);
    }
    return false;
  }

  function createUndoStack(maxSize) {
    const limit = Number.isInteger(maxSize) && maxSize > 0 ? maxSize : 50;
    const items = [];
    return {
      push: function (entry) {
        if (!entry) return;
        items.push(entry);
        if (items.length > limit) {
          items.shift();
        }
      },
      pop: function () {
        return items.length > 0 ? items.pop() : null;
      },
      peek: function () {
        return items.length > 0 ? items[items.length - 1] : null;
      },
      size: function () {
        return items.length;
      },
      canUndo: function () {
        return items.length > 0;
      },
      clear: function () {
        items.length = 0;
      }
    };
  }

  /* --- Safe Storage Helpers --- */

  function readRecordFromStorage(storage, lessonId, contentHash) {
    const key = storageKeyForLesson(lessonId);
    try {
      if (!storage || typeof storage.getItem !== 'function') {
        return createEmptyRecord(lessonId, contentHash);
      }
      const rawStr = storage.getItem(key);
      if (!rawStr) return createEmptyRecord(lessonId, contentHash);
      const parsed = JSON.parse(rawStr);
      return sanitizeRecord(parsed, lessonId, contentHash);
    } catch (_err) {
      return createEmptyRecord(lessonId, contentHash);
    }
  }

  function writeRecordToStorage(storage, record) {
    if (!storage || typeof storage.setItem !== 'function' || !record) return false;
    try {
      record.updatedAt = new Date().toISOString();
      storage.setItem(storageKeyForLesson(record.lessonId), JSON.stringify(record));
      return true;
    } catch (_err) {
      return false;
    }
  }

  /* --- DOM Helpers (Zero innerHTML, Zero Inline Styles) --- */

  function createEl(doc, tag, attrs, text) {
    const el = doc.createElement(tag);
    if (attrs) {
      const keys = Object.keys(attrs);
      for (let i = 0; i < keys.length; i += 1) {
        const k = keys[i];
        const v = attrs[k];
        if (v === null || v === undefined || v === false) continue;
        if (v === true) {
          el.setAttribute(k, '');
        } else {
          el.setAttribute(k, String(v));
        }
      }
    }
    if (typeof text === 'string' && text.length > 0) {
      el.textContent = text;
    }
    return el;
  }

  function isSkippedNode(node) {
    if (!node || node.nodeType !== 1) return false;
    const tag = node.tagName ? node.tagName.toUpperCase() : '';
    if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'NOSCRIPT') return true;
    if (node.classList) {
      if (node.classList.contains('katex') || node.classList.contains('annot-star-btn')) {
        return true;
      }
    }
    return false;
  }

  function collectTextNodes(rootEl) {
    const nodes = [];
    function walk(node) {
      if (!node) return;
      if (node.nodeType === 3) {
        if (node.nodeValue && node.nodeValue.length > 0) {
          nodes.push(node);
        }
        return;
      }
      if (node.nodeType === 1) {
        if (isSkippedNode(node)) return;
        let child = node.firstChild;
        while (child) {
          walk(child);
          child = child.nextSibling;
        }
      }
    }
    walk(rootEl);
    return nodes;
  }

  function getBlockAnchoringText(blockEl) {
    const nodes = collectTextNodes(blockEl);
    let out = '';
    for (let i = 0; i < nodes.length; i += 1) {
      out += nodes[i].nodeValue;
    }
    return out;
  }

  function getBlockHashSource(blockEl, kind) {
    if (kind === 'figure') {
      const img = blockEl.querySelector('img');
      const src = img ? (img.getAttribute('src') || '') : '';
      const cap = blockEl.querySelector('figcaption');
      const capText = cap ? cap.textContent : '';
      return normalizeText(src + ' ' + capText);
    }
    // Clone-free text extraction ignoring .annot-star-btn (which has empty textContent anyway)
    return normalizeText(blockEl.textContent || '');
  }

  function getBlockExcerpt(blockEl, kind) {
    const src = getBlockHashSource(blockEl, kind);
    if (!src) return kind;
    return src.length > 120 ? src.slice(0, 117) + '...' : src;
  }

  function unwrapMarksInBlock(blockEl) {
    const existing = blockEl.querySelectorAll('mark.annot-mark');
    for (let i = 0; i < existing.length; i += 1) {
      const markEl = existing[i];
      const parent = markEl.parentNode;
      if (!parent) continue;
      while (markEl.firstChild) {
        parent.insertBefore(markEl.firstChild, markEl);
      }
      parent.removeChild(markEl);
    }
    if (typeof blockEl.normalize === 'function') {
      blockEl.normalize();
    }
  }

  function applyMarksToBlock(doc, blockEl, blockAnchoredMarks) {
    unwrapMarksInBlock(blockEl);
    if (!blockAnchoredMarks || blockAnchoredMarks.length === 0) return;

    // Sort ascending and filter out overlaps
    const sorted = blockAnchoredMarks
      .slice()
      .sort(function (a, b) { return a.start - b.start; });
    const nonOverlapping = [];
    let lastEnd = -1;
    for (let i = 0; i < sorted.length; i += 1) {
      const item = sorted[i];
      if (item.start >= lastEnd && item.end > item.start) {
        nonOverlapping.push(item);
        lastEnd = item.end;
      }
    }

    // Apply in reverse order so earlier offsets stay valid
    for (let i = nonOverlapping.length - 1; i >= 0; i -= 1) {
      const entry = nonOverlapping[i];
      const nodes = collectTextNodes(blockEl);
      let cursor = 0;
      const slices = [];

      for (let j = 0; j < nodes.length; j += 1) {
        const node = nodes[j];
        const len = node.nodeValue.length;
        const nodeStart = cursor;
        const nodeEnd = cursor + len;
        cursor = nodeEnd;

        if (nodeEnd <= entry.start || nodeStart >= entry.end) continue;
        const localStart = Math.max(0, entry.start - nodeStart);
        const localEnd = Math.min(len, entry.end - nodeStart);
        slices.push({ node: node, start: localStart, end: localEnd });
      }

      for (let s = slices.length - 1; s >= 0; s -= 1) {
        const sl = slices[s];
        let targetNode = sl.node;
        if (sl.end < targetNode.nodeValue.length) {
          targetNode.splitText(sl.end);
        }
        if (sl.start > 0) {
          targetNode = targetNode.splitText(sl.start);
        }
        const markEl = doc.createElement('mark');
        markEl.className = 'annot-mark annot-mark--' + entry.mark.kind;
        markEl.setAttribute('data-annot-mark-id', entry.mark.id);
        if (entry.mark.note) {
          markEl.setAttribute('title', entry.mark.note);
        }
        if (targetNode.parentNode) {
          targetNode.parentNode.insertBefore(markEl, targetNode);
          markEl.appendChild(targetNode);
        }
      }
    }
  }

  function findSectionSlug(blockEl, mainEl) {
    const section = blockEl.closest('section');
    if (section && section.id) return slugify(section.id);

    let curr = blockEl;
    while (curr && curr !== mainEl) {
      let prev = curr.previousElementSibling;
      while (prev) {
        if (/^H[1-3]$/.test(prev.tagName)) {
          return slugify(prev.id || prev.textContent || 'section');
        }
        prev = prev.previousElementSibling;
      }
      curr = curr.parentElement;
    }
    return 'intro';
  }

  function discoverBlocks(mainEl) {
    const candidates = mainEl.querySelectorAll('p, .eq-block, figure.sci-fig');
    const blocks = [];
    const counters = new Map();

    for (let i = 0; i < candidates.length; i += 1) {
      const el = candidates[i];
      if (el.closest(EXCLUDED_ANCESTOR_SELECTOR)) continue;

      const isParagraph = el.tagName === 'P';
      if (isParagraph && (el.closest('.eq-block') || el.closest('figure.sci-fig'))) {
        continue;
      }

      const kind = el.matches('figure.sci-fig')
        ? 'figure'
        : (el.matches('.eq-block') ? 'equation' : 'paragraph');

      const sectionSlug = findSectionSlug(el, mainEl);
      const countKey = sectionSlug + ':' + kind;
      const idx = counters.get(countKey) || 0;
      counters.set(countKey, idx + 1);

      const id = countKey + ':' + idx;
      const hashSource = getBlockHashSource(el, kind);
      const hash = fnv1aHex(hashSource);

      el.setAttribute('data-annot-id', id);
      el.setAttribute('data-annot-hash', hash);
      el.classList.add('annot-block');

      blocks.push({
        id: id,
        hash: hash,
        kind: kind,
        el: el,
        text: getBlockAnchoringText(el)
      });
    }

    return blocks;
  }

  function getSelectionQuoteInBlock(doc, win, blockMap) {
    const sel = win.getSelection ? win.getSelection() : null;
    if (!sel || sel.rangeCount === 0 || sel.isCollapsed) return null;
    const range = sel.getRangeAt(0);
    if (!range || range.collapsed) return null;

    const startEl = range.startContainer.nodeType === 1
      ? range.startContainer
      : range.startContainer.parentElement;
    const endEl = range.endContainer.nodeType === 1
      ? range.endContainer
      : range.endContainer.parentElement;
    if (!startEl || !endEl) return null;
    if (startEl.closest('.katex, .annot-star-btn') || endEl.closest('.katex, .annot-star-btn')) {
      return null;
    }

    const startBlock = startEl.closest('.annot-block');
    const endBlock = endEl.closest('.annot-block');
    if (!startBlock || startBlock !== endBlock) return null;

    const blockId = startBlock.getAttribute('data-annot-id');
    const blockInfo = blockMap.get(blockId);
    if (!blockInfo) return null;

    // Compute offsets relative to collectTextNodes(startBlock)
    const nodes = collectTextNodes(startBlock);
    let fullText = '';
    let startOffset = -1;
    let endOffset = -1;

    for (let i = 0; i < nodes.length; i += 1) {
      const node = nodes[i];
      const base = fullText.length;
      const val = node.nodeValue;
      fullText += val;

      if (node === range.startContainer) {
        startOffset = base + range.startOffset;
      }
      if (node === range.endContainer) {
        endOffset = base + range.endOffset;
      }
    }

    // Handle element-boundary selections gracefully
    if (startOffset === -1 || endOffset === -1) {
      const selectedStr = sel.toString();
      if (!selectedStr || !selectedStr.trim()) return null;
      const fallbackRange = findQuoteRange(fullText, selectedStr, '', '');
      if (!fallbackRange) return null;
      startOffset = fallbackRange.start;
      endOffset = fallbackRange.end;
    }

    if (endOffset <= startOffset) return null;
    const quote = fullText.slice(startOffset, endOffset);
    if (!quote.trim()) return null;

    const prefix = fullText.slice(Math.max(0, startOffset - 32), startOffset);
    const suffix = fullText.slice(endOffset, Math.min(fullText.length, endOffset + 32));

    return {
      blockInfo: blockInfo,
      quote: quote,
      prefix: prefix,
      suffix: suffix
    };
  }

  /* --- Main Browser Initialization --- */

  function initAnnotations(options) {
    const opts = options || {};
    const doc = opts.document || (typeof document !== 'undefined' ? document : null);
    const win = opts.window || (typeof window !== 'undefined' ? window : null);
    if (!doc || !win) return null;

    const main = doc.querySelector('main.report-main[data-page-kind="report"]');
    if (!main) return null;
    if (main.getAttribute('data-annot-initialized') === '1') return null;
    main.setAttribute('data-annot-initialized', '1');

    const storage = opts.storage || (function () {
      try {
        return win.localStorage;
      } catch (_e) {
        return null;
      }
    })();

    const lessonId = main.getAttribute('data-lesson-id') ||
      fallbackLessonId(win.location ? win.location.pathname : '');
    const contentHash = main.getAttribute('data-content-hash') || '';

    const record = readRecordFromStorage(storage, lessonId, contentHash);
    if (contentHash && !record.contentHash) {
      record.contentHash = contentHash;
    }

    const blocks = discoverBlocks(main);
    const blockMap = new Map();
    for (let i = 0; i < blocks.length; i += 1) {
      blockMap.set(blocks[i].id, blocks[i]);
    }

    const undoStack = createUndoStack(50);

    const state = {
      toolbarOpen: false,
      starMode: false,
      drawerOpen: false,
      inkOpen: false,
      inkTool: 'pen',
      inkColor: 'ink',
      fingerDraw: false,
      reconciled: null
    };

    /* --- Build Toolbar, Drawer, and Ink Panel DOM --- */

    const annotRoot = createEl(doc, 'section', {
      'class': 'annot-root',
      'aria-label': 'Lesson annotations'
    });

    const bar = createEl(doc, 'div', { 'class': 'annot-bar' });
    const toggleBtn = createEl(doc, 'button', {
      'type': 'button',
      'class': 'annot-btn',
      'aria-expanded': 'false',
      'aria-controls': 'annot-controls'
    }, 'Notes & Marks');

    const quickHideBtn = createEl(doc, 'button', {
      'type': 'button',
      'class': 'annot-btn annot-btn--subtle',
      'aria-pressed': record.hidden ? 'true' : 'false',
      'hidden': true
    }, record.hidden ? 'Show marks' : 'Hide marks');

    const statusEl = createEl(doc, 'span', {
      'class': 'annot-status',
      'role': 'status',
      'aria-live': 'polite'
    });

    bar.appendChild(toggleBtn);
    bar.appendChild(quickHideBtn);
    bar.appendChild(statusEl);
    annotRoot.appendChild(bar);

    const controls = createEl(doc, 'div', {
      'id': 'annot-controls',
      'class': 'annot-controls',
      'hidden': true
    });

    const highlightBtn = createEl(doc, 'button', {
      'type': 'button',
      'class': 'annot-btn',
      'aria-label': 'Highlight selection'
    }, 'Highlight');

    const underlineBtn = createEl(doc, 'button', {
      'type': 'button',
      'class': 'annot-btn',
      'aria-label': 'Underline selection'
    }, 'Underline');

    const starModeBtn = createEl(doc, 'button', {
      'type': 'button',
      'class': 'annot-btn',
      'aria-pressed': 'false'
    }, 'Star');

    const inkToggleBtn = createEl(doc, 'button', {
      'type': 'button',
      'class': 'annot-btn',
      'aria-pressed': 'false',
      'aria-controls': 'annot-ink-panel'
    }, 'Pencil Notes');

    const undoBtn = createEl(doc, 'button', {
      'type': 'button',
      'class': 'annot-btn',
      'disabled': true
    }, 'Undo');

    const hideBtn = createEl(doc, 'button', {
      'type': 'button',
      'class': 'annot-btn',
      'aria-pressed': record.hidden ? 'true' : 'false'
    }, record.hidden ? 'Show marks' : 'Hide marks');

    const manageBtn = createEl(doc, 'button', {
      'type': 'button',
      'class': 'annot-btn',
      'aria-expanded': 'false',
      'aria-controls': 'annot-drawer'
    }, 'Manage');

    controls.appendChild(highlightBtn);
    controls.appendChild(underlineBtn);
    controls.appendChild(starModeBtn);
    controls.appendChild(inkToggleBtn);
    controls.appendChild(undoBtn);
    controls.appendChild(hideBtn);
    controls.appendChild(manageBtn);
    annotRoot.appendChild(controls);

    /* --- Manage Drawer --- */

    const drawer = createEl(doc, 'section', {
      'id': 'annot-drawer',
      'class': 'annot-drawer',
      'aria-label': 'Manage marks and stars',
      'hidden': true
    });
    annotRoot.appendChild(drawer);

    /* --- Bounded Pencil Ink Panel --- */

    const inkPanel = createEl(doc, 'section', {
      'id': 'annot-ink-panel',
      'class': 'annot-ink-panel',
      'aria-label': 'Pencil notes',
      'data-empty': record.ink.strokes.length === 0 ? 'true' : 'false',
      'hidden': true
    });

    const inkToolbar = createEl(doc, 'div', { 'class': 'annot-ink-toolbar' });
    const penBtn = createEl(doc, 'button', {
      'type': 'button',
      'class': 'annot-btn',
      'aria-pressed': 'true'
    }, 'Pen');
    const eraserBtn = createEl(doc, 'button', {
      'type': 'button',
      'class': 'annot-btn',
      'aria-pressed': 'false'
    }, 'Eraser');

    const swatchInk = createEl(doc, 'button', {
      'type': 'button',
      'class': 'annot-swatch annot-swatch--ink',
      'aria-label': 'Ink color',
      'aria-pressed': 'true',
      'data-ink-color': 'ink'
    }, 'Ink');
    const swatchAccent = createEl(doc, 'button', {
      'type': 'button',
      'class': 'annot-swatch annot-swatch--accent',
      'aria-label': 'Accent color',
      'aria-pressed': 'false',
      'data-ink-color': 'accent'
    }, 'Accent');
    const swatchTrap = createEl(doc, 'button', {
      'type': 'button',
      'class': 'annot-swatch annot-swatch--trap',
      'aria-label': 'Alert color',
      'aria-pressed': 'false',
      'data-ink-color': 'trap'
    }, 'Alert');

    const inkUndoBtn = createEl(doc, 'button', {
      'type': 'button',
      'class': 'annot-btn',
      'disabled': true
    }, 'Undo');
    const inkClearBtn = createEl(doc, 'button', {
      'type': 'button',
      'class': 'annot-btn annot-btn--danger'
    }, 'Clear');

    const fingerLabel = createEl(doc, 'label', { 'class': 'annot-finger-label' });
    const fingerCheckbox = createEl(doc, 'input', {
      'type': 'checkbox',
      'data-annot-finger-draw': ''
    });
    fingerLabel.appendChild(fingerCheckbox);
    fingerLabel.appendChild(doc.createTextNode(' Finger draw'));

    inkToolbar.appendChild(penBtn);
    inkToolbar.appendChild(eraserBtn);
    inkToolbar.appendChild(swatchInk);
    inkToolbar.appendChild(swatchAccent);
    inkToolbar.appendChild(swatchTrap);
    inkToolbar.appendChild(inkUndoBtn);
    inkToolbar.appendChild(inkClearBtn);
    inkToolbar.appendChild(fingerLabel);
    inkPanel.appendChild(inkToolbar);

    const inkNotice = createEl(doc, 'div', {
      'class': 'annot-ink-notice',
      'role': 'status',
      'hidden': true
    });
    const inkNoticeText = createEl(
      doc,
      'span',
      null,
      'Lesson content changed since these notes were written.'
    );
    const inkNoticeActions = createEl(doc, 'div', { 'class': 'annot-ink-notice-actions' });
    const inkKeepBtn = createEl(doc, 'button', {
      'type': 'button',
      'class': 'annot-btn'
    }, 'Keep');
    const inkNoticeClearBtn = createEl(doc, 'button', {
      'type': 'button',
      'class': 'annot-btn annot-btn--danger'
    }, 'Clear');
    inkNoticeActions.appendChild(inkKeepBtn);
    inkNoticeActions.appendChild(inkNoticeClearBtn);
    inkNotice.appendChild(inkNoticeText);
    inkNotice.appendChild(inkNoticeActions);
    inkPanel.appendChild(inkNotice);

    const canvasWrap = createEl(doc, 'div', { 'class': 'annot-canvas-wrap' });
    const canvas = createEl(doc, 'canvas', {
      'class': 'annot-ink-canvas',
      'aria-label': 'Handwriting note canvas',
      'role': 'img'
    });
    canvasWrap.appendChild(canvas);
    inkPanel.appendChild(canvasWrap);
    annotRoot.appendChild(inkPanel);

    // Mount right after .report-header inside main.report-main
    const reportHeader = main.querySelector('header.report-header');
    if (reportHeader && reportHeader.parentNode === main) {
      reportHeader.insertAdjacentElement('afterend', annotRoot);
    } else if (main.firstChild) {
      main.insertBefore(annotRoot, main.firstChild);
    } else {
      main.appendChild(annotRoot);
    }

    /* --- Block Star Buttons --- */

    const starButtons = new Map();
    for (let i = 0; i < blocks.length; i += 1) {
      const blk = blocks[i];
      const starBtn = createEl(doc, 'button', {
        'type': 'button',
        'class': 'annot-star-btn',
        'aria-pressed': 'false',
        'aria-label': 'Star ' + blk.kind
      });
      starBtn.addEventListener('click', function (ev) {
        ev.stopPropagation();
        toggleStarForBlock(blk);
      });
      blk.el.appendChild(starBtn);
      starButtons.set(blk.id, starBtn);

      blk.el.addEventListener('click', function (ev) {
        if (!state.starMode) return;
        if (ev.target && ev.target.closest && ev.target.closest('a, button, input, summary')) {
          return;
        }
        toggleStarForBlock(blk);
      });
    }

    /* --- Status Helper --- */

    let statusTimer = null;
    function setStatus(msg) {
      statusEl.textContent = msg || '';
      if (statusTimer) win.clearTimeout(statusTimer);
      if (msg) {
        statusTimer = win.setTimeout(function () {
          statusEl.textContent = '';
        }, 3200);
      }
    }

    /* --- Rendering & Sync --- */

    function updateHiddenUI() {
      main.classList.toggle('annot-hidden', Boolean(record.hidden));
      const label = record.hidden ? 'Show marks' : 'Hide marks';
      const pressed = record.hidden ? 'true' : 'false';
      hideBtn.textContent = label;
      hideBtn.setAttribute('aria-pressed', pressed);
      quickHideBtn.textContent = label;
      quickHideBtn.setAttribute('aria-pressed', pressed);
    }

    function updateCountsAndButtons() {
      const total = record.marks.length + record.stars.length + (record.ink.strokes.length > 0 ? 1 : 0);
      toggleBtn.textContent = total > 0 ? 'Notes & Marks (' + total + ')' : 'Notes & Marks';
      quickHideBtn.hidden = total === 0;
      const canUndoNow = undoStack.canUndo();
      undoBtn.disabled = !canUndoNow;
      inkUndoBtn.disabled = !canUndoNow;
      inkPanel.setAttribute('data-empty', record.ink.strokes.length === 0 ? 'true' : 'false');
    }

    function renderAllMarksAndStars() {
      const reconciled = reconcileAnnotations(record, blocks, contentHash);
      state.reconciled = reconciled;

      // Group anchored marks by blockId
      const marksByBlock = new Map();
      for (let i = 0; i < reconciled.anchoredMarks.length; i += 1) {
        const entry = reconciled.anchoredMarks[i];
        if (!marksByBlock.has(entry.blockId)) marksByBlock.set(entry.blockId, []);
        marksByBlock.get(entry.blockId).push(entry);
      }

      for (let i = 0; i < blocks.length; i += 1) {
        const blk = blocks[i];
        applyMarksToBlock(doc, blk.el, marksByBlock.get(blk.id) || []);
      }

      // Apply stars
      const starredIds = new Set();
      for (let i = 0; i < reconciled.anchoredStars.length; i += 1) {
        starredIds.add(reconciled.anchoredStars[i].blockId);
      }

      for (let i = 0; i < blocks.length; i += 1) {
        const blk = blocks[i];
        const isStarred = starredIds.has(blk.id);
        blk.el.classList.toggle('annot-starred', isStarred);
        const btn = starButtons.get(blk.id);
        if (btn) {
          btn.setAttribute('aria-pressed', isStarred ? 'true' : 'false');
          btn.setAttribute(
            'aria-label',
            (isStarred ? 'Remove star from ' : 'Star ') + blk.kind
          );
        }
      }

      inkNotice.hidden = !reconciled.inkContentChanged;
      updateCountsAndButtons();
      if (state.drawerOpen) {
        renderDrawer();
      }
    }

    function renderDrawer() {
      while (drawer.firstChild) {
        drawer.removeChild(drawer.firstChild);
      }

      const rec = state.reconciled || reconcileAnnotations(record, blocks, contentHash);

      const header = createEl(doc, 'div', { 'class': 'annot-drawer-header' });
      header.appendChild(createEl(doc, 'h2', { 'class': 'annot-drawer-title' }, 'Marks & Stars'));
      const closeBtn = createEl(doc, 'button', {
        'type': 'button',
        'class': 'annot-btn'
      }, 'Close');
      closeBtn.addEventListener('click', function () {
        setDrawerOpen(false);
      });
      header.appendChild(closeBtn);
      drawer.appendChild(header);

      // Anchored Marks
      const marksSec = createEl(doc, 'div', { 'class': 'annot-drawer-section' });
      marksSec.appendChild(createEl(
        doc,
        'h3',
        { 'class': 'annot-drawer-heading' },
        'Highlights & Underlines (' + rec.anchoredMarks.length + ')'
      ));

      if (rec.anchoredMarks.length === 0) {
        marksSec.appendChild(createEl(doc, 'p', { 'class': 'annot-drawer-empty' }, 'No text marks yet.'));
      } else {
        const list = createEl(doc, 'ul', { 'class': 'annot-list' });
        for (let i = 0; i < rec.anchoredMarks.length; i += 1) {
          const item = rec.anchoredMarks[i];
          const mark = item.mark;
          const li = createEl(doc, 'li', { 'class': 'annot-item' });
          const meta = createEl(doc, 'div', { 'class': 'annot-item-meta' });
          meta.appendChild(createEl(doc, 'span', { 'class': 'annot-badge' }, mark.kind));
          li.appendChild(meta);
          li.appendChild(createEl(doc, 'p', { 'class': 'annot-item-quote' }, '"' + mark.quote + '"'));

          const actions = createEl(doc, 'div', { 'class': 'annot-item-actions' });
          const noteInput = createEl(doc, 'input', {
            'type': 'text',
            'class': 'annot-note-input',
            'placeholder': 'Add a note...',
            'aria-label': 'Note for mark'
          });
          noteInput.value = mark.note || '';

          const saveNoteBtn = createEl(doc, 'button', {
            'type': 'button',
            'class': 'annot-btn'
          }, 'Save');
          saveNoteBtn.addEventListener('click', function () {
            mark.note = noteInput.value.trim();
            persistAndRender('Note saved');
          });

          const jumpBtn = createEl(doc, 'button', {
            'type': 'button',
            'class': 'annot-btn'
          }, 'Jump');
          jumpBtn.addEventListener('click', function () {
            const blk = blockMap.get(item.blockId);
            if (blk && blk.el && typeof blk.el.scrollIntoView === 'function') {
              blk.el.scrollIntoView({ behavior: 'smooth', block: 'center' });
            }
          });

          const delBtn = createEl(doc, 'button', {
            'type': 'button',
            'class': 'annot-btn annot-btn--danger'
          }, 'Delete');
          delBtn.addEventListener('click', function () {
            deleteMarkById(mark.id);
          });

          actions.appendChild(noteInput);
          actions.appendChild(saveNoteBtn);
          actions.appendChild(jumpBtn);
          actions.appendChild(delBtn);
          li.appendChild(actions);
          list.appendChild(li);
        }
        marksSec.appendChild(list);
      }
      drawer.appendChild(marksSec);

      // Anchored Stars
      const starsSec = createEl(doc, 'div', { 'class': 'annot-drawer-section' });
      starsSec.appendChild(createEl(
        doc,
        'h3',
        { 'class': 'annot-drawer-heading' },
        'Starred Items (' + rec.anchoredStars.length + ')'
      ));

      if (rec.anchoredStars.length === 0) {
        starsSec.appendChild(createEl(doc, 'p', { 'class': 'annot-drawer-empty' }, 'No starred items yet.'));
      } else {
        const list = createEl(doc, 'ul', { 'class': 'annot-list' });
        for (let i = 0; i < rec.anchoredStars.length; i += 1) {
          const item = rec.anchoredStars[i];
          const star = item.star;
          const li = createEl(doc, 'li', { 'class': 'annot-item' });
          const meta = createEl(doc, 'div', { 'class': 'annot-item-meta' });
          meta.appendChild(createEl(doc, 'span', { 'class': 'annot-badge' }, star.targetKind));
          li.appendChild(meta);
          li.appendChild(createEl(doc, 'p', { 'class': 'annot-item-quote' }, star.excerpt || star.targetKind));

          const actions = createEl(doc, 'div', { 'class': 'annot-item-actions' });
          const jumpBtn = createEl(doc, 'button', {
            'type': 'button',
            'class': 'annot-btn'
          }, 'Jump');
          jumpBtn.addEventListener('click', function () {
            const blk = blockMap.get(item.blockId);
            if (blk && blk.el && typeof blk.el.scrollIntoView === 'function') {
              blk.el.scrollIntoView({ behavior: 'smooth', block: 'center' });
            }
          });
          const removeBtn = createEl(doc, 'button', {
            'type': 'button',
            'class': 'annot-btn annot-btn--danger'
          }, 'Remove');
          removeBtn.addEventListener('click', function () {
            deleteStarById(star.id);
          });
          actions.appendChild(jumpBtn);
          actions.appendChild(removeBtn);
          li.appendChild(actions);
          list.appendChild(li);
        }
        starsSec.appendChild(list);
      }
      drawer.appendChild(starsSec);

      // Detached Marks & Stars (Rebuild-Safe)
      const detachedCount = rec.detachedMarks.length + rec.detachedStars.length;
      if (detachedCount > 0) {
        const detSec = createEl(doc, 'div', { 'class': 'annot-drawer-section' });
        detSec.appendChild(createEl(
          doc,
          'h3',
          { 'class': 'annot-drawer-heading' },
          'Detached from Rebuild (' + detachedCount + ')'
        ));
        const list = createEl(doc, 'ul', { 'class': 'annot-list' });

        for (let i = 0; i < rec.detachedMarks.length; i += 1) {
          const mark = rec.detachedMarks[i].mark;
          const li = createEl(doc, 'li', { 'class': 'annot-item annot-item--detached' });
          const meta = createEl(doc, 'div', { 'class': 'annot-item-meta' });
          meta.appendChild(createEl(doc, 'span', { 'class': 'annot-badge' }, mark.kind));
          meta.appendChild(createEl(
            doc,
            'span',
            { 'class': 'annot-badge annot-badge--warn' },
            'Content changed in rebuild'
          ));
          li.appendChild(meta);
          li.appendChild(createEl(doc, 'p', { 'class': 'annot-item-quote' }, '"' + mark.quote + '"'));
          const actions = createEl(doc, 'div', { 'class': 'annot-item-actions' });
          const delBtn = createEl(doc, 'button', {
            'type': 'button',
            'class': 'annot-btn annot-btn--danger'
          }, 'Delete');
          delBtn.addEventListener('click', function () {
            deleteMarkById(mark.id);
          });
          actions.appendChild(delBtn);
          li.appendChild(actions);
          list.appendChild(li);
        }

        for (let i = 0; i < rec.detachedStars.length; i += 1) {
          const star = rec.detachedStars[i].star;
          const li = createEl(doc, 'li', { 'class': 'annot-item annot-item--detached' });
          const meta = createEl(doc, 'div', { 'class': 'annot-item-meta' });
          meta.appendChild(createEl(doc, 'span', { 'class': 'annot-badge' }, star.targetKind));
          meta.appendChild(createEl(
            doc,
            'span',
            { 'class': 'annot-badge annot-badge--warn' },
            'Content changed in rebuild'
          ));
          li.appendChild(meta);
          li.appendChild(createEl(doc, 'p', { 'class': 'annot-item-quote' }, star.excerpt || star.targetKind));
          const actions = createEl(doc, 'div', { 'class': 'annot-item-actions' });
          const delBtn = createEl(doc, 'button', {
            'type': 'button',
            'class': 'annot-btn annot-btn--danger'
          }, 'Delete');
          delBtn.addEventListener('click', function () {
            deleteStarById(star.id);
          });
          actions.appendChild(delBtn);
          li.appendChild(actions);
          list.appendChild(li);
        }

        detSec.appendChild(list);
        drawer.appendChild(detSec);
      }
    }

    function persistAndRender(statusMessage) {
      writeRecordToStorage(storage, record);
      renderAllMarksAndStars();
      if (statusMessage) setStatus(statusMessage);
    }

    /* --- Mark & Star Mutations --- */

    function addMarkFromSelection(kind) {
      const selInfo = getSelectionQuoteInBlock(doc, win, blockMap);
      if (!selInfo) {
        setStatus('Select text inside a single paragraph first.');
        return false;
      }
      const mark = {
        id: makeId('m'),
        kind: kind,
        blockId: selInfo.blockInfo.id,
        blockHash: selInfo.blockInfo.hash,
        quote: selInfo.quote,
        prefix: selInfo.prefix,
        suffix: selInfo.suffix,
        note: '',
        createdAt: new Date().toISOString()
      };
      record.marks.push(mark);
      undoStack.push({ type: 'mark-add', markId: mark.id });
      const sel = win.getSelection ? win.getSelection() : null;
      if (sel && typeof sel.removeAllRanges === 'function') {
        sel.removeAllRanges();
      }
      if (record.hidden) {
        record.hidden = false;
        updateHiddenUI();
      }
      persistAndRender(kind === 'highlight' ? 'Highlighted.' : 'Underlined.');
      return true;
    }

    function deleteMarkById(markId) {
      const idx = record.marks.findIndex(function (m) { return m.id === markId; });
      if (idx === -1) return;
      const removed = record.marks.splice(idx, 1)[0];
      undoStack.push({ type: 'mark-delete', mark: removed, index: idx });
      persistAndRender('Mark removed.');
    }

    function toggleStarForBlock(blk) {
      const idx = record.stars.findIndex(function (s) {
        return s.blockId === blk.id && s.blockHash === blk.hash;
      });
      if (idx !== -1) {
        const removed = record.stars.splice(idx, 1)[0];
        undoStack.push({ type: 'star-remove', star: removed, index: idx });
        persistAndRender('Star removed.');
      } else {
        const star = {
          id: makeId('s'),
          blockId: blk.id,
          blockHash: blk.hash,
          targetKind: blk.kind,
          excerpt: getBlockExcerpt(blk.el, blk.kind),
          createdAt: new Date().toISOString()
        };
        record.stars.push(star);
        undoStack.push({ type: 'star-add', starId: star.id });
        if (record.hidden) {
          record.hidden = false;
          updateHiddenUI();
        }
        persistAndRender('Starred ' + blk.kind + '.');
      }
    }

    function deleteStarById(starId) {
      const idx = record.stars.findIndex(function (s) { return s.id === starId; });
      if (idx === -1) return;
      const removed = record.stars.splice(idx, 1)[0];
      undoStack.push({ type: 'star-remove', star: removed, index: idx });
      persistAndRender('Star removed.');
    }

    /* --- Bounded Pencil Ink Canvas --- */

    let activeStroke = null;
    let activePointerId = null;
    let erasedInGesture = [];

    function resolveInkStrokeColor(colorKey) {
      const style = win.getComputedStyle ? win.getComputedStyle(doc.documentElement) : null;
      if (colorKey === 'accent') {
        return (style && style.getPropertyValue('--accent').trim()) || '#0F4C75';
      }
      if (colorKey === 'trap') {
        return (style && style.getPropertyValue('--trap').trim()) || '#A63A1F';
      }
      return (style && style.getPropertyValue('--ink').trim()) || '#1B1F24';
    }

    function drawSingleStroke(ctx, stroke, w, h) {
      if (!stroke || !stroke.points || stroke.points.length === 0) return;
      ctx.save();
      ctx.strokeStyle = resolveInkStrokeColor(stroke.color);
      ctx.fillStyle = ctx.strokeStyle;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';

      const pts = stroke.points;
      if (pts.length === 1) {
        const radius = Math.max(1, (stroke.width || 2.5) * (0.6 + 0.6 * pts[0][2]) * 0.5);
        ctx.beginPath();
        ctx.arc(pts[0][0] * w, pts[0][1] * h, radius, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
        return;
      }

      for (let i = 1; i < pts.length; i += 1) {
        const p0 = pts[i - 1];
        const p1 = pts[i];
        const pressure = (p0[2] + p1[2]) * 0.5;
        ctx.lineWidth = Math.max(1, (stroke.width || 2.5) * (0.55 + 0.75 * pressure));
        ctx.beginPath();
        ctx.moveTo(p0[0] * w, p0[1] * h);
        ctx.lineTo(p1[0] * w, p1[1] * h);
        ctx.stroke();
      }
      ctx.restore();
    }

    function renderCanvas() {
      const rect = canvas.getBoundingClientRect ? canvas.getBoundingClientRect() : null;
      const cssW = rect && rect.width > 0 ? rect.width : 640;
      const cssH = rect && rect.height > 0 ? rect.height : Math.round(cssW / (record.ink.aspectRatio || 1.6));
      const dpr = Math.max(1, Math.min(3, win.devicePixelRatio || 1));
      const targetW = Math.round(cssW * dpr);
      const targetH = Math.round(cssH * dpr);

      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }

      const ctx = canvas.getContext ? canvas.getContext('2d') : null;
      if (!ctx) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, cssW, cssH);

      for (let i = 0; i < record.ink.strokes.length; i += 1) {
        drawSingleStroke(ctx, record.ink.strokes[i], cssW, cssH);
      }
      if (activeStroke) {
        drawSingleStroke(ctx, activeStroke, cssW, cssH);
      }
    }

    function getNormalizedPoint(ev) {
      const rect = canvas.getBoundingClientRect();
      const w = rect.width || 1;
      const h = rect.height || 1;
      const x = clamp01((ev.clientX - rect.left) / w);
      const y = clamp01((ev.clientY - rect.top) / h);
      const p = ev.pointerType === 'pen' && Number.isFinite(ev.pressure) && ev.pressure > 0
        ? clamp01(ev.pressure)
        : 0.5;
      return [x, y, p];
    }

    function eraseAtPoint(xNorm, yNorm) {
      let changed = false;
      for (let i = record.ink.strokes.length - 1; i >= 0; i -= 1) {
        if (hitTestStroke(record.ink.strokes[i], xNorm, yNorm, 0.028)) {
          const removed = record.ink.strokes.splice(i, 1)[0];
          erasedInGesture.push(removed);
          changed = true;
        }
      }
      if (changed) {
        renderCanvas();
      }
    }

    canvas.addEventListener('pointerdown', function (ev) {
      if (!shouldCapturePointer(ev, state.fingerDraw)) {
        return; // Allow native touch scroll & pinch-zoom!
      }
      ev.preventDefault();
      activePointerId = ev.pointerId;
      try {
        if (typeof canvas.setPointerCapture === 'function') {
          canvas.setPointerCapture(ev.pointerId);
        }
      } catch (_e) {
        // Ignore capture failure in synthetic events
      }

      const pt = getNormalizedPoint(ev);
      if (state.inkTool === 'eraser') {
        erasedInGesture = [];
        eraseAtPoint(pt[0], pt[1]);
      } else {
        activeStroke = {
          id: makeId('k'),
          color: state.inkColor,
          width: 2.5,
          points: [pt]
        };
        renderCanvas();
      }
    });

    canvas.addEventListener('pointermove', function (ev) {
      if (activePointerId === null || ev.pointerId !== activePointerId) return;
      ev.preventDefault();
      const pt = getNormalizedPoint(ev);
      if (state.inkTool === 'eraser') {
        eraseAtPoint(pt[0], pt[1]);
      } else if (activeStroke) {
        const last = activeStroke.points[activeStroke.points.length - 1];
        if (Math.hypot(pt[0] - last[0], pt[1] - last[1]) >= 0.002) {
          activeStroke.points.push(pt);
          renderCanvas();
        }
      }
    });

    function finishPointerGesture(ev) {
      if (activePointerId === null || (ev && ev.pointerId !== activePointerId)) return;
      activePointerId = null;

      if (state.inkTool === 'eraser') {
        if (erasedInGesture.length > 0) {
          undoStack.push({ type: 'ink-erase', strokes: erasedInGesture.slice() });
          erasedInGesture = [];
          writeRecordToStorage(storage, record);
          updateCountsAndButtons();
        }
      } else if (activeStroke) {
        const committed = activeStroke;
        activeStroke = null;
        if (record.ink.strokes.length === 0 && contentHash) {
          record.ink.contentHash = contentHash;
        }
        record.ink.strokes.push(committed);
        undoStack.push({ type: 'ink-add', strokeId: committed.id });
        writeRecordToStorage(storage, record);
        updateCountsAndButtons();
        renderCanvas();
      }
    }

    canvas.addEventListener('pointerup', finishPointerGesture);
    canvas.addEventListener('pointercancel', finishPointerGesture);

    /* --- Undo Action --- */

    function performUndo() {
      const action = undoStack.pop();
      if (!action) return;

      if (action.type === 'mark-add') {
        const idx = record.marks.findIndex(function (m) { return m.id === action.markId; });
        if (idx !== -1) record.marks.splice(idx, 1);
      } else if (action.type === 'mark-delete') {
        const pos = Math.min(action.index, record.marks.length);
        record.marks.splice(pos, 0, action.mark);
      } else if (action.type === 'star-add') {
        const idx = record.stars.findIndex(function (s) { return s.id === action.starId; });
        if (idx !== -1) record.stars.splice(idx, 1);
      } else if (action.type === 'star-remove') {
        const pos = Math.min(action.index, record.stars.length);
        record.stars.splice(pos, 0, action.star);
      } else if (action.type === 'ink-add') {
        const idx = record.ink.strokes.findIndex(function (st) { return st.id === action.strokeId; });
        if (idx !== -1) record.ink.strokes.splice(idx, 1);
        renderCanvas();
      } else if (action.type === 'ink-erase') {
        for (let i = 0; i < action.strokes.length; i += 1) {
          record.ink.strokes.push(action.strokes[i]);
        }
        renderCanvas();
      } else if (action.type === 'ink-clear') {
        record.ink.strokes = action.strokes.slice();
        record.ink.contentHash = action.contentHash;
        renderCanvas();
      }

      persistAndRender('Undone.');
    }

    /* --- Toolbar Wiring --- */

    function setToolbarOpen(open) {
      state.toolbarOpen = Boolean(open);
      controls.hidden = !state.toolbarOpen;
      toggleBtn.setAttribute('aria-expanded', state.toolbarOpen ? 'true' : 'false');
      main.classList.toggle('annot-open', state.toolbarOpen);
      if (!state.toolbarOpen) {
        setStarMode(false);
        setDrawerOpen(false);
      }
    }

    function setStarMode(active) {
      state.starMode = Boolean(active);
      starModeBtn.setAttribute('aria-pressed', state.starMode ? 'true' : 'false');
      main.classList.toggle('annot-star-mode', state.starMode);
    }

    function setDrawerOpen(open) {
      state.drawerOpen = Boolean(open);
      drawer.hidden = !state.drawerOpen;
      manageBtn.setAttribute('aria-expanded', state.drawerOpen ? 'true' : 'false');
      if (state.drawerOpen) {
        renderDrawer();
      }
    }

    function setInkOpen(open) {
      state.inkOpen = Boolean(open);
      inkPanel.hidden = !state.inkOpen;
      inkToggleBtn.setAttribute('aria-pressed', state.inkOpen ? 'true' : 'false');
      if (state.inkOpen) {
        if (record.hidden) {
          record.hidden = false;
          updateHiddenUI();
          writeRecordToStorage(storage, record);
        }
        renderCanvas();
      }
    }

    function setInkTool(tool) {
      state.inkTool = tool === 'eraser' ? 'eraser' : 'pen';
      penBtn.setAttribute('aria-pressed', state.inkTool === 'pen' ? 'true' : 'false');
      eraserBtn.setAttribute('aria-pressed', state.inkTool === 'eraser' ? 'true' : 'false');
    }

    function setInkColor(color) {
      state.inkColor = VALID_INK_COLORS.has(color) ? color : 'ink';
      const swatches = [swatchInk, swatchAccent, swatchTrap];
      for (let i = 0; i < swatches.length; i += 1) {
        const sw = swatches[i];
        sw.setAttribute(
          'aria-pressed',
          sw.getAttribute('data-ink-color') === state.inkColor ? 'true' : 'false'
        );
      }
      setInkTool('pen');
    }

    function toggleHidden() {
      record.hidden = !record.hidden;
      updateHiddenUI();
      writeRecordToStorage(storage, record);
      setStatus(record.hidden ? 'Marks hidden.' : 'Marks shown.');
    }

    function clearInkStrokes() {
      if (record.ink.strokes.length === 0) return;
      undoStack.push({
        type: 'ink-clear',
        strokes: record.ink.strokes.slice(),
        contentHash: record.ink.contentHash
      });
      record.ink.strokes = [];
      record.ink.contentHash = contentHash;
      renderCanvas();
      persistAndRender('Pencil notes cleared.');
    }

    toggleBtn.addEventListener('click', function () {
      setToolbarOpen(!state.toolbarOpen);
    });
    quickHideBtn.addEventListener('click', toggleHidden);
    hideBtn.addEventListener('click', toggleHidden);
    highlightBtn.addEventListener('click', function () {
      addMarkFromSelection('highlight');
    });
    underlineBtn.addEventListener('click', function () {
      addMarkFromSelection('underline');
    });
    starModeBtn.addEventListener('click', function () {
      setStarMode(!state.starMode);
    });
    inkToggleBtn.addEventListener('click', function () {
      setInkOpen(!state.inkOpen);
    });
    undoBtn.addEventListener('click', performUndo);
    inkUndoBtn.addEventListener('click', performUndo);
    manageBtn.addEventListener('click', function () {
      setDrawerOpen(!state.drawerOpen);
    });

    penBtn.addEventListener('click', function () { setInkTool('pen'); });
    eraserBtn.addEventListener('click', function () { setInkTool('eraser'); });
    swatchInk.addEventListener('click', function () { setInkColor('ink'); });
    swatchAccent.addEventListener('click', function () { setInkColor('accent'); });
    swatchTrap.addEventListener('click', function () { setInkColor('trap'); });
    inkClearBtn.addEventListener('click', clearInkStrokes);
    inkNoticeClearBtn.addEventListener('click', clearInkStrokes);

    inkKeepBtn.addEventListener('click', function () {
      record.ink.contentHash = contentHash;
      persistAndRender('Pencil notes kept.');
    });

    fingerCheckbox.addEventListener('change', function () {
      state.fingerDraw = Boolean(fingerCheckbox.checked);
      canvas.classList.toggle('allow-touch-draw', state.fingerDraw);
    });

    // Keyboard shortcuts (Alt+H, Alt+U) — never hijack Ctrl+K or /
    doc.addEventListener('keydown', function (ev) {
      if (!ev.altKey || ev.ctrlKey || ev.metaKey) return;
      const target = ev.target;
      if (target && target.tagName) {
        const tag = target.tagName.toUpperCase();
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable) {
          return;
        }
      }
      const key = (ev.key || '').toLowerCase();
      if (key === 'h') {
        if (addMarkFromSelection('highlight')) ev.preventDefault();
      } else if (key === 'u') {
        if (addMarkFromSelection('underline')) ev.preventDefault();
      }
    });

    // Re-render canvas cleanly on resize / orientationchange / theme toggle
    function handleViewportChange() {
      if (state.inkOpen) renderCanvas();
    }
    if (typeof win.addEventListener === 'function') {
      win.addEventListener('resize', handleViewportChange);
      win.addEventListener('orientationchange', handleViewportChange);
    }

    if (typeof MutationObserver === 'function' && doc.documentElement) {
      const themeObserver = new MutationObserver(function () {
        if (state.inkOpen) renderCanvas();
      });
      themeObserver.observe(doc.documentElement, {
        attributes: true,
        attributeFilter: ['data-theme']
      });
    }

    // Initial render
    updateHiddenUI();
    renderAllMarksAndStars();

    return {
      lessonId: lessonId,
      record: record,
      blocks: blocks,
      render: renderAllMarksAndStars,
      renderCanvas: renderCanvas
    };
  }

  const api = {
    SCHEMA_VERSION: SCHEMA_VERSION,
    STORAGE_PREFIX: STORAGE_PREFIX,
    fnv1aHex: fnv1aHex,
    normalizeText: normalizeText,
    fallbackLessonId: fallbackLessonId,
    storageKeyForLesson: storageKeyForLesson,
    createEmptyRecord: createEmptyRecord,
    sanitizeRecord: sanitizeRecord,
    findQuoteRange: findQuoteRange,
    reconcileAnnotations: reconcileAnnotations,
    hitTestStroke: hitTestStroke,
    shouldCapturePointer: shouldCapturePointer,
    createUndoStack: createUndoStack,
    readRecordFromStorage: readRecordFromStorage,
    writeRecordToStorage: writeRecordToStorage,
    initAnnotations: initAnnotations
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  if (typeof window !== 'undefined') {
    window.EFESTUDY_ANNOTATIONS = api;
  }

  // Auto-init in browser only when report-main[data-page-kind="report"] exists
  if (typeof document !== 'undefined' && typeof window !== 'undefined') {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', function () {
        initAnnotations();
      });
    } else {
      initAnnotations();
    }
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
