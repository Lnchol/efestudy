'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const timer = require('../templates/assets/focus-timer.js');

function createMockStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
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
    dump() {
      return Object.fromEntries(map.entries());
    }
  };
}

function createThrowingStorage() {
  return {
    getItem() {
      throw new Error('SecurityError: storage disabled');
    },
    setItem() {
      throw new Error('SecurityError: storage disabled');
    }
  };
}

function createMockDom() {
  function makeElement(tagName) {
    const attrs = new Map();
    const listeners = new Map();
    const el = {
      tagName: tagName.toUpperCase(),
      style: {},
      id: '',
      className: '',
      type: '',
      hidden: false,
      textContent: '',
      children: [],
      parentNode: null,
      setAttribute(name, value) {
        const str = String(value);
        attrs.set(name, str);
        if (name === 'id') this.id = str;
        if (name === 'class') this.className = str;
        if (name === 'hidden') this.hidden = true;
      },
      getAttribute(name) {
        if (name === 'id' && this.id) return this.id;
        if (name === 'class' && this.className) return this.className;
        return attrs.has(name) ? attrs.get(name) : null;
      },
      removeAttribute(name) {
        attrs.delete(name);
        if (name === 'hidden') this.hidden = false;
      },
      appendChild(child) {
        child.parentNode = this;
        this.children.push(child);
        return child;
      },
      removeChild(child) {
        const idx = this.children.indexOf(child);
        if (idx !== -1) {
          this.children.splice(idx, 1);
          child.parentNode = null;
        }
        return child;
      },
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type).add(fn);
      },
      removeEventListener(type, fn) {
        if (listeners.has(type)) listeners.get(type).delete(fn);
      },
      dispatchEvent(event) {
        const set = listeners.get(event.type);
        if (!set) return;
        for (const fn of Array.from(set)) {
          fn(event);
        }
      },
      click() {
        this.dispatchEvent({ type: 'click', target: this });
      },
      queryByClass(cls) {
        const result = [];
        const walk = (node) => {
          const classes = (node.className || '').split(/\s+/).filter(Boolean);
          if (classes.includes(cls)) result.push(node);
          for (const child of node.children) walk(child);
        };
        walk(this);
        return result;
      }
    };
    return el;
  }

  const docListeners = new Map();
  const winListeners = new Map();
  const body = makeElement('body');

  function findById(node, id) {
    if (node.id === id) return node;
    for (const child of node.children) {
      const found = findById(child, id);
      if (found) return found;
    }
    return null;
  }

  const doc = {
    body,
    hidden: false,
    createElement(tag) {
      return makeElement(tag);
    },
    createElementNS(_ns, tag) {
      return makeElement(tag);
    },
    getElementById(id) {
      return findById(body, id);
    },
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, new Set());
      docListeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      if (docListeners.has(type)) docListeners.get(type).delete(fn);
    },
    dispatchEvent(event) {
      const set = docListeners.get(event.type);
      if (!set) return;
      for (const fn of Array.from(set)) fn(event);
    }
  };

  const intervals = new Map();
  let nextIntervalId = 1;

  const win = {
    addEventListener(type, fn) {
      if (!winListeners.has(type)) winListeners.set(type, new Set());
      winListeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      if (winListeners.has(type)) winListeners.get(type).delete(fn);
    },
    dispatchEvent(event) {
      const set = winListeners.get(event.type);
      if (!set) return;
      for (const fn of Array.from(set)) fn(event);
    },
    setInterval(fn) {
      const id = nextIntervalId++;
      intervals.set(id, fn);
      return id;
    },
    clearInterval(id) {
      intervals.delete(id);
    },
    tickIntervals() {
      for (const fn of Array.from(intervals.values())) fn();
    },
    activeIntervalCount() {
      return intervals.size;
    }
  };

  return { doc, win };
}

test('constants and formatRemaining cover 25:00 countdown accurately', () => {
  assert.equal(timer.DEFAULT_DURATION_MS, 1500000);
  assert.equal(timer.STORAGE_KEY, 'efestudy-focus-timer-v1');
  assert.equal(timer.formatRemaining(1500000), '25:00');
  assert.equal(timer.formatRemaining(1499000), '24:59');
  assert.equal(timer.formatRemaining(61000), '01:01');
  assert.equal(timer.formatRemaining(1000), '00:01');
  assert.equal(timer.formatRemaining(250), '00:01');
  assert.equal(timer.formatRemaining(0), '00:00');
  assert.equal(timer.formatRemaining(-100), '00:00');
  assert.equal(timer.formatRemaining(Number.NaN), '00:00');
});

test('pure state transitions: start 25:00, pause, resume, reset', () => {
  const t0 = 1_000_000;
  const idle = timer.createIdleState(t0);
  assert.deepEqual(idle, {
    version: 1,
    status: 'idle',
    durationMs: 1500000,
    remainingMs: 1500000,
    deadlineMs: null,
    updatedAt: t0
  });

  const running = timer.startTimer(idle, t0);
  assert.equal(running.status, 'running');
  assert.equal(running.remainingMs, 1500000);
  assert.equal(running.deadlineMs, t0 + 1500000);

  // Pause after 5 minutes (300,000 ms)
  const paused = timer.pauseTimer(running, t0 + 300_000);
  assert.equal(paused.status, 'paused');
  assert.equal(paused.remainingMs, 1200000);
  assert.equal(paused.deadlineMs, null);

  // Resume 2 minutes later; remaining stays 20:00 with fresh deadline
  const resumed = timer.resumeTimer(paused, t0 + 420_000);
  assert.equal(resumed.status, 'running');
  assert.equal(resumed.remainingMs, 1200000);
  assert.equal(resumed.deadlineMs, t0 + 420_000 + 1200000);

  // Reset returns to idle 25:00
  const reset = timer.resetTimer(resumed, t0 + 450_000);
  assert.equal(reset.status, 'idle');
  assert.equal(reset.remainingMs, 1500000);
  assert.equal(reset.deadlineMs, null);
});

test('persistence and reload via mock storage recomputes from deadline', () => {
  const storage = createMockStorage();
  const t0 = 5_000_000;
  const started = timer.startTimer(t0);
  assert.equal(timer.saveState(storage, started), true);

  // Simulate page reload 10 minutes later
  const reloaded = timer.readState(storage, t0 + 600_000);
  assert.equal(reloaded.status, 'running');
  assert.equal(reloaded.remainingMs, 900_000);
  assert.equal(reloaded.deadlineMs, t0 + 1500000);
  assert.equal(timer.formatRemaining(reloaded.remainingMs), '15:00');
});

test('deterministic expiry at 00:00 with no auto-break', () => {
  const storage = createMockStorage();
  const t0 = 2_000_000;
  const started = timer.startTimer(t0);
  timer.saveState(storage, started);

  // Exactly at deadline
  const atDeadline = timer.syncTimer(started, t0 + 1500000);
  assert.equal(atDeadline.status, 'expired');
  assert.equal(atDeadline.remainingMs, 0);
  assert.equal(atDeadline.deadlineMs, null);

  // Well past deadline on reload -> still expired at 00:00, no auto-break
  const pastDeadline = timer.readState(storage, t0 + 2_500_000);
  assert.equal(pastDeadline.status, 'expired');
  assert.equal(pastDeadline.remainingMs, 0);
  assert.equal(pastDeadline.deadlineMs, null);
  assert.equal(pastDeadline.durationMs, 1500000);
});

test('corrupted storage recovery and throwing storage fallback', () => {
  const now = 9_000_000;
  const corruptedPayloads = [
    '{not-json',
    JSON.stringify({ version: 99, status: 'running', deadlineMs: now + 1000 }),
    JSON.stringify({ version: 1, status: 'break', remainingMs: 300000 }),
    JSON.stringify({ version: 1, status: 'running', deadlineMs: null }),
    JSON.stringify({ version: 1, status: 'paused', remainingMs: -50 }),
    JSON.stringify('unexpected-string')
  ];

  for (const payload of corruptedPayloads) {
    const storage = createMockStorage({ [timer.STORAGE_KEY]: payload });
    const recovered = timer.readState(storage, now);
    assert.equal(recovered.status, 'idle');
    assert.equal(recovered.remainingMs, 1500000);
    assert.equal(recovered.deadlineMs, null);
  }

  // Throwing storage must never throw
  const broken = createThrowingStorage();
  const fallback = timer.readState(broken, now);
  assert.equal(fallback.status, 'idle');
  assert.equal(timer.saveState(broken, fallback), false);
});

test('mountFocusTimer UI lifecycle, background-to-foreground jump, and announcements', () => {
  const { doc, win } = createMockDom();
  const storage = createMockStorage();
  let now = 10_000_000;

  const ctrl = timer.mountFocusTimer({ doc, win, storage, now: () => now });
  assert.ok(ctrl);
  assert.equal(ctrl.element.id, 'efestudy-focus-timer');
  assert.equal(ctrl.element.getAttribute('aria-label'), 'Focus timer');
  assert.equal(ctrl.element.getAttribute('data-state'), 'idle');

  const [primaryBtn] = ctrl.element.queryByClass('focus-timer__btn--primary');
  const [resetBtn] = ctrl.element.queryByClass('focus-timer__btn--secondary');
  const [timeEl] = ctrl.element.queryByClass('focus-timer__time');
  const [doneEl] = ctrl.element.queryByClass('focus-timer__done');
  const [liveRegion] = ctrl.element.queryByClass('focus-timer__sr-only');

  assert.equal(primaryBtn.getAttribute('aria-label'), 'Start 25:00');
  assert.equal(resetBtn.hidden, true);
  assert.equal(doneEl.hidden, true);
  assert.equal(win.activeIntervalCount(), 0);

  // Start 25:00
  primaryBtn.click();
  assert.equal(ctrl.getState().status, 'running');
  assert.equal(timeEl.textContent, '25:00');
  assert.equal(primaryBtn.getAttribute('aria-label'), 'Pause');
  assert.equal(resetBtn.hidden, false);
  assert.equal(liveRegion.textContent, 'Focus timer started for 25 minutes.');
  assert.equal(win.activeIntervalCount(), 1);

  // Advance clock by 2 minutes without ticking every second, then tick once:
  // liveRegion must NOT change on normal tick
  now += 120_000;
  win.tickIntervals();
  assert.equal(timeEl.textContent, '23:00');
  assert.equal(liveRegion.textContent, 'Focus timer started for 25 minutes.');

  // Pause
  primaryBtn.click();
  assert.equal(ctrl.getState().status, 'paused');
  assert.equal(primaryBtn.getAttribute('aria-label'), 'Resume');
  assert.equal(liveRegion.textContent, 'Focus timer paused.');
  assert.equal(win.activeIntervalCount(), 0);

  // Resume
  now += 60_000;
  primaryBtn.click();
  assert.equal(ctrl.getState().status, 'running');
  assert.equal(timeEl.textContent, '23:00');
  assert.equal(liveRegion.textContent, 'Focus timer resumed.');

  // Background-to-foreground time jump past deadline via visibilitychange
  now += 23 * 60 * 1000 + 5_000;
  doc.hidden = false;
  doc.dispatchEvent({ type: 'visibilitychange' });

  assert.equal(ctrl.getState().status, 'expired');
  assert.equal(timeEl.textContent, '00:00');
  assert.equal(doneEl.hidden, false);
  assert.equal(doneEl.textContent, 'Done');
  assert.equal(doneEl.getAttribute('role'), 'status');
  assert.equal(doneEl.getAttribute('aria-live'), 'polite');
  assert.equal(primaryBtn.getAttribute('aria-label'), 'Start 25:00');
  assert.equal(resetBtn.hidden, false);
  assert.equal(liveRegion.textContent, 'Focus timer done.');
  assert.equal(win.activeIntervalCount(), 0);

  // Persisted storage reflects expired state (no auto-break)
  const persisted = JSON.parse(storage.getItem(timer.STORAGE_KEY));
  assert.equal(persisted.status, 'expired');
  assert.equal(persisted.remainingMs, 0);
  assert.equal(persisted.deadlineMs, null);

  // Reset dismisses back to idle
  resetBtn.click();
  assert.equal(ctrl.getState().status, 'idle');
  assert.equal(doneEl.hidden, true);
  assert.equal(resetBtn.hidden, true);
  assert.equal(liveRegion.textContent, 'Focus timer reset.');

  ctrl.destroy();
});

test('zoom and pan update the floating timer once per frame and clean up on destroy', () => {
  const { doc, win } = createMockDom();
  doc.documentElement = { clientWidth: 820, clientHeight: 1180 };
  const view = win.visualViewport = Object.assign(new EventTarget(), {
    width: 410, height: 590, offsetLeft: 50, offsetTop: 100, scale: 2
  });
  const frames = new Map();
  win.requestAnimationFrame = fn => frames.set(frames.size + 1, fn).size;
  win.cancelAnimationFrame = id => frames.delete(id);
  const ctrl = timer.mountFocusTimer({ doc, win, storage: createMockStorage() });
  assert.equal(ctrl.element.style.transform, 'translate3d(-360px,-490px,0) scale(0.5)');
  Object.assign(view, { width: 820, height: 1180, offsetLeft: 0, offsetTop: 0, scale: 1 });
  view.dispatchEvent(new Event('resize'));
  view.dispatchEvent(new Event('scroll'));
  assert.equal(frames.size, 1);
  frames.get(1)();
  frames.clear();
  assert.equal(ctrl.element.style.transform, '');
  view.dispatchEvent(new Event('scroll'));
  ctrl.destroy();
  view.dispatchEvent(new Event('resize'));
  assert.equal(frames.size, 0);
});

test('duplicate-mount prevention guarantees singleton root', () => {
  const { doc, win } = createMockDom();
  const storage = createMockStorage();

  const first = timer.mountFocusTimer({ doc, win, storage, now: () => 1_000 });
  const second = timer.mountFocusTimer({ doc, win, storage, now: () => 2_000 });

  assert.ok(first);
  assert.equal(second, null);
  assert.equal(doc.body.children.length, 1);
  assert.equal(doc.body.children[0].id, 'efestudy-focus-timer');

  first.destroy();
});

test('mountFocusTimer works with throwing storage (in-memory fallback)', () => {
  const { doc, win } = createMockDom();
  const broken = createThrowingStorage();
  let now = 500_000;

  const ctrl = timer.mountFocusTimer({ doc, win, storage: broken, now: () => now });
  assert.ok(ctrl);
  const [primaryBtn] = ctrl.element.queryByClass('focus-timer__btn--primary');
  const [timeEl] = ctrl.element.queryByClass('focus-timer__time');

  primaryBtn.click();
  assert.equal(ctrl.getState().status, 'running');
  now += 60_000;
  win.dispatchEvent({ type: 'focus' });
  assert.equal(timeEl.textContent, '24:00');

  ctrl.destroy();
});
