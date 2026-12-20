/* ==========================================================================
   efestudy — Persistent Floating Focus Timer
   Deadline-based 25:00 timer. CSP-safe, offline-first, file:// safe.
   ========================================================================== */
(function (root) {
  'use strict';

  var DEFAULT_DURATION_MS = 1500000;
  var STORAGE_KEY = 'efestudy-focus-timer-v1';
  var ROOT_ID = 'efestudy-focus-timer';
  var SCHEMA_VERSION = 1;
  var TICK_MS = 250;
  var SVG_NS = 'http://www.w3.org/2000/svg';

  function resolveNow(now) {
    return typeof now === 'number' && Number.isFinite(now) ? now : Date.now();
  }

  function createIdleState(now) {
    var ts = resolveNow(now);
    return {
      version: SCHEMA_VERSION,
      status: 'idle',
      durationMs: DEFAULT_DURATION_MS,
      remainingMs: DEFAULT_DURATION_MS,
      deadlineMs: null,
      updatedAt: ts
    };
  }

  function isValidDuration(value) {
    return typeof value === 'number' && Number.isFinite(value) && value > 0;
  }

  function syncTimer(state, now) {
    var ts = resolveNow(now);
    if (!state || typeof state !== 'object' || state.version !== SCHEMA_VERSION) {
      return createIdleState(ts);
    }

    var durationMs = isValidDuration(state.durationMs) ? state.durationMs : DEFAULT_DURATION_MS;
    var updatedAt = typeof state.updatedAt === 'number' && Number.isFinite(state.updatedAt)
      ? state.updatedAt
      : ts;

    if (state.status === 'idle') {
      return {
        version: SCHEMA_VERSION,
        status: 'idle',
        durationMs: durationMs,
        remainingMs: durationMs,
        deadlineMs: null,
        updatedAt: updatedAt
      };
    }

    if (state.status === 'running') {
      if (typeof state.deadlineMs !== 'number' || !Number.isFinite(state.deadlineMs)) {
        return createIdleState(ts);
      }
      var remainingMs = Math.max(0, state.deadlineMs - ts);
      if (remainingMs <= 0) {
        return {
          version: SCHEMA_VERSION,
          status: 'expired',
          durationMs: durationMs,
          remainingMs: 0,
          deadlineMs: null,
          updatedAt: ts
        };
      }
      return {
        version: SCHEMA_VERSION,
        status: 'running',
        durationMs: durationMs,
        remainingMs: remainingMs,
        deadlineMs: state.deadlineMs,
        updatedAt: updatedAt
      };
    }

    if (state.status === 'paused') {
      if (typeof state.remainingMs !== 'number' || !Number.isFinite(state.remainingMs) || state.remainingMs < 0) {
        return createIdleState(ts);
      }
      if (state.remainingMs <= 0) {
        return {
          version: SCHEMA_VERSION,
          status: 'expired',
          durationMs: durationMs,
          remainingMs: 0,
          deadlineMs: null,
          updatedAt: updatedAt
        };
      }
      return {
        version: SCHEMA_VERSION,
        status: 'paused',
        durationMs: durationMs,
        remainingMs: Math.min(durationMs, state.remainingMs),
        deadlineMs: null,
        updatedAt: updatedAt
      };
    }

    if (state.status === 'expired') {
      return {
        version: SCHEMA_VERSION,
        status: 'expired',
        durationMs: durationMs,
        remainingMs: 0,
        deadlineMs: null,
        updatedAt: updatedAt
      };
    }

    return createIdleState(ts);
  }

  function readState(storage, now) {
    var ts = resolveNow(now);
    if (!storage || typeof storage.getItem !== 'function') {
      return createIdleState(ts);
    }
    var raw = null;
    try {
      raw = storage.getItem(STORAGE_KEY);
    } catch (_err) {
      return createIdleState(ts);
    }
    if (!raw || typeof raw !== 'string') {
      return createIdleState(ts);
    }
    try {
      var parsed = JSON.parse(raw);
      return syncTimer(parsed, ts);
    } catch (_parseErr) {
      return createIdleState(ts);
    }
  }

  function saveState(storage, state) {
    if (!storage || typeof storage.setItem !== 'function') {
      return false;
    }
    try {
      storage.setItem(STORAGE_KEY, JSON.stringify(state));
      return true;
    } catch (_err) {
      return false;
    }
  }

  function startTimer(stateOrNow, maybeNow) {
    var ts = typeof stateOrNow === 'number' ? resolveNow(stateOrNow) : resolveNow(maybeNow);
    return {
      version: SCHEMA_VERSION,
      status: 'running',
      durationMs: DEFAULT_DURATION_MS,
      remainingMs: DEFAULT_DURATION_MS,
      deadlineMs: ts + DEFAULT_DURATION_MS,
      updatedAt: ts
    };
  }

  function pauseTimer(state, now) {
    var ts = resolveNow(now);
    var synced = syncTimer(state, ts);
    if (synced.status !== 'running') {
      return synced;
    }
    return {
      version: SCHEMA_VERSION,
      status: 'paused',
      durationMs: synced.durationMs,
      remainingMs: synced.remainingMs,
      deadlineMs: null,
      updatedAt: ts
    };
  }

  function resumeTimer(state, now) {
    var ts = resolveNow(now);
    var synced = syncTimer(state, ts);
    if (synced.status !== 'paused') {
      return synced;
    }
    if (synced.remainingMs <= 0) {
      return {
        version: SCHEMA_VERSION,
        status: 'expired',
        durationMs: synced.durationMs,
        remainingMs: 0,
        deadlineMs: null,
        updatedAt: ts
      };
    }
    return {
      version: SCHEMA_VERSION,
      status: 'running',
      durationMs: synced.durationMs,
      remainingMs: synced.remainingMs,
      deadlineMs: ts + synced.remainingMs,
      updatedAt: ts
    };
  }

  function resetTimer(stateOrNow, maybeNow) {
    var ts = typeof stateOrNow === 'number' ? resolveNow(stateOrNow) : resolveNow(maybeNow);
    return createIdleState(ts);
  }

  function formatRemaining(ms) {
    if (typeof ms !== 'number' || !Number.isFinite(ms) || ms <= 0) {
      return '00:00';
    }
    var totalSeconds = Math.ceil(ms / 1000);
    var minutes = Math.floor(totalSeconds / 60);
    var seconds = totalSeconds % 60;
    var mm = minutes < 10 ? '0' + minutes : String(minutes);
    var ss = seconds < 10 ? '0' + seconds : String(seconds);
    return mm + ':' + ss;
  }

  function getSafeStorage(win) {
    if (!win) {
      return null;
    }
    try {
      return win.localStorage || null;
    } catch (_err) {
      return null;
    }
  }

  function createTimerIcon(doc, kind, pathData) {
    if (typeof doc.createElementNS !== 'function') {
      return null;
    }
    var svg = doc.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('class', 'focus-timer__icon focus-timer__icon--' + kind);
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('focusable', 'false');

    var path = doc.createElementNS(SVG_NS, 'path');
    path.setAttribute('d', pathData);
    path.setAttribute('stroke', 'currentColor');
    path.setAttribute('stroke-width', '1.8');
    path.setAttribute('stroke-linecap', 'round');
    path.setAttribute('stroke-linejoin', 'round');
    svg.appendChild(path);

    return svg;
  }

  function mountFocusTimer(options) {
    var opts = options || {};
    var doc = opts.doc || (typeof document !== 'undefined' ? document : null);
    var win = opts.win || (typeof window !== 'undefined' ? window : null);
    if (!doc || !doc.body) {
      return null;
    }
    if (doc.getElementById(ROOT_ID)) {
      return null;
    }

    var nowFn = typeof opts.now === 'function' ? opts.now : function () { return Date.now(); };
    var hasExplicitStorage = Object.prototype.hasOwnProperty.call(opts, 'storage');
    var storage = hasExplicitStorage ? opts.storage : getSafeStorage(win);
    var setIntervalFn = opts.setInterval || (win && win.setInterval ? win.setInterval.bind(win) : setInterval);
    var clearIntervalFn = opts.clearInterval || (win && win.clearInterval ? win.clearInterval.bind(win) : clearInterval);

    var storageReadable = Boolean(storage && typeof storage.getItem === 'function');
    var initialRawStatus = null;
    if (storageReadable) {
      try {
        var rawStr = storage.getItem(STORAGE_KEY);
        if (rawStr) {
          var parsedRaw = JSON.parse(rawStr);
          if (parsedRaw && typeof parsedRaw.status === 'string') {
            initialRawStatus = parsedRaw.status;
          }
        }
      } catch (_err) {
        storageReadable = false;
      }
    }

    var state = readState(storage, nowFn());
    if (initialRawStatus === 'running' && state.status === 'expired') {
      saveState(storage, state);
    }

    var aside = doc.createElement('aside');
    aside.id = ROOT_ID;
    aside.className = 'focus-timer';
    aside.setAttribute('aria-label', 'Focus timer');

    var pill = doc.createElement('div');
    pill.className = 'focus-timer__pill';

    var readout = doc.createElement('div');
    readout.className = 'focus-timer__readout';

    var dot = doc.createElement('span');
    dot.className = 'focus-timer__dot';
    dot.setAttribute('aria-hidden', 'true');

    var timeEl = doc.createElement('span');
    timeEl.className = 'focus-timer__time';
    timeEl.setAttribute('role', 'timer');
    timeEl.setAttribute('aria-label', 'Remaining focus time');

    var doneEl = doc.createElement('span');
    doneEl.className = 'focus-timer__done';
    doneEl.setAttribute('role', 'status');
    doneEl.setAttribute('aria-live', 'polite');

    readout.appendChild(dot);
    readout.appendChild(timeEl);
    readout.appendChild(doneEl);

    var actions = doc.createElement('div');
    actions.className = 'focus-timer__actions';

    var primaryBtn = doc.createElement('button');
    primaryBtn.type = 'button';
    primaryBtn.className = 'focus-timer__btn focus-timer__btn--primary';

    var primaryIcon = createTimerIcon(doc, 'start', 'M9 2h6M12 2v3M19 7l1.5-1.5 M20.5 13.5a8.5 8.5 0 1 1-17 0 8.5 8.5 0 1 1 17 0 M10.5 10.5l4.5 3-4.5 3z');
    var primaryLabel = doc.createElement('span');
    primaryLabel.className = 'focus-timer__btn-label';
    if (primaryIcon) {
      primaryBtn.appendChild(primaryIcon);
      primaryBtn.appendChild(createTimerIcon(doc, 'pause', 'M9 6v12M15 6v12'));
      primaryBtn.appendChild(createTimerIcon(doc, 'resume', 'M7 5l11 7-11 7z'));
    }
    primaryBtn.appendChild(primaryLabel);

    var resetBtn = doc.createElement('button');
    resetBtn.type = 'button';
    resetBtn.className = 'focus-timer__btn focus-timer__btn--secondary';
    resetBtn.textContent = 'Reset';
    if (primaryIcon) {
      resetBtn.textContent = '';
      resetBtn.setAttribute('aria-label', 'Reset');
      resetBtn.title = 'Reset focus timer';
      resetBtn.appendChild(createTimerIcon(doc, 'reset', 'M4 10a8 8 0 1 1 1 7M4 4v6h6'));
    }

    actions.appendChild(primaryBtn);
    actions.appendChild(resetBtn);

    var liveRegion = doc.createElement('span');
    liveRegion.className = 'focus-timer__sr-only';
    liveRegion.setAttribute('role', 'status');
    liveRegion.setAttribute('aria-live', 'polite');
    liveRegion.setAttribute('aria-atomic', 'true');

    pill.appendChild(readout);
    pill.appendChild(actions);
    aside.appendChild(pill);
    aside.appendChild(liveRegion);

    var intervalId = null;
    var destroyed = false;

    function announce(message) {
      if (liveRegion.textContent === message) {
        liveRegion.textContent = '';
      }
      liveRegion.textContent = message;
    }

    function stopTicker() {
      if (intervalId !== null) {
        clearIntervalFn(intervalId);
        intervalId = null;
      }
    }

    function setHidden(el, isHidden) {
      if (!el) {
        return;
      }
      el.hidden = Boolean(isHidden);
      if (typeof el.setAttribute === 'function' && typeof el.removeAttribute === 'function') {
        if (isHidden) {
          el.setAttribute('hidden', '');
        } else {
          el.removeAttribute('hidden');
        }
      }
    }

    function render() {
      aside.setAttribute('data-state', state.status);
      primaryBtn.title = state.status === 'running' ? 'Pause focus timer' :
        state.status === 'paused' ? 'Resume focus timer' : 'Start 25-minute focus timer';

      if (state.status === 'idle') {
        setHidden(readout, true);
        setHidden(doneEl, true);
        doneEl.textContent = '';
        timeEl.textContent = formatRemaining(state.durationMs);
        setHidden(primaryIcon, false);
        primaryLabel.textContent = 'Start 25:00';
        primaryBtn.setAttribute('aria-label', 'Start 25:00');
        setHidden(resetBtn, true);
        return;
      }

      setHidden(readout, false);
      timeEl.textContent = formatRemaining(state.remainingMs);
      setHidden(resetBtn, false);

      if (state.status === 'running') {
        setHidden(doneEl, true);
        doneEl.textContent = '';
        setHidden(primaryIcon, true);
        primaryLabel.textContent = 'Pause';
        primaryBtn.setAttribute('aria-label', 'Pause');
        return;
      }

      if (state.status === 'paused') {
        setHidden(doneEl, true);
        doneEl.textContent = '';
        setHidden(primaryIcon, true);
        primaryLabel.textContent = 'Resume';
        primaryBtn.setAttribute('aria-label', 'Resume');
        return;
      }

      // expired
      setHidden(doneEl, false);
      doneEl.textContent = 'Done';
      setHidden(primaryIcon, false);
      primaryLabel.textContent = 'Start 25:00';
      primaryBtn.setAttribute('aria-label', 'Start 25:00');
    }

    function ensureTicker() {
      if (state.status === 'running') {
        if (intervalId === null) {
          intervalId = setIntervalFn(handleTick, TICK_MS);
        }
      } else {
        stopTicker();
      }
    }

    function persist(nextState) {
      var saved = saveState(storage, nextState);
      if (saved) {
        storageReadable = true;
      }
    }

    function commitState(nextState, announcement) {
      state = nextState;
      persist(state);
      ensureTicker();
      render();
      if (announcement) {
        announce(announcement);
      }
    }

    function handleTick() {
      if (destroyed || state.status !== 'running') {
        stopTicker();
        return;
      }
      var nextState = syncTimer(state, nowFn());
      if (nextState.status === 'expired') {
        commitState(nextState, 'Focus timer done.');
        return;
      }
      state = nextState;
      // Only the displayed second changes during a running tick.
      var remaining = formatRemaining(state.remainingMs);
      if (timeEl.textContent !== remaining) timeEl.textContent = remaining;
    }

    function handleResync(fromStorageEvent) {
      if (destroyed) {
        return;
      }
      var ts = nowFn();
      var prevStatus = state.status;
      var nextState;

      if (storage && typeof storage.getItem === 'function') {
        var loadedFromStorage = false;
        try {
          var raw = storage.getItem(STORAGE_KEY);
          if (raw) {
            nextState = syncTimer(JSON.parse(raw), ts);
            loadedFromStorage = true;
          } else if (fromStorageEvent) {
            nextState = createIdleState(ts);
            loadedFromStorage = true;
          }
        } catch (_err) {
          loadedFromStorage = false;
        }
        if (!loadedFromStorage) {
          nextState = syncTimer(state, ts);
        }
      } else {
        nextState = syncTimer(state, ts);
      }

      state = nextState;
      if (prevStatus === 'running' && state.status === 'expired') {
        persist(state);
        ensureTicker();
        render();
        announce('Focus timer done.');
        return;
      }

      if (state.status === 'expired' && prevStatus !== 'expired') {
        persist(state);
      }
      ensureTicker();
      render();
    }

    function handlePrimaryClick() {
      var ts = nowFn();
      if (state.status === 'idle' || state.status === 'expired') {
        commitState(startTimer(state, ts), 'Focus timer started for 25 minutes.');
        return;
      }
      if (state.status === 'running') {
        var paused = pauseTimer(state, ts);
        commitState(
          paused,
          paused.status === 'expired' ? 'Focus timer done.' : 'Focus timer paused.'
        );
        return;
      }
      if (state.status === 'paused') {
        var resumed = resumeTimer(state, ts);
        commitState(
          resumed,
          resumed.status === 'expired' ? 'Focus timer done.' : 'Focus timer resumed.'
        );
      }
    }

    function handleResetClick() {
      commitState(resetTimer(state, nowFn()), 'Focus timer reset.');
    }

    function onVisibilityChange() {
      if (!doc.hidden) {
        handleResync(false);
      }
    }

    function onPageShow() {
      handleResync(false);
    }

    function onFocus() {
      handleResync(false);
    }

    function onStorage(event) {
      if (!event || event.key === STORAGE_KEY || event.key === null) {
        handleResync(true);
      }
    }

    primaryBtn.addEventListener('click', handlePrimaryClick);
    resetBtn.addEventListener('click', handleResetClick);

    if (typeof doc.addEventListener === 'function') {
      doc.addEventListener('visibilitychange', onVisibilityChange);
    }
    if (win && typeof win.addEventListener === 'function') {
      win.addEventListener('pageshow', onPageShow);
      win.addEventListener('focus', onFocus);
      win.addEventListener('storage', onStorage);
    }

    render();
    ensureTicker();
    doc.body.appendChild(aside);

    // Scale around the viewport corner so the inset stays constant during pinch zoom.
    var viewport = win && win.visualViewport;
    var frame = 0;
    function fitTimer() {
      frame = 0;
      var scale = viewport.scale || 1;
      var x = viewport.offsetLeft + viewport.width - doc.documentElement.clientWidth;
      var y = viewport.offsetTop + viewport.height - doc.documentElement.clientHeight;
      aside.style.transform = scale === 1 && Math.abs(x) < 1 && Math.abs(y) < 1
        ? '' : 'translate3d(' + x + 'px,' + y + 'px,0) scale(' + 1 / scale + ')';
    }
    function queueFit() {
      if (!frame) frame = win.requestAnimationFrame(fitTimer);
    }
    if (viewport) {
      viewport.addEventListener('resize', queueFit);
      viewport.addEventListener('scroll', queueFit);
      fitTimer();
    }

    function destroy() {
      if (destroyed) {
        return;
      }
      destroyed = true;
      if (viewport) {
        viewport.removeEventListener('resize', queueFit);
        viewport.removeEventListener('scroll', queueFit);
        if (frame) win.cancelAnimationFrame(frame);
      }
      stopTicker();
      primaryBtn.removeEventListener('click', handlePrimaryClick);
      resetBtn.removeEventListener('click', handleResetClick);
      if (typeof doc.removeEventListener === 'function') {
        doc.removeEventListener('visibilitychange', onVisibilityChange);
      }
      if (win && typeof win.removeEventListener === 'function') {
        win.removeEventListener('pageshow', onPageShow);
        win.removeEventListener('focus', onFocus);
        win.removeEventListener('storage', onStorage);
      }
      if (aside.parentNode && typeof aside.parentNode.removeChild === 'function') {
        aside.parentNode.removeChild(aside);
      }
    }

    return {
      element: aside,
      getState: function () { return state; },
      sync: function () { handleResync(false); },
      destroy: destroy
    };
  }

  var api = {
    DEFAULT_DURATION_MS: DEFAULT_DURATION_MS,
    STORAGE_KEY: STORAGE_KEY,
    createIdleState: createIdleState,
    readState: readState,
    saveState: saveState,
    startTimer: startTimer,
    pauseTimer: pauseTimer,
    resumeTimer: resumeTimer,
    resetTimer: resetTimer,
    syncTimer: syncTimer,
    formatRemaining: formatRemaining,
    mountFocusTimer: mountFocusTimer
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }

  if (root && typeof root === 'object') {
    root.EFESTUDY_FOCUS_TIMER = api;
  }

  if (typeof document !== 'undefined' && typeof window !== 'undefined') {
    var autoMount = function () {
      mountFocusTimer();
    };
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', autoMount);
    } else {
      autoMount();
    }
  }
})(typeof window !== 'undefined' ? window : globalThis);
