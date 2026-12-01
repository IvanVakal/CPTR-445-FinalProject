// Checkout address autocomplete (served as /assets/checkout.js; the CSP allows only same-origin scripts).
// Without JavaScript, or if suggestions fail, the field is still a normal text box.
(function () {
  var box = document.getElementById('address');
  var list = document.getElementById('address-list');
  if (!box || !list || !window.fetch) return;
  var timer = null, active = -1, items = [], lastQuery = '', ctrl = null;

  function close() {
    list.hidden = true; list.innerHTML = ''; items = []; active = -1;
    box.setAttribute('aria-expanded', 'false'); box.removeAttribute('aria-activedescendant');
  }
  function highlight(i) {
    active = i;
    for (var k = 0; k < list.children.length; k++) list.children[k].setAttribute('aria-selected', k === i ? 'true' : 'false');
    if (i >= 0) box.setAttribute('aria-activedescendant', 'address-opt-' + i); else box.removeAttribute('aria-activedescendant');
  }
  function choose(i) {
    if (i < 0 || i >= items.length) return;
    box.value = items[i];
    lastQuery = box.value.trim();
    close();
  }
  function show(suggestions) {
    items = suggestions; list.innerHTML = '';
    if (!items.length) return close();
    items.forEach(function (text, i) {
      var li = document.createElement('li');
      li.id = 'address-opt-' + i; li.setAttribute('role', 'option'); li.textContent = text;
      li.addEventListener('mousedown', function (e) { e.preventDefault(); choose(i); });
      list.appendChild(li);
    });
    list.hidden = false; box.setAttribute('aria-expanded', 'true'); highlight(-1);
  }
  function lookup() {
    var q = box.value.trim().replace(/\s+/g, ' ');
    if (q.length < 4 || q === lastQuery) { if (q.length < 4) close(); return; }
    lastQuery = q;
    if (ctrl) ctrl.abort();
    ctrl = window.AbortController ? new AbortController() : null;
    fetch('/address/suggest?q=' + encodeURIComponent(q), { signal: ctrl && ctrl.signal, headers: { Accept: 'application/json' } })
      .then(function (r) { return r.ok ? r.json() : { suggestions: [] }; })
      .then(function (d) { if (box.value.trim().replace(/\s+/g, ' ') === q) show(d.suggestions || []); })
      .catch(function () { /* typing continues to work without suggestions */ });
  }
  box.addEventListener('input', function () { clearTimeout(timer); timer = setTimeout(lookup, 300); });
  box.addEventListener('keydown', function (e) {
    if (list.hidden) return;
    if (e.key === 'ArrowDown') { e.preventDefault(); highlight(Math.min(active + 1, items.length - 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); highlight(Math.max(active - 1, 0)); }
    else if (e.key === 'Enter' && active >= 0) { e.preventDefault(); choose(active); }
    else if (e.key === 'Escape') { close(); }
  });
  box.addEventListener('blur', function () { setTimeout(close, 150); });
})();
