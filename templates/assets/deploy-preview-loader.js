(function () {
  var mount = document.querySelector('[data-deploy-preview]');
  if (!mount) return;
  var folder = new URL('.', document.currentScript.src);

  function load() {
    mount.textContent = 'Loading preview…';
    var style = document.createElement('link');
    style.rel = 'stylesheet';
    style.href = new URL('deploy-preview.css', folder).href;
    var script = document.createElement('script');
    script.src = new URL('deploy-preview.js', folder).href;
    style.onerror = script.onerror = function () {
      style.remove();
      script.remove();
      var retry = document.createElement('button');
      retry.type = 'button';
      retry.textContent = 'Retry deployment preview';
      retry.addEventListener('click', load);
      mount.replaceChildren(retry);
    };
    style.onload = function () { document.head.appendChild(script); };
    document.head.appendChild(style);
  }

  if ('IntersectionObserver' in window) {
    var observer = new IntersectionObserver(function (entries) {
      if (!entries[0].isIntersecting) return;
      observer.disconnect();
      load();
    }, { rootMargin: '120px' });
    observer.observe(mount);
  } else {
    load();
  }
})();
