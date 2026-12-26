// Runs inside each local frame in a disposable copy of the demo.
const issues = [];
addEventListener('securitypolicyviolation', e => issues.push('blocked resource ' + e.blockedURI));
addEventListener('error', e => issues.push(e.message || 'failed resource ' + e.target.localName), true);

async function checkStickyDraft() {
  const main = document.querySelector('main[data-course-id]');
  const key = 'efestudy-course-notes-v1:' + main.dataset.courseId;
  const previous = localStorage.getItem(key);
  const panel = document.querySelector('.annot-course-notes');
  try {
    // Exercise the synchronous storage fallback under Chrome's virtual clock.
    Object.defineProperty(navigator, 'locks', { configurable: true, value: undefined });
    localStorage.setItem(key, JSON.stringify({ version: 1, notes: [{ id: 'test', text: 'Original' }] }));
    document.querySelector('.annot-course-notes-toggle').click();
    panel.querySelector('.annot-sticky-edit').click();
    const field = panel.querySelector('textarea');
    field.value = 'Draft';
    const handle = panel.querySelector('.annot-sticky-handle');
    // Synthetic pen events have no native pointer capture.
    handle.setPointerCapture = () => {};
    const rect = main.querySelector('h1, h2, [data-annot-id]').getBoundingClientRect();
    for (const type of ['pointerdown', 'pointermove', 'pointerup']) {
      handle.dispatchEvent(new PointerEvent(type, {
        pointerId: 7, isPrimary: true, pointerType: 'pen',
        clientX: rect.left + (type === 'pointerdown' ? 25 : 5), clientY: rect.top + 5
      }));
    }
    await Promise.resolve();
    const pinned = JSON.parse(localStorage.getItem(key)).notes[0];
    if (!pinned.pin || pinned.text !== 'Original' || panel.hidden || field.value !== 'Draft')
      throw new Error('drag lost or prematurely saved the draft');
    panel.querySelector('[type=submit]').click();
    const saved = JSON.parse(localStorage.getItem(key)).notes[0];
    if (saved.text !== 'Draft' || saved.pin?.anchor !== pinned.pin.anchor)
      throw new Error('saving draft lost sticky placement');
  } finally {
    delete navigator.locks;
    panel.querySelector('[aria-label="Close course notes"]').click();
    if (previous === null) localStorage.removeItem(key);
    else localStorage.setItem(key, previous);
  }
}

function checkPencilNotes() {
  const main = document.querySelector('[data-lesson-id]');
  const key = window.EFESTUDY_ANNOTATIONS.storageKeyForLesson(main.dataset.lessonId);
  const open = document.querySelector('button[aria-controls="annot-ink-panel"]');
  if (!open) throw new Error('missing Pencil notes control');
  open.click();
  const panel = document.querySelector('.annot-ink-panel');
  const stage = panel.querySelector('.annot-ink-stage');
  const canvas = panel.querySelector('canvas');
  if (!stage) throw new Error('missing coextensive paper stage');
  const stRect = stage.getBoundingClientRect();
  const cvRect = canvas.getBoundingClientRect();
  if (Math.abs(stRect.left - cvRect.left) > 1 || Math.abs(stRect.right - cvRect.right) > 1 ||
      Math.abs(stRect.top - cvRect.top) > 1 || Math.abs(stRect.bottom - cvRect.bottom) > 1)
    throw new Error('paper stage and active canvas are not coextensive');
  const leftHit = document.elementFromPoint(stRect.left + 4, stRect.top + stRect.height / 2);
  if (leftHit !== canvas) throw new Error('left edge of visible paper does not hit active canvas');
  for (const control of document.querySelectorAll('.annot-bar [data-icon], .annot-ink-toolbar [data-icon]')) {
    const rect = control.getBoundingClientRect();
    const scale = window.visualViewport?.scale || 1;
    if (!control.querySelector('svg path') || !control.getAttribute('aria-label') ||
        rect.width * scale < 43.9 || rect.height * scale < 43.9) throw new Error('inaccessible writing tool');
  }
  const styles = panel.querySelector('[aria-controls="annot-ink-style"]');
  const more = panel.querySelector('[aria-controls="annot-ink-more"]');
  more.click();
  if (panel.querySelector('#annot-ink-more').hidden) throw new Error('missing extra writing tools');
  styles.click();
  if (!panel.querySelector('#annot-ink-more').hidden || panel.querySelector('#annot-ink-style').hidden)
    throw new Error('writing tool panels overlap');
  const previous = localStorage.getItem(key);
  const button = label => Array.from(panel.querySelectorAll('button')).find(el => el.textContent === label);
  const stored = () => JSON.parse(localStorage.getItem(key)).ink.strokes;
  const send = (type, x, y, overrides) => {
    const rect = canvas.getBoundingClientRect();
    canvas.dispatchEvent(new PointerEvent(type, {
      bubbles: true, cancelable: true, pointerId: 7, pointerType: 'pen',
      button: type === 'pointermove' ? -1 : 0,
      buttons: type === 'pointerup' ? 0 : 1,
      pressure: type === 'pointerup' ? 0 : 0.6,
      clientX: rect.left + rect.width * x, clientY: rect.top + rect.height * y,
      ...overrides
    }));
  };
  try {
    send('pointerdown', 0.2, 0.45);
    if (document.dispatchEvent(new Event('touchmove', { cancelable: true })))
      throw new Error('Pencil stroke did not guard against palm scrolling');
    send('lostpointercapture', 0.4, 0.8, { pointerId: 8, pointerType: 'touch' });
    send('pointerup', 0.8, 0.45);
    if (!document.dispatchEvent(new Event('touchmove', { cancelable: true })))
      throw new Error('completed stroke still blocks scrolling');
    const first = stored();
    if (first.length !== 1 || Math.abs(first[0].points.at(-1)[0] - 0.8) > 0.002)
      throw new Error('fast Pencil stroke lost its endpoint');

    send('pointerdown', 0.8, 0.74);
    send('pointermove', 1.2, 0.74);
    send('pointermove', 1.2, 0.9);
    send('pointerup', 0.8, 0.9);
    const clipped = stored()[1].points;
    if (clipped.at(-1)[0] !== 1 || clipped.some(point => Math.abs(point[1] - 0.74) > 0.002))
      throw new Error('Pencil contact outside the canvas painted an edge smear');
    button('Undo').click();

    button('Eraser').click();
    const large = panel.querySelector('[aria-label="Large eraser"]');
    large.click();
    if (button('Eraser').getAttribute('aria-pressed') !== 'true' || large.getAttribute('aria-pressed') !== 'true')
      throw new Error('eraser size changed the active tool');
    send('pointerdown', 0.5, 0.45);
    canvas.style.transform = 'translateX(24px)';
    send('pointerup', 0.5, 0.45);
    canvas.style.removeProperty('transform');
    if (JSON.stringify(stored()) !== JSON.stringify(first)) throw new Error('moving the canvas committed an erasure');

    send('pointerdown', 0.5, 0.15);
    send('pointerup', 0.5, 0.8);
    if (stored().length) throw new Error('fast eraser missed the stroke');
    button('Undo').click();
    if (JSON.stringify(stored()) !== JSON.stringify(first)) throw new Error('undo failed to restore erased ink');

    button('Select Ink').click();
    send('pointerdown', 0.5, 0.15);
    send('pointermove', 0.5, 0.45);
    send('pointerup', 0.5, 0.8);
    if (!button('Delete Selected').disabled) throw new Error('an open straight drag selected ink');
    send('pointerdown', 0.5, 0.45);
    send('pointerup', 0.5, 0.45);
    button('Move Selected').click();
    send('pointerdown', 0.5, 0.45);
    send('pointermove', 0.6, 0.65);
    send('pointercancel', 0.6, 0.65);
    if (JSON.stringify(stored()) !== JSON.stringify(first))
      throw new Error('cancelled move changed saved ink');
    send('pointerdown', 0.5, 0.45);
    send('pointerup', 0.95, 0.65);
    const moved = stored();
    if (moved[0].id !== first[0].id || moved[0].points.at(-1)[0] !== 1 ||
        Math.abs(moved[0].points[0][1] - 0.65) > 0.002)
      throw new Error('selection move lost ink or did not stop at the edge');
    button('Undo').click();
    if (JSON.stringify(stored()) !== JSON.stringify(first)) throw new Error('undo failed to exactly restore moved ink');
    button('Redo').click();
    if (JSON.stringify(stored()) !== JSON.stringify(moved)) throw new Error('redo failed to restore the move');
    button('Undo').click();
    send('pointerdown', 0.5, 0.45);
    send('pointerup', 0.5, 0.45);
    button('Delete Selected').click();
    if (stored().length) throw new Error('Pencil tap selection did not delete the stroke');

    // Model a write from a second tab while this view still has its older snapshot.
    const external = JSON.parse(localStorage.getItem(key));
    external.ink.strokes = first;
    localStorage.setItem(key, JSON.stringify(external));
    button('Pen').click();
    send('pointerdown', 0.5, 0.65);
    send('pointerup', 0.5, 0.65);
    const warning = panel.querySelector('[role="alert"]');
    if (JSON.stringify(stored()) !== JSON.stringify(first) ||
        warning.hidden || !warning.textContent.includes('Another tab changed'))
      throw new Error('a stale Pencil panel overwrote newer notes or omitted its warning');
  } finally {
    if (previous === null) localStorage.removeItem(key);
    else localStorage.setItem(key, previous);
    open.click();
  }
}

function checkSlideNoteRecovery() {
  const main = document.querySelector('main.deck[data-lesson-id]');
  const {createEmptyRecord, storageKeyForLesson} = window.EFESTUDY_ANNOTATIONS;
  const legacyKey = storageKeyForLesson(main.dataset.lessonId);
  const pageKey = storageKeyForLesson('slide-page:' + location.pathname);
  if (legacyKey === pageKey) throw new Error('slide recovery reused the shared legacy key');
  const earlier = createEmptyRecord(main.dataset.lessonId, main.dataset.contentHash);
  earlier.ink.strokes.push({id: 'legacy-ink', color:'ink', mode:'pen', width:2.8, points:[[0.3,0.3,0.5]]});
  const original = JSON.stringify(earlier);
  const open = document.querySelector('button[aria-controls="annot-ink-panel"]');
  const panel = document.querySelector('.annot-ink-panel');
  const button = label => Array.from(panel.querySelectorAll('button')).find(el => el.textContent === label);
  const inkIds = () => JSON.parse(localStorage.getItem(pageKey)).ink.strokes.map(stroke => stroke.id);
  try {
    localStorage.setItem(legacyKey, original);
    open.click();
    if (localStorage.getItem(pageKey) !== null || button('Copy Earlier Notes').parentElement.hidden)
      throw new Error('old slide ink should be available without being imported automatically');
    button('Copy Earlier Notes').click();
    if (inkIds().join() !== 'legacy-ink' || localStorage.getItem(legacyKey) !== original)
      throw new Error('slide recovery failed to copy ink without touching its original');
    button('Undo').click();
    if (inkIds().length !== 0 || localStorage.getItem(legacyKey) !== original)
      throw new Error('undoing slide recovery changed the original');
    button('Redo').click();
    if (inkIds().join() !== 'legacy-ink' || !button('Copy Earlier Notes').parentElement.hidden)
      throw new Error('slide recovery redo duplicated ink or reopened the copy prompt');
  } finally {
    open.click();
    localStorage.removeItem(legacyKey);
    localStorage.removeItem(pageKey);
  }
}

function checkDeckPractice() {
  const launch = document.querySelector('#practice-btn');
  const dialog = document.querySelector('.deck-practice');
  const click = label => {
    const button = Array.from(dialog.querySelectorAll('button')).find(b => b.textContent.startsWith(label));
    if (!button || button.disabled) throw new Error('Unavailable practice action ' + label);
    button.click();
  };
  launch.click();
  click('Due & new');
  if (!dialog.open || dialog.querySelector('.practice-solution')) throw new Error('premature answer');
  dialog.querySelector('textarea').value = 'unsaved attempt';
  click('Show model answer');
  if (!dialog.querySelector('.practice-solution .katex') || dialog.scrollWidth > dialog.clientWidth + 1)
    throw new Error('practice math or layout failed');
  click('Missed');
  click('Close');
  launch.click();
  click('Retry missed (1)');
  if (dialog.querySelector('textarea').value) throw new Error('retry retained attempt');
  click('Show model answer');
  click('Good');
  if (!dialog.textContent.includes('Recalled 1 of 1')) throw new Error('incorrect practice score');
  function checkRating(days) {
    const records = JSON.parse(localStorage.getItem('efestudy-practice-v1:' + location.pathname));
    const values = Object.values(records);
    if (values.length !== 1 || values[0].missed !== false ||
        !(Math.abs(values[0].due - Date.now() - days * 86400000) < 5000) ||
        JSON.stringify(records).length > 100 || !launch.textContent.endsWith(' 0 due'))
      throw new Error('incorrect practice persistence or due count for ' + days + ' days');
  }
  checkRating(3);
  for (const [label, days] of [['Hard', 1], ['Easy', 7]]) {
    click('Choose another set');
    click('All questions (1)');
    click('Show model answer');
    click(label);
    checkRating(days);
  }
  click('Close');
}

function checkStudyControls() {
  const hub = document.querySelector('.hub-main');
  if (hub && innerWidth === 820) {
    const box = hub.querySelector('.study-check');
    const key = 'efestudy-checks:' + hub.dataset.courseId;
    const before = hub.querySelector('#checklist-progress').textContent;
    box.click();
    if (before === hub.querySelector('#checklist-progress').textContent ||
        JSON.parse(localStorage.getItem(key))?.[box.dataset.checkId] !== box.checked)
      throw new Error('checklist did not update and persist');
    box.click();
  }
  if (location.pathname.endsWith('/L1_Slides.html')) {
    const slides = document.querySelectorAll('main.deck > .slide');
    const handle = document.querySelector('.annot-drag-handle');
    const dock = document.querySelector('.annot-dock');
    const initial = dock.style.getPropertyValue('--annot-x');
    for (const [type, pointerId, clientX] of [['pointerdown', 1, 25], ['pointermove', 1, 105],
      ['pointerdown', 2, 145], ['pointercancel', 1, 105]]) {
      handle.dispatchEvent(new PointerEvent(type, { pointerId, clientX, pointerType: 'touch' }));
    }
    if (dock.classList.contains('is-dragging') || dock.style.getPropertyValue('--annot-x') !== initial)
      throw new Error('interrupted touch drag changed the dock position');
    document.querySelector('#next-btn').click();
    document.querySelector('#grid-btn').click();
    const thumbs = document.querySelectorAll('.slide-thumb');
    if (thumbs.length !== slides.length || !thumbs[1].classList.contains('current'))
      throw new Error('slide overview out of sync');
    thumbs[0].click();
    if (!slides[0].classList.contains('active') || document.querySelectorAll('.slide.active').length !== 1)
      throw new Error('slide overview navigation failed');
  }
  if (location.pathname.endsWith('/L1_Exam_Questions.html')) {
    const action = document.querySelector('#reveal-all-btn');
    document.querySelector('.tier-btn[data-tier="1"]').click();
    action.click();
    document.querySelector('.tier-btn[data-tier="2"]').click();
    if (action.textContent !== 'Reveal All') throw new Error('stale reveal label after tier change');
    document.querySelector('.tier-btn[data-tier="1"]').click();
    action.click();
    document.querySelector('.tier-btn[data-tier="all"]').click();
  }
}

addEventListener('load', async () => {
  try {
    await document.fonts.ready;
    const root = document.documentElement;
    if (innerWidth !== Number(new URLSearchParams(location.search).get('width'))) issues.push('wrong viewport');
    if (!document.querySelector('meta[name=viewport]')?.content.includes('width=device-width'))
      issues.push('missing mobile viewport');
    if (!root.lang || !document.title.trim()) issues.push('missing language or title');
    if (root.scrollWidth > root.clientWidth + 1)
      issues.push('horizontal overflow ' + root.scrollWidth + ' > ' + root.clientWidth);
    for (const img of document.querySelectorAll('img:not([alt])')) issues.push('missing alt: ' + img.src);
    for (const el of document.querySelectorAll('button, input:not([type=hidden]), a[href]')) {
      const label = el.getAttribute('aria-label')?.trim() || el.textContent.trim() ||
        el.labels?.[0]?.textContent.trim() || el.querySelector('img')?.alt ||
        document.getElementById(el.getAttribute('aria-labelledby'))?.textContent.trim();
      if (!label) issues.push('unlabelled control ' + el.outerHTML.slice(0, 100));
    }
    if (location.pathname.endsWith('/L3_Study_Report.html') && !document.querySelector('.katex'))
      issues.push('bundled math did not render');
    if (innerWidth === 820 && location.pathname.endsWith('/L1_Study_Report.html')) {
      checkPencilNotes();
      await checkStickyDraft();
    }
    if (innerWidth === 820 && location.pathname.endsWith('/L1_Slides.html')) checkSlideNoteRecovery();
    if (location.pathname.endsWith('/L3_Slides.html')) checkDeckPractice();
    checkStudyControls();
    const menu = document.getElementById('main-menu-btn');
    if (menu) {
      menu.click();
      const drawer = document.getElementById('main-menu-drawer');
      for (const action of drawer.querySelectorAll('.main-menu-quick > *, .main-menu-mode, .main-menu-close')) {
        const rect = action.getBoundingClientRect();
        if (!action.querySelector('svg path[d]') || !action.getAttribute('aria-label') ||
            rect.width < 44 || rect.height < 44) throw new Error('inaccessible menu action ' + action.textContent);
      }
      drawer.querySelector('#main-menu-close-btn').click();
    }
    const reveal = document.querySelector('.reveal-btn, .qa-reveal-btn');
    if (!reveal && location.pathname.endsWith('/L3_Slides.html')) issues.push('missing answer reveal');
    if (reveal) {
      reveal.click();
      if (reveal.getAttribute('aria-expanded') !== 'true') issues.push('answer reveal failed');
    }
    if (location.pathname.endsWith('_Exam_Questions.html')) {
      const counter = document.getElementById('mastery-counter');
      const before = counter?.textContent;
      document.querySelector('.mastery-check input')?.click();
      if (counter?.textContent === before) issues.push('mastery count did not change');
    }
    const open = document.getElementById('search-open-btn');
    const input = document.getElementById('search-input');
    if (!open || !input) throw new Error('missing search controls');
    open.click();
    input.value = 'pressure';
    input.dispatchEvent(new Event('input'));
    for (let i = 0; i < 50 && !window.EFESTUDY_INDEX; i++)
      await new Promise(resolve => setTimeout(resolve, 50));
    if (!document.querySelector('#search-results .search-item')) issues.push('offline pressure search failed');
    const results = document.querySelector('#search-results');
    input.value = '';
    input.dispatchEvent(new Event('input'));
    const more = document.querySelector('#search-modal .search-footer button');
    if (!more || more.hidden || results.children.length !== 30) throw new Error('missing search pagination');
    more.click();
    if (results.children.length !== window.EFESTUDY_INDEX.length) throw new Error('missing search results');
    results.scrollTop = 500;
    input.value = 'e';
    input.dispatchEvent(new Event('input'));
    if (results.scrollTop !== 0 || !results.firstElementChild.querySelector('.active'))
      throw new Error('search did not return to first match');
  } catch (error) {
    issues.push(error.message);
  }
  parent.postMessage(issues, '*');
});
