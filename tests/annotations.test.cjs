'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const annot = require('../templates/assets/annotations.js');

function createMockStorage(initial) {
  const map = new Map(Object.entries(initial || {}));
  return {
    getItem(key) {
      return map.has(key) ? map.get(key) : null;
    },
    setItem(key, value) {
      map.set(key, String(value));
    },
    removeItem(key) {
      map.delete(key);
    },
    keys() {
      return Array.from(map.keys());
    }
  };
}

function createThrowingStorage() {
  return {
    getItem() {
      throw new Error('SecurityError: storage blocked on file://');
    },
    setItem() {
      throw new Error('SecurityError: storage blocked on file://');
    }
  };
}

test('schema v1 roundtrip and corrupted storage sanitization', () => {
  const storage = createMockStorage();
  const rec = annot.createEmptyRecord('week-01-bernoulli', 'hash-v1');
  rec.hidden = true;
  rec.marks.push({
    id: 'm1',
    kind: 'highlight',
    blockId: 'intro:paragraph:0',
    blockHash: annot.fnv1aHex('Pressure drops as velocity increases.'),
    quote: 'velocity increases',
    prefix: 'Pressure drops as ',
    suffix: '.',
    note: 'Key conservation idea',
    createdAt: '2026-01-01T00:00:00.000Z'
  });
  rec.stars.push({
    id: 's1',
    blockId: 'intro:equation:0',
    blockHash: annot.fnv1aHex('p + 1/2 rho v^2 = const'),
    targetKind: 'equation',
    excerpt: 'p + 1/2 rho v^2 = const',
    createdAt: '2026-01-01T00:00:00.000Z'
  });
  rec.ink.strokes.push({
    id: 'k1',
    color: 'accent',
    width: 2.5,
    points: [[0.1, 0.2, 0.5], [0.4, 0.5, 0.7]]
  });

  assert.equal(annot.writeRecordToStorage(storage, rec), true);
  const loaded = annot.readRecordFromStorage(storage, 'week-01-bernoulli', 'hash-v1');
  assert.equal(loaded.schemaVersion, annot.SCHEMA_VERSION);
  assert.equal(loaded.lessonId, 'week-01-bernoulli');
  assert.equal(loaded.hidden, true);
  assert.equal(loaded.marks.length, 1);
  assert.equal(loaded.marks[0].note, 'Key conservation idea');
  assert.equal(loaded.stars.length, 1);
  assert.equal(loaded.stars[0].targetKind, 'equation');
  assert.equal(loaded.ink.strokes.length, 1);
  assert.deepEqual(loaded.ink.strokes[0].points[0], [0.1, 0.2, 0.5]);

  // Corrupted JSON falls back cleanly to empty schema v1
  storage.setItem(annot.storageKeyForLesson('corrupt-json'), '{not valid json');
  const fromCorrupt = annot.readRecordFromStorage(storage, 'corrupt-json', 'h2');
  assert.equal(fromCorrupt.schemaVersion, 1);
  assert.deepEqual(fromCorrupt.marks, []);
  assert.deepEqual(fromCorrupt.stars, []);
  assert.deepEqual(fromCorrupt.ink.strokes, []);

  // Wrong schemaVersion resets cleanly
  const wrongVer = annot.sanitizeRecord({ schemaVersion: 99, marks: [{ id: 'x' }] }, 'l1', 'h1');
  assert.equal(wrongVer.schemaVersion, 1);
  assert.deepEqual(wrongVer.marks, []);

  // Partially malformed entries are stripped while valid entries survive
  const mixed = annot.sanitizeRecord({
    schemaVersion: 1,
    lessonId: 'l1',
    contentHash: 'h1',
    marks: [
      { id: 'bad1', kind: 'rainbow', blockId: 'a', blockHash: 'b', quote: 'q' },
      { id: 'good1', kind: 'underline', blockId: 'a', blockHash: 'b', quote: 'valid' }
    ],
    stars: [
      { id: 'badstar', blockId: '', blockHash: '' },
      { id: 'goodstar', blockId: 'a', blockHash: 'b', targetKind: 'figure', excerpt: 'Fig 1' }
    ],
    ink: {
      contentHash: 'h1',
      aspectRatio: -5,
      strokes: [
        { id: 'empty', color: 'ink', width: 2, points: [] },
        { id: 'ok', color: 'unknown', width: 999, points: [[1.5, -0.2, 0.8]] }
      ]
    }
  }, 'l1', 'h1');
  assert.equal(mixed.marks.length, 1);
  assert.equal(mixed.marks[0].id, 'good1');
  assert.equal(mixed.stars.length, 1);
  assert.equal(mixed.stars[0].targetKind, 'figure');
  assert.equal(mixed.ink.aspectRatio, 1.6);
  assert.equal(mixed.ink.strokes.length, 1);
  assert.equal(mixed.ink.strokes[0].color, 'ink');
  assert.equal(mixed.ink.strokes[0].width, 2.5);
  assert.deepEqual(mixed.ink.strokes[0].points[0], [1, 0, 0.8]);

  // Restricted storage that throws never crashes
  const throwing = createThrowingStorage();
  const safeLoad = annot.readRecordFromStorage(throwing, 'l1', 'h1');
  assert.equal(safeLoad.schemaVersion, 1);
  assert.equal(annot.writeRecordToStorage(throwing, safeLoad), false);
});

test('findQuoteRange disambiguates duplicate words using prefix and suffix', () => {
  const text = 'In steady flow, the flow velocity rises when the flow area narrows.';
  const firstIdx = text.indexOf('flow');
  const secondIdx = text.indexOf('flow', firstIdx + 1);
  const thirdIdx = text.indexOf('flow', secondIdx + 1);

  const matchSecond = annot.findQuoteRange(text, 'flow', 'steady flow, the ', ' velocity rises');
  assert.deepEqual(matchSecond, { start: secondIdx, end: secondIdx + 4 });

  const matchThird = annot.findQuoteRange(text, 'flow', 'rises when the ', ' area narrows.');
  assert.deepEqual(matchThird, { start: thirdIdx, end: thirdIdx + 4 });

  const missing = annot.findQuoteRange(text, 'turbulence', '', '');
  assert.equal(missing, null);
});

test('rebuild safety: changed block detaches marks & stars without misattachment while unchanged blocks anchor', () => {
  const oldP0 = 'Reynolds number compares inertial forces to viscous forces.';
  const oldP1 = 'Laminar pipe flow has a parabolic velocity profile.';
  const oldHash0 = annot.fnv1aHex(annot.normalizeText(oldP0));
  const oldHash1 = annot.fnv1aHex(annot.normalizeText(oldP1));

  const record = annot.createEmptyRecord('fluids-02', 'build-v1');
  record.marks.push(
    {
      id: 'm-changed',
      kind: 'highlight',
      blockId: 'sec1:paragraph:0',
      blockHash: oldHash0,
      quote: 'inertial forces',
      prefix: 'compares ',
      suffix: ' to viscous',
      note: '',
      createdAt: '2026-01-01T00:00:00.000Z'
    },
    {
      id: 'm-unchanged',
      kind: 'underline',
      blockId: 'sec1:paragraph:1',
      blockHash: oldHash1,
      quote: 'parabolic velocity profile',
      prefix: 'flow has a ',
      suffix: '.',
      note: '',
      createdAt: '2026-01-01T00:00:00.000Z'
    }
  );
  record.stars.push(
    {
      id: 's-changed',
      blockId: 'sec1:paragraph:0',
      blockHash: oldHash0,
      targetKind: 'paragraph',
      excerpt: oldP0,
      createdAt: '2026-01-01T00:00:00.000Z'
    },
    {
      id: 's-unchanged',
      blockId: 'sec1:paragraph:1',
      blockHash: oldHash1,
      targetKind: 'paragraph',
      excerpt: oldP1,
      createdAt: '2026-01-01T00:00:00.000Z'
    }
  );

  // Simulate rebuild: paragraph 0 was edited (even though it still contains "inertial forces"),
  // and paragraph 1 shifted to index 2 without text changes.
  const newP0 = 'The Reynolds number relates inertial forces to viscous drag in a duct.';
  const newBlocks = [
    {
      id: 'sec1:paragraph:0',
      hash: annot.fnv1aHex(annot.normalizeText(newP0)),
      text: newP0,
      kind: 'paragraph'
    },
    {
      id: 'sec1:paragraph:2',
      hash: oldHash1,
      text: oldP1,
      kind: 'paragraph'
    }
  ];

  const result = annot.reconcileAnnotations(record, newBlocks, 'build-v2');

  // Changed block's highlight & star MUST detach (never silently misattach!)
  assert.equal(result.detachedMarks.length, 1);
  assert.equal(result.detachedMarks[0].mark.id, 'm-changed');
  assert.equal(result.detachedStars.length, 1);
  assert.equal(result.detachedStars[0].star.id, 's-changed');

  // Unchanged block anchors cleanly even after shifting blockId via unique blockHash fallback
  assert.equal(result.anchoredMarks.length, 1);
  assert.equal(result.anchoredMarks[0].mark.id, 'm-unchanged');
  assert.equal(result.anchoredMarks[0].blockId, 'sec1:paragraph:2');
  assert.equal(
    oldP1.slice(result.anchoredMarks[0].start, result.anchoredMarks[0].end),
    'parabolic velocity profile'
  );
  assert.equal(result.anchoredStars.length, 1);
  assert.equal(result.anchoredStars[0].star.id, 's-unchanged');
  assert.equal(result.anchoredStars[0].blockId, 'sec1:paragraph:2');
});

test('ink contentHash mismatch detection on rebuild', () => {
  const recWithInk = annot.createEmptyRecord('fluids-03', 'hash-old');
  recWithInk.ink.strokes.push({
    id: 'k1',
    color: 'ink',
    width: 2.5,
    points: [[0.2, 0.2, 0.5], [0.5, 0.5, 0.5]]
  });

  const mismatch = annot.reconcileAnnotations(recWithInk, [], 'hash-new');
  assert.equal(mismatch.inkContentChanged, true);

  const matching = annot.reconcileAnnotations(recWithInk, [], 'hash-old');
  assert.equal(matching.inkContentChanged, false);

  const emptyInk = annot.createEmptyRecord('fluids-03', 'hash-old');
  const noStrokes = annot.reconcileAnnotations(emptyInk, [], 'hash-new');
  assert.equal(noStrokes.inkContentChanged, false);
});

test('shouldCapturePointer distinguishes pen, mouse, touch, and palmGuardActive', () => {
  assert.equal(annot.shouldCapturePointer({ pointerType: 'pen', button: 0 }, false), true);
  assert.equal(annot.shouldCapturePointer({ pointerType: 'pen', button: 0 }, true), true);
  assert.equal(annot.shouldCapturePointer({ pointerType: 'pen', button: 2, buttons: 2 }, false), false);
  assert.equal(annot.shouldCapturePointer({ pointerType: 'pen', button: 5, buttons: 32 }, false), true);
  assert.equal(annot.shouldCapturePointer({ pointerType: 'mouse', button: 0 }, false), true);
  assert.equal(annot.shouldCapturePointer({ pointerType: 'mouse', button: 2 }, false), false);
  assert.equal(annot.shouldCapturePointer({ pointerType: 'touch', button: 0 }, false), false);
  assert.equal(annot.shouldCapturePointer({ pointerType: 'touch', button: 0 }, true), true);
  assert.equal(annot.shouldCapturePointer({ pointerType: 'touch', button: 0 }, true, true), false);
  assert.equal(annot.shouldCapturePointer({ pointerType: 'pen', button: 0 }, false, true), true);
  assert.equal(annot.shouldCapturePointer(null, true), false);
});

test('isStylusTouch and shouldPreventTouchDefault distinguish Apple Pencil from finger scroll', () => {
  assert.equal(annot.isStylusTouch({ touchType: 'stylus' }), true);
  assert.equal(annot.isStylusTouch({ touchType: 'direct' }), false);
  assert.equal(annot.isStylusTouch(null), false);

  assert.equal(annot.shouldPreventTouchDefault([{ touchType: 'stylus' }], { fingerDraw: false }), true);
  assert.equal(annot.shouldPreventTouchDefault([{ touchType: 'direct' }], { fingerDraw: false }), false);
  assert.equal(annot.shouldPreventTouchDefault([{ touchType: 'direct' }], { fingerDraw: true }), true);
  assert.equal(annot.shouldPreventTouchDefault([{ touchType: 'direct' }], { activeStroke: true }), true);
  assert.equal(annot.shouldPreventTouchDefault([{ touchType: 'direct' }], { withinPalmCooldown: true }), true);
});

test('computeDynamicPressure, smoothPoint, and buildStrokeOutline produce natural ribbons safely', () => {
  const penSlow = annot.computeDynamicPressure(0.8, 'pen', 0.1, 0.5);
  const penFast = annot.computeDynamicPressure(0.8, 'pen', 3.0, 0.5);
  assert.ok(penSlow > penFast, 'faster pen strokes should taper thinner than slow strokes');

  const mouseSlow = annot.computeDynamicPressure(0.5, 'mouse', 0.05, 0.5);
  const mouseFast = annot.computeDynamicPressure(0.5, 'mouse', 2.5, 0.5);
  assert.ok(mouseSlow > mouseFast, 'faster mouse/touch strokes should simulate velocity thinning');

  const sm = annot.smoothPoint([0.1, 0.1, 0.5], [0.9, 0.9, 0.9], 0.5);
  assert.ok(sm[0] > 0.1 && sm[0] < 0.9);
  assert.ok(sm[1] > 0.1 && sm[1] < 0.9);

  const dot = annot.buildStrokeOutline([[0.5, 0.5, 0.6]], 640, 400, 2.8);
  assert.equal(dot.kind, 'dot');
  assert.ok(Number.isFinite(dot.r) && dot.r > 0);

  // Tight 180-degree hairpin reversal must not emit NaN/Infinity
  const hairpin = annot.buildStrokeOutline(
    [[0.2, 0.5, 0.5], [0.4, 0.5, 0.7], [0.2, 0.501, 0.6], [0.5, 0.55, 0.4]],
    640, 400, 2.8
  );
  assert.equal(hairpin.kind, 'ribbon');
  assert.equal(hairpin.left.length, hairpin.right.length);
  assert.ok(Array.isArray(hairpin.outline) && hairpin.outline.length > hairpin.left.length + hairpin.right.length);
  for (let i = 0; i < hairpin.outline.length; i += 1) {
    assert.ok(Number.isFinite(hairpin.outline[i].x) && Number.isFinite(hairpin.outline[i].y));
  }
});

test('computeTiltMultiplier and highlighter ink sanitization work safely', () => {
  assert.equal(annot.computeTiltMultiplier({ pointerType: 'mouse', tiltX: 60 }), 1);
  assert.equal(annot.computeTiltMultiplier({ pointerType: 'pen', tiltX: 0, tiltY: 0 }), 1);
  assert.ok(annot.computeTiltMultiplier({ pointerType: 'pen', tiltX: 55, tiltY: 0 }) > 1.1);
  assert.ok(annot.computeTiltMultiplier({ pointerType: 'pen', altitudeAngle: 0.4 }) > 1.1);

  const sanitized = annot.sanitizeRecord({
    schemaVersion: 1,
    lessonId: 'l1',
    contentHash: 'h1',
    ink: {
      contentHash: 'h1',
      aspectRatio: 1.6,
      strokes: [
        { id: 'hl1', color: 'hl', mode: 'highlighter', width: 3.0, points: [[0.1, 0.2, 0.5], [0.6, 0.2, 0.5]] }
      ]
    }
  }, 'l1', 'h1');
  assert.equal(sanitized.ink.strokes.length, 1);
  assert.equal(sanitized.ink.strokes[0].color, 'hl');
  assert.equal(sanitized.ink.strokes[0].mode, 'highlighter');
});

test('beautifyStroke, beautifyAllStrokes, and clampDockPosition behave deterministically', () => {
  // Straight line snap: slightly wobbly horizontal line snaps to straight flat line
  const wobblyLine = {
    id: 'line1',
    color: 'ink',
    mode: 'pen',
    width: 2.8,
    points: [
      [0.10, 0.50, 0.4],
      [0.25, 0.506, 0.6],
      [0.45, 0.495, 0.5],
      [0.65, 0.504, 0.7],
      [0.85, 0.501, 0.5]
    ]
  };
  const snapped = annot.beautifyStroke(wobblyLine);
  assert.equal(snapped.points.length, 5);
  const ySpread = Math.max(...snapped.points.map(p => p[1])) - Math.min(...snapped.points.map(p => p[1]));
  assert.ok(ySpread < 0.002, 'nearly horizontal stroke should snap flat');

  // Highlighter stroke passes through unmodified in shape
  const hl = { id: 'hl1', color: 'hl', mode: 'highlighter', width: 2.8, points: [[0.1, 0.2, 0.5], [0.4, 0.22, 0.5], [0.7, 0.2, 0.5]] };
  assert.deepEqual(annot.beautifyStroke(hl).points, hl.points);

  // Baseline alignment levels slanted multi-stroke writing row without clipping
  const slantedRow = [0, 1, 2, 3].map(idx => ({
    id: 'w' + idx,
    color: 'ink',
    mode: 'pen',
    width: 2.8,
    points: [
      [0.1 + idx * 0.2, 0.30 + idx * 0.025, 0.5],
      [0.14 + idx * 0.2, 0.34 + idx * 0.025, 0.6],
      [0.18 + idx * 0.2, 0.31 + idx * 0.025, 0.55]
    ]
  }));
  const leveled = annot.beautifyAllStrokes(slantedRow);
  assert.equal(leveled.length, 4);
  const ys = leveled.map(st => Math.max(...st.points.map(p => p[1])));
  const beforeSpread = 0.075;
  const afterSpread = Math.max(...ys) - Math.min(...ys);
  assert.ok(afterSpread < beforeSpread, 'baseline leveling should reduce drift across writing line');

  // clampDockPosition bounds floating toolbar inside viewport safely
  const clamped = annot.clampDockPosition(-50, 2000, 180, 48, 390, 844, 12);
  assert.equal(clamped.x, 12);
  assert.equal(clamped.y, 844 - 48 - 12);
});

test('hitTestStroke for eraser and createUndoStack push/pop/cap behavior', () => {
  const stroke = {
    id: 'k1',
    color: 'ink',
    width: 2.5,
    points: [[0.1, 0.5, 0.5], [0.9, 0.5, 0.5]]
  };

  assert.equal(annot.hitTestStroke(stroke, 0.5, 0.51, 0.025), true);
  assert.equal(annot.hitTestStroke(stroke, 0.5, 0.65, 0.025), false);

  const dotStroke = { id: 'k2', color: 'trap', width: 2.5, points: [[0.3, 0.3, 0.5]] };
  assert.equal(annot.hitTestStroke(dotStroke, 0.31, 0.31, 0.025), true);
  assert.equal(annot.hitTestStroke(dotStroke, 0.5, 0.5, 0.025), false);

  const stack = annot.createUndoStack(3);
  assert.equal(stack.canUndo(), false);
  stack.push({ type: 'a' });
  stack.push({ type: 'b' });
  stack.push({ type: 'c' });
  stack.push({ type: 'd' }); // drops 'a'
  assert.equal(stack.size(), 3);
  assert.deepEqual(stack.pop(), { type: 'd' });
  assert.deepEqual(stack.pop(), { type: 'c' });
  assert.deepEqual(stack.pop(), { type: 'b' });
  assert.equal(stack.pop(), null);
  assert.equal(stack.canUndo(), false);
});

test('per-lesson storage key isolation between lessonA and lessonB', () => {
  const storage = createMockStorage();
  const recA = annot.createEmptyRecord('lessonA', 'hA');
  recA.marks.push({
    id: 'mA',
    kind: 'highlight',
    blockId: 'intro:paragraph:0',
    blockHash: '11111111',
    quote: 'alpha',
    prefix: '',
    suffix: '',
    note: '',
    createdAt: '2026-01-01T00:00:00.000Z'
  });

  const recB = annot.createEmptyRecord('lessonB', 'hB');
  recB.stars.push({
    id: 'sB',
    blockId: 'intro:equation:0',
    blockHash: '22222222',
    targetKind: 'equation',
    excerpt: 'E = mc^2',
    createdAt: '2026-01-01T00:00:00.000Z'
  });

  annot.writeRecordToStorage(storage, recA);
  annot.writeRecordToStorage(storage, recB);

  assert.notEqual(annot.storageKeyForLesson('lessonA'), annot.storageKeyForLesson('lessonB'));
  const loadedA = annot.readRecordFromStorage(storage, 'lessonA', 'hA');
  const loadedB = annot.readRecordFromStorage(storage, 'lessonB', 'hB');

  assert.equal(loadedA.marks.length, 1);
  assert.equal(loadedA.stars.length, 0);
  assert.equal(loadedB.marks.length, 0);
  assert.equal(loadedB.stars.length, 1);
});

test('initAnnotations stays inactive without a main element', () => {
  const seen = [];
  const mockDoc = {
    querySelector(sel) {
      seen.push(sel);
      return null;
    }
  };
  const result = annot.initAnnotations({ document: mockDoc, window: {} });
  assert.equal(result, null);
  assert.deepEqual(seen, [
    'main.report-main[data-page-kind="report"]',
    'main.deck[data-page-kind="slides"]',
    'main'
  ]);
});

test('initAnnotations activates on slide decks (main.deck[data-page-kind="slides"]) cleanly', () => {
  const appendedToBody = [];
  const attrs = new Map([
    ['data-page-kind', 'slides'],
    ['data-lesson-id', 'fl101:L1:slides'],
    ['data-content-hash', 'abc123']
  ]);
  const mainEl = {
    tagName: 'MAIN',
    classList: {
      set: new Set(['deck']),
      add(c) { this.set.add(c); },
      remove(c) { this.set.delete(c); },
      toggle(c, force) { if (force === undefined) { if (this.set.has(c)) this.set.delete(c); else this.set.add(c); } else if (force) this.set.add(c); else this.set.delete(c); },
      contains(c) { return this.set.has(c); }
    },
    getAttribute(k) { return attrs.get(k) || null; },
    setAttribute(k, v) { attrs.set(k, String(v)); },
    querySelectorAll() { return []; },
    querySelector() { return null; }
  };
  function makeNode(tag) {
    const nodeAttrs = new Map();
    const cls = new Set();
    const node = {
      tagName: String(tag || 'div').toUpperCase(),
      children: [],
      textContent: '',
      value: '',
      disabled: false,
      checked: false,
      hidden: false,
      style: { setProperty() {} },
      classList: {
        add(c) { String(c).split(/\s+/).filter(Boolean).forEach(x => cls.add(x)); },
        remove(c) { String(c).split(/\s+/).filter(Boolean).forEach(x => cls.delete(x)); },
        toggle(c, f) { if (f === undefined) { if (cls.has(c)) cls.delete(c); else cls.add(c); } else if (f) cls.add(c); else cls.delete(c); },
        contains(c) { return cls.has(c); }
      },
      setAttribute(k, v) {
        if (k === 'class') String(v).split(/\s+/).filter(Boolean).forEach(x => cls.add(x));
        else nodeAttrs.set(k, String(v));
      },
      getAttribute(k) {
        if (k === 'class') return Array.from(cls).join(' ');
        return nodeAttrs.has(k) ? nodeAttrs.get(k) : null;
      },
      appendChild(child) { this.children.push(child); child.parentNode = this; return child; },
      removeChild(child) { this.children = this.children.filter(c => c !== child); },
      addEventListener() {},
      getContext() { return null; }
    };
    return node;
  }
  const mockDoc = {
    body: {
      classList: makeNode('body').classList,
      appendChild(el) { appendedToBody.push(el); }
    },
    documentElement: makeNode('html'),
    querySelector(sel) {
      return sel === 'main.deck[data-page-kind="slides"]' ? mainEl : null;
    },
    createElement(tag) { return makeNode(tag); },
    createTextNode(txt) { return { nodeValue: txt }; },
    addEventListener() {}
  };
  const storage = createMockStorage();
  const instance = annot.initAnnotations({
    document: mockDoc,
    window: { innerWidth: 820, innerHeight: 1180, localStorage: storage },
    storage
  });
  assert.ok(instance);
  assert.equal(instance.lessonId, 'fl101:L1:slides');
  assert.equal(appendedToBody.length, 1);
  assert.equal(appendedToBody[0].classList.contains('annot-root--slides'), true);
});

test('mapClientToNormalized maps all four edges, corners, zoom scale, and offsets accurately', () => {
  const rect = { left: 120, top: 80, width: 640, height: 400, scale: 1 };
  assert.deepEqual(annot.mapClientToNormalized(120, 80, rect), [0, 0]);
  assert.deepEqual(annot.mapClientToNormalized(760, 80, rect), [1, 0]);
  assert.deepEqual(annot.mapClientToNormalized(120, 480, rect), [0, 1]);
  assert.deepEqual(annot.mapClientToNormalized(760, 480, rect), [1, 1]);
  assert.deepEqual(annot.mapClientToNormalized(440, 280, rect), [0.5, 0.5]);

  // With zoom scale = 2, client span is half of scaled rect.width
  const zoomed = { left: 100, top: 50, width: 640, height: 400, scale: 2 };
  assert.deepEqual(annot.mapClientToNormalized(260, 150, zoomed), [0.5, 0.5]);
  assert.deepEqual(annot.mapClientToNormalized(420, 250, zoomed), [1, 1]);

  // Unclamped preserves out-of-bounds for exit clipping
  const out = annot.mapClientToNormalized(90, 80, rect, false);
  assert.ok(out[0] < 0);
  const clamped = annot.mapClientToNormalized(90, 80, rect, true);
  assert.deepEqual(clamped, [0, 0]);
});

test('extractCoalescedSamples sorts by timestamp, deduplicates, and falls back gracefully', () => {
  const fallbackEv = { clientX: 10, clientY: 20, pressure: 0.5, timeStamp: 100 };
  assert.deepEqual(annot.extractCoalescedSamples(fallbackEv), [fallbackEv]);

  const s1 = { clientX: 10, clientY: 10, pressure: 0.4, timeStamp: 10 };
  const s2 = { clientX: 20, clientY: 20, pressure: 0.5, timeStamp: 30 };
  const s3 = { clientX: 15, clientY: 15, pressure: 0.45, timeStamp: 20 };
  const s3dup = { clientX: 15, clientY: 15, pressure: 0.45, timeStamp: 20 };
  const coalescedEv = {
    getCoalescedEvents() { return [s2, s1, s3, s3dup]; }
  };
  const extracted = annot.extractCoalescedSamples(coalescedEv);
  assert.equal(extracted.length, 3);
  assert.deepEqual(extracted.map(s => s.timeStamp), [10, 20, 30]);
});

test('extractPredictedSamples caps at 3, stops at canvas bounds, and never persists', () => {
  const rect = { left: 0, top: 0, width: 640, height: 400, scale: 1 };
  const penEv = {
    pointerType: 'pen',
    getPredictedEvents() {
      return [
        { clientX: 320, clientY: 200 },
        { clientX: 340, clientY: 200 },
        { clientX: 360, clientY: 200 },
        { clientX: 380, clientY: 200 }
      ];
    }
  };
  const preds = annot.extractPredictedSamples(penEv, rect, 0.7, 3);
  assert.equal(preds.length, 3);
  assert.deepEqual(preds[0], [0.5, 0.5, 0.7]);

  // Stops before out-of-bounds predicted points
  const edgeEv = {
    pointerType: 'pen',
    getPredictedEvents() {
      return [
        { clientX: 630, clientY: 200 },
        { clientX: 650, clientY: 200 },
        { clientX: 660, clientY: 200 }
      ];
    }
  };
  assert.equal(annot.extractPredictedSamples(edgeEv, rect, 0.5, 3).length, 1);

  // Touch/mouse never emit predicted points
  assert.equal(annot.extractPredictedSamples({
    pointerType: 'touch',
    getPredictedEvents() { return [{ clientX: 100, clientY: 100 }]; }
  }, rect, 0.5, 3).length, 0);
});

test('adaptiveSmoothPoint preserves sharp corners and shouldAcceptSample keeps tiny slow marks', () => {
  // Micro-movements (0.7px) accepted when writing slowly, rejected when < 0.55px
  assert.equal(annot.shouldAcceptSample(0.7, 0.08), true);
  assert.equal(annot.shouldAcceptSample(0.4, 0.08), false);
  assert.equal(annot.shouldAcceptSample(0.7, 1.8), false);
  assert.equal(annot.shouldAcceptSample(1.0, 1.8), true);

  // Sharp 90-degree turn stays very close to raw target
  const corner = annot.adaptiveSmoothPoint([0.1, 0.2, 0.5], [0.5, 0.2, 0.5], [0.5, 0.3, 0.5], 0.4);
  assert.ok(Math.abs(corner[0] - 0.5) < 0.005, 'corner x should stay crisp');
  assert.ok(Math.abs(corner[1] - 0.3) < 0.01, 'corner y should track turn closely with minimal lag');

  // Fast straight move keeps low trailing lag
  const fast = annot.adaptiveSmoothPoint([0.1, 0.2, 0.5], [0.3, 0.2, 0.5], [0.5, 0.2, 0.5], 2.5);
  assert.ok(fast[0] >= 0.45, 'fast stroke should stay close to raw tip without excessive lag');
});

test('eraser strokeNearPath hits strokes at all four edges and corners accurately', () => {
  const rect = { width: 640, height: 400 };
  const radius = 12;
  const edgeStrokes = [
    { id: 'top-left', points: [[0, 0, 0.5], [0.05, 0.02, 0.5]] },
    { id: 'top-right', points: [[0.95, 0.01, 0.5], [1, 0, 0.5]] },
    { id: 'bottom-left', points: [[0, 1, 0.5], [0.04, 0.96, 0.5]] },
    { id: 'bottom-right', points: [[0.96, 0.96, 0.5], [1, 1, 0.5]] },
    { id: 'dot-edge', points: [[0.01, 0.5, 0.5]] }
  ];
  assert.equal(annot.strokeNearPath(edgeStrokes[0], [0, 0], [0.01, 0.01], rect, radius), true);
  assert.equal(annot.strokeNearPath(edgeStrokes[1], [0.99, 0.0], [1, 0.02], rect, radius), true);
  assert.equal(annot.strokeNearPath(edgeStrokes[2], [0, 0.98], [0.02, 1], rect, radius), true);
  assert.equal(annot.strokeNearPath(edgeStrokes[3], [0.98, 1], [1, 0.98], rect, radius), true);
  assert.equal(annot.strokeNearPath(edgeStrokes[4], [0, 0.5], [0.02, 0.5], rect, radius), true);
  // Far swipe misses
  assert.equal(annot.strokeNearPath(edgeStrokes[0], [0.5, 0.5], [0.6, 0.6], rect, radius), false);
});

test('initAnnotations never persists predicted points and cleans up on pointercancel/lostpointercapture', () => {
  const listeners = new Map();
  const docListeners = new Map();
  const rect = { left: 100, top: 100, width: 640, height: 400 };
  let interactiveCanvas = null;
  const attrs = new Map([
    ['data-page-kind', 'report'],
    ['data-lesson-id', 'test:L1:predict'],
    ['data-content-hash', 'h1']
  ]);
  const mainEl = {
    tagName: 'MAIN',
    classList: {
      set: new Set(['report-main']),
      add(c) { this.set.add(c); },
      remove(c) { this.set.delete(c); },
      toggle(c, f) { if (f === undefined) { if (this.set.has(c)) this.set.delete(c); else this.set.add(c); } else if (f) this.set.add(c); else this.set.delete(c); },
      contains(c) { return this.set.has(c); }
    },
    getAttribute(k) { return attrs.get(k) || null; },
    setAttribute(k, v) { attrs.set(k, String(v)); },
    querySelectorAll() { return []; },
    querySelector() { return null; }
  };
  function makeNode(tag) {
    const nodeAttrs = new Map();
    const cls = new Set();
    const node = {
      tagName: String(tag || 'div').toUpperCase(),
      children: [],
      textContent: '',
      value: '',
      disabled: false,
      checked: false,
      hidden: false,
      style: { setProperty() {} },
      classList: {
        add(c) { String(c).split(/\s+/).filter(Boolean).forEach(x => cls.add(x)); },
        remove(c) { String(c).split(/\s+/).filter(Boolean).forEach(x => cls.delete(x)); },
        toggle(c, f) { if (f === undefined) { if (cls.has(c)) cls.delete(c); else cls.add(c); } else if (f) cls.add(c); else cls.delete(c); },
        contains(c) { return cls.has(c); }
      },
      setAttribute(k, v) {
        if (k === 'class') String(v).split(/\s+/).filter(Boolean).forEach(x => cls.add(x));
        else nodeAttrs.set(k, String(v));
      },
      getAttribute(k) {
        if (k === 'class') return Array.from(cls).join(' ');
        return nodeAttrs.has(k) ? nodeAttrs.get(k) : null;
      },
      appendChild(child) {
        this.children.push(child);
        child.parentNode = this;
        if (child.classList && child.classList.contains('annot-ink-canvas')) interactiveCanvas = child;
        return child;
      },
      removeChild(child) { this.children = this.children.filter(c => c !== child); },
      addEventListener(type, fn) {
        if (!listeners.has(this)) listeners.set(this, new Map());
        const m = listeners.get(this);
        if (!m.has(type)) m.set(type, []);
        m.get(type).push(fn);
      },
      getBoundingClientRect() { return rect; },
      clientWidth: 640,
      clientHeight: 400,
      getContext() { return null; }
    };
    return node;
  }
  const emit = (target, type, ev) => {
    const map = target === mockDoc ? docListeners : listeners.get(target);
    if (!map) return;
    const fns = target === mockDoc ? (map.get(type) || []) : (map.get(type) || []);
    for (const fn of fns.slice()) fn(Object.assign({ type, preventDefault() {}, stopPropagation() {} }, ev));
  };
  const mockDoc = {
    body: { classList: makeNode('body').classList, appendChild() {} },
    documentElement: makeNode('html'),
    querySelector(sel) { return sel === 'main.report-main[data-page-kind="report"]' ? mainEl : null; },
    createElement(tag) { return makeNode(tag); },
    createTextNode(txt) { return { nodeValue: txt }; },
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, []);
      docListeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      const arr = docListeners.get(type);
      if (!arr) return;
      docListeners.set(type, arr.filter(x => x !== fn));
    }
  };
  const storage = createMockStorage();
  const inst = annot.initAnnotations({
    document: mockDoc,
    window: { innerWidth: 1180, innerHeight: 820, localStorage: storage },
    storage
  });
  assert.ok(interactiveCanvas);

  // Predicted points must NOT be persisted into saved stroke
  emit(interactiveCanvas, 'pointerdown', { pointerId: 1, pointerType: 'pen', button: 0, clientX: 164, clientY: 200, pressure: 0.5, timeStamp: 1 });
  emit(interactiveCanvas, 'pointermove', {
    pointerId: 1, pointerType: 'pen', button: -1, clientX: 292, clientY: 200, pressure: 0.6, timeStamp: 10,
    getPredictedEvents() { return [{ clientX: 500, clientY: 200 }, { clientX: 600, clientY: 200 }]; }
  });
  emit(interactiveCanvas, 'pointerup', { pointerId: 1, pointerType: 'pen', button: 0, clientX: 292, clientY: 200, pressure: 0.5, timeStamp: 20 });
  assert.equal(inst.record.ink.strokes.length, 1);
  const savedMaxX = Math.max(...inst.record.ink.strokes[0].points.map(p => p[0]));
  assert.ok(savedMaxX <= 0.305, 'predicted points (x>0.6) must never be persisted, got max x=' + savedMaxX);

  // Cancelled / lostpointercapture gesture must discard partial stroke and clean up touchmove guard
  emit(interactiveCanvas, 'pointerdown', { pointerId: 2, pointerType: 'pen', button: 0, clientX: 150, clientY: 150, pressure: 0.5, timeStamp: 30 });
  emit(interactiveCanvas, 'pointermove', { pointerId: 2, pointerType: 'pen', button: -1, clientX: 250, clientY: 250, pressure: 0.5, timeStamp: 40 });
  assert.equal((docListeners.get('touchmove') || []).length, 1);
  emit(interactiveCanvas, 'lostpointercapture', { pointerId: 2, pointerType: 'pen', timeStamp: 50 });
  assert.equal(inst.record.ink.strokes.length, 1, 'lostpointercapture must not commit stroke');
  assert.equal((docListeners.get('touchmove') || []).length, 0, 'lostpointercapture must remove touchmove scroll guard');
});
