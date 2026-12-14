// Runs inside each local frame in a disposable copy of the demo.
const issues = [];
addEventListener('securitypolicyviolation', e => issues.push('blocked resource ' + e.blockedURI));
addEventListener('error', e => issues.push(e.message || 'failed resource ' + e.target.localName), true);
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
