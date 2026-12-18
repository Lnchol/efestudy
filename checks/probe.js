// Runs inside each local frame in a disposable copy of the demo.
const issues = [];
addEventListener('securitypolicyviolation', e => issues.push('blocked resource ' + e.blockedURI));
addEventListener('error', e => issues.push(e.message || 'failed resource ' + e.target.localName), true);

function checkPencilNotes() {
  const main = document.querySelector('[data-lesson-id]');
  const key = window.EFESTUDY_ANNOTATIONS.storageKeyForLesson(main.dataset.lessonId);
  const open = document.querySelector('button[aria-controls="annot-ink-panel"]');
  if (!open) throw new Error('missing Pencil notes control');
  open.click();
  const panel = document.querySelector('.annot-ink-panel');
  const canvas = panel.querySelector('canvas');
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
    send('lostpointercapture', 0.4, 0.8, { pointerId: 8, pointerType: 'touch' });
    send('pointerup', 0.8, 0.45);
    const first = stored();
    if (first.length !== 1 || Math.abs(first[0].points.at(-1)[0] - 0.8) > 0.002)
      throw new Error('fast Pencil stroke lost its endpoint');

    button('Eraser').click();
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
    if (innerWidth === 820 && location.pathname.endsWith('/L1_Study_Report.html')) checkPencilNotes();
    if (innerWidth === 820 && location.pathname.endsWith('/L1_Slides.html')) checkSlideNoteRecovery();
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
  } catch (error) {
    issues.push(error.message);
  }
  parent.postMessage(issues, '*');
});
