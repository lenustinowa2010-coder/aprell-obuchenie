/* Search is deliberately separate from inventory identity matching. */
(function(root) {
  const normalize = value => String(value || '').toLowerCase().replace(/ё/g,'е')
    .replace(/[^0-9a-zа-я]+/gi,' ').trim().replace(/\s+/g,' ');
  function searchable(value) {
    const text = String(value || '');
    const compact = (text.match(/[a-zа-я]*\d+\s*[-–—]\s*[a-zа-я0-9]+/gi) || []).map(s => s.replace(/[\s–—-]/g,''));
    return normalize(text + ' ' + compact.join(' '));
  }
  function matchingEntry(entries, query) {
    const words = normalize(query).split(' ').filter(Boolean);
    return entries.find(entry => words.every(word => searchable(entry).includes(word)));
  }
  function matches(entries, query) { return matchingEntry(entries, query) !== undefined; }
  function readEntries(card) {
    const raw = card.dataset.modelSearch;
    if (raw) { try { const values=JSON.parse(raw); if(Array.isArray(values)) return values; } catch {} }
    return [raw || card.dataset.modelNumber || ''];
  }
  function modelEntries(model) {
    const entries = [[model.art,model.full,model.material].filter(Boolean).join(' ')];
    for (const v of model.site || []) {
      let fullArticle='';
      try { fullArticle=decodeURIComponent(new URL(v.u).pathname.split('/').filter(Boolean).pop()); } catch {}
      entries.push([model.art,v.a,v.c,fullArticle,model.material].filter(Boolean).join(' '));
    }
    if (!(model.site || []).length) entries.push([model.art,model.full,model.colors,model.material].filter(Boolean).join(' '));
    return entries;
  }
  const api={normalize,matches,matchingEntry,readEntries,modelEntries};
  if(typeof module!=='undefined') module.exports=api;
  root.catalogSearch=api;
})(typeof window!=='undefined'?window:globalThis);
