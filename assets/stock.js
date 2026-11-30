/* Official APRELL names and factual 1C balances; no source credentials in browser. */
(function (root) {
  'use strict';
  const stores = ['warehouse', 'galereya', 'hollywood'];
  const labels = {warehouse:'Основной склад', galereya:'Галерея', hollywood:'Голливуд'};
  const norm = s => String(s || '').toLocaleLowerCase('ru').replace(/ё/g, 'е').trim();
  function validate(data) {
    if (!data || data.schemaVersion !== 1 || data.source !== '1C UNF' ||
        !Number.isFinite(Date.parse(data.asOf)) || !Array.isArray(data.products) || !data.products.length ||
        !Array.isArray(data.unmatchedStock)) throw new Error('Invalid stock snapshot');
    const seen = new Set();
    for (const p of data.products) {
      if (typeof p.sku !== 'string' || !p.sku || typeof p.title !== 'string' || !p.title ||
          !['matched','unmatched','ambiguous'].includes(p.status) || seen.has(p.sku.toUpperCase())) throw new Error('Invalid stock product');
      seen.add(p.sku.toUpperCase());
      const url = new URL(p.url);
      if (url.origin !== 'https://aprellshop.ru' || !url.pathname.startsWith('/catalog/')) throw new Error('Invalid product link');
      for (const s of stores) {
        const q = p.quantities?.[s];
        if (p.status === 'matched' ? !Number.isInteger(q) : q !== null) throw new Error('Invalid quantity');
      }
    }
    for (const p of data.unmatchedStock) {
      if (typeof p.sku !== 'string' || stores.some(s => !Number.isFinite(p.quantities?.[s]))) throw new Error('Invalid unmatched stock');
    }
    if (data.modelStocks !== undefined) {
      if (!Array.isArray(data.modelStocks)) throw new Error('Invalid model stocks');
      for (const p of data.modelStocks) {
        if (!urlKey(p.url) || !['matched','unmatched'].includes(p.status) ||
            stores.some(s => p.status === 'matched' ? !Number.isInteger(p.quantities?.[s]) : p.quantities?.[s] !== null)) throw new Error('Invalid model stock');
      }
    }
    if (data.amoHour !== undefined) {
      const a = data.amoHour;
      if (!['ok','partial','unavailable'].includes(a.status) || !Number.isFinite(Date.parse(a.windowStart)) ||
          Date.parse(a.windowEnd) !== Date.parse(data.asOf) || Date.parse(a.windowEnd) - Date.parse(a.windowStart) !== 3600000 ||
          !Number.isInteger(a.unresolvedLines) || a.unresolvedLines < 0) throw new Error('Invalid CRM context');
      for (const p of [...data.products, ...(data.modelStocks || [])]) {
        if (p.amoHourQuantity !== null && (!Number.isInteger(p.amoHourQuantity) || p.amoHourQuantity < 0)) throw new Error('Invalid CRM quantity');
      }
    }
    return data;
  }
  function stale(data, now = Date.now()) { return now - Date.parse(data.asOf) > 90 * 60000; }
  function select(products, query, store, inStock) {
    const words = norm(query).split(/\s+/).filter(Boolean);
    return products.filter(p => words.every(w => norm(p.title + ' ' + p.sku).includes(w)) &&
      (!inStock || (store ? p.quantities[store] > 0 : stores.some(s => p.quantities[s] > 0))));
  }
  function urlKey(value) {
    try { const u = new URL(value); return u.origin === 'https://aprellshop.ru' ? decodeURI(u.pathname).replace(/\/$/, '').toLowerCase() : null; } catch { return null; }
  }
  function productForURL(data, url) {
    const key = urlKey(url); if (!key) return null;
    const models = (data.modelStocks || []).filter(p => urlKey(p.url) === key);
    if (models.length > 1) return null;
    if (models[0]?.status === 'matched') return models[0];
    // Redirect aliases can now point to a different model; only canonical URLs
    // are safe without a separately verified model+colour row.
    const matches = data.products.filter(p => urlKey(p.url) === key);
    return matches.length === 1 ? matches[0] : null;
  }
  function amoContext(data, product) {
    const a = data.amoHour, q = product?.amoHourQuantity;
    if (!a || a.status === 'unavailable' || !Number.isInteger(q)) return {label:'АМО за час: нет данных', estimate:null};
    const complete = a.status === 'ok';
    const stock = product?.quantities?.warehouse;
    return {label:`АМО за час: ${complete ? '' : 'не менее '}${q} шт.`,
      estimate: complete && Number.isInteger(stock) ? stock - q : null};
  }
  function amoNote(data) {
    const a = data.amoHour;
    if (!a || a.status === 'unavailable') return 'Данные АМО за час недоступны; показаны только фактические остатки 1С.';
    const time = v => new Intl.DateTimeFormat('ru-RU', {timeZone:'Europe/Moscow',day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'}).format(new Date(v));
    return `АМО: ${time(a.windowStart)} — ${time(a.windowEnd)} МСК. Товары в сделках, перешедших в 10 выбранных статусов; одна сделка считается один раз. ` +
      (a.status === 'partial' ? `Не сопоставлено строк/сделок: ${a.unresolvedLines}. Расчётная разница недоступна. ` : '') +
      'Разница = основной склад 1С минус АМО за этот час. Это оценка, не подтверждённый доступный остаток: часть товаров могла быть уже списана вручную, а более ранние продажи не учтены. Галерея и Голливуд — без вычета.';
  }
  function addAmoContext(cell, data, product) {
    const context = amoContext(data, product);
    const note = document.createElement('small'); note.className = 'stock-amo'; note.textContent = context.label;
    cell.append(note);
    if (context.estimate !== null) {
      const estimate = document.createElement('small'); estimate.className = 'stock-estimate';
      estimate.textContent = `Расчётная разница: ${context.estimate} шт.`;
      estimate.title = 'Не подтверждённый доступный остаток. Возможно повторное вычитание ручного списания 1С.';
      cell.append(estimate);
      if (cell.hasAttribute('aria-label')) cell.setAttribute('aria-label', cell.getAttribute('aria-label') + '. ' + context.label + '. ' + estimate.textContent + '. Оценка, не подтверждённый остаток.');
    }
  }
  if (typeof module !== 'undefined') module.exports = {validate, stale, select, productForURL, amoContext, amoNote};
  if (!root.document) return;
  root.mountModelStock = function (container) {
    if (!container.querySelector('[data-stock-url]')) return () => {};
    let stopped = false, controller, snapshot, busy = false;
    const statuses = [...container.querySelectorAll('[data-model-stock-status]')];
    function showStatus(failed = false) {
      const when = snapshot ? new Intl.DateTimeFormat('ru-RU', {timeZone:'Europe/Moscow',day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'}).format(new Date(snapshot.asOf)) : '';
      for (const node of statuses) {
        node.textContent = snapshot
          ? `${failed ? 'Не удалось проверить обновление. ' : ''}${stale(snapshot) ? 'Данные устарели. ' : ''}Остатки 1С на ${when} МСК · обновление каждый час · резервы не вычтены. «—» — остаток не подтверждён. ${amoNote(snapshot)}`
          : 'Остатки 1С временно недоступны. «—» не означает нулевой остаток.';
        node.classList.toggle('stock-warning', failed || !snapshot || stale(snapshot));
      }
    }
    function draw() {
      container.querySelectorAll('[data-stock-url]').forEach(row => {
        const p = productForURL(snapshot, row.dataset.stockUrl);
        row.querySelectorAll('[data-model-quantity]').forEach(cell => {
          const store = cell.dataset.modelQuantity;
          const q = p?.status === 'matched' ? p.quantities[store] : null;
          cell.textContent = q === null ? '—' : new Intl.NumberFormat('ru-RU').format(q);
          cell.setAttribute('aria-label', `${labels[store]}: ${q === null ? 'остаток не подтверждён' : q + ' шт.'}`);
          cell.title = q === null ? 'Нет подтверждённого сопоставления с 1С' : 'Фактический остаток 1С, резервы не вычтены';
          cell.classList.toggle('stock-negative', q !== null && q < 0);
          cell.classList.toggle('stock-zero', q === 0);
          if (store === 'warehouse') addAmoContext(cell, snapshot, p);
        });
      });
      showStatus();
    }
    async function refresh() {
      if (busy || stopped) return;
      busy = true; controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 20000);
      try {
        const response = await fetch('/content/stock.json', {cache:'no-cache',signal:controller.signal});
        if (!response.ok) throw new Error('Stock unavailable');
        const next = validate(await response.json());
        if (!stopped) { snapshot = next; draw(); }
      } catch { if (!stopped) showStatus(true); }
      finally { clearTimeout(timeout); busy = false; }
    }
    const visible = () => { if (!document.hidden) refresh(); };
    document.addEventListener('visibilitychange', visible);
    const interval = setInterval(visible, 5 * 60000);
    refresh();
    return () => { stopped = true; controller?.abort(); clearInterval(interval); document.removeEventListener('visibilitychange', visible); };
  };
  root.mountStock = function (container) {
    const host = container.querySelector('[data-stock]');
    if (!host) return () => {};
    host.innerHTML = `<div class="stock-toolbar">
      <label class="stock-search">Сумка, артикул или цвет<input type="search" data-search placeholder="Например, W5120 или бордовый" autocomplete="off"></label>
      <label>Склад<select data-store aria-label="Склад"><option value="">Все склады</option><option value="warehouse">Основной склад</option><option value="galereya">Галерея</option><option value="hollywood">Голливуд</option></select></label>
      <label class="stock-check"><input type="checkbox" data-positive> Только в наличии</label>
    </div>
    <div class="stock-statusbar"><p data-status role="status">Загружаю остатки из 1С…</p><button type="button" data-refresh>Проверить обновление</button></div>
    <p class="stock-note">Фактические остатки 1С, шт. Резервы не вычтены. Обновление каждый час. Время московское.</p>
    <p data-amo-note class="stock-note"></p>
    <p data-count class="stock-count" aria-live="polite"></p>
    <div class="stock-table-wrap" tabindex="0" role="region" aria-label="Остатки сумок по складам"><table class="stock-table"><thead><tr><th scope="col">Сумка / артикул</th><th scope="col" data-column="warehouse">Основной склад</th><th scope="col" data-column="galereya">Галерея</th><th scope="col" data-column="hollywood">Голливуд</th></tr></thead><tbody data-rows></tbody></table></div>
    <p data-empty hidden>По этому запросу сумок нет. Измените поиск или отключите фильтр наличия.</p>
    <details class="stock-unmatched" hidden><summary data-unmatched-title></summary><p>Для этих позиций с остатками в 1С не найдена однозначная карточка на aprellshop.ru. Показаны артикулы; название не подставляется. Позиции с одинаковым артикулом могут быть разными записями 1С.</p><div class="stock-table-wrap" tabindex="0" role="region" aria-label="Несопоставленные артикулы"><table class="stock-table"><thead><tr><th scope="col">Артикул 1С</th><th scope="col">Основной склад</th><th scope="col">Галерея</th><th scope="col">Голливуд</th></tr></thead><tbody data-unmatched-rows></tbody></table></div></details>`;
    const $ = s => host.querySelector(s);
    let snapshot, busy = false, disposed = false, controller, failed = false;
    const date = value => new Intl.DateTimeFormat('ru-RU', {timeZone:'Europe/Moscow',day:'2-digit',month:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit'}).format(new Date(value));
    function status() {
      if (!snapshot) return;
      const old = stale(snapshot);
      $('[data-status]').textContent = `${failed ? 'Не удалось проверить обновление. ' : ''}${old ? 'Данные устарели. ' : ''}Остатки на ${date(snapshot.asOf)} МСК`;
      $('[data-status]').classList.toggle('stock-warning', old || failed);
    }
    function quantityCell(value) {
      const td = document.createElement('td');
      td.textContent = value === null ? '—' : new Intl.NumberFormat('ru-RU').format(value);
      if (value === null) td.setAttribute('aria-label','Нет подтверждённого сопоставления с 1С');
      td.className = value < 0 ? 'stock-negative' : value === 0 ? 'stock-zero' : '';
      return td;
    }
    function draw() {
      if (!snapshot) return;
      $('[data-amo-note]').textContent = amoNote(snapshot);
      const store = $('[data-store]').value;
      const rows = select(snapshot.products, $('[data-search]').value, store, $('[data-positive]').checked);
      const fragment = document.createDocumentFragment();
      rows.forEach(p => {
        const tr = document.createElement('tr'), th = document.createElement('th'); th.scope = 'row';
        const link = document.createElement('a'); link.textContent = p.title; link.href = p.url; link.target = '_blank'; link.rel = 'noopener noreferrer';
        const sku = document.createElement('small'); sku.textContent = p.sku;
        th.append(link, sku);
        if (p.status !== 'matched') { const note = document.createElement('small'); note.className = 'stock-warning'; note.textContent = p.status === 'ambiguous' ? 'Несколько совпадений в 1С' : 'Не найдено совпадение в 1С'; th.append(note); }
        tr.append(th);
        stores.forEach(s => { const td = quantityCell(p.quantities[s]); if (s === 'warehouse') addAmoContext(td, snapshot, p); td.hidden = !!store && store !== s; tr.append(td); });
        fragment.append(tr);
      });
      $('[data-rows]').replaceChildren(fragment);
      host.querySelectorAll('[data-column]').forEach(th => { th.hidden = !!store && th.dataset.column !== store; });
      $('[data-empty]').hidden = rows.length !== 0;
      $('[data-count]').textContent = `Показано ${rows.length} из ${snapshot.products.length} вариантов · «—» означает, что остаток не подтверждён`;
      status();
    }
    function drawUnmatched() {
      const items = snapshot.unmatchedStock;
      $('.stock-unmatched').hidden = items.length === 0;
      $('[data-unmatched-title]').textContent = `Без карточки на сайте: ${items.length} позиций с остатками`;
      const fragment = document.createDocumentFragment();
      items.forEach(p => { const tr = document.createElement('tr'), th = document.createElement('th'); th.scope = 'row'; th.textContent = p.sku; tr.append(th); stores.forEach(s => tr.append(quantityCell(p.quantities[s]))); fragment.append(tr); });
      $('[data-unmatched-rows]').replaceChildren(fragment);
    }
    async function refresh() {
      if (busy || disposed) return;
      busy = true; $('[data-refresh]').disabled = true;
      controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 20000);
      try {
        const res = await fetch('/content/stock.json', {cache:'no-cache',signal:controller.signal});
        if (!res.ok) throw new Error('Stock unavailable');
        const data = validate(await res.json());
        if (disposed) return;
        snapshot = data; failed = false; draw(); drawUnmatched();
      } catch (error) {
        if (disposed) return;
        failed = true;
        if (snapshot) status();
        else { $('[data-status]').textContent = 'Остатки временно недоступны. Нажмите «Проверить обновление», чтобы повторить загрузку.'; $('[data-status]').classList.add('stock-warning'); }
      } finally {
        clearTimeout(timeout); busy = false;
        if (!disposed) $('[data-refresh]').disabled = false;
      }
    }
    $('[data-search]').addEventListener('input', draw);
    $('[data-store]').addEventListener('change', draw);
    $('[data-positive]').addEventListener('change', draw);
    $('[data-refresh]').addEventListener('click', refresh);
    const interval = setInterval(() => { status(); if (!document.hidden) refresh(); }, 5 * 60000);
    const visible = () => { if (!document.hidden) refresh(); };
    document.addEventListener('visibilitychange', visible);
    refresh();
    return () => { disposed = true; clearInterval(interval); controller?.abort(); document.removeEventListener('visibilitychange',visible); };
  };
})(typeof window !== 'undefined' ? window : globalThis);
