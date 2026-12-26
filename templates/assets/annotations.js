/* ==========================================================================
   efestudy — Optional Lesson Annotation Toolbar & Bounded Pencil Ink Layer
   CSP-safe, offline-first, file:// safe, zero external dependencies.
   One handwriting sheet per course page.
   ========================================================================== */
(function (root) {
  'use strict';

  const SCHEMA_VERSION = 1;
  const STORAGE_PREFIX = 'efestudy-annotations-v1:';
  const PREFS_STORAGE_KEY = 'efestudy-annot-prefs-v1';
  const VALID_MARK_KINDS = new Set(['highlight', 'underline']);
  const VALID_TARGET_KINDS = new Set(['paragraph', 'equation', 'figure']);
  const VALID_INK_COLORS = new Set(['ink', 'accent', 'trap', 'hl']);
  const VALID_INK_MODES = new Set(['pen', 'highlighter']);
  const VALID_PAPERS = ['dot', 'ruled', 'grid', 'plain'];
  const EXCLUDED_ANCESTOR_SELECTOR = [
    '.recall-entry',
    '.recall-return',
    '.study-grade',
    '.source-provenance',
    '.quiz-answer',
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
      mode: VALID_INK_MODES.has(raw.mode) ? raw.mode : 'pen',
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
      ...(raw.legacySlideNotesCopied === true ? { legacySlideNotesCopied: true } : {}),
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

    return {
      anchoredMarks: anchoredMarks,
      detachedMarks: detachedMarks,
      anchoredStars: anchoredStars,
      detachedStars: detachedStars,
      inkContentChanged: hasStaleInk(record && record.ink, currentContentHash)
    };
  }

  function hasStaleInk(ink, currentHash) {
    return Boolean(ink && Array.isArray(ink.strokes) && ink.strokes.length &&
      typeof ink.contentHash === 'string' && ink.contentHash &&
      typeof currentHash === 'string' && currentHash && ink.contentHash !== currentHash);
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

  function segmentsIntersect(a, b, c, d) {
    if (Math.max(a[0], b[0]) < Math.min(c[0], d[0]) ||
        Math.max(c[0], d[0]) < Math.min(a[0], b[0]) ||
        Math.max(a[1], b[1]) < Math.min(c[1], d[1]) ||
        Math.max(c[1], d[1]) < Math.min(a[1], b[1])) return false;
    const side = function (p, q, r) {
      return (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
    };
    return side(a, b, c) * side(a, b, d) <= 0 && side(c, d, a) * side(c, d, b) <= 0;
  }

  function pointBounds(points) {
    let left = Infinity;
    let right = -Infinity;
    let top = Infinity;
    let bottom = -Infinity;
    for (const [x, y] of points) {
      left = Math.min(left, x);
      right = Math.max(right, x);
      top = Math.min(top, y);
      bottom = Math.max(bottom, y);
    }
    return { left, right, top, bottom };
  }

  function boundedInkOffset(bounds, dx, dy) {
    const x = Math.min(Math.max(dx, -bounds.left), 1 - bounds.right);
    const y = Math.min(Math.max(dy, -bounds.top), 1 - bounds.bottom);
    return [x, y];
  }

  function pointOnCanvas(point) {
    return point[0] >= 0 && point[0] <= 1 && point[1] >= 0 && point[1] <= 1;
  }

  function clipInkExit(from, to) {
    let t = 1;
    for (let axis = 0; axis < 2; axis += 1) {
      if (to[axis] < 0 || to[axis] > 1) {
        const edge = to[axis] < 0 ? 0 : 1;
        t = Math.min(t, (edge - from[axis]) / (to[axis] - from[axis]));
      }
    }
    return [clamp01(from[0] + (to[0] - from[0]) * t), clamp01(from[1] + (to[1] - from[1]) * t), to[2]];
  }

  const cachedStrokeBounds = new WeakMap();
  function strokeBounds(stroke) {
    let bounds = cachedStrokeBounds.get(stroke);
    if (!bounds) {
      bounds = pointBounds(stroke.points);
      cachedStrokeBounds.set(stroke, bounds);
    }
    return bounds;
  }

  function strokeNearPath(stroke, from, to, rect, radius) {
    const w = rect.width;
    const h = rect.height;
    const bounds = strokeBounds(stroke);
    if (bounds.right * w + radius < Math.min(from[0], to[0]) * w ||
        bounds.left * w - radius > Math.max(from[0], to[0]) * w ||
        bounds.bottom * h + radius < Math.min(from[1], to[1]) * h ||
        bounds.top * h - radius > Math.max(from[1], to[1]) * h) return false;
    const a = [from[0] * w, from[1] * h];
    const b = [to[0] * w, to[1] * h];
    let c = [stroke.points[0][0] * w, stroke.points[0][1] * h];
    if (distToSegment(c[0], c[1], a[0], a[1], b[0], b[1]) <= radius) return true;
    for (let i = 1; i < stroke.points.length; i += 1) {
      const d = [stroke.points[i][0] * w, stroke.points[i][1] * h];
      if (segmentsIntersect(a, b, c, d) ||
          distToSegment(d[0], d[1], a[0], a[1], b[0], b[1]) <= radius ||
          distToSegment(a[0], a[1], c[0], c[1], d[0], d[1]) <= radius ||
          distToSegment(b[0], b[1], c[0], c[1], d[0], d[1]) <= radius) return true;
      c = d;
    }
    return false;
  }

  function strokeInLasso(stroke, path, lassoBounds) {
    const bounds = strokeBounds(stroke);
    if (bounds.right < lassoBounds.left || bounds.left > lassoBounds.right ||
        bounds.bottom < lassoBounds.top || bounds.top > lassoBounds.bottom) return false;
    return stroke.points.some(function (point, index) {
      const previous = stroke.points[Math.max(0, index - 1)];
      let inside = false;
      for (let i = 0, j = path.length - 1; i < path.length; j = i, i += 1) {
        const [ax, ay] = path[j];
        const [bx, by] = path[i];
        if (segmentsIntersect(previous, point, path[j], path[i])) return true;
        if ((ay > point[1]) !== (by > point[1]) &&
            point[0] < ax + ((point[1] - ay) * (bx - ax)) / (by - ay)) inside = !inside;
      }
      return inside;
    });
  }

  function hasLassoArea(points, rect) {
    if (points.length < 3) return false;
    const [startX, startY] = points[0];
    let dx = 0;
    let dy = 0;
    let lengthSquared = 0;
    for (const [x, y] of points) {
      const offsetX = (x - startX) * rect.width;
      const offsetY = (y - startY) * rect.height;
      const distanceSquared = offsetX * offsetX + offsetY * offsetY;
      if (distanceSquared > lengthSquared) {
        dx = offsetX;
        dy = offsetY;
        lengthSquared = distanceSquared;
      }
    }
    if (lengthSquared === 0) return false;
    const minCrossProduct = 6 * Math.sqrt(lengthSquared);
    return points.some(function ([x, y]) {
      return Math.abs(dx * (y - startY) * rect.height - dy * (x - startX) * rect.width) >= minCrossProduct;
    });
  }

  function isPenEraser(ev) {
    return ev.pointerType === 'pen' && (ev.button === 5 || ((ev.buttons || 0) & 32) !== 0);
  }

  function isStylusTouch(touch) {
    return Boolean(touch && touch.touchType === 'stylus');
  }

  function shouldPreventTouchDefault(touchList, opts) {
    const options = opts && typeof opts === 'object' ? opts : {};
    if (options.activeStroke || options.fingerDraw || options.withinPalmCooldown) {
      return true;
    }
    if (!touchList || typeof touchList.length !== 'number') return false;
    for (let i = 0; i < touchList.length; i += 1) {
      if (isStylusTouch(touchList[i])) return true;
    }
    return false;
  }

  function shouldCapturePointer(eventLike, fingerDrawEnabled, palmGuardActive) {
    if (!eventLike || typeof eventLike !== 'object') return false;
    const type = eventLike.pointerType || '';
    if (type === 'pen' || type === 'mouse') {
      if (isPenEraser(eventLike)) return true;
      return eventLike.button === 0 || eventLike.button === undefined;
    }
    if (type === 'touch') {
      if (palmGuardActive) return false;
      return Boolean(fingerDrawEnabled);
    }
    return false;
  }

  function computeTiltMultiplier(ev) {
    if (!ev || ev.pointerType !== 'pen') return 1;
    if (typeof ev.altitudeAngle === 'number' && Number.isFinite(ev.altitudeAngle)) {
      if (ev.altitudeAngle < 1.1) {
        const tiltFactor = (1.1 - Math.max(0.15, ev.altitudeAngle)) * 0.38;
        return round4(1 + Math.min(0.35, Math.max(0, tiltFactor)));
      }
      return 1;
    }
    const tx = Number(ev.tiltX);
    const ty = Number(ev.tiltY);
    if (Number.isFinite(tx) || Number.isFinite(ty)) {
      const deg = Math.hypot(Number.isFinite(tx) ? tx : 0, Number.isFinite(ty) ? ty : 0);
      if (deg > 25) {
        return round4(1 + Math.min(0.35, ((deg - 25) / 65) * 0.35));
      }
    }
    return 1;
  }

  function computeDynamicPressure(rawPressure, pointerType, velocityPxPerMs, prevPressure, tiltMultiplier) {
    const prev = Number.isFinite(Number(prevPressure)) ? clamp01(prevPressure) : 0.5;
    const vel = Number.isFinite(Number(velocityPxPerMs)) && velocityPxPerMs > 0
      ? velocityPxPerMs
      : 0;
    const tiltMult = Number.isFinite(Number(tiltMultiplier)) && Number(tiltMultiplier) > 1
      ? Number(tiltMultiplier)
      : 1;
    if (pointerType === 'pen' && Number.isFinite(Number(rawPressure)) && Number(rawPressure) > 0) {
      const curved = Math.pow(clamp01(rawPressure), 0.72);
      const velTaper = 1 - Math.min(0.18, vel * 0.06);
      const target = clamp01(curved * velTaper * tiltMult);
      return clamp01(prev + (target - prev) * 0.32);
    }
    const simTarget = clamp01(0.68 - Math.min(0.42, vel * 0.18));
    return clamp01(prev + (simTarget - prev) * 0.25);
  }

  function smoothPoint(prevPt, rawPt, streamline) {
    if (!rawPt || rawPt.length < 2) return [0, 0, 0.5];
    const rx = clamp01(rawPt[0]);
    const ry = clamp01(rawPt[1]);
    const rp = rawPt.length >= 3 && Number.isFinite(Number(rawPt[2])) ? clamp01(rawPt[2]) : 0.5;
    if (!prevPt || prevPt.length < 2) return [rx, ry, rp];
    const sl = Number.isFinite(Number(streamline))
      ? Math.max(0, Math.min(0.95, Number(streamline)))
      : 0.42;
    const factor = 1 - sl;
    const px = clamp01(prevPt[0]);
    const py = clamp01(prevPt[1]);
    const pp = prevPt.length >= 3 && Number.isFinite(Number(prevPt[2])) ? clamp01(prevPt[2]) : rp;
    return [
      clamp01(px + (rx - px) * factor),
      clamp01(py + (ry - py) * factor),
      clamp01(pp + (rp - pp) * 0.65)
    ];
  }

  function mapClientToNormalized(clientX, clientY, rect, clampToCanvas = true) {
    const r = rect || { left: 0, top: 0, width: 1, height: 1, scale: 1 };
    const w = r.width || 1;
    const h = r.height || 1;
    const scale = r.scale || 1;
    const x = (clientX - r.left) * scale / w;
    const y = (clientY - r.top) * scale / h;
    return [clampToCanvas ? clamp01(x) : x, clampToCanvas ? clamp01(y) : y];
  }

  function extractCoalescedSamples(ev) {
    if (!ev) return [];
    let raw = null;
    if (typeof ev.getCoalescedEvents === 'function') {
      try {
        const list = ev.getCoalescedEvents();
        if (list && list.length > 0) raw = list;
      } catch (_e) {
        raw = null;
      }
    }
    const source = raw && raw.length > 0 ? Array.from(raw) : [ev];
    if (source.length <= 1) return source;
    source.sort(function (a, b) {
      const ta = typeof a.timeStamp === 'number' && Number.isFinite(a.timeStamp) ? a.timeStamp : 0;
      const tb = typeof b.timeStamp === 'number' && Number.isFinite(b.timeStamp) ? b.timeStamp : 0;
      return ta - tb;
    });
    const out = [source[0]];
    for (let i = 1; i < source.length; i += 1) {
      const curr = source[i];
      const prev = out[out.length - 1];
      if (curr.clientX === prev.clientX &&
          curr.clientY === prev.clientY &&
          curr.pressure === prev.pressure) {
        continue;
      }
      out.push(curr);
    }
    return out;
  }

  function extractPredictedSamples(ev, rect, prevPressure, maxCount = 3) {
    if (!ev || ev.pointerType !== 'pen' || typeof ev.getPredictedEvents !== 'function' || !rect) {
      return [];
    }
    let preds = null;
    try {
      preds = ev.getPredictedEvents();
    } catch (_e) {
      return [];
    }
    if (!preds || preds.length === 0) return [];
    const cap = Number.isInteger(maxCount) && maxCount > 0 ? maxCount : 3;
    const pressure = Number.isFinite(Number(prevPressure)) ? clamp01(prevPressure) : 0.5;
    const out = [];
    for (let i = 0; i < preds.length && out.length < cap; i += 1) {
      const sample = preds[i];
      if (!sample || typeof sample.clientX !== 'number' || typeof sample.clientY !== 'number') continue;
      const xy = mapClientToNormalized(sample.clientX, sample.clientY, rect, false);
      if (!pointOnCanvas(xy)) break;
      out.push([xy[0], xy[1], pressure]);
    }
    return out;
  }

  function shouldAcceptSample(distPx, velPxPerMs) {
    const d = Number.isFinite(Number(distPx)) ? Number(distPx) : 0;
    const v = Number.isFinite(Number(velPxPerMs)) && Number(velPxPerMs) > 0 ? Number(velPxPerMs) : 0;
    const minDist = v < 0.15 ? 0.55 : (v > 1.0 ? 0.85 : 0.55 + ((v - 0.15) / 0.85) * 0.30);
    return d >= minDist;
  }

  function adaptiveSmoothPoint(prevPrevPt, prevPt, rawPt, velPxPerMs, opts) {
    if (!rawPt || rawPt.length < 2) return [0, 0, 0.5];
    if (!prevPt || prevPt.length < 2) {
      return [clamp01(rawPt[0]), clamp01(rawPt[1]), rawPt.length >= 3 ? clamp01(rawPt[2]) : 0.5];
    }
    const v = Number.isFinite(Number(velPxPerMs)) && Number(velPxPerMs) > 0 ? Number(velPxPerMs) : 0;
    let streamline;
    if (v < 0.25) {
      streamline = 0.14 + (v / 0.25) * 0.06;
    } else if (v <= 1.2) {
      streamline = 0.22 + ((v - 0.25) / 0.95) * 0.08;
    } else {
      streamline = Math.max(0.16, 0.22 - Math.min(0.06, (v - 1.2) * 0.03));
    }
    if (prevPrevPt && prevPrevPt.length >= 2) {
      const ux = prevPt[0] - prevPrevPt[0];
      const uy = prevPt[1] - prevPrevPt[1];
      const vx = rawPt[0] - prevPt[0];
      const vy = rawPt[1] - prevPt[1];
      const lu = Math.hypot(ux, uy);
      const lv = Math.hypot(vx, vy);
      if (lu > 1e-5 && lv > 1e-5) {
        const cos = (ux * vx + uy * vy) / (lu * lv);
        if (cos < 0.5) {
          streamline = Math.min(streamline, 0.04 + Math.max(0, cos + 0.5) * 0.04);
        }
      }
    }
    if (opts && typeof opts.maxStreamline === 'number') {
      streamline = Math.min(streamline, opts.maxStreamline);
    }
    return smoothPoint(prevPt, rawPt, streamline);
  }

  function buildStrokeOutline(pts, w, h, baseWidth) {
    if (!Array.isArray(pts) || pts.length === 0) return null;
    const safeW = Number.isFinite(Number(w)) && Number(w) > 0 ? Number(w) : 1;
    const safeH = Number.isFinite(Number(h)) && Number(h) > 0 ? Number(h) : 1;
    const bw = Number.isFinite(Number(baseWidth)) && Number(baseWidth) > 0 ? Number(baseWidth) : 2.8;

    const pxPts = [];
    for (let i = 0; i < pts.length; i += 1) {
      const p = pts[i];
      if (!Array.isArray(p) || p.length < 2) continue;
      const px = Number(p[0]) * safeW;
      const py = Number(p[1]) * safeH;
      const pr = p.length >= 3 && Number.isFinite(Number(p[2])) ? clamp01(p[2]) : 0.5;
      if (!Number.isFinite(px) || !Number.isFinite(py)) continue;
      if (pxPts.length === 0 || Math.hypot(px - pxPts[pxPts.length - 1].x, py - pxPts[pxPts.length - 1].y) >= 0.2) {
        pxPts.push({ x: px, y: py, p: pr });
      }
    }
    if (pxPts.length === 0) return null;
    if (pxPts.length === 1) {
      const r0 = Math.max(0.7, bw * (0.45 + 0.85 * pxPts[0].p) * 0.5);
      return { kind: 'dot', x: pxPts[0].x, y: pxPts[0].y, r: r0 };
    }

    const segLengths = [];
    let totalLength = 0;
    for (let i = 1; i < pxPts.length; i += 1) {
      const len = Math.hypot(pxPts[i].x - pxPts[i - 1].x, pxPts[i].y - pxPts[i - 1].y);
      segLengths.push(len);
      totalLength += len;
    }

    const left = [];
    const right = [];
    let accLen = 0;
    const taperLen = Math.min(10, totalLength * 0.16);

    for (let i = 0; i < pxPts.length; i += 1) {
      if (i > 0) accLen += segLengths[i - 1];
      const curr = pxPts[i];
      let tx = 0;
      let ty = 0;
      let count = 0;

      if (i > 0) {
        const dx0 = curr.x - pxPts[i - 1].x;
        const dy0 = curr.y - pxPts[i - 1].y;
        const l0 = Math.hypot(dx0, dy0);
        if (l0 > 1e-6) {
          tx += dx0 / l0;
          ty += dy0 / l0;
          count += 1;
        }
      }
      if (i < pxPts.length - 1) {
        const dx1 = pxPts[i + 1].x - curr.x;
        const dy1 = pxPts[i + 1].y - curr.y;
        const l1 = Math.hypot(dx1, dy1);
        if (l1 > 1e-6) {
          tx += dx1 / l1;
          ty += dy1 / l1;
          count += 1;
        }
      }

      let tMag = Math.hypot(tx, ty);
      if (tMag < 1e-4) {
        if (i < pxPts.length - 1) {
          tx = pxPts[i + 1].x - curr.x;
          ty = pxPts[i + 1].y - curr.y;
        } else {
          tx = curr.x - pxPts[i - 1].x;
          ty = curr.y - pxPts[i - 1].y;
        }
        tMag = Math.hypot(tx, ty) || 1;
      }
      const nx = -ty / tMag;
      const ny = tx / tMag;

      let taper = 1;
      if (totalLength > 6 && taperLen > 0) {
        const startT = Math.min(1, accLen / taperLen);
        const endT = Math.min(1, (totalLength - accLen) / taperLen);
        taper = 0.72 + 0.28 * Math.min(startT, endT);
      }
      const r = Math.max(0.55, bw * (0.38 + 0.88 * curr.p) * taper * 0.5);
      left.push({ x: curr.x + nx * r, y: curr.y + ny * r, r: r });
      right.push({ x: curr.x - nx * r, y: curr.y - ny * r, r: r });
    }

    const startCap = { x: pxPts[0].x, y: pxPts[0].y, r: left[0].r };
    const lastIdx = left.length - 1;
    const endCap = { x: pxPts[lastIdx].x, y: pxPts[lastIdx].y, r: left[lastIdx].r };

    // Build ONE continuous closed path (no overlapping cap fills on translucent ink)
    const outline = [];
    for (let i = 0; i < left.length; i += 1) {
      outline.push({ x: left[i].x, y: left[i].y });
    }
    const endAngleLeft = Math.atan2(left[lastIdx].y - endCap.y, left[lastIdx].x - endCap.x);
    for (let k = 1; k <= 5; k += 1) {
      const ang = endAngleLeft - (Math.PI * k) / 6;
      outline.push({
        x: endCap.x + Math.cos(ang) * endCap.r,
        y: endCap.y + Math.sin(ang) * endCap.r
      });
    }
    for (let i = right.length - 1; i >= 0; i -= 1) {
      outline.push({ x: right[i].x, y: right[i].y });
    }
    const startAngleRight = Math.atan2(right[0].y - startCap.y, right[0].x - startCap.x);
    for (let k = 1; k <= 5; k += 1) {
      const ang = startAngleRight - (Math.PI * k) / 6;
      outline.push({
        x: startCap.x + Math.cos(ang) * startCap.r,
        y: startCap.y + Math.sin(ang) * startCap.r
      });
    }

    return {
      kind: 'ribbon',
      outline: outline,
      left: left,
      right: right,
      startCap: startCap,
      endCap: endCap
    };
  }

  function clampDockPosition(x, y, dockW, dockH, viewW, viewH, margin) {
    const m = Number.isFinite(Number(margin)) ? Math.max(0, Number(margin)) : 12;
    const dw = Number.isFinite(Number(dockW)) && dockW > 0 ? Number(dockW) : 160;
    const dh = Number.isFinite(Number(dockH)) && dockH > 0 ? Number(dockH) : 44;
    const vw = Number.isFinite(Number(viewW)) && viewW > 0 ? Number(viewW) : 820;
    const vh = Number.isFinite(Number(viewH)) && viewH > 0 ? Number(viewH) : 1024;
    const maxX = Math.max(m, vw - dw - m);
    const maxY = Math.max(m, vh - dh - m);
    const nx = Number.isFinite(Number(x)) ? Number(x) : m;
    const ny = Number.isFinite(Number(y)) ? Number(y) : maxY;
    return {
      x: Math.round(Math.max(m, Math.min(maxX, nx))),
      y: Math.round(Math.max(m, Math.min(maxY, ny)))
    };
  }

  function cloneStrokeWithPoints(stroke, points) {
    return {
      id: stroke.id,
      color: stroke.color,
      mode: stroke.mode || 'pen',
      width: stroke.width,
      points: points
    };
  }

  function beautifyStroke(stroke, opts) {
    if (!stroke || !Array.isArray(stroke.points) || stroke.points.length === 0) {
      return stroke;
    }
    const mode = stroke.mode || 'pen';
    if (mode !== 'pen' || stroke.points.length < 3) {
      return cloneStrokeWithPoints(stroke, stroke.points.map(function (p) { return p.slice(); }));
    }

    const options = opts && typeof opts === 'object' ? opts : {};
    const pts = stroke.points;
    let pathLen = 0;
    let minY = pts[0][1];
    let maxY = pts[0][1];
    let sumP = pts[0][2] !== undefined ? pts[0][2] : 0.5;
    for (let i = 1; i < pts.length; i += 1) {
      pathLen += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
      if (pts[i][1] < minY) minY = pts[i][1];
      if (pts[i][1] > maxY) maxY = pts[i][1];
      sumP += pts[i][2] !== undefined ? pts[i][2] : 0.5;
    }

    const first = pts[0];
    const last = pts[pts.length - 1];
    const chordLen = Math.hypot(last[0] - first[0], last[1] - first[1]);

    // 1. Smart straight-line / axis snap for underlines, fraction bars & axes
    if (options.snapLines !== false && pts.length >= 4 && pathLen >= 0.04 && chordLen / pathLen >= 0.965) {
      let sx = first[0];
      let sy = first[1];
      let ex = last[0];
      let ey = last[1];
      const dx = ex - sx;
      const dy = ey - sy;
      if (Math.abs(dy) <= chordLen * 0.07) {
        const avgY = clamp01((sy + ey) * 0.5);
        sy = avgY;
        ey = avgY;
      } else if (Math.abs(dx) <= chordLen * 0.07) {
        const avgX = clamp01((sx + ex) * 0.5);
        sx = avgX;
        ex = avgX;
      }
      const avgP = clamp01(sumP / pts.length);
      const snapped = [];
      for (let k = 0; k <= 4; k += 1) {
        const t = k / 4;
        snapped.push([clamp01(sx + (ex - sx) * t), clamp01(sy + (ey - sy) * t), avgP]);
      }
      return cloneStrokeWithPoints(stroke, snapped);
    }

    // 2. Identify sharp vertices (> ~70 deg turn over non-trivial span) so corners stay crisp
    const corners = new Set();
    for (let i = 2; i < pts.length - 2; i += 1) {
      const ux = pts[i][0] - pts[i - 2][0];
      const uy = pts[i][1] - pts[i - 2][1];
      const vx = pts[i + 2][0] - pts[i][0];
      const vy = pts[i + 2][1] - pts[i][1];
      const lu = Math.hypot(ux, uy);
      const lv = Math.hypot(vx, vy);
      if (lu >= 0.005 && lv >= 0.005) {
        const cos = (ux * vx + uy * vy) / (lu * lv);
        if (cos < 0.35) {
          corners.add(i);
        }
      }
    }

    // Corner-preserving Chaikin corner-cutting (2 passes)
    let curr = pts.map(function (p, idx) {
      return [p[0], p[1], p.length >= 3 ? p[2] : 0.5, corners.has(idx)];
    });
    for (let pass = 0; pass < 2; pass += 1) {
      if (curr.length < 3) break;
      const next = [[curr[0][0], curr[0][1], curr[0][2], true]];
      for (let i = 0; i < curr.length - 1; i += 1) {
        const a = curr[i];
        const b = curr[i + 1];
        if (a[3] && i > 0) {
          next.push([a[0], a[1], a[2], true]);
        }
        next.push([
          0.75 * a[0] + 0.25 * b[0],
          0.75 * a[1] + 0.25 * b[1],
          0.75 * a[2] + 0.25 * b[2],
          false
        ]);
        next.push([
          0.25 * a[0] + 0.75 * b[0],
          0.25 * a[1] + 0.75 * b[1],
          0.25 * a[2] + 0.75 * b[2],
          false
        ]);
      }
      const tail = curr[curr.length - 1];
      next.push([tail[0], tail[1], tail[2], true]);
      curr = next;
    }

    // Compact closely packed samples while keeping pinned corners
    const compact = [curr[0]];
    for (let i = 1; i < curr.length - 1; i += 1) {
      const prev = compact[compact.length - 1];
      const dist = Math.hypot(curr[i][0] - prev[0], curr[i][1] - prev[1]);
      if (curr[i][3] || dist >= 0.0025) {
        compact.push(curr[i]);
      }
    }
    compact.push(curr[curr.length - 1]);

    // Smooth pressure ripples along stroke
    const smoothOut = [];
    for (let i = 0; i < compact.length; i += 1) {
      let pVal = compact[i][2];
      if (i > 0 && i < compact.length - 1) {
        pVal = 0.25 * compact[i - 1][2] + 0.5 * compact[i][2] + 0.25 * compact[i + 1][2];
      }
      smoothOut.push([clamp01(compact[i][0]), clamp01(compact[i][1]), clamp01(pVal)]);
    }

    // 3. Gentle slant regularization on tall letter/word strokes
    const height = maxY - minY;
    if (options.normalizeSlant !== false && height >= 0.025 && smoothOut.length >= 6) {
      let cx = 0;
      let cy = 0;
      for (let i = 0; i < smoothOut.length; i += 1) {
        cx += smoothOut[i][0];
        cy += smoothOut[i][1];
      }
      cx /= smoothOut.length;
      cy /= smoothOut.length;
      let covXY = 0;
      let varY = 0;
      for (let i = 0; i < smoothOut.length; i += 1) {
        const dx = smoothOut[i][0] - cx;
        const dy = smoothOut[i][1] - cy;
        covXY += dx * dy;
        varY += dy * dy;
      }
      if (varY > 1e-6) {
        const rawShear = -(covXY / varY) * 0.28;
        const shear = Math.max(-0.16, Math.min(0.16, rawShear));
        if (Math.abs(shear) >= 0.015) {
          for (let i = 0; i < smoothOut.length; i += 1) {
            const dy = smoothOut[i][1] - cy;
            smoothOut[i][0] = clamp01(smoothOut[i][0] + dy * shear);
          }
        }
      }
    }

    return cloneStrokeWithPoints(stroke, smoothOut);
  }

  function beautifyAllStrokes(strokes) {
    if (!Array.isArray(strokes) || strokes.length === 0) return [];
    const refined = strokes.map(function (st) {
      return beautifyStroke(st);
    });

    const stats = refined.map(function (st, idx) {
      const pts = st.points || [];
      let minX = Infinity;
      let maxX = -Infinity;
      let minY = Infinity;
      let maxY = -Infinity;
      let sumX = 0;
      for (let i = 0; i < pts.length; i += 1) {
        if (pts[i][0] < minX) minX = pts[i][0];
        if (pts[i][0] > maxX) maxX = pts[i][0];
        if (pts[i][1] < minY) minY = pts[i][1];
        if (pts[i][1] > maxY) maxY = pts[i][1];
        sumX += pts[i][0];
      }
      return {
        idx: idx,
        mode: st.mode || 'pen',
        avgX: pts.length > 0 ? sumX / pts.length : 0,
        minY: minY,
        maxY: maxY,
        minX: minX,
        maxX: maxX,
        height: maxY - minY
      };
    });

    // Group pen strokes into horizontal writing lines & gently level baseline drift
    const candidates = stats
      .filter(function (s) { return s.mode === 'pen' && s.height >= 0.012 && s.height <= 0.16; })
      .sort(function (a, b) { return a.maxY - b.maxY; });

    const lines = [];
    for (let i = 0; i < candidates.length; i += 1) {
      const item = candidates[i];
      if (lines.length === 0) {
        lines.push([item]);
        continue;
      }
      const curLine = lines[lines.length - 1];
      const lineMeanY = curLine.reduce(function (acc, c) { return acc + c.maxY; }, 0) / curLine.length;
      if (Math.abs(item.maxY - lineMeanY) <= 0.055) {
        curLine.push(item);
      } else {
        lines.push([item]);
      }
    }

    for (let l = 0; l < lines.length; l += 1) {
      const grp = lines[l];
      if (grp.length < 3) continue;
      let minGx = Infinity;
      let maxGx = -Infinity;
      let sumX = 0;
      let sumY = 0;
      let sumXY = 0;
      let sumXX = 0;
      for (let i = 0; i < grp.length; i += 1) {
        if (grp[i].minX < minGx) minGx = grp[i].minX;
        if (grp[i].maxX > maxGx) maxGx = grp[i].maxX;
        sumX += grp[i].avgX;
        sumY += grp[i].maxY;
        sumXY += grp[i].avgX * grp[i].maxY;
        sumXX += grp[i].avgX * grp[i].avgX;
      }
      if (maxGx - minGx < 0.12) continue;
      const n = grp.length;
      const denom = n * sumXX - sumX * sumX;
      if (Math.abs(denom) < 1e-8) continue;
      const slope = (n * sumXY - sumX * sumY) / denom;
      if (Math.abs(slope) > 0.16) continue;
      const intercept = (sumY - slope * sumX) / n;
      const targetY = sumY / n;

      for (let i = 0; i < grp.length; i += 1) {
        const item = grp[i];
        const expectedY = slope * item.avgX + intercept;
        let deltaY = (targetY - expectedY) * 0.55;
        if (item.minY + deltaY < 0.01) deltaY = 0.01 - item.minY;
        if (item.maxY + deltaY > 0.99) deltaY = 0.99 - item.maxY;
        const targetStroke = refined[item.idx];
        targetStroke.points = targetStroke.points.map(function (pt) {
          return [pt[0], clamp01(pt[1] + deltaY), pt[2]];
        });
      }
    }

    return refined;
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

  function readStoredValue(storage, key) {
    try {
      return storage && typeof storage.getItem === 'function' ? storage.getItem(key) : undefined;
    } catch (_err) {
      return undefined;
    }
  }

  function parseStoredRecord(raw, lessonId, contentHash) {
    try {
      return sanitizeRecord(raw ? JSON.parse(raw) : null, lessonId, contentHash);
    } catch (_err) {
      return createEmptyRecord(lessonId, contentHash);
    }
  }

  function readRecordFromStorage(storage, lessonId, contentHash) {
    return parseStoredRecord(readStoredValue(storage, storageKeyForLesson(lessonId)), lessonId, contentHash);
  }

  function writeRecordToStorage(storage, record) {
    return saveStoredRecord(storage, record, record && storageKeyForLesson(record.lessonId)) !== undefined;
  }

  function saveStoredRecord(storage, record, key) {
    if (!storage || typeof storage.setItem !== 'function' || !record) return undefined;
    try {
      const updatedAt = new Date().toISOString();
      const raw = JSON.stringify({ ...record, updatedAt });
      storage.setItem(key, raw);
      record.updatedAt = updatedAt;
      return raw;
    } catch (_err) {
      return undefined;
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
    const candidates = mainEl.querySelectorAll('p, .eq-block, .callout-math, .callout-fund, figure.sci-fig, figure.slide-fig');
    const blocks = [];
    const counters = new Map();

    for (let i = 0; i < candidates.length; i += 1) {
      const el = candidates[i];
      if (el.closest(EXCLUDED_ANCESTOR_SELECTOR)) continue;

      const isParagraph = el.tagName === 'P';
      if (isParagraph && el.closest('.eq-block, .callout-math, .callout-fund, figure.sci-fig, figure.slide-fig')) {
        continue;
      }

      const kind = el.matches('figure.sci-fig, figure.slide-fig')
        ? 'figure'
        : (el.matches('.eq-block, .callout-math') ? 'equation' : 'paragraph');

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

  // Shared 24px line icons. Keep the text as the accessible name and fallback.
  const toolPaths = {
    home: 'M3 10 12 3l9 7v11h-7v-7h-4v7H3z',
    book: 'M12 6Q8 3 2 5v14q6-2 10 1 4-3 10-1V5q-6-2-10 1v14',
    slides: 'M3 4h18v13H3z M12 17v4M8 21h8M7 9h10M7 12h6',
    search: 'M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 1 1 15 0 M16 16l5 5',
    progress: 'M4 20v-6M12 20V9M20 20V4',
    print: 'M6 8V3h12v5 M6 17H2V8h20v9h-4M6 14h12v7H6z M17 11h1',
    moon: 'M21 14A9 9 0 0 1 10 3a9 9 0 1 0 11 11z',
    sun: 'M17 12a5 5 0 1 1-10 0 5 5 0 1 1 10 0 M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1 1m12 12 1 1M5 19l1-1M18 6l1-1',
    sources: 'M3 6V4h7l2 3h9v13H3z',
    pencil: 'M4 16 16.5 3.5a2.8 2.8 0 0 1 4 4L8 20l-5 1z M14.5 5.5l4 4 M13 21h8',
    markup: 'M4 4h16M4 9h11M4 14h6M4 19h4 M12 17l7-7 3 3-7 7-4 1z',
    sticky: 'M14 21H6a3 3 0 0 1-3-3V6a3 3 0 0 1 3-3h12a3 3 0 0 1 3 3v8z M14 21v-5a2 2 0 0 1 2-2h5 M7 8h10M7 12h5',
    marker: 'M5 14 16 3l5 5-11 11z M6 15l-3 5h6l1-1 M12 7l5 5 M13 21h8',
    underline: 'M6 3v8a6 6 0 0 0 12 0V3 M4 21h16',
    star: 'M12 3l3 6 6.5 1-4.8 4.6 1.2 6.5-5.9-3.2-5.9 3.2 1.2-6.5L2.5 10 9 9z',
    eraser: 'M3.5 14.5 13 5a2 2 0 0 1 2.8 0l4.2 4.2a2 2 0 0 1 0 2.8L12 20H7.5l-4-4a1.1 1.1 0 0 1 0-1.5z M9 9l6 6 M12 20h9',
    select: 'M3 8V5a2 2 0 0 1 2-2h3 M12 3h4 M20 4q1 0 1 2v3 M3 12v4 M4 20q0 1 2 1h3 M12 11l9 4-4 2-2 4z',
    undo: 'M9 5 3 11l6 6 M3 11h11a6 6 0 0 1 6 6v2',
    redo: 'M15 5l6 6-6 6 M21 11H10a6 6 0 0 0-6 6v2',
    eye: 'M2 12Q12-3 22 12 12 27 2 12z M15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
    list: 'M4 6h1m4 0h11M4 12h1m4 0h11M4 18h1m4 0h11',
    more: 'M5 12h.2M12 12h.2M19 12h.2',
    style: 'M3 7h3m6 0h9M3 17h9m6 0h3 M12 7a3 3 0 1 1-6 0 3 3 0 1 1 6 0 M18 17a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
    up: 'M4 4h16 M12 21V9m-6 6 6-6 6 6',
    down: 'M4 20h16 M12 3v12m-6-6 6 6 6-6',
    expand: 'M4 10V4h6M14 4h6v6M20 14v6h-6M10 20H4v-6',
    compact: 'M4 10h6V4M14 4v6h6M20 14h-6v6M10 20v-6H4',
    done: 'M4 12l5 5L20 6',
    close: 'M6 6l12 12M18 6 6 18'
  };

  function toolIcon(button, icon, label) {
    const doc = button.ownerDocument;
    const name = label || button.getAttribute('aria-label') || button.textContent;
    if (!doc?.createElementNS) {
      button.textContent = name;
      return;
    }
    if (button.dataset.icon === icon && button.title === name) return;
    button.title = name;
    button.setAttribute('aria-label', name);
    button.dataset.icon = icon;
    const ns = 'http://www.w3.org/2000/svg';
    const svg = doc.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    const path = doc.createElementNS(ns, 'path');
    path.setAttribute('d', toolPaths[icon]);
    svg.appendChild(path);
    button.replaceChildren(svg, createEl(doc, 'span', { class: 'annot-icon-label' }, name));
  }

  function navigationIcons(doc) {
    if (!doc.createElementNS) return;
    const icons = new Map([
      ['Home', 'home'], ['Close', 'close'], ['Course Hub', 'book'], ['Progress', 'progress'],
      ['Search', 'search'], ['Course search', 'search'], ['Print / PDF', 'print'],
      ['Exam Q&A', 'markup'], ['Report', 'book'], ['Slides', 'slides'], ['Fundamentals primer', 'book'],
      ['Source references', 'sources'], ['Exam Prep', 'markup']
    ]);
    const short = { 'Fundamentals primer': 'Primer', 'Source references': 'Sources', 'Course Hub': 'Course', 'Print / PDF': 'Print' };
    doc.querySelectorAll('.semester-menu, .course-heading .action, .course-mini-link, .main-menu-close, .main-menu-quick > :not(#theme-toggle), .main-menu-modes a').forEach(button => {
      const name = button.textContent.trim();
      if (!icons.has(name)) return;
      toolIcon(button, icons.get(name), name);
      if (short[name]) button.lastChild.textContent = short[name];
    });
    const manage = doc.querySelector('.semester-manage-btn');
    if (manage) {
      const syncManage = () => {
        const active = manage.getAttribute('aria-pressed') === 'true';
        toolIcon(manage, active ? 'done' : 'style', active ? 'Done' : 'Manage');
      };
      syncManage();
      manage.addEventListener('click', syncManage);
    }
    const theme = doc.querySelector('.main-menu-quick #theme-toggle');
    if (theme) {
      const sync = () => {
        const dark = theme.getAttribute('aria-pressed') === 'true';
        toolIcon(theme, dark ? 'sun' : 'moon', dark ? 'Light' : 'Dark');
      };
      sync();
      new MutationObserver(sync).observe(theme, { attributes: true, attributeFilter: ['aria-pressed'] });
    }
  }

  /* --- Course Sticky Notes --- */

  function stickyTargets(main, blocks) {
    const targets = new Map();
    const describedBlocks = new Map(blocks.map((block) => [block.el, block]));
    const headings = main.querySelectorAll('h1, h2, h3, h4, [data-annot-id]');
    for (const element of headings) {
      if (element.closest('nav, aside, details, [hidden], button, .report-quiz')) continue;
      const block = describedBlocks.get(element);
      const label = normalizeText(block ? block.text : element.textContent).slice(0, 100);
      if (!label) continue;
      const hash = block ? block.hash : fnv1aHex(normalizeText(element.textContent));
      const key = block ? 'block:' + block.id : 'heading:' + (element.id || hash);
      let anchor = key;
      for (let suffix = 2; targets.has(anchor); suffix += 1) anchor = key + ':' + suffix;
      targets.set(anchor, { anchor, hash, element, label });
    }
    return targets;
  }

  function validStickyPin(pin) {
    return pin === undefined || (pin !== null && typeof pin === 'object' &&
      typeof pin.page === 'string' && pin.page.length > 0 && pin.page.length <= 256 &&
      typeof pin.anchor === 'string' && pin.anchor.length > 0 && pin.anchor.length <= 512 &&
      typeof pin.hash === 'string' && /^[a-f0-9]{8}$/.test(pin.hash));
  }

  function mountCourseNotes(doc, win, main, storage, placement, annotRoot, blocks, onOpen) {
    const lesson = main.getAttribute('data-lesson-id') || '';
    const stableCourse = main.getAttribute('data-course-id');
    const course = stableCourse || lesson.split(':')[0];
    if (!/^[a-z0-9][a-z0-9-]{0,119}$/.test(course)) return null;
    const hubHash = '#course-sticky-notes';
    const location = win.location;
    if (!lesson && stableCourse && location && location.protocol === 'file:' &&
        !location.pathname.endsWith('/index.html')) {
      // Some browsers assign a different localStorage area to every file URL.
      // Use the canonical course hub in every offline entry point.
      const link = createEl(doc, 'a', {
        href: 'index.html' + hubHash, class: 'annot-btn annot-course-notes-toggle'
      }, 'Course notes');
      if ((placement.classList.contains('annot-bar') || placement.classList.contains('actions'))) toolIcon(link, 'sticky');
      placement.appendChild(link);
      return null;
    }

    const storageKey = 'efestudy-course-notes-v1:' + course;
    const targets = lesson ? stickyTargets(main, blocks) : new Map();
    const stickySlots = new Map();
    const apiBase = '/api/course-notes/';
    const notesPath = 'notes?course=' + encodeURIComponent(course);
    const accountEnabled = win.location && /^https?:$/.test(win.location.protocol) &&
      doc.querySelector('meta[name="efestudy-note-accounts"][content="enabled"]');
    const noteLimit = 32;
    const textLimit = 2000;
    const button = (text, attrs) => createEl(doc, 'button', {
      type: 'button', class: 'annot-btn', ...attrs
    }, text);
    const append = (parent, ...children) => children.forEach((child) => parent.appendChild(child));
    const toggle = button('Course notes', {
      class: 'annot-btn annot-course-notes-toggle',
      'aria-controls': 'annot-course-notes', 'aria-expanded': 'false'
    });
    const panel = createEl(doc, 'section', {
      id: 'annot-course-notes', class: 'annot-course-notes', hidden: true,
      'aria-labelledby': 'annot-course-notes-title'
    });
    const header = createEl(doc, 'div', { class: 'annot-course-note-actions' });
    const title = createEl(doc, 'h2', { id: 'annot-course-notes-title' }, 'Course notes');
    const close = button('Close', { 'aria-label': 'Close course notes' });
    toolIcon(close, 'close');
    if ((placement.classList.contains('annot-bar') || placement.classList.contains('actions'))) toolIcon(toggle, 'sticky');
    append(header, title, close);

    const scope = createEl(doc, 'div', {
      class: 'annot-course-note-actions', role: 'group', 'aria-label': 'Notes storage',
      hidden: !accountEnabled
    });
    const device = button('Device', { 'aria-pressed': 'true' });
    const account = button('Synced', { 'aria-pressed': 'false' });
    append(scope, device, account);

    const status = createEl(doc, 'p', { role: 'status' });
    const actions = createEl(doc, 'div', { class: 'annot-course-note-actions' });
    const add = button('New note');
    const reload = button('Reload notes', { hidden: true });
    append(actions, add, reload);
    if (lesson && location?.protocol === 'file:') {
      actions.appendChild(createEl(doc, 'a', {
        href: 'index.html' + hubHash, class: 'annot-btn'
      }, 'Course notes library'));
    }
    const list = createEl(doc, 'ul', { class: 'annot-course-note-list', 'aria-label': 'Saved notes' });
    const editor = createEl(doc, 'form', { class: 'annot-course-note-editor', hidden: true });
    const field = createEl(doc, 'textarea', {
      id: 'annot-course-note-text', maxlength: textLimit, rows: 4, required: true
    });
    const positionRow = createEl(doc, 'div', { class: 'annot-sticky-position', hidden: !targets.size });
    const position = createEl(doc, 'select', { id: 'annot-sticky-position' });
    append(positionRow, createEl(doc, 'label', { for: 'annot-sticky-position' }, 'Place on page'), position);
    const editActions = createEl(doc, 'div', { class: 'annot-course-note-actions' });
    const save = createEl(doc, 'button', {
      type: 'submit', class: 'annot-btn annot-btn--primary'
    }, 'Save');
    const remove = button('Delete', { class: 'annot-btn annot-btn--danger' });
    const cancel = button('Cancel');
    const bullet = button('Bullet', { 'aria-label': 'Add a bullet to the current line' });
    append(editActions, save, bullet, remove, cancel);
    append(editor, createEl(doc, 'label', { for: 'annot-course-note-text' }, 'Note'), field, positionRow, editActions);
    append(panel, header, scope, status, actions, list, editor);
    placement.appendChild(toggle);
    annotRoot.appendChild(panel);
    const ghost = createEl(doc, 'div', { class: 'annot-sticky-ghost', 'aria-hidden': 'true', hidden: true });
    annotRoot.appendChild(ghost);
    const pageStatus = createEl(doc, 'span', { class: 'annot-sticky-announcement', role: 'status' });
    annotRoot.appendChild(pageStatus);

    let activeScope = accountEnabled ? 'account' : 'device';
    let accountId = '';
    let notes = null;
    let deviceSnapshot = null;
    let editingId = null;
    let originalText = '';
    let originalPosition = '';
    let drag = null;
    let busy = false;
    let reloadNeeded = false;
    let sessionNotice = false;
    let checkingSession = false;
    let sessionChannel = null;
    try {
      if (accountEnabled && typeof win.BroadcastChannel === 'function') {
        sessionChannel = new win.BroadcastChannel('efestudy-note-session');
      }
    } catch (_error) {
      // Session revalidation on focus remains available when channels are blocked.
    }

    function unsaved() {
      return !editor.hidden && (field.value !== originalText || position.value !== originalPosition);
    }

    function mayDiscard() {
      return !unsaved() || win.confirm('Discard the unsaved course note?');
    }

    function clearEditor() {
      originalText = '';
      originalPosition = '';
      field.value = '';
      editingId = null;
      editor.hidden = true;
    }

    function updateControls() {
      const onAccount = activeScope === 'account';
      device.setAttribute('aria-pressed', String(!onAccount));
      account.setAttribute('aria-pressed', String(onAccount));
      device.disabled = busy;
      account.disabled = busy;
      add.hidden = !notes;
      add.disabled = busy || reloadNeeded || Boolean(notes && notes.notes.length >= noteLimit);
      reload.hidden = !reloadNeeded;
      reload.disabled = busy;
      field.readOnly = busy;
      position.disabled = busy || reloadNeeded;
      save.disabled = remove.disabled = busy || !notes || reloadNeeded;
      bullet.disabled = busy || !notes || reloadNeeded;
      cancel.disabled = busy;
      for (const control of annotRoot.querySelectorAll('.annot-sticky-edit, .annot-sticky-handle')) {
        control.disabled = busy || reloadNeeded;
      }
      for (const slot of stickySlots.values()) {
        for (const control of slot.querySelectorAll('button')) control.disabled = busy || reloadNeeded;
      }
    }

    function findTarget(pin) {
      if (pin?.page !== lesson) return null;
      const exact = targets.get(pin.anchor);
      if (exact?.hash === pin.hash) return exact;
      const matches = Array.from(targets.values()).filter((target) => target.hash === pin.hash);
      return matches.length === 1 ? matches[0] : null;
    }

    function visibleTarget(target) {
      return target.element.getClientRects().length > 0;
    }

    function editNote(note) {
      if (!mayDiscard()) return;
      editingId = note ? note.id : null;
      originalText = note ? note.text : '';
      field.value = originalText;
      const prior = findTarget(note?.pin);
      position.replaceChildren(createEl(doc, 'option', { value: '' }, 'Unpinned'));
      if (note?.pin && !prior) {
        position.appendChild(createEl(doc, 'option', { value: '__keep' },
          note.pin.page === lesson ? 'Keep saved placement' : 'Keep placement on its page'));
      }
      for (const target of targets.values()) {
        if (target === prior || visibleTarget(target)) {
          position.appendChild(createEl(doc, 'option', { value: target.anchor }, target.label));
        }
      }
      originalPosition = prior?.anchor || (note?.pin ? '__keep' : '');
      position.value = originalPosition;
      remove.hidden = !note;
      editor.hidden = false;
      field.focus();
    }

    function dropTarget(x, y) {
      const hit = doc.elementFromPoint(x, y);
      const pinned = hit?.closest('.annot-sticky-slot');
      if (pinned && targets.has(pinned.dataset.anchor)) return targets.get(pinned.dataset.anchor);
      let best = null;
      let distance = 84;
      for (const target of targets.values()) {
        const bounds = target.element.getBoundingClientRect();
        if (!bounds.width && !bounds.height) continue;
        if (x < bounds.left - 52 || x > bounds.right + 52) continue;
        const gap = Math.max(bounds.top - y, y - bounds.bottom, 0);
        if (gap < distance) {
          best = target;
          distance = gap;
          if (!gap) break;
        }
      }
      return best;
    }

    function cancelDrag() {
      if (!drag) return;
      if (drag.frame != null) win.cancelAnimationFrame(drag.frame);
      drag.target?.element.classList.remove('annot-sticky-target');
      drag = null;
      ghost.hidden = true;
      panel.classList.remove('annot-sticky-dragging');
    }

    function previewDrag() {
      drag.frame = null;
      const target = dropTarget(drag.x, drag.y);
      const view = win.visualViewport;
      const scale = view?.scale || 1;
      const x = (drag.x - (view?.offsetLeft || 0)) * scale;
      const y = (drag.y - (view?.offsetTop || 0)) * scale;
      // Flip the preview near the screen edges so the grip stays visible.
      const left = x + 14 + drag.width <= (view ? view.width * scale : win.innerWidth) ? x + 14 : Math.max(0, x - drag.width - 14);
      const top = y + 13 + drag.height <= (view ? view.height * scale : win.innerHeight) ? y + 13 : Math.max(0, y - drag.height - 13);
      ghost.style.transform = 'translate(' + left + 'px, ' + top + 'px)';
      if (target !== drag.target) {
        drag.target?.element.classList.remove('annot-sticky-target');
        target?.element.classList.add('annot-sticky-target');
        drag.target = target;
      }
    }

    function startDrag(handle, note) {
      handle.addEventListener('pointerdown', (event) => {
        if (busy || reloadNeeded || drag || event.button !== 0 || !event.isPrimary) return;
        try {
          handle.setPointerCapture(event.pointerId);
        } catch (_error) {
          return;
        }
        drag = { id: event.pointerId, x: event.clientX, y: event.clientY, target: null, moved: false };
      });
      handle.addEventListener('pointermove', (event) => {
        if (drag?.id !== event.pointerId) return;
        if (!drag.moved) {
          if (Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < 6) return;
          drag.moved = true;
          panel.classList.add('annot-sticky-dragging');
          ghost.textContent = note.text;
          ghost.hidden = false;
          drag.width = ghost.offsetWidth;
          drag.height = ghost.offsetHeight;
        }
        drag.x = event.clientX;
        drag.y = event.clientY;
        if (drag.frame == null) drag.frame = win.requestAnimationFrame(previewDrag);
      });
      handle.addEventListener('pointerup', (event) => {
        if (drag?.id !== event.pointerId) return;
        const target = drag.moved ? dropTarget(event.clientX, event.clientY) : null;
        const moved = drag.moved;
        cancelDrag();
        // A click following a pointer drag must not reopen the editor.
        if (moved) {
          handle.addEventListener('click', (click) => click.stopImmediatePropagation(),
            { capture: true, once: true });
        }
        if (!target || busy || reloadNeeded || !notes) return;
        const pin = { page: lesson, anchor: target.anchor, hash: target.hash };
        const updated = notes.notes.map((item) => item.id === note.id ? { ...item, pin } : item);
        void saveNotes(updated, 'Note pinned.', false).then((saved) => {
          if (!saved) return;
          // A later text save must keep the placement just saved by dragging.
          if (editingId === note.id) {
            if (!Array.from(position.options).some(option => option.value === target.anchor)) {
              position.appendChild(createEl(doc, 'option', { value: target.anchor }, target.label));
            }
            position.value = originalPosition = target.anchor;
          }
          if (!unsaved()) setOpen(false, false);
        });
      });
      const cancelPointer = (event) => {
        if (drag?.id === event.pointerId) cancelDrag();
      };
      handle.addEventListener('pointercancel', cancelPointer);
      handle.addEventListener('lostpointercapture', cancelPointer);
    }

    function stickyCard(note, onPage) {
      const card = createEl(doc, onPage ? 'article' : 'li', { class: 'annot-sticky-card' });
      const open = button(note.text, { class: 'annot-btn annot-sticky-edit' });
      open.addEventListener('click', () => {
        if (onPage && panel.hidden) setOpen(true, true, false);
        editNote(note);
      });
      card.appendChild(open);
      if (targets.size) {
        const handle = button('⠿', {
          class: 'annot-btn annot-sticky-handle',
          'aria-label': 'Move sticky note',
          title: 'Drag to place, or click to choose a location'
        });
        handle.addEventListener('click', () => {
          if (onPage && panel.hidden) setOpen(true, true, false);
          editNote(note);
          if (!editor.hidden) position.focus();
        });
        startDrag(handle, note);
        card.appendChild(handle);
      }
      return card;
    }

    function showNotes() {
      list.replaceChildren();
      cancelDrag();
      for (const slot of stickySlots.values()) slot.remove();
      stickySlots.clear();
      if (sessionNotice && !busy) {
        sessionNotice = false;
        if (!panel.hidden || targets.size) {
          void loadNotes('account');
          return;
        }
      }
      for (const note of notes ? notes.notes : []) {
        list.appendChild(stickyCard(note, false));
        const target = findTarget(note.pin);
        if (!target) continue;
        if (!stickySlots.has(target.anchor)) {
          const slot = createEl(doc, 'div', { class: 'annot-sticky-slot', 'data-anchor': target.anchor });
          target.element.after(slot);
          stickySlots.set(target.anchor, slot);
        }
        stickySlots.get(target.anchor).appendChild(stickyCard(note, true));
      }
      updateControls();
    }

    function checkNotes(value) {
      if (!value || !Number.isSafeInteger(value.version) || value.version < 0 ||
          !Array.isArray(value.notes) || value.notes.length > noteLimit) {
        throw new Error('Invalid notes document');
      }
      const ids = new Set();
      for (const note of value.notes) {
        if (!note || typeof note.id !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(note.id) ||
            typeof note.text !== 'string' || note.text.length > textLimit || ids.has(note.id) ||
            !validStickyPin(note.pin)) {
          throw new Error('Invalid note');
        }
        ids.add(note.id);
      }
      return value;
    }

    function readDevice() {
      if (!storage) throw new Error('Storage unavailable');
      const snapshot = storage.getItem(storageKey);
      const value = snapshot === null ? { version: 0, notes: [] } : checkNotes(JSON.parse(snapshot));
      deviceSnapshot = snapshot;
      return value;
    }

    async function request(path, method, body, observedAccount) {
      if (!accountEnabled) throw new Error('Account notes unavailable');
      const headers = {};
      if (body) headers['Content-Type'] = 'application/json';
      if (method === 'PUT') headers['X-EFEStudy-Note-Pins'] = '1';
      if (observedAccount) headers['X-EFEStudy-Account'] = observedAccount;
      const response = await win.fetch(apiBase + path, {
        method, credentials: 'same-origin', cache: 'no-store', redirect: 'error', headers,
        body: body ? JSON.stringify(body) : undefined
      });
      if (!response.ok) {
        const detail = response.status === 409 ? await response.json().catch(() => null) : null;
        throw Object.assign(new Error('Notes request failed'), {
          status: response.status, reason: detail && detail.error
        });
      }
      return method === 'DELETE' ? null : response.json();
    }

    async function readAccount() {
      const paired = await request('session', 'GET');
      if (paired.paired === false) {
        status.textContent = 'Unlock the study library with your device QR to open synced notes.';
        return;
      }
      if (paired.paired !== true || typeof paired.account !== 'string' ||
          !/^[a-f0-9]{32}$/.test(paired.account)) throw new Error('Invalid session');
      accountId = paired.account;
      notes = checkNotes(await request(notesPath, 'GET', null, accountId));
      status.textContent = notes.notes.length ? 'Saved to your account.' : 'No account notes yet.';
    }

    function resetNotes() {
      clearEditor();
      notes = null;
      deviceSnapshot = null;
      accountId = '';
      reloadNeeded = false;
      showNotes();
    }

    async function loadNotes(nextScope) {
      if (busy) return;
      busy = true;
      activeScope = nextScope;
      resetNotes();
      status.textContent = 'Loading course notes…';
      try {
        if (nextScope === 'account') {
          await readAccount();
        } else {
          notes = readDevice();
          status.textContent = notes.notes.length ? 'Saved on this browser.' : 'No device notes yet.';
        }
      } catch (_error) {
        reloadNeeded = true;
        status.textContent = nextScope === 'account'
          ? 'Could not open account notes. Reload notes to retry.'
          : 'Could not open device notes in this browser.';
      } finally {
        busy = false;
        showNotes();
      }
    }

    function writeDevice(next) {
      if (storage.getItem(storageKey) !== deviceSnapshot) {
        throw Object.assign(new Error('Device notes changed'), { status: 409 });
      }
      const serialized = JSON.stringify(next);
      storage.setItem(storageKey, serialized);
      deviceSnapshot = serialized;
      return next;
    }

    async function persistNote(deleting) {
      if (busy || !notes || reloadNeeded) return;
      const value = field.value;
      if (!deleting && (!value.trim() || value.length > textLimit)) {
        status.textContent = 'Enter a note of 1 to 2,000 characters.';
        return;
      }
      const previous = notes.notes.find((note) => note.id === editingId);
      const selected = targets.get(position.value);
      const pin = selected ? { page: lesson, anchor: selected.anchor, hash: selected.hash }
        : (!targets.size || position.value === '__keep' ? previous?.pin : undefined);
      const edit = { id: editingId || makeId('note'), text: value };
      if (pin) edit.pin = pin;
      const updated = deleting ? notes.notes.filter((note) => note.id !== editingId) :
        notes.notes.map((note) => note.id === editingId ? edit : note);
      if (!deleting && !editingId) {
        if (updated.length >= noteLimit) return;
        updated.unshift(edit);
      }
      return saveNotes(updated, deleting ? 'Note deleted.' : pin ? 'Note pinned.' : 'Note saved.', true);
    }

    async function saveNotes(updated, message, doneEditing) {
      busy = true;
      updateControls();
      try {
        if (activeScope === 'account') {
          notes = checkNotes(await request(notesPath, 'PUT', {
            version: notes.version, notes: updated
          }, accountId));
          if (updated.some((note, index) => note.pin && !notes.notes[index]?.pin)) {
            throw new Error('Placements were not saved');
          }
        } else {
          const next = { version: notes.version + 1, notes: updated };
          const locks = win.navigator && win.navigator.locks;
          notes = locks ? await locks.request(storageKey, () => writeDevice(next)) : writeDevice(next);
        }
        if (doneEditing) clearEditor();
        status.textContent = message;
        pageStatus.textContent = message;
        return true;
      } catch (error) {
        const sessionChanged = activeScope === 'account' &&
          (error.status === 401 || error.reason === 'account-changed');
        reloadNeeded = sessionChanged || error.status === 409;
        if (sessionChanged) {
          clearEditor();
          notes = null;
        }
        status.textContent = sessionChanged
          ? 'The account session changed. Reload notes to continue.'
          : error.status === 409
            ? 'Notes changed elsewhere. Copy any draft text before reloading.'
            : 'Could not save your change. You can try again.';
        pageStatus.textContent = status.textContent;
        return false;
      } finally {
        busy = false;
        showNotes();
        if (doneEditing && !panel.hidden && editor.hidden) (add.disabled || add.hidden ? close : add).focus();
      }
    }

    function invalidateAccountSession() {
      if (activeScope !== 'account') return;
      sessionNotice = true;
      resetNotes();
      status.textContent = 'The account session changed.';
    }

    async function checkAccountSession() {
      if ((panel.hidden && !stickySlots.size) || doc.hidden || activeScope !== 'account' || !accountId ||
          busy || checkingSession) return;
      checkingSession = true;
      const observed = accountId;
      try {
        const session = await request('session', 'GET');
        if (activeScope === 'account' && accountId === observed &&
            (session.paired !== true || session.account !== observed)) {
          invalidateAccountSession();
        }
      } catch (error) {
        if (error.status === 401 && activeScope === 'account' && accountId === observed) {
          invalidateAccountSession();
        }
      } finally {
        checkingSession = false;
      }
    }

    function setOpen(open, returnFocus = true, refresh = true) {
      panel.hidden = !open;
      toggle.setAttribute('aria-expanded', String(open));
      if (open) {
        onOpen();
        close.focus();
        if (refresh && !unsaved()) void loadNotes(activeScope);
        else void checkAccountSession();
      } else {
        if (returnFocus) toggle.focus();
      }
    }

    toggle.addEventListener('click', () => setOpen(panel.hidden));
    close.addEventListener('click', () => setOpen(false));
    panel.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        setOpen(false);
      }
    });
    device.addEventListener('click', () => {
      if (activeScope !== 'device' && mayDiscard()) void loadNotes('device');
    });
    account.addEventListener('click', () => {
      if (activeScope !== 'account' && mayDiscard()) void loadNotes('account');
    });
    reload.addEventListener('click', () => {
      if (mayDiscard()) void loadNotes(activeScope);
    });
    add.addEventListener('click', () => editNote(null));
    bullet.addEventListener('click', () => {
      const index = field.selectionStart;
      const start = index > 0 ? field.value.lastIndexOf('\n', index - 1) + 1 : 0;
      if (!field.value.startsWith('• ', start) && field.value.length + 2 <= textLimit) {
        field.setRangeText('• ', start, start, 'preserve');
        if (index === start) field.setSelectionRange(start + 2, start + 2);
      }
      field.focus();
    });
    cancel.addEventListener('click', () => {
      if (mayDiscard()) {
        clearEditor();
        (add.hidden || add.disabled ? close : add).focus();
      }
    });
    editor.addEventListener('submit', (event) => {
      event.preventDefault();
      void persistNote(false);
    });
    remove.addEventListener('click', () => {
      if (win.confirm('Delete this course note?')) void persistNote(true);
    });
    if (accountEnabled) {
      sessionChannel?.addEventListener('message', (event) => {
        if (event.data === 'session-changed') invalidateAccountSession();
      });
      win.addEventListener('focus', checkAccountSession);
      doc.addEventListener('visibilitychange', checkAccountSession);
    }
    win.addEventListener?.('storage', (event) => {
      if (event.storageArea !== storage || (event.key !== storageKey && event.key !== null) ||
          activeScope !== 'device' || (panel.hidden && !targets.size)) return;
      if (busy || unsaved()) {
        reloadNeeded = true;
        status.textContent = 'Device notes changed in another tab. Copy any draft text before reloading.';
        updateControls();
      } else {
        void loadNotes('device');
      }
    });
    if (location && location.protocol === 'file:') {
      const openFromLink = () => {
        if (location.hash === hubHash && panel.hidden) setOpen(true);
      };
      win.addEventListener('hashchange', openFromLink);
      openFromLink();
    }
    if (targets.size && panel.hidden) void loadNotes(activeScope);
    return () => {
      if (!panel.hidden) setOpen(false, false);
    };
  }

  /* --- Main Browser Initialization --- */

  function initAnnotations(options) {
    const opts = options || {};
    const doc = opts.document || (typeof document !== 'undefined' ? document : null);
    const win = opts.window || (typeof window !== 'undefined' ? window : null);
    if (!doc || !win) return null;

    const main = doc.querySelector('main.report-main[data-page-kind="report"]') ||
      doc.querySelector('main.deck[data-page-kind="slides"]') || doc.querySelector('main');
    if (!main) return null;
    if (main.getAttribute('data-annot-initialized') === '1') return null;
    main.setAttribute('data-annot-initialized', '1');
    navigationIcons(doc);
    const viewport = win.visualViewport;
    const isSlides = main.getAttribute('data-page-kind') === 'slides';

    const storage = opts.storage || (function () {
      try {
        return win.localStorage;
      } catch (_e) {
        return null;
      }
    })();

    const pathname = win.location && win.location.pathname;
    const originalLessonId = main.getAttribute('data-lesson-id') ||
      'page:' + (pathname ? pathname.replace(/\/$/, '/index.html') : 'index.html');
    // Older decks derive their ID from the course title. The delivered page path
    // distinguishes same-titled courses, including decks already sealed for hosting.
    const lessonId = isSlides && pathname ? 'slide-page:' + pathname : originalLessonId;
    const legacyKey = lessonId !== originalLessonId ? storageKeyForLesson(originalLessonId) : null;
    let legacyValue;
    let legacySnapshot = null;
    const contentHash = main.getAttribute('data-content-hash') || '';

    const recordKey = storageKeyForLesson(lessonId);
    let savedValue = readStoredValue(storage, recordKey);
    const record = parseStoredRecord(savedValue, lessonId, contentHash);
    record.lessonId = lessonId;
    if (contentHash && !record.contentHash) {
      record.contentHash = contentHash;
    }

    const inkOnly = !isSlides && main.getAttribute('data-page-kind') !== 'report';
    const blocks = inkOnly ? [] : discoverBlocks(main);
    const blockMap = new Map();
    for (let i = 0; i < blocks.length; i += 1) {
      blockMap.set(blocks[i].id, blocks[i]);
    }

    const undoStack = createUndoStack(50);
    const redoStack = createUndoStack(50);

    function pushUndo(action) {
      undoStack.push(action);
      redoStack.clear();
    }

    function loadPrefs() {
      const defaults = { paper: 'dot', autoBeautify: false, dockRx: null, dockRy: null };
      try {
        if (storage && typeof storage.getItem === 'function') {
          const rawPrefs = storage.getItem(PREFS_STORAGE_KEY);
          if (rawPrefs) {
            const parsed = JSON.parse(rawPrefs);
            if (parsed && typeof parsed === 'object') {
              if (VALID_PAPERS.indexOf(parsed.paper) !== -1) defaults.paper = parsed.paper;
              if (typeof parsed.autoBeautify === 'boolean') defaults.autoBeautify = parsed.autoBeautify;
              if (typeof parsed.dockRx === 'number' && Number.isFinite(parsed.dockRx)) {
                defaults.dockRx = clamp01(parsed.dockRx);
              }
              if (typeof parsed.dockRy === 'number' && Number.isFinite(parsed.dockRy)) {
                defaults.dockRy = clamp01(parsed.dockRy);
              }
            }
          }
        }
      } catch (_e) {
        // Ignore storage errors
      }
      return defaults;
    }

    function savePrefs(partial) {
      try {
        if (!storage || typeof storage.setItem !== 'function') return;
        const current = loadPrefs();
        const merged = {
          paper: state ? state.inkPaper : current.paper,
          autoBeautify: state ? state.autoBeautify : current.autoBeautify,
          dockRx: state ? state.dockRx : current.dockRx,
          dockRy: state ? state.dockRy : current.dockRy
        };
        if (partial && typeof partial === 'object') {
          const keys = Object.keys(partial);
          for (let i = 0; i < keys.length; i += 1) {
            merged[keys[i]] = partial[keys[i]];
          }
        }
        storage.setItem(PREFS_STORAGE_KEY, JSON.stringify(merged));
      } catch (_e) {
        // Ignore storage errors
      }
    }

    const prefs = loadPrefs();

    const state = {
      toolbarOpen: false,
      starMode: false,
      drawerOpen: false,
      inkOpen: false,
      inkExpanded: false,
      inkTool: 'pen',
      inkColor: 'ink',
      inkWidth: 2.8,
      eraserWidth: 2.8,
      inkPaper: prefs.paper,
      autoBeautify: prefs.autoBeautify,
      dockRx: prefs.dockRx,
      dockRy: prefs.dockRy,
      fingerDraw: false,
      reconciled: null
    };

    /* --- Build Floating Liquid Glass Dock, Drawer, and Ink Panel DOM --- */

    const annotRoot = createEl(doc, 'section', {
      'class': isSlides ? 'annot-root annot-root--slides' : 'annot-root',
      'aria-label': isSlides ? 'Slide annotations' : 'Lesson annotations'
    });

    const dockEl = createEl(doc, 'div', {
      'class': 'annot-dock',
      'aria-label': 'Floating annotation toolbar'
    });

    const bar = createEl(doc, 'div', { 'class': 'annot-bar' });
    const dragHandle = createEl(doc, 'button', {
      'type': 'button',
      'class': 'annot-drag-handle',
      'aria-label': 'Drag annotation toolbar',
      'title': 'Drag toolbar'
    });
    const quickInkBtn = createEl(doc, 'button', {
      'type': 'button',
      'class': 'annot-btn annot-btn--primary',
      'aria-pressed': 'false',
      'aria-controls': 'annot-ink-panel'
    }, 'Take Notes');
    const toggleBtn = createEl(doc, 'button', {
      'type': 'button',
      'class': 'annot-btn',
      'aria-expanded': 'false',
      'aria-controls': 'annot-controls'
    }, 'Notes & Marks');

    const statusEl = createEl(doc, 'span', {
      'class': 'annot-status',
      'role': 'status',
      'aria-live': 'polite'
    });

    bar.appendChild(dragHandle);
    bar.appendChild(quickInkBtn);
    if (!inkOnly) {
      bar.appendChild(toggleBtn);
    }
    bar.appendChild(statusEl);
    dockEl.appendChild(bar);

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

    const undoBtn = createEl(doc, 'button', {
      'type': 'button',
      'class': 'annot-btn',
      'disabled': true
    }, 'Undo');

    const redoBtn = createEl(doc, 'button', {
      'type': 'button',
      'class': 'annot-btn',
      'disabled': true
    }, 'Redo');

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

    for (const [button, icon] of [[highlightBtn, 'marker'], [underlineBtn, 'underline'],
      [starModeBtn, 'star'], [undoBtn, 'undo'], [redoBtn, 'redo'], [manageBtn, 'list']]) {
      toolIcon(button, icon);
    }
    controls.appendChild(highlightBtn);
    controls.appendChild(underlineBtn);
    controls.appendChild(starModeBtn);
    controls.appendChild(undoBtn);
    controls.appendChild(redoBtn);
    controls.appendChild(hideBtn);
    controls.appendChild(manageBtn);
    dockEl.appendChild(controls);
    annotRoot.appendChild(dockEl);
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
    const markerBtn = createEl(doc, 'button', {
      'type': 'button',
      'class': 'annot-btn',
      'aria-pressed': 'false'
    }, 'Marker');
    const eraserBtn = createEl(doc, 'button', {
      'type': 'button',
      'class': 'annot-btn',
      'aria-pressed': 'false'
    }, 'Eraser');
    const selectBtn = createEl(doc, 'button', {
      type: 'button',
      class: 'annot-btn',
      'aria-pressed': 'false',
      'aria-describedby': 'annot-ink-selection-status'
    }, 'Select Ink');
    const deleteInkBtn = createEl(doc, 'button', {
      type: 'button',
      class: 'annot-btn annot-btn--danger'
    }, 'Delete Selected');
    const moveInkBtn = createEl(doc, 'button', {
      type: 'button', class: 'annot-btn', 'aria-pressed': 'false'
    }, 'Move Selected');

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
      'aria-label': 'Blue emphasis color',
      'aria-pressed': 'false',
      'data-ink-color': 'accent'
    }, 'Blue');
    const swatchTrap = createEl(doc, 'button', {
      'type': 'button',
      'class': 'annot-swatch annot-swatch--trap',
      'aria-label': 'Red emphasis color',
      'aria-pressed': 'false',
      'data-ink-color': 'trap'
    }, 'Red');
    const swatchHl = createEl(doc, 'button', {
      'type': 'button',
      'class': 'annot-swatch annot-swatch--hl',
      'aria-label': 'Amber marker color',
      'aria-pressed': 'false',
      'data-ink-color': 'hl'
    }, 'Highlight');

    const inkUndoBtn = createEl(doc, 'button', {
      'type': 'button',
      'class': 'annot-btn',
      'disabled': true
    }, 'Undo');
    const inkRedoBtn = createEl(doc, 'button', {
      'type': 'button',
      'class': 'annot-btn',
      'disabled': true
    }, 'Redo');
    const inkClearBtn = createEl(doc, 'button', {
      'type': 'button',
      'class': 'annot-btn annot-btn--danger'
    }, 'Clear');

    const paperLabelMap = { dot: 'Dot', ruled: 'Ruled', grid: 'Grid', plain: 'Plain' };
    const paperBtn = createEl(doc, 'button', {
      'type': 'button',
      'class': 'annot-btn annot-btn--subtle',
      'aria-label': 'Cycle background paper style'
    }, 'Paper: ' + (paperLabelMap[state.inkPaper] || 'Dot'));

    const autoBeautifyBtn = createEl(doc, 'button', {
      'type': 'button',
      'class': 'annot-btn annot-btn--subtle',
      'aria-pressed': state.autoBeautify ? 'true' : 'false',
      'aria-label': 'Auto-beautify handwriting strokes'
    }, 'Auto-Beautify');

    const beautifyAllBtn = createEl(doc, 'button', {
      'type': 'button',
      'class': 'annot-btn annot-btn--subtle',
      'aria-label': 'Beautify all handwriting on page'
    }, 'Beautify');

    const exportBtn = createEl(doc, 'button', {
      'type': 'button',
      'class': 'annot-btn annot-btn--subtle',
      'aria-label': 'Export handwritten notes as PNG'
    }, 'PNG');

    const expandBtn = createEl(doc, 'button', {
      'type': 'button',
      'class': 'annot-btn annot-btn--subtle',
      'aria-pressed': 'false',
      'aria-label': 'Toggle full-screen writing sheet'
    }, 'Expand');

    const sizeGroup = createEl(doc, 'div', {
      'class': 'annot-size-group',
      'role': 'group',
      'aria-label': 'Pen thickness'
    });
    const sizeSmallBtn = createEl(doc, 'button', {
      'type': 'button',
      'class': 'annot-size-btn',
      'aria-label': 'Fine pen',
      'aria-pressed': 'false',
      'data-ink-width': '1.8'
    }, 'S');
    const sizeMedBtn = createEl(doc, 'button', {
      'type': 'button',
      'class': 'annot-size-btn',
      'aria-label': 'Medium pen',
      'aria-pressed': 'true',
      'data-ink-width': '2.8'
    }, 'M');
    const sizeLargeBtn = createEl(doc, 'button', {
      'type': 'button',
      'class': 'annot-size-btn',
      'aria-label': 'Bold pen',
      'aria-pressed': 'false',
      'data-ink-width': '4.4'
    }, 'L');
    sizeGroup.appendChild(sizeSmallBtn);
    sizeGroup.appendChild(sizeMedBtn);
    sizeGroup.appendChild(sizeLargeBtn);

    const fingerLabel = createEl(doc, 'label', { 'class': 'annot-finger-label' });
    const fingerCheckbox = createEl(doc, 'input', {
      'type': 'checkbox',
      'data-annot-finger-draw': ''
    });
    fingerLabel.appendChild(fingerCheckbox);
    fingerLabel.appendChild(doc.createTextNode(' Finger draw'));

    const inkDoneBtn = createEl(doc, 'button', {
      'type': 'button',
      'class': 'annot-btn annot-btn--primary',
      'aria-label': 'Close notes sheet'
    }, 'Done');

    const moveBtn = createEl(doc, 'button', { type: 'button', class: 'annot-btn' }, 'Move up');
    const styleBtn = createEl(doc, 'button', { type: 'button', class: 'annot-btn',
      'aria-controls': 'annot-ink-style' }, 'Color and thickness');
    const moreBtn = createEl(doc, 'button', { type: 'button', class: 'annot-btn',
      'aria-controls': 'annot-ink-more' }, 'More writing tools');
    const styleRow = createEl(doc, 'div', { id: 'annot-ink-style', class: 'annot-ink-options', hidden: true });
    const moreRow = createEl(doc, 'div', { id: 'annot-ink-more', class: 'annot-ink-options', hidden: true });
    for (const el of [sizeGroup, swatchInk, swatchAccent, swatchTrap, swatchHl]) styleRow.appendChild(el);
    for (const el of [paperBtn, autoBeautifyBtn, beautifyAllBtn, fingerLabel, exportBtn, inkClearBtn]) moreRow.appendChild(el);

    function showOptions(row) {
      for (const [button, panel] of [[styleBtn, styleRow], [moreBtn, moreRow]]) {
        panel.hidden = panel !== row;
        button.setAttribute('aria-expanded', String(panel === row));
      }
      if (state.inkOpen) {
        finishPointerGesture({ type: 'pointercancel' });
        renderCanvas();
      }
    }
    styleBtn.addEventListener('click', () => showOptions(styleRow.hidden ? styleRow : null));
    moreBtn.addEventListener('click', () => showOptions(moreRow.hidden ? moreRow : null));
    moveBtn.addEventListener('click', function () {
      const top = inkPanel.classList.toggle('annot-ink-panel--top');
      toolIcon(moveBtn, top ? 'down' : 'up', top ? 'Move down' : 'Move up');
    });
    function addToolGroup(label, buttons) {
      const group = createEl(doc, 'div', { class: 'annot-tool-group', role: 'group', 'aria-label': label });
      for (const [button, icon] of buttons) {
        toolIcon(button, icon);
        group.appendChild(button);
      }
      inkToolbar.appendChild(group);
    }
    addToolGroup('Writing tools', [[penBtn, 'pencil'], [markerBtn, 'marker'], [eraserBtn, 'eraser'],
      [selectBtn, 'select'], [styleBtn, 'style']]);
    addToolGroup('Sheet actions', [[inkUndoBtn, 'undo'], [inkRedoBtn, 'redo'],
      [moreBtn, 'more'], [moveBtn, 'up'], [expandBtn, 'expand'], [inkDoneBtn, 'done']]);
    showOptions(null);
    inkPanel.appendChild(inkToolbar);
    inkPanel.appendChild(styleRow);
    inkPanel.appendChild(moreRow);
    const selectionControls = createEl(doc, 'div', {
      class: 'annot-ink-selection',
      hidden: true
    });
    const selectionStatus = createEl(doc, 'span', {
      id: 'annot-ink-selection-status',
      role: 'status'
    }, 'Tap a stroke or draw around several.');
    deleteInkBtn.disabled = true;
    moveInkBtn.disabled = true;
    selectionControls.appendChild(selectionStatus);
    const selectionActions = createEl(doc, 'div', { class: 'annot-ink-notice-actions' });
    selectionActions.appendChild(moveInkBtn);
    selectionActions.appendChild(deleteInkBtn);
    selectionControls.appendChild(selectionActions);
    inkPanel.appendChild(selectionControls);
    const saveWarning = createEl(doc, 'div', { role: 'alert', hidden: true },
      'Not saved on this device. Export your notes before leaving.');
    inkPanel.appendChild(saveWarning);

    const legacyNotice = createEl(doc, 'div', { class: 'annot-ink-notice', hidden: true });
    const legacyNoticeText = createEl(doc, 'span', { id: 'annot-legacy-note-description' });
    const legacyCopyBtn = createEl(doc, 'button', {
      type: 'button', class: 'annot-btn', 'aria-describedby': 'annot-legacy-note-description'
    }, 'Copy Earlier Notes');
    legacyNotice.appendChild(legacyNoticeText);
    legacyNotice.appendChild(legacyCopyBtn);
    inkPanel.appendChild(legacyNotice);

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

    const canvasWrap = createEl(doc, 'div', {
      'class': 'annot-canvas-wrap'
    });
    const canvasStage = createEl(doc, 'div', {
      'class': 'annot-ink-stage annot-paper--' + state.inkPaper
    });
    const canvas = createEl(doc, 'canvas', {
      'class': 'annot-ink-canvas',
      'aria-label': 'Handwriting note canvas',
      'role': 'img'
    });
    const committedCanvas = createEl(doc, 'canvas', {
      'class': 'annot-ink-canvas--committed',
      'aria-hidden': 'true'
    });
    // Keep the interactive canvas FIRST so panel.querySelector('canvas') targets it.
    canvasStage.appendChild(canvas);
    canvasStage.appendChild(committedCanvas);
    canvasWrap.appendChild(canvasStage);
    inkPanel.appendChild(canvasWrap);
    annotRoot.appendChild(inkPanel);

    // Keep the floating sheet outside clipped decks and scrolling lesson containers.
    doc.body.appendChild(annotRoot);
    const courseNotesPlacement = inkOnly && main.getAttribute('data-course-id')
      ? doc.querySelector('.course-heading .actions') || doc.querySelector('.hub-hero') || main
      : bar;
    const closeCourseNotes = mountCourseNotes(
      doc, win, main, storage, courseNotesPlacement, annotRoot, blocks, () => {
        if (state.inkOpen) setInkOpen(false);
        if (state.drawerOpen) setDrawerOpen(false);
        if (state.toolbarOpen) setToolbarOpen(false);
      }
    );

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
      toolIcon(hideBtn, 'eye', label);
      hideBtn.setAttribute('aria-pressed', pressed);
    }

    function updateNotesLabel() {
      toolIcon(quickInkBtn, 'pencil', state.inkOpen ? 'Close Notes' : (record.ink.strokes.length ? 'Open Notes' : 'Take Notes'));
      quickInkBtn.setAttribute('data-has-ink', String(record.ink.strokes.length > 0));
    }

    function updateCountsAndButtons() {
      const total = record.marks.length + record.stars.length + (record.ink.strokes.length > 0 ? 1 : 0);
      toolIcon(toggleBtn, 'markup', total > 0 ? 'Notes & Marks (' + total + ')' : 'Notes & Marks');
      updateNotesLabel();
      const canUndoNow = undoStack.canUndo();
      const canRedoNow = redoStack.canUndo();
      undoBtn.disabled = !canUndoNow;
      inkUndoBtn.disabled = !canUndoNow;
      redoBtn.disabled = !canRedoNow;
      inkRedoBtn.disabled = !canRedoNow;
      inkPanel.setAttribute('data-empty', record.ink.strokes.length === 0 ? 'true' : 'false');
      inkNotice.hidden = !hasStaleInk(record.ink, contentHash);
      updateLegacyNotice();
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

    function saveRecord() {
      const currentValue = readStoredValue(storage, recordKey);
      const conflict = currentValue !== undefined && savedValue !== undefined && currentValue !== savedValue;
      const written = savedValue === undefined || currentValue === undefined || conflict
        ? undefined
        : saveStoredRecord(storage, record, recordKey);
      saveWarning.hidden = written !== undefined;
      if (saveWarning.hidden) {
        savedValue = written;
      } else {
        saveWarning.textContent = conflict
          ? 'Another tab changed these notes. Export this tab’s ink before reloading.'
          : 'Not saved on this device. Export your notes before leaving.';
        setStatus(conflict ? 'Another tab changed these notes. This tab has unsaved changes.' : 'Not saved');
      }
      return saveWarning.hidden;
    }

    function persistAndRender(statusMessage) {
      const saved = saveRecord();
      renderAllMarksAndStars();
      if (saved && statusMessage) setStatus(statusMessage);
    }

    function availableLegacyNotes() {
      if (!legacyKey || record.legacySlideNotesCopied) return null;
      const raw = readStoredValue(storage, legacyKey);
      if (!raw) return null;
      if (raw !== legacyValue) {
        legacyValue = raw;
        const earlier = parseStoredRecord(raw, originalLessonId, '');
        legacySnapshot = earlier.ink.strokes.length || earlier.marks.length || earlier.stars.length ? earlier : null;
      }
      return legacySnapshot;
    }

    function updateLegacyNotice() {
      const earlier = availableLegacyNotes();
      legacyNotice.hidden = !earlier;
      if (!earlier) return;
      const earlierHash = earlier.ink.strokes.length ? earlier.ink.contentHash : earlier.contentHash;
      legacyNoticeText.textContent = earlierHash && earlierHash === contentHash
        ? 'Earlier notes match this slide version. Copy them here if they belong to this course.'
        : 'Earlier notes may be from another version or course. Copy them here only if they belong to this deck.';
    }

    function copyEarlierNotes() {
      const earlier = availableLegacyNotes();
      if (!earlier) {
        updateLegacyNotice();
        return;
      }
      finishPointerGesture({ type: 'pointercancel' });
      if (selectedInk.size) setSelectedInk(new Set());
      const merge = function (current, older) {
        const ids = new Set(current.map(function (item) { return item.id; }));
        return current.concat(older.filter(function (item) { return !ids.has(item.id); }));
      };
      const before = { marks: record.marks, stars: record.stars, ink: record.ink };
      const strokes = merge(record.ink.strokes, earlier.ink.strokes);
      const keepCurrentHash = strokes.length === record.ink.strokes.length || hasStaleInk(record.ink, contentHash);
      const after = {
        marks: merge(record.marks, earlier.marks),
        stars: merge(record.stars, earlier.stars),
        ink: {
          ...record.ink,
          contentHash: keepCurrentHash ? record.ink.contentHash : earlier.ink.contentHash,
          strokes: strokes
        }
      };
      Object.assign(record, after, { legacySlideNotesCopied: true });
      pushUndo({ type: 'legacy-slide-copy', before: before, after: after });
      renderCanvas();
      persistAndRender('Earlier notes copied. The original is still saved.');
    }

    /* --- Mark & Star Mutations --- */

    function addMarkFromSelection(kind, capturedSelection) {
      const selInfo = capturedSelection || getSelectionQuoteInBlock(doc, win, blockMap);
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
      pushUndo({ type: 'mark-add', markId: mark.id });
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
      pushUndo({ type: 'mark-delete', mark: removed, index: idx });
      persistAndRender('Mark removed.');
    }

    function toggleStarForBlock(blk) {
      const idx = record.stars.findIndex(function (s) {
        return s.blockId === blk.id && s.blockHash === blk.hash;
      });
      if (idx !== -1) {
        const removed = record.stars.splice(idx, 1)[0];
        pushUndo({ type: 'star-remove', star: removed, index: idx });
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
        pushUndo({ type: 'star-add', starId: star.id });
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
      pushUndo({ type: 'star-remove', star: removed, index: idx });
      persistAndRender('Star removed.');
    }

    /* --- Bounded Pencil Ink Canvas --- */

    let activeStroke = null;
    let activePointerId = null;
    let activePointerType = '';
    let activeToolForGesture = '';
    let lastPenEndTime = 0;
    let lastRawTime = 0;
    let lastRawPoint = null;
    let predictedPoints = [];
    const erasePreview = new Set();
    let selectedInk = new Set();
    let lasso = null;
    let moveArmed = false;
    let moveGesture = null;
    let erasePoint = null;
    let strokeLeftCanvas = false;
    let hoverCursor = null;
    let liveRafId = null;
    let activeRect = null;

    const hasCommittedLayer = typeof committedCanvas.getContext === 'function';
    const backingCanvas = hasCommittedLayer ? committedCanvas : null;
    let backingDirty = true;
    let cachedMetrics = null;
    let lastDirtyRect = null;

    function recordTelemetry(kind, data) {
      const sink = win && win.__EFESTUDY_ANNOT_TELEMETRY;
      if (!sink) return;
      if (Array.isArray(sink)) {
        sink.push(Object.assign({ kind: kind, t: Date.now() }, data));
      } else if (typeof sink === 'object' && typeof sink.record === 'function') {
        sink.record(kind, data);
      }
    }

    let cachedInkColors = null;

    function refreshInkColorCache() {
      const rootStyle = win.getComputedStyle
        ? (win.getComputedStyle(annotRoot) || win.getComputedStyle(doc.documentElement))
        : null;
      const docStyle = win.getComputedStyle ? win.getComputedStyle(doc.documentElement) : null;
      const readToken = function (name, fallback) {
        const v1 = rootStyle && rootStyle.getPropertyValue(name).trim();
        if (v1) return v1;
        const v2 = docStyle && docStyle.getPropertyValue(name).trim();
        return v2 || fallback;
      };
      cachedInkColors = {
        ink: readToken('--annot-ink', readToken('--ink', '#161B22')),
        accent: readToken('--annot-accent', readToken('--accent', '#1D4ED8')),
        trap: readToken('--annot-trap', readToken('--trap', '#B83B1D')),
        hl: readToken('--annot-hl-ink', '#D97706'),
        eraserStroke: readToken('--annot-eraser-cursor-stroke', '#B83B1D'),
        eraserHalo: readToken('--annot-eraser-cursor-halo', 'rgba(255, 255, 255, 0.94)'),
        eraserFill: readToken('--annot-eraser-cursor-fill', 'rgba(184, 59, 29, 0.15)')
      };
    }

    function resolveInkStrokeColor(colorKey) {
      if (!cachedInkColors) refreshInkColorCache();
      if (colorKey === 'accent') return cachedInkColors.accent;
      if (colorKey === 'trap') return cachedInkColors.trap;
      if (colorKey === 'hl') return cachedInkColors.hl;
      return cachedInkColors.ink;
    }

    refreshInkColorCache();

    function traceSmoothEdge(ctx, arr, moveFirst) {
      if (arr.length === 0) return;
      if (moveFirst) {
        ctx.moveTo(arr[0].x, arr[0].y);
      } else {
        ctx.lineTo(arr[0].x, arr[0].y);
      }
      if (arr.length === 2) {
        ctx.lineTo(arr[1].x, arr[1].y);
        return;
      }
      for (let i = 1; i < arr.length - 1; i += 1) {
        const midX = (arr[i].x + arr[i + 1].x) * 0.5;
        const midY = (arr[i].y + arr[i + 1].y) * 0.5;
        ctx.quadraticCurveTo(arr[i].x, arr[i].y, midX, midY);
      }
      ctx.lineTo(arr[arr.length - 1].x, arr[arr.length - 1].y);
    }

    function drawSingleStroke(ctx, stroke, w, h, alpha) {
      if (!stroke || !stroke.points || stroke.points.length === 0) return;
      const isHighlighter = stroke.mode === 'highlighter';
      const baseW = stroke.width || 2.8;
      const effectiveWidth = isHighlighter ? baseW * 3.4 : baseW;
      const outline = buildStrokeOutline(stroke.points, w, h, effectiveWidth);
      if (!outline) return;

      ctx.save();
      ctx.fillStyle = resolveInkStrokeColor(stroke.color);
      const baseAlpha = typeof alpha === 'number' && alpha < 1 ? alpha : 1;
      if (isHighlighter) {
        ctx.globalAlpha = baseAlpha * 0.34;
      } else if (baseAlpha < 1) {
        ctx.globalAlpha = baseAlpha;
      }

      if (outline.kind === 'dot') {
        ctx.beginPath();
        ctx.arc(outline.x, outline.y, outline.r, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
        return;
      }

      const loop = outline.outline || outline.left.concat(outline.right.slice().reverse());
      ctx.beginPath();
      traceSmoothEdge(ctx, loop, true);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }

    function getCanvasMetrics(forceMeasure) {
      if (!forceMeasure && cachedMetrics) return cachedMetrics;
      const rect = canvas.getBoundingClientRect ? canvas.getBoundingClientRect() : null;
      const cssW = canvas.clientWidth || (rect && rect.width > 0 ? rect.width : 640);
      const cssH = canvas.clientHeight || (rect && rect.height > 0 ? rect.height : Math.round(cssW / (record.ink.aspectRatio || 1.6)));
      const dpr = Math.max(1, Math.min(3, win.devicePixelRatio || 1));
      cachedMetrics = {
        cssW: cssW,
        cssH: cssH,
        dpr: dpr,
        targetW: Math.round(cssW * dpr),
        targetH: Math.round(cssH * dpr)
      };
      return cachedMetrics;
    }

    function syncLayerSizes(metrics) {
      let resized = false;
      if (canvas.width !== metrics.targetW || canvas.height !== metrics.targetH) {
        canvas.width = metrics.targetW;
        canvas.height = metrics.targetH;
        lastDirtyRect = null;
        resized = true;
      }
      if (backingCanvas && (backingCanvas.width !== metrics.targetW || backingCanvas.height !== metrics.targetH)) {
        backingCanvas.width = metrics.targetW;
        backingCanvas.height = metrics.targetH;
        resized = true;
      }
      if (resized) backingDirty = true;
    }

    function rebuildBackingCanvas(metrics) {
      if (!backingCanvas) return;
      if (backingCanvas.width !== metrics.targetW || backingCanvas.height !== metrics.targetH) {
        backingCanvas.width = metrics.targetW;
        backingCanvas.height = metrics.targetH;
      }
      const bctx = backingCanvas.getContext('2d');
      if (!bctx) return;
      bctx.setTransform(metrics.dpr, 0, 0, metrics.dpr, 0, 0);
      bctx.clearRect(0, 0, metrics.cssW, metrics.cssH);
      for (let i = 0; i < record.ink.strokes.length; i += 1) {
        const stroke = record.ink.strokes[i];
        if (moveGesture && selectedInk.has(stroke.id)) continue;
        if (erasePreview.has(stroke.id)) {
          drawSingleStroke(bctx, stroke, metrics.cssW, metrics.cssH, 0.22);
        } else {
          drawSingleStroke(bctx, stroke, metrics.cssW, metrics.cssH);
        }
      }
      backingDirty = false;
    }

    function appendStrokeToBacking(stroke) {
      if (!backingCanvas || backingDirty) return;
      const metrics = getCanvasMetrics(false);
      if (backingCanvas.width !== metrics.targetW || backingCanvas.height !== metrics.targetH) {
        backingDirty = true;
        return;
      }
      const bctx = backingCanvas.getContext('2d');
      if (!bctx) return;
      bctx.setTransform(metrics.dpr, 0, 0, metrics.dpr, 0, 0);
      drawSingleStroke(bctx, stroke, metrics.cssW, metrics.cssH);
    }

    function computeActiveDirtyRect(metrics, cursor) {
      if (moveGesture || selectedInk.size || lasso) return null;
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      let pad = 12;

      if (activeStroke && activeStroke.points.length > 0) {
        const isHl = activeStroke.mode === 'highlighter';
        pad = Math.max(pad, (activeStroke.width || 2.8) * (isHl ? 2.4 : 1.2) + 12);
        const pts = activeStroke.points;
        for (let i = 0; i < pts.length; i += 1) {
          const px = pts[i][0] * metrics.cssW;
          const py = pts[i][1] * metrics.cssH;
          if (px < minX) minX = px;
          if (py < minY) minY = py;
          if (px > maxX) maxX = px;
          if (py > maxY) maxY = py;
        }
        for (let i = 0; i < predictedPoints.length; i += 1) {
          const px = predictedPoints[i][0] * metrics.cssW;
          const py = predictedPoints[i][1] * metrics.cssH;
          if (px < minX) minX = px;
          if (py < minY) minY = py;
          if (px > maxX) maxX = px;
          if (py > maxY) maxY = py;
        }
      }
      if (cursor) {
        const cx = cursor.xNorm * metrics.cssW;
        const cy = cursor.yNorm * metrics.cssH;
        const cr = Math.max(4, cursor.rPx) + 6;
        if (cx - cr < minX) minX = cx - cr;
        if (cy - cr < minY) minY = cy - cr;
        if (cx + cr > maxX) maxX = cx + cr;
        if (cy + cr > maxY) maxY = cy + cr;
      }
      if (!Number.isFinite(minX)) {
        return { x: 0, y: 0, w: 0, h: 0 };
      }
      const x0 = Math.max(0, Math.floor(minX - pad));
      const y0 = Math.max(0, Math.floor(minY - pad));
      const x1 = Math.min(metrics.cssW, Math.ceil(maxX + pad));
      const y1 = Math.min(metrics.cssH, Math.ceil(maxY + pad));
      return { x: x0, y: y0, w: Math.max(0, x1 - x0), h: Math.max(0, y1 - y0) };
    }

    function unionRects(a, b) {
      if (!a || a.w <= 0 || a.h <= 0) return b;
      if (!b || b.w <= 0 || b.h <= 0) return a;
      const x0 = Math.min(a.x, b.x);
      const y0 = Math.min(a.y, b.y);
      const x1 = Math.max(a.x + a.w, b.x + b.w);
      const y1 = Math.max(a.y + a.h, b.y + b.h);
      return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
    }

    function paintVisibleCanvas(forceRebuild) {
      const metrics = getCanvasMetrics(Boolean(forceRebuild));
      syncLayerSizes(metrics);
      const ctx = canvas.getContext ? canvas.getContext('2d') : null;
      if (!ctx) return;

      const cursor = erasePoint && activeRect
        ? { xNorm: erasePoint[0], yNorm: erasePoint[1], rPx: eraserRadius(activeRect), tool: 'eraser' }
        : hoverCursor;

      if (backingCanvas) {
        if (forceRebuild || backingDirty) {
          rebuildBackingCanvas(metrics);
        }
        ctx.setTransform(metrics.dpr, 0, 0, metrics.dpr, 0, 0);
        const nextDirty = computeActiveDirtyRect(metrics, cursor);
        if (forceRebuild || nextDirty === null || lastDirtyRect === null) {
          ctx.clearRect(0, 0, metrics.cssW, metrics.cssH);
        } else {
          const toClear = unionRects(lastDirtyRect, nextDirty);
          if (toClear && toClear.w > 0 && toClear.h > 0) {
            ctx.clearRect(toClear.x, toClear.y, toClear.w, toClear.h);
          }
        }
        lastDirtyRect = nextDirty;
      } else {
        ctx.setTransform(metrics.dpr, 0, 0, metrics.dpr, 0, 0);
        ctx.clearRect(0, 0, metrics.cssW, metrics.cssH);
        for (let i = 0; i < record.ink.strokes.length; i += 1) {
          const stroke = record.ink.strokes[i];
          if (moveGesture && selectedInk.has(stroke.id)) continue;
          if (erasePreview.has(stroke.id)) {
            drawSingleStroke(ctx, stroke, metrics.cssW, metrics.cssH, 0.22);
          } else {
            drawSingleStroke(ctx, stroke, metrics.cssW, metrics.cssH);
          }
        }
      }

      if (moveGesture) {
        ctx.save();
        ctx.translate(moveGesture.offset[0] * metrics.cssW, moveGesture.offset[1] * metrics.cssH);
        for (const stroke of moveGesture.strokes) drawSingleStroke(ctx, stroke, metrics.cssW, metrics.cssH);
        ctx.restore();
      }

      if (selectedInk.size || lasso) {
        ctx.save();
        if (moveGesture) {
          ctx.translate(moveGesture.offset[0] * metrics.cssW, moveGesture.offset[1] * metrics.cssH);
        }
        ctx.strokeStyle = resolveInkStrokeColor('accent');
        ctx.lineWidth = 2;
        ctx.setLineDash([4, 4]);
        for (const stroke of record.ink.strokes) {
          if (!selectedInk.has(stroke.id) || erasePreview.has(stroke.id)) continue;
          traceSelectionPath(ctx, stroke.points, metrics);
          if (stroke.points.length === 1) {
            const [x, y] = stroke.points[0];
            ctx.arc(x * metrics.cssW, y * metrics.cssH, 5, 0, Math.PI * 2);
          }
          ctx.stroke();
        }
        if (lasso && lasso.length > 1) {
          traceSelectionPath(ctx, lasso, metrics);
          ctx.closePath();
          ctx.stroke();
        }
        ctx.restore();
      }

      if (activeStroke) {
        drawSingleStroke(ctx, activeStroke, metrics.cssW, metrics.cssH);
        if (predictedPoints.length > 0 && activeStroke.points.length > 0) {
          const tail = activeStroke.points[activeStroke.points.length - 1];
          const previewStroke = {
            color: activeStroke.color,
            mode: activeStroke.mode,
            width: activeStroke.width,
            points: [tail].concat(predictedPoints)
          };
          drawSingleStroke(ctx, previewStroke, metrics.cssW, metrics.cssH, 0.65);
        }
      }

      if (cursor && (activePointerId === null || erasePoint)) {
        const cx = cursor.xNorm * metrics.cssW;
        const cy = cursor.yNorm * metrics.cssH;
        const r = Math.max(2, cursor.rPx);
        ctx.save();
        if (cursor.tool === 'eraser') {
          if (!cachedInkColors) refreshInkColorCache();
          ctx.fillStyle = cachedInkColors.eraserFill;
          ctx.beginPath();
          ctx.arc(cx, cy, r, 0, Math.PI * 2);
          ctx.fill();

          ctx.strokeStyle = cachedInkColors.eraserHalo;
          ctx.lineWidth = 3.5;
          ctx.beginPath();
          ctx.arc(cx, cy, r, 0, Math.PI * 2);
          ctx.stroke();

          ctx.strokeStyle = cachedInkColors.eraserStroke;
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.arc(cx, cy, r, 0, Math.PI * 2);
          ctx.stroke();

          ctx.fillStyle = cachedInkColors.eraserStroke;
          ctx.beginPath();
          ctx.arc(cx, cy, 1.5, 0, Math.PI * 2);
          ctx.fill();
        } else {
          ctx.strokeStyle = resolveInkStrokeColor(cursor.tool === 'select' ? 'accent' : state.inkColor);
          ctx.globalAlpha = 0.78;
          ctx.lineWidth = 1.4;
          ctx.beginPath();
          ctx.arc(cx, cy, r, 0, Math.PI * 2);
          ctx.stroke();
        }
        ctx.restore();
      }
    }

    function traceSelectionPath(ctx, points, metrics) {
      ctx.beginPath();
      ctx.moveTo(points[0][0] * metrics.cssW, points[0][1] * metrics.cssH);
      for (let i = 1; i < points.length; i += 1) {
        ctx.lineTo(points[i][0] * metrics.cssW, points[i][1] * metrics.cssH);
      }
    }

    function renderCanvas() {
      backingDirty = true;
      paintVisibleCanvas(true);
    }

    function scheduleLiveRender() {
      if (liveRafId !== null) return;
      const raf = typeof win.requestAnimationFrame === 'function' ? win.requestAnimationFrame : null;
      if (!raf) {
        paintVisibleCanvas(false);
        return;
      }
      liveRafId = raf(function () {
        liveRafId = null;
        paintVisibleCanvas(false);
      });
    }

    // Normalize pen events with the same scale used for erasing and lasso hit tests.
    function inkBounds() {
      const rect = canvas.getBoundingClientRect?.();
      if (!rect) return { left: 0, top: 0, width: 640, height: 400 };
      const scale = viewport?.scale || 1;
      return { left: rect.left, top: rect.top, width: rect.width * scale, height: rect.height * scale, scale };
    }

    function getRawNormalizedPoint(ev, rect, clampToCanvas = true) {
      const r = rect || inkBounds();
      const xy = mapClientToNormalized(ev.clientX, ev.clientY, r, clampToCanvas);
      const rawP = Number(ev.pressure);
      return [xy[0], xy[1], Number.isFinite(rawP) ? rawP : 0.5];
    }

    function moveEraser(point) {
      const sizeBefore = erasePreview.size;
      const radius = eraserRadius(activeRect);
      for (const stroke of record.ink.strokes) {
        if (!erasePreview.has(stroke.id) &&
            strokeNearPath(stroke, erasePoint || point, point, activeRect, radius)) {
          erasePreview.add(stroke.id);
        }
      }
      erasePoint = point;
      if (sizeBefore !== erasePreview.size) {
        backingDirty = true;
      }
      scheduleLiveRender();
    }

    function eraserRadius(rect) {
      return Math.max(6, Math.min(16, rect.width * 0.018)) * state.eraserWidth / 2.8;
    }

    function setSelectedInk(ids) {
      selectedInk = ids;
      moveArmed = false;
      updateSelectionControls();
      scheduleLiveRender();
    }

    function updateSelectionControls() {
      const count = selectedInk.size;
      deleteInkBtn.disabled = count === 0;
      moveInkBtn.disabled = count === 0;
      moveInkBtn.setAttribute('aria-pressed', moveArmed ? 'true' : 'false');
      selectionControls.hidden = state.inkTool !== 'select';
      selectionStatus.textContent = moveArmed ? 'Drag to move the selected ink.' : count
        ? count + (count === 1 ? ' stroke selected.' : ' strokes selected.')
        : 'Tap a stroke or draw around several.';
    }

    function startInkMove(start) {
      const strokes = record.ink.strokes.filter(function (stroke) { return selectedInk.has(stroke.id); });
      if (!strokes.length) return;
      const bounds = strokes.map(strokeBounds).reduce(function (a, b) {
        return {
          left: Math.min(a.left, b.left), right: Math.max(a.right, b.right),
          top: Math.min(a.top, b.top), bottom: Math.max(a.bottom, b.bottom)
        };
      });
      moveGesture = { start: start, offset: [0, 0], strokes: strokes, bounds: bounds };
      renderCanvas();
    }

    function updateInkMove(point) {
      const move = moveGesture;
      move.offset = boundedInkOffset(move.bounds, point[0] - move.start[0], point[1] - move.start[1]);
      scheduleLiveRender();
    }

    function finishInkMove(move, rect) {
      const [dx, dy] = move.offset;
      if (Math.hypot(dx * rect.width, dy * rect.height) < 1) return;
      const before = record.ink.strokes;
      const after = before.map(function (stroke) {
        return selectedInk.has(stroke.id) ? cloneStrokeWithPoints(stroke, stroke.points.map(function ([x, y, pressure]) {
          return [clamp01(x + dx), clamp01(y + dy), pressure];
        })) : stroke;
      });
      record.ink.strokes = after;
      pushUndo({ type: 'ink-move', before: before, after: after });
      saveRecord();
      updateCountsAndButtons();
    }

    function removeInk(ids) {
      const removed = [];
      record.ink.strokes = record.ink.strokes.filter(function (stroke, index) {
        if (!ids.has(stroke.id)) return true;
        removed.push({ stroke: stroke, index: index });
        return false;
      });
      if (!removed.length) return;
      pushUndo({ type: 'ink-erase', removed: removed });
      setSelectedInk(new Set());
      saveRecord();
      updateCountsAndButtons();
      renderCanvas();
    }

    function finishSelection() {
      const start = lasso[0];
      const isDrag = lasso.some(function (point) {
        return Math.hypot((point[0] - start[0]) * activeRect.width,
          (point[1] - start[1]) * activeRect.height) > 8;
      });
      const ids = new Set();
      if (isDrag) {
        if (hasLassoArea(lasso, activeRect)) {
          const bounds = pointBounds(lasso);
          for (const stroke of record.ink.strokes) {
            if (strokeInLasso(stroke, lasso, bounds)) ids.add(stroke.id);
          }
        }
      } else {
        const end = lasso[lasso.length - 1];
        const stroke = record.ink.strokes.findLast(function (item) {
          return strokeNearPath(item, end, end, activeRect, 10);
        });
        if (stroke) ids.add(stroke.id);
      }
      setSelectedInk(ids);
    }

    function appendSampleToActiveStroke(sampleEv) {
      if (!activeStroke || strokeLeftCanvas) return false;
      const rect = activeRect || inkBounds();
      const w = rect.width || 640;
      const h = rect.height || 400;
      let raw = getRawNormalizedPoint(sampleEv, rect, false);
      if (!pointOnCanvas(raw)) {
        raw = clipInkExit(lastRawPoint, raw);
        strokeLeftCanvas = true;
      }
      const last = activeStroke.points[activeStroke.points.length - 1];
      const nowTime = typeof sampleEv.timeStamp === 'number' && sampleEv.timeStamp > 0
        ? sampleEv.timeStamp
        : Date.now();
      const dt = Math.max(1, nowTime - lastRawTime);
      const distPx = Math.hypot((raw[0] - last[0]) * w, (raw[1] - last[1]) * h);
      const velPxPerMs = distPx / dt;
      const dynPressure = computeDynamicPressure(
        raw[2],
        sampleEv.pointerType || activePointerType,
        velPxPerMs,
        last[2],
        computeTiltMultiplier(sampleEv)
      );
      lastRawTime = nowTime;
      lastRawPoint = [raw[0], raw[1], dynPressure];

      if (!shouldAcceptSample(distPx, velPxPerMs)) return false;
      const prevPrev = activeStroke.points.length >= 2
        ? activeStroke.points[activeStroke.points.length - 2]
        : null;
      const smoothed = adaptiveSmoothPoint(prevPrev, last, lastRawPoint, velPxPerMs);
      activeStroke.points.push(smoothed);
      return true;
    }

    canvas.addEventListener('pointerdown', function (ev) {
      const withinCooldown = (Date.now() - lastPenEndTime) < 350;
      const palmGuardActive = activePointerType === 'pen' || withinCooldown;
      if (!shouldCapturePointer(ev, state.fingerDraw, palmGuardActive)) {
        return;
      }
      if (activePointerId !== null) {
        if (ev.pointerType !== 'pen' || activePointerType !== 'touch') return;
        finishPointerGesture({ type: 'pointercancel', pointerId: activePointerId });
      }
      ev.preventDefault();
      hoverCursor = null;
      activePointerId = ev.pointerId;
      doc.addEventListener('touchmove', guardInkGesture, { passive: false });
      activePointerType = ev.pointerType || '';
      activeToolForGesture = isPenEraser(ev) ? 'eraser' : state.inkTool;
      activeRect = inkBounds();
      getCanvasMetrics(true);
      predictedPoints = [];
      strokeLeftCanvas = false;

      try {
        if (typeof canvas.setPointerCapture === 'function') {
          canvas.setPointerCapture(ev.pointerId);
        }
      } catch (_e) {
        // Ignore capture failure in synthetic events
      }

      const raw = getRawNormalizedPoint(ev, activeRect);
      if (activeToolForGesture === 'eraser') {
        moveEraser(raw);
      } else if (activeToolForGesture === 'select') {
        if (moveArmed) startInkMove(raw);
        else {
          lasso = [raw];
          scheduleLiveRender();
        }
      } else {
        const initPressure = computeDynamicPressure(raw[2], ev.pointerType, 0, 0.5, computeTiltMultiplier(ev));
        const startPt = [raw[0], raw[1], initPressure];
        lastRawTime = typeof ev.timeStamp === 'number' && ev.timeStamp > 0 ? ev.timeStamp : Date.now();
        lastRawPoint = startPt;
        const isMarker = activeToolForGesture === 'highlighter';
        activeStroke = {
          id: makeId('k'),
          color: state.inkColor,
          mode: isMarker ? 'highlighter' : 'pen',
          width: state.inkWidth || 2.8,
          points: [startPt]
        };
        paintVisibleCanvas(false);
      }
    }, { passive: false });

    function updateHover(ev) {
      if (activePointerId !== null) return;
      const tool = isPenEraser(ev) ? 'eraser' : state.inkTool;
      const isPen = ev.pointerType === 'pen';
      const isMouseTool = ev.pointerType === 'mouse' && (tool === 'eraser' || tool === 'select');
      if ((!isPen && !isMouseTool) || ((ev.buttons || 0) & 1) || ev.pressure > 0) return;
      const rect = inkBounds();
      if (rect.width <= 0 || rect.height <= 0) return;
      const [x, y] = getRawNormalizedPoint(ev, rect);
      const rPx = tool === 'eraser' ? eraserRadius(rect) : tool === 'select' ? 5 :
        state.inkWidth * (tool === 'highlighter' ? 1.7 : 0.65) * computeTiltMultiplier(ev);
      hoverCursor = { xNorm: x, yNorm: y, rPx: rPx, tool: tool };
      scheduleLiveRender();
    }

    function clearHover() {
      if (!hoverCursor) return;
      hoverCursor = null;
      scheduleLiveRender();
    }

    function canvasGeometryChanged() {
      if (!activeRect) return false;
      const rect = inkBounds();
      return rect.scale !== activeRect.scale || Math.abs(rect.left - activeRect.left) > 0.5 ||
        Math.abs(rect.top - activeRect.top) > 0.5 ||
        Math.abs(rect.width - activeRect.width) > 0.5 ||
        Math.abs(rect.height - activeRect.height) > 0.5;
    }

    canvas.addEventListener('pointerenter', updateHover);
    canvas.addEventListener('pointermove', function (ev) {
      if (activePointerId === null) {
        updateHover(ev);
        return;
      }
      if (ev.pointerId !== activePointerId) return;
      ev.preventDefault();
      if (moveGesture) {
        updateInkMove(getRawNormalizedPoint(ev, activeRect, false));
        return;
      }
      const samples = extractCoalescedSamples(ev);
      if (activeToolForGesture === 'eraser' || lasso) {
        for (const sample of samples) {
          const point = getRawNormalizedPoint(sample, activeRect, false);
          if (lasso) lasso.push(point);
          else moveEraser(point);
        }
        if (lasso) scheduleLiveRender();
        return;
      }
      if (!activeStroke) return;
      let added = false;
      for (let i = 0; i < samples.length; i += 1) {
        if (appendSampleToActiveStroke(samples[i])) {
          added = true;
        }
      }

      const hadPrediction = predictedPoints.length > 0;
      predictedPoints = [];
      if (!strokeLeftCanvas && ev.pointerType === 'pen' && activeRect) {
        const prevP = activeStroke.points[activeStroke.points.length - 1][2];
        predictedPoints = extractPredictedSamples(ev, activeRect, prevP, 3);
      }

      if (win && win.__EFESTUDY_ANNOT_TELEMETRY) {
        recordTelemetry('move', {
          coalesced: samples.length,
          predicted: predictedPoints.length,
          added: added
        });
      }

      if (added || hadPrediction || predictedPoints.length > 0) {
        scheduleLiveRender();
      }
    }, { passive: false });

    function finishPointerGesture(ev) {
      const eventType = ev && ev.type ? ev.type : '';
      if (activePointerId === null) return;
      if (ev && ev.pointerId !== undefined && ev.pointerId !== activePointerId) {
        return;
      }
      const finishedId = activePointerId;
      const finishedTool = activeToolForGesture;
      const completed = eventType === 'pointerup' && !canvasGeometryChanged();
      if (completed) {
        if (moveGesture) updateInkMove(getRawNormalizedPoint(ev, activeRect, false));
        else if (finishedTool === 'eraser') moveEraser(getRawNormalizedPoint(ev, activeRect, false));
        else if (lasso) lasso.push(getRawNormalizedPoint(ev, activeRect, false));
        else appendSampleToActiveStroke(ev);
      }
      if (activePointerType === 'pen') {
        lastPenEndTime = Date.now();
      }
      activePointerId = null;
      doc.removeEventListener('touchmove', guardInkGesture);
      activePointerType = '';
      activeToolForGesture = '';
      predictedPoints = [];
      if (liveRafId !== null && typeof win.cancelAnimationFrame === 'function') {
        win.cancelAnimationFrame(liveRafId);
        liveRafId = null;
      }
      try {
        if (typeof canvas.hasPointerCapture === 'function' &&
            typeof canvas.releasePointerCapture === 'function' &&
            canvas.hasPointerCapture(finishedId)) {
          canvas.releasePointerCapture(finishedId);
        }
      } catch (_e) {
        // Ignore release errors
      }

      if (finishedTool === 'eraser') {
        const ids = new Set(erasePreview);
        erasePreview.clear();
        erasePoint = null;
        activeRect = null;
        if (completed && ids.size) removeInk(ids);
        else renderCanvas();
        return;
      }

      if (moveGesture) {
        const move = moveGesture;
        moveGesture = null;
        if (completed) {
          moveArmed = false;
          updateSelectionControls();
          finishInkMove(move, activeRect);
        }
        activeRect = null;
        renderCanvas();
        return;
      }

      if (lasso) {
        if (completed) finishSelection();
        lasso = null;
        activeRect = null;
        paintVisibleCanvas(false);
        return;
      }

      if (activeStroke) {
        if (!completed) {
          recordTelemetry('cancel', { type: eventType, tool: finishedTool });
          activeStroke = null;
          lastRawPoint = null;
          activeRect = null;
          paintVisibleCanvas(false);
          return;
        }
        // Flush exact final pen-lift position without backward smoothing
        if (lastRawPoint && activeRect && activeStroke.points.length > 0) {
          const tail = activeStroke.points[activeStroke.points.length - 1];
          const w = activeRect.width || 640;
          const h = activeRect.height || 400;
          const tailDistPx = Math.hypot((lastRawPoint[0] - tail[0]) * w, (lastRawPoint[1] - tail[1]) * h);
          if (tailDistPx >= 0.25) {
            activeStroke.points.push(lastRawPoint);
          }
        }
        const committed = state.autoBeautify && activeStroke.mode === 'pen'
          ? beautifyStroke(activeStroke)
          : activeStroke;
        activeStroke = null;
        lastRawPoint = null;
        activeRect = null;

        const previousInkHash = record.ink.contentHash;
        if (record.ink.strokes.length === 0 && contentHash) {
          record.ink.contentHash = contentHash;
        }
        record.ink.strokes.push(committed);
        appendStrokeToBacking(committed);
        pushUndo({
          type: 'ink-add',
          strokeId: committed.id,
          stroke: committed,
          previousInkHash: previousInkHash,
          inkHash: record.ink.contentHash
        });
        saveRecord();
        updateCountsAndButtons();
        paintVisibleCanvas(false);
      } else {
        lastRawPoint = null;
        activeRect = null;
      }
    }

    canvas.addEventListener('pointerup', finishPointerGesture);
    canvas.addEventListener('pointercancel', finishPointerGesture);
    canvas.addEventListener('lostpointercapture', finishPointerGesture);
    canvas.addEventListener('pointerleave', clearHover);

    // Non-passive iPadOS WebKit touch guards: block native scroll/slide on stylus or active stroke
    function handleCanvasTouchGuard(ev) {
      const opts = {
        activeStroke: activePointerId !== null,
        fingerDraw: state.fingerDraw,
        withinPalmCooldown: activePointerType === 'pen' || (Date.now() - lastPenEndTime) < 350
      };
      if (shouldPreventTouchDefault(ev.touches, opts) || shouldPreventTouchDefault(ev.changedTouches, opts)) {
        ev.preventDefault();
      }
    }
    canvas.addEventListener('touchstart', handleCanvasTouchGuard, { passive: false });
    canvas.addEventListener('touchmove', handleCanvasTouchGuard, { passive: false });
    canvas.addEventListener('touchend', handleCanvasTouchGuard, { passive: false });
    canvas.addEventListener('touchcancel', handleCanvasTouchGuard, { passive: false });
    canvasWrap.addEventListener('touchstart', handleCanvasTouchGuard, { passive: false });
    canvasWrap.addEventListener('touchmove', handleCanvasTouchGuard, { passive: false });
    canvasWrap.addEventListener('touchend', handleCanvasTouchGuard, { passive: false });
    canvasWrap.addEventListener('touchcancel', handleCanvasTouchGuard, { passive: false });

    // Keep normal page scrolling off the main thread between strokes.
    function guardInkGesture(ev) {
      if (ev.cancelable) ev.preventDefault();
    }

    canvas.addEventListener('selectstart', function (ev) { ev.preventDefault(); });
    canvas.addEventListener('contextmenu', function (ev) { ev.preventDefault(); });
    canvas.addEventListener('dragstart', function (ev) { ev.preventDefault(); });

    /* --- Undo & Redo Actions --- */

    function performUndo() {
      finishPointerGesture({ type: 'pointercancel' });
      const action = undoStack.pop();
      if (!action) return;
      if (selectedInk.size) setSelectedInk(new Set());

      if (action.type === 'mark-add') {
        const idx = record.marks.findIndex(function (m) { return m.id === action.markId; });
        if (idx !== -1) {
          action.mark = record.marks[idx];
          action.index = idx;
          record.marks.splice(idx, 1);
        }
      } else if (action.type === 'mark-delete') {
        const pos = Math.min(action.index, record.marks.length);
        record.marks.splice(pos, 0, action.mark);
      } else if (action.type === 'star-add') {
        const idx = record.stars.findIndex(function (s) { return s.id === action.starId; });
        if (idx !== -1) {
          action.star = record.stars[idx];
          action.index = idx;
          record.stars.splice(idx, 1);
        }
      } else if (action.type === 'star-remove') {
        const pos = Math.min(action.index, record.stars.length);
        record.stars.splice(pos, 0, action.star);
      } else if (action.type === 'ink-add') {
        const idx = record.ink.strokes.findIndex(function (st) { return st.id === action.strokeId; });
        if (idx !== -1) {
          action.stroke = record.ink.strokes[idx];
          record.ink.strokes.splice(idx, 1);
          record.ink.contentHash = action.previousInkHash;
        }
        renderCanvas();
      } else if (action.type === 'ink-erase') {
        for (const item of action.removed) {
          record.ink.strokes.splice(item.index, 0, item.stroke);
        }
        renderCanvas();
      } else if (action.type === 'ink-clear') {
        record.ink.strokes = action.strokes.slice();
        record.ink.contentHash = action.contentHash;
        renderCanvas();
      } else if (action.type === 'ink-beautify') {
        record.ink.strokes = action.prevStrokes.map(function (st) {
          return cloneStrokeWithPoints(st, st.points.map(function (p) { return p.slice(); }));
        });
        renderCanvas();
      } else if (action.type === 'ink-move') {
        record.ink.strokes = action.before;
        renderCanvas();
      } else if (action.type === 'legacy-slide-copy') {
        Object.assign(record, action.before);
        delete record.legacySlideNotesCopied;
        renderCanvas();
      }

      redoStack.push(action);
      persistAndRender('Undone.');
    }

    function performRedo() {
      finishPointerGesture({ type: 'pointercancel' });
      const action = redoStack.pop();
      if (!action) return;
      if (selectedInk.size) setSelectedInk(new Set());

      if (action.type === 'mark-add' && action.mark) {
        record.marks.push(action.mark);
      } else if (action.type === 'mark-delete' && action.mark) {
        const idx = record.marks.findIndex(function (m) { return m.id === action.mark.id; });
        if (idx !== -1) record.marks.splice(idx, 1);
      } else if (action.type === 'star-add' && action.star) {
        record.stars.push(action.star);
      } else if (action.type === 'star-remove' && action.star) {
        const idx = record.stars.findIndex(function (s) { return s.id === action.star.id; });
        if (idx !== -1) record.stars.splice(idx, 1);
      } else if (action.type === 'ink-add' && action.stroke) {
        record.ink.strokes.push(action.stroke);
        record.ink.contentHash = action.inkHash;
        renderCanvas();
      } else if (action.type === 'ink-erase') {
        const ids = new Set(action.removed.map(function (item) { return item.stroke.id; }));
        record.ink.strokes = record.ink.strokes.filter(function (st) { return !ids.has(st.id); });
        renderCanvas();
      } else if (action.type === 'ink-clear') {
        record.ink.strokes = [];
        record.ink.contentHash = contentHash;
        renderCanvas();
      } else if (action.type === 'ink-beautify') {
        record.ink.strokes = action.nextStrokes.map(function (st) {
          return cloneStrokeWithPoints(st, st.points.map(function (p) { return p.slice(); }));
        });
        renderCanvas();
      } else if (action.type === 'ink-move') {
        record.ink.strokes = action.after;
        renderCanvas();
      } else if (action.type === 'legacy-slide-copy') {
        Object.assign(record, action.after, { legacySlideNotesCopied: true });
        renderCanvas();
      }

      undoStack.push(action);
      persistAndRender('Redone.');
    }

    /* --- Toolbar Wiring --- */

    function setToolbarOpen(open) {
      if (open) closeCourseNotes?.();
      if (open && state.inkOpen) setInkOpen(false);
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
      if (open) closeCourseNotes?.();
      if (!open) {
        finishPointerGesture({ type: 'pointercancel' });
        clearHover();
        if (selectedInk.size) setSelectedInk(new Set());
      }
      state.inkOpen = Boolean(open);
      if (!open) showOptions(null);
      if (open && state.toolbarOpen) setToolbarOpen(false);
      inkPanel.hidden = !state.inkOpen;
      quickInkBtn.setAttribute('aria-pressed', state.inkOpen ? 'true' : 'false');
      updateNotesLabel();
      if (!state.inkOpen && state.inkExpanded) {
        setInkExpanded(false);
      } else {
        toolIcon(expandBtn, state.inkExpanded ? 'compact' : 'expand', state.inkExpanded ? 'Compact' : 'Full Screen');
      }
      if (state.inkOpen) {
        updateLegacyNotice();
        if (record.hidden) {
          record.hidden = false;
          updateHiddenUI();
          saveRecord();
        }
        renderCanvas();
      }
    }

    function setInkExpanded(expanded) {
      finishPointerGesture({ type: 'pointercancel' });
      clearHover();
      state.inkExpanded = Boolean(expanded);
      moveBtn.hidden = state.inkExpanded;
      inkPanel.classList.toggle('annot-ink-panel--expanded', state.inkExpanded);
      expandBtn.setAttribute('aria-pressed', state.inkExpanded ? 'true' : 'false');
      toolIcon(expandBtn, state.inkExpanded ? 'compact' : 'expand', state.inkExpanded ? 'Compact' : 'Full Screen');
      if (doc.body && doc.body.classList) {
        doc.body.classList.toggle('annot-expanded-lock', state.inkExpanded);
      }
      if (state.inkOpen) {
        renderCanvas();
      }
    }

    function setInkTool(tool) {
      finishPointerGesture({ type: 'pointercancel' });
      clearHover();
      if (tool === 'eraser' || tool === 'select') {
        state.inkTool = tool;
      } else if (tool === 'highlighter') {
        state.inkTool = 'highlighter';
        if (state.inkColor === 'ink') {
          setInkColor('hl', true);
        }
      } else {
        state.inkTool = 'pen';
      }
      penBtn.setAttribute('aria-pressed', state.inkTool === 'pen' ? 'true' : 'false');
      markerBtn.setAttribute('aria-pressed', state.inkTool === 'highlighter' ? 'true' : 'false');
      eraserBtn.setAttribute('aria-pressed', state.inkTool === 'eraser' ? 'true' : 'false');
      selectBtn.setAttribute('aria-pressed', state.inkTool === 'select' ? 'true' : 'false');
      canvas.classList.toggle('is-eraser', state.inkTool === 'eraser');
      updateInkSizeControls();
      setSelectedInk(new Set());
    }

    function setInkColor(color, keepTool) {
      state.inkColor = VALID_INK_COLORS.has(color) ? color : 'ink';
      const swatches = [swatchInk, swatchAccent, swatchTrap, swatchHl];
      for (let i = 0; i < swatches.length; i += 1) {
        const sw = swatches[i];
        sw.setAttribute(
          'aria-pressed',
          sw.getAttribute('data-ink-color') === state.inkColor ? 'true' : 'false'
        );
      }
      if (!keepTool) {
        setInkTool(state.inkColor === 'hl' ? 'highlighter' : 'pen');
      }
    }

    function setInkPaper(paperVal) {
      const next = VALID_PAPERS.indexOf(paperVal) !== -1 ? paperVal : 'dot';
      state.inkPaper = next;
      for (let i = 0; i < VALID_PAPERS.length; i += 1) {
        canvasStage.classList.remove('annot-paper--' + VALID_PAPERS[i]);
      }
      canvasStage.classList.add('annot-paper--' + next);
      paperBtn.textContent = 'Paper: ' + (paperLabelMap[next] || 'Dot');
      savePrefs({ paper: next });
    }

    function toggleAutoBeautify() {
      state.autoBeautify = !state.autoBeautify;
      autoBeautifyBtn.setAttribute('aria-pressed', state.autoBeautify ? 'true' : 'false');
      savePrefs({ autoBeautify: state.autoBeautify });
      setStatus(state.autoBeautify ? 'Auto-beautify on.' : 'Auto-beautify off.');
    }

    function applyBeautifyAll() {
      finishPointerGesture({ type: 'pointercancel' });
      if (record.ink.strokes.length === 0) {
        setStatus('Write some notes first.');
        return;
      }
      const prevStrokes = record.ink.strokes.map(function (st) {
        return cloneStrokeWithPoints(st, st.points.map(function (p) { return p.slice(); }));
      });
      const nextStrokes = beautifyAllStrokes(record.ink.strokes);
      record.ink.strokes = nextStrokes;
      pushUndo({
        type: 'ink-beautify',
        prevStrokes: prevStrokes,
        nextStrokes: nextStrokes.map(function (st) {
          return cloneStrokeWithPoints(st, st.points.map(function (p) { return p.slice(); }));
        })
      });
      renderCanvas();
      persistAndRender('Handwriting refined.');
    }

    function cycleInkPaper() {
      const idx = VALID_PAPERS.indexOf(state.inkPaper);
      const next = VALID_PAPERS[(idx + 1) % VALID_PAPERS.length];
      setInkPaper(next);
    }

    function exportNotesPng() {
      if (record.ink.strokes.length === 0) {
        setStatus('Nothing written to export yet.');
        return;
      }
      const metrics = getCanvasMetrics();
      const scale = 2;
      const expCanvas = doc.createElement('canvas');
      expCanvas.width = Math.round(metrics.cssW * scale);
      expCanvas.height = Math.round(metrics.cssH * scale);
      const ectx = expCanvas.getContext ? expCanvas.getContext('2d') : null;
      if (!ectx) return;

      const rootStyle = win.getComputedStyle
        ? (win.getComputedStyle(annotRoot) || win.getComputedStyle(doc.documentElement))
        : null;
      const bg = (rootStyle && rootStyle.getPropertyValue('--annot-canvas-bg').trim()) || '#FAF9F6';
      const dotColor = (rootStyle && rootStyle.getPropertyValue('--annot-canvas-grid').trim()) || 'rgba(23, 26, 28, 0.08)';
      const lineColor = (rootStyle && rootStyle.getPropertyValue('--annot-paper-line').trim()) || 'rgba(23, 26, 28, 0.09)';

      ectx.setTransform(scale, 0, 0, scale, 0, 0);
      ectx.fillStyle = bg;
      ectx.fillRect(0, 0, metrics.cssW, metrics.cssH);

      if (state.inkPaper === 'dot') {
        ectx.fillStyle = dotColor;
        for (let y = 9; y < metrics.cssH; y += 18) {
          for (let x = 9; x < metrics.cssW; x += 18) {
            ectx.beginPath();
            ectx.arc(x, y, 0.9, 0, Math.PI * 2);
            ectx.fill();
          }
        }
      } else if (state.inkPaper === 'ruled') {
        ectx.strokeStyle = lineColor;
        ectx.lineWidth = 1;
        for (let y = 28; y < metrics.cssH; y += 28) {
          ectx.beginPath();
          ectx.moveTo(0, y);
          ectx.lineTo(metrics.cssW, y);
          ectx.stroke();
        }
      } else if (state.inkPaper === 'grid') {
        ectx.strokeStyle = lineColor;
        ectx.lineWidth = 1;
        for (let x = 20; x < metrics.cssW; x += 20) {
          ectx.beginPath();
          ectx.moveTo(x, 0);
          ectx.lineTo(x, metrics.cssH);
          ectx.stroke();
        }
        for (let y = 20; y < metrics.cssH; y += 20) {
          ectx.beginPath();
          ectx.moveTo(0, y);
          ectx.lineTo(metrics.cssW, y);
          ectx.stroke();
        }
      }

      for (let i = 0; i < record.ink.strokes.length; i += 1) {
        drawSingleStroke(ectx, record.ink.strokes[i], metrics.cssW, metrics.cssH);
      }

      const dataUrl = typeof expCanvas.toDataURL === 'function' ? expCanvas.toDataURL('image/png') : '';
      if (!dataUrl) return;
      const dl = createEl(doc, 'a', {
        'href': dataUrl,
        'download': slugify(lessonId) + '-notes.png'
      });
      doc.body.appendChild(dl);
      dl.click();
      doc.body.removeChild(dl);
      setStatus('Exported PNG.');
    }

    function setInkWidth(widthVal) {
      finishPointerGesture({ type: 'pointercancel' });
      clearHover();
      const parsed = Number(widthVal);
      const width = Number.isFinite(parsed) && parsed > 0 ? parsed : 2.8;
      if (state.inkTool === 'eraser') state.eraserWidth = width;
      else state.inkWidth = width;
      updateInkSizeControls();
    }

    function updateInkSizeControls() {
      const isEraser = state.inkTool === 'eraser';
      const width = isEraser ? state.eraserWidth : state.inkWidth;
      sizeGroup.setAttribute('aria-label', isEraser ? 'Eraser size' : 'Pen thickness');
      const sizeBtns = [sizeSmallBtn, sizeMedBtn, sizeLargeBtn];
      const sizeLabels = isEraser ? ['Small eraser', 'Medium eraser', 'Large eraser'] : ['Fine pen', 'Medium pen', 'Bold pen'];
      for (let i = 0; i < sizeBtns.length; i += 1) {
        const btn = sizeBtns[i];
        const btnW = Number(btn.getAttribute('data-ink-width'));
        btn.setAttribute('aria-label', sizeLabels[i]);
        btn.setAttribute('aria-pressed', Math.abs(btnW - width) < 0.05 ? 'true' : 'false');
      }
    }

    function toggleHidden() {
      record.hidden = !record.hidden;
      updateHiddenUI();
      saveRecord();
      setStatus(record.hidden ? 'Marks hidden.' : 'Marks shown.');
    }

    function clearInkStrokes() {
      finishPointerGesture({ type: 'pointercancel' });
      if (record.ink.strokes.length === 0) return;
      setSelectedInk(new Set());
      pushUndo({
        type: 'ink-clear',
        strokes: record.ink.strokes.slice(),
        contentHash: record.ink.contentHash
      });
      record.ink.strokes = [];
      record.ink.contentHash = contentHash;
      renderCanvas();
      persistAndRender('Pencil notes cleared.');
    }

    quickInkBtn.addEventListener('click', function () {
      setInkOpen(!state.inkOpen);
    });
    inkDoneBtn.addEventListener('click', function () {
      setInkOpen(false);
    });
    toggleBtn.addEventListener('click', function () {
      setToolbarOpen(!state.toolbarOpen);
    });
    hideBtn.addEventListener('click', toggleHidden);
    for (const [button, kind] of [[highlightBtn, 'highlight'], [underlineBtn, 'underline']]) {
      let capturedSelection = null;
      button.addEventListener('pointerdown', function () {
        capturedSelection = getSelectionQuoteInBlock(doc, win, blockMap);
      });
      button.addEventListener('pointercancel', function () { capturedSelection = null; });
      button.addEventListener('click', function (ev) {
        addMarkFromSelection(kind, ev.detail ? capturedSelection : null);
        capturedSelection = null;
      });
    }
    starModeBtn.addEventListener('click', function () {
      setStarMode(!state.starMode);
    });
    undoBtn.addEventListener('click', performUndo);
    inkUndoBtn.addEventListener('click', performUndo);
    redoBtn.addEventListener('click', performRedo);
    inkRedoBtn.addEventListener('click', performRedo);
    manageBtn.addEventListener('click', function () {
      setDrawerOpen(!state.drawerOpen);
    });

    penBtn.addEventListener('click', function () { setInkTool('pen'); });
    markerBtn.addEventListener('click', function () { setInkTool('highlighter'); });
    eraserBtn.addEventListener('click', function () { setInkTool('eraser'); });
    selectBtn.addEventListener('click', function () { setInkTool('select'); });
    deleteInkBtn.addEventListener('click', function () {
      finishPointerGesture({ type: 'pointercancel' });
      removeInk(selectedInk);
      selectBtn.focus();
    });
    moveInkBtn.addEventListener('click', function () {
      finishPointerGesture({ type: 'pointercancel' });
      moveArmed = selectedInk.size > 0 && !moveArmed;
      updateSelectionControls();
    });
    swatchInk.addEventListener('click', function () { setInkColor('ink'); });
    swatchAccent.addEventListener('click', function () { setInkColor('accent'); });
    swatchTrap.addEventListener('click', function () { setInkColor('trap'); });
    swatchHl.addEventListener('click', function () { setInkColor('hl'); });
    sizeSmallBtn.addEventListener('click', function () { setInkWidth(1.8); });
    sizeMedBtn.addEventListener('click', function () { setInkWidth(2.8); });
    sizeLargeBtn.addEventListener('click', function () { setInkWidth(4.4); });
    paperBtn.addEventListener('click', cycleInkPaper);
    autoBeautifyBtn.addEventListener('click', toggleAutoBeautify);
    beautifyAllBtn.addEventListener('click', applyBeautifyAll);
    exportBtn.addEventListener('click', exportNotesPng);
    expandBtn.addEventListener('click', function () { setInkExpanded(!state.inkExpanded); });
    inkClearBtn.addEventListener('click', clearInkStrokes);
    inkNoticeClearBtn.addEventListener('click', clearInkStrokes);
    legacyCopyBtn.addEventListener('click', copyEarlierNotes);

    doc.addEventListener('keydown', function (ev) {
      if (ev.key === 'Escape') {
        if (activePointerId !== null) {
          finishPointerGesture({ type: 'pointercancel' });
        } else if (!styleRow.hidden || !moreRow.hidden) {
          (styleRow.hidden ? moreBtn : styleBtn).focus();
          showOptions(null);
        } else if (state.inkOpen && selectedInk.size) {
          setSelectedInk(new Set());
        } else if (state.inkExpanded) {
          setInkExpanded(false);
        } else if (state.inkOpen) {
          setInkOpen(false);
        } else if (state.drawerOpen) {
          setDrawerOpen(false);
        } else if (state.toolbarOpen) {
          setToolbarOpen(false);
        }
      }
    });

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

    /* --- Floating ("Swimming") Dock Position & Drag Physics --- */

    let dockPos = { x: 16, y: 16 };
    let dragState = null;
    const surfaces = [annotRoot, doc.querySelector('.main-menu-drawer'), doc.querySelector('#search-modal')].filter(Boolean);
    const slideNav = isSlides && doc.querySelector('footer.controls');
    let lastSize = '';

    // Keep tool coordinates in screen CSS pixels while the document zooms underneath.
    function fitTools() {
      if (!viewport) return true;
      const scale = viewport.scale || 1;
      const width = Math.round(viewport.width * scale);
      const height = Math.round(viewport.height * scale);
      const shifted = scale !== 1 || viewport.offsetTop || viewport.offsetLeft ||
        height < win.innerHeight - 1;
      const size = width + 'x' + height + ':' + Boolean(shifted);
      const resized = size !== lastSize;
      lastSize = size;
      const transform = 'translate3d(' + viewport.offsetLeft + 'px,' + viewport.offsetTop + 'px,0) scale(' + 1 / scale + ')';
      for (const surface of surfaces) {
        if (resized) surface.classList.toggle('annot-viewport', !!shifted);
        if (!shifted) continue;
        if (resized) {
          surface.style.setProperty('--tools-width', width + 'px');
          surface.style.setProperty('--tools-height', height + 'px');
        }
        surface.style.setProperty('--tools-transform', transform);
      }
      if (slideNav) {
        slideNav.style.transform = scale === 1 ? '' :
          'translate3d(' + viewport.offsetLeft + 'px,calc(' + (viewport.offsetTop + viewport.height) +
          'px - 100dvh),0) scale(' + 1 / scale + ')';
      }
      return resized;
    }

    function applyDockPosition(nextX, nextY, skipSave) {
      const scale = viewport?.scale || 1;
      const viewW = Math.round(viewport?.width * scale) || win.innerWidth || 820;
      const viewH = Math.round(viewport?.height * scale) || win.innerHeight || 1024;

      const dockW = dockEl.offsetWidth || dockEl.getBoundingClientRect?.().width || 185;
      const dockH = dockEl.offsetHeight || dockEl.getBoundingClientRect?.().height || 46;
      const fallbackX = 16;
      let fallbackY = isSlides ? Math.max(12, viewH - dockH - 76) : (viewH - dockH - 16);
      if (typeof nextY !== 'number' && typeof state.dockRy !== 'number') {
        // Reserve room for a running timer even before its first render.
        if (fallbackX + dockW + 12 > viewW - 256) {
          fallbackY = Math.max(10, viewH - (isSlides ? 72 : 16) - 54 - dockH - 10);
        }
      }
      const targetX = typeof nextX === 'number'
        ? nextX
        : (typeof state.dockRx === 'number' ? state.dockRx * Math.max(0, viewW - dockW - 24) + 12 : fallbackX);
      const targetY = typeof nextY === 'number'
        ? nextY
        : (typeof state.dockRy === 'number' ? state.dockRy * Math.max(0, viewH - dockH - 24) + 12 : fallbackY);

      const clamped = clampDockPosition(targetX, targetY, dockW, dockH, viewW, viewH, 10);
      if (isSlides) clamped.y = Math.min(clamped.y, Math.max(10, viewH - dockH - 76));
      dockPos = clamped;
      if (dockEl.style && typeof dockEl.style.setProperty === 'function') {
        dockEl.style.setProperty('--annot-x', clamped.x + 'px');
        dockEl.style.setProperty('--annot-y', clamped.y + 'px');
        dockEl.style.setProperty('--annot-view-width', viewW + 'px');
      }
      dockEl.classList.toggle('annot-dock--top', clamped.y < viewH * 0.48);
      dockEl.classList.toggle('annot-dock--right', clamped.x + dockW * 0.5 > viewW * 0.55);

      if (!skipSave) {
        const spanX = Math.max(1, viewW - dockW - 20);
        const spanY = Math.max(1, viewH - dockH - 20);
        state.dockRx = clamp01((clamped.x - 10) / spanX);
        state.dockRy = clamp01((clamped.y - 10) / spanY);
        savePrefs({ dockRx: state.dockRx, dockRy: state.dockRy });
      }
    }

    dragHandle.addEventListener('pointerdown', function (ev) {
      if (dragState || (ev.button !== undefined && ev.button !== 0)) return;
      ev.preventDefault();
      try {
        if (typeof dragHandle.setPointerCapture === 'function') {
          dragHandle.setPointerCapture(ev.pointerId);
        }
      } catch (_e) {
        // Ignore capture failure in synthetic events
      }
      dragState = {
        pointerId: ev.pointerId,
        startClientX: ev.clientX,
        startClientY: ev.clientY,
        origX: dockPos.x,
        origY: dockPos.y
      };
      dockEl.classList.add('is-dragging');
    });

    dragHandle.addEventListener('pointermove', function (ev) {
      if (!dragState || ev.pointerId !== dragState.pointerId) return;
      ev.preventDefault();
      applyDockPosition(
        dragState.origX + (ev.clientX - dragState.startClientX) * (viewport?.scale || 1),
        dragState.origY + (ev.clientY - dragState.startClientY) * (viewport?.scale || 1),
        true
      );
    });

    function finishDockDrag(ev) {
      if (!dragState || (ev && ev.pointerId !== dragState.pointerId)) return;
      const pid = dragState.pointerId;
      dragState = null;
      dockEl.classList.remove('is-dragging');
      try {
        if (typeof dragHandle.hasPointerCapture === 'function' &&
            typeof dragHandle.releasePointerCapture === 'function' &&
            dragHandle.hasPointerCapture(pid)) {
          dragHandle.releasePointerCapture(pid);
        }
      } catch (_e) {
        // Ignore release errors
      }
      if (ev?.type === 'pointerup') applyDockPosition(dockPos.x, dockPos.y, false);
      else applyDockPosition(undefined, undefined, true);
    }

    dragHandle.addEventListener('pointerup', finishDockDrag);
    dragHandle.addEventListener('pointercancel', finishDockDrag);
    dragHandle.addEventListener('lostpointercapture', finishDockDrag);
    dragHandle.addEventListener('touchstart', function (ev) { ev.preventDefault(); }, { passive: false });
    dragHandle.addEventListener('touchmove', function (ev) { ev.preventDefault(); }, { passive: false });

    // Re-render canvas cleanly on resize / orientationchange / theme toggle
    let viewportRaf = null;
    let layoutChanged = false;
    function updateViewport() {
      viewportRaf = null;
      const resized = fitTools();
      // Panning a magnified page only changes the compositor transforms.
      if (!resized && !layoutChanged) return;
      layoutChanged = false;
      if (canvasGeometryChanged()) finishPointerGesture({ type: 'pointercancel' });
      clearHover();
      if (!dragState) applyDockPosition(undefined, undefined, true);
      if (state.inkOpen) renderCanvas();
    }
    function handleViewportChange(event) {
      if (event.target !== viewport) layoutChanged = true;
      if (viewportRaf !== null) return;
      if (win.requestAnimationFrame) viewportRaf = win.requestAnimationFrame(updateViewport);
      else updateViewport();
    }
    if (viewport) {
      viewport.addEventListener('resize', handleViewportChange);
      viewport.addEventListener('scroll', handleViewportChange);
      fitTools();
    }
    if (typeof win.addEventListener === 'function') {
      win.addEventListener('blur', function () {
        finishDockDrag();
        finishPointerGesture({ type: 'pointercancel' });
        clearHover();
      });
      win.addEventListener('resize', handleViewportChange);
      win.addEventListener('orientationchange', handleViewportChange);
    }

    if (typeof win.ResizeObserver === 'function') {
      const stageObserver = new win.ResizeObserver(function () {
        if (!state.inkOpen) return;
        cachedMetrics = null;
        if (canvasGeometryChanged()) finishPointerGesture({ type: 'pointercancel' });
        clearHover();
        renderCanvas();
      });
      stageObserver.observe(canvasStage);
    }

    const syncTheme = function () {
      refreshInkColorCache();
      if (state.inkOpen) renderCanvas();
    };
    if (typeof MutationObserver === 'function') {
      const themeObserver = new MutationObserver(syncTheme);
      if (doc.documentElement) {
        themeObserver.observe(doc.documentElement, {
          attributes: true,
          attributeFilter: ['data-theme', 'class']
        });
      }
      if (doc.body && typeof doc.body.getAttribute === 'function') {
        themeObserver.observe(doc.body, {
          attributes: true,
          attributeFilter: ['data-theme', 'class']
        });
      }
    }
    if (typeof win.matchMedia === 'function') {
      const colorSchemeMq = win.matchMedia('(prefers-color-scheme: dark)');
      if (colorSchemeMq) {
        if (typeof colorSchemeMq.addEventListener === 'function') {
          colorSchemeMq.addEventListener('change', syncTheme);
        } else if (typeof colorSchemeMq.addListener === 'function') {
          colorSchemeMq.addListener(syncTheme);
        }
      }
    }

    // Initial render
    updateHiddenUI();
    renderAllMarksAndStars();
    applyDockPosition(undefined, undefined, true);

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
    strokeNearPath: strokeNearPath,
    isStylusTouch: isStylusTouch,
    shouldPreventTouchDefault: shouldPreventTouchDefault,
    shouldCapturePointer: shouldCapturePointer,
    computeTiltMultiplier: computeTiltMultiplier,
    computeDynamicPressure: computeDynamicPressure,
    mapClientToNormalized: mapClientToNormalized,
    extractCoalescedSamples: extractCoalescedSamples,
    extractPredictedSamples: extractPredictedSamples,
    shouldAcceptSample: shouldAcceptSample,
    adaptiveSmoothPoint: adaptiveSmoothPoint,
    smoothPoint: smoothPoint,
    buildStrokeOutline: buildStrokeOutline,
    clampDockPosition: clampDockPosition,
    beautifyStroke: beautifyStroke,
    beautifyAllStrokes: beautifyAllStrokes,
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
