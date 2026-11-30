/* APRELL — обучение менеджера. Ванильный JS, без сборки. */

const $ = (s, r = document) => r.querySelector(s);
const el = (t, c) => { const n = document.createElement(t); if (c) n.className = c; return n; };
const CONTENT_VERSION = '20260813-5';

const state = { parts: [], byslug: {}, links: [], cdekCities: {}, current: null };

/* ---------- фронтматтер ---------- */
function splitFront(raw) {
  const m = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/);
  if (!m) return { meta: {}, body: raw };
  const meta = {};
  m[1].split(/\r?\n/).forEach(line => {
    const k = line.match(/^(\w+):\s*(.*)$/);
    if (k) meta[k[1]] = k[2].replace(/^["']|["']$/g, '');
  });
  return { meta, body: raw.slice(m[0].length) };
}

const slugify = s => s.toLowerCase().trim()
  .replace(/[^\wа-яё\s-]/gi, '').replace(/\s+/g, '-').slice(0, 60);

/* ---------- загрузка ---------- */
// In-flight requests are shared by navigation and background search preparation.
const pendingLoads = new Map();
let backgroundReady, backgroundFinished = false, backgroundFailed = false;
let routeVersion = 0;
let unmountStock = null;
const catalogSections = [
  { slug: 'models', title: 'Модели', order: 6, noSub: true },
  { slug: 'accessories', title: 'Аксессуары', order: 7, noSub: true },
  { slug: 'materials', title: 'Материалы и уход', order: 8 },
  { slug: 'faq', title: 'Частые вопросы', order: 9 }
];

function once(key, load) {
  if (!pendingLoads.has(key)) {
    const promise = load().catch(error => {
      pendingLoads.delete(key); // A later navigation can retry a failed request.
      throw error;
    });
    pendingLoads.set(key, promise);
  }
  return pendingLoads.get(key);
}

async function fetchResource(url, type = 'json') {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12000);
  try {
    // Conditional requests reuse cached bodies without showing outdated prices/rules.
    const response = await fetch(url, { cache: 'no-cache', signal: controller.signal });
    if (!response.ok) throw new Error(`HTTP ${response.status}: ${url}`);
    return await response[type]();
  } finally { clearTimeout(timeout); }
}

async function boot() {
  if (typeof marked === 'undefined') {
    $('#loading').textContent = 'Не удалось загрузить движок отображения. Проверьте интернет и обновите страницу.';
    return;
  }
  marked.setOptions({ gfm: true, breaks: false });
  tickNow();
  setInterval(tickNow, 30000);
  try {
    const index = await fetchResource('content/index.json');
    state.parts = index.map(it => ({ ...it, slug: it.file.replace(/\.md$/, ''),
      subtitle: it.subtitle || '', html: '' }));
    state.parts.push(...catalogSections.map(p => ({ ...p, subtitle: '', html: '' })));
    state.parts.push({slug:'stock', title:'Остатки сумок', order:5.5, noSub:true, loaded:true,
      subtitle:'Названия и цвета — как на aprellshop.ru', html:'<section data-stock aria-label="Остатки сумок из 1С"></section>'});
    state.parts.sort((a, b) => a.order - b.order);
    state.parts.forEach(p => { state.byslug[p.slug] = p; });
    buildNav();
    if ($('#q').value.trim().length < 2) await route();
    // Let the selected page paint before preparing the rest of the site.
    setTimeout(prepareBackground, 0);
  } catch (error) {
    console.error('Загрузка содержания:', error);
    showLoadError();
  }
}

function showLoadError() {
  const box = el('div', 'loading');
  box.textContent = 'Не удалось загрузить раздел. Проверьте интернет. ';
  const retry = el('button');
  retry.type = 'button';
  retry.textContent = 'Повторить';
  retry.addEventListener('click', () => location.reload());
  box.appendChild(retry);
  $('#doc').replaceChildren(box);
  $('#doc').hidden = false;
  $('#results').hidden = true;
}

async function loadPart(p) {
  if (!p) return;
  if (!p.loaded && p.file) {
    await once(p.slug, async () => {
      // New builds bundle the text into the index: no extra request per section.
      const raw = typeof p.body === 'string' ? null : await fetchResource(
        'content/' + p.file + '?v=' + CONTENT_VERSION, 'text');
      const parsed = raw === null ? { meta: {}, body: p.body } : splitFront(raw);
      p.title = parsed.meta.title || p.title;
      p.subtitle = parsed.meta.subtitle || p.subtitle;
      p.html = marked.parse(parsed.body);
      p.loaded = true;
    });
  } else if (!p.loaded) {
    await loadCatalogParts();
  }
  if (p.slug === '03-delivery') await loadDeliveryCities();
}

function loadDeliveryCities() {
  return once('cities', async () => {
    state.cdekCities = await fetchResource('content/cdek-cities.json');
  });
}

function loadCatalogParts() {
  return once('catalog', async () => {
    if (typeof window.buildDataParts !== 'function') throw new Error('Каталог недоступен');
    const [d, liveMedia, ex, smallVideos, reviewVideos] = await Promise.all([
      fetchResource('katalog/data.json'),
      fetchResource('katalog/yadisk-media.json').catch(() => ({ models: [] })),
      fetchResource('katalog/extra_photos.json').catch(() => ({ items: [] })),
      fetchResource('katalog/video-small/manifest.json'),
      fetchResource('katalog/video-reviews/manifest.json')
    ]);
    d.liveMedia = liveMedia;
    d.smallVideos = Object.assign({}, smallVideos, reviewVideos);
    const key = a => String(a || '').toLowerCase().replace(/[^0-9a-z]/g, '');
    const map = {};
    (ex.items || []).forEach(it => {
      if (it && it.art && it.photos && it.photos.length)
        map[key(it.art)] = { photos: it.photos, color: it.color || '' };
    });
    (d.models || []).forEach(m => {
      const extra = map[key(m.full)] || map[key(m.art)];
      if (extra && extra.photos.length) {
        m.extra = extra.photos;
        m.extraColor = extra.color;
      }
    });
    window.buildDataParts(d).forEach(p => {
      Object.assign(state.byslug[p.slug], p, { loaded: true });
    });
  });
}

function prepareBackground() {
  if (!state.parts.length) return Promise.resolve();
  if (backgroundReady) return backgroundReady;
  backgroundReady = (async () => {
    const results = await Promise.allSettled([
      ...state.parts.filter(p => p.file).map(p => loadPart(p)),
      loadCatalogParts(),
      once('links', async () => {
        const links = await fetchResource('content/links.json');
        state.links = Array.isArray(links) ? links : (links.items || []);
      })
    ]);
    backgroundFailed = results.some(result => result.status === 'rejected');
    buildNav();
    buildSearchIndex();
    backgroundFinished = true;
    const current = document.querySelector(`.nav a.part[href="#/${state.current}"]`);
    if (current) current.setAttribute('aria-current', 'true');
    // Refresh search results, never re-render the document the user is reading.
    const query = $('#q').value;
    if (query.trim().length >= 2) { search(query); syncMobileSearch(query); }
  })().catch(error => {
    backgroundFailed = true;
    backgroundFinished = true;
    console.error('Подготовка поиска:', error);
  });
  return backgroundReady;
}

/* ---------- навигация ---------- */
function headingsOf(part) {
  const d = document.createElement('div');
  d.innerHTML = part.html;
  return [...d.querySelectorAll('h2')].map(h => ({ id: h.id || slugify(h.textContent), text: h.textContent }));
}

function prepareDeliveryContent(root, part, interactive = false) {
  if (part.slug !== '03-delivery') return;

  let sectionId = '';
  let sectionName = '';
  [...root.children].forEach(node => {
    if (node.tagName === 'H2') {
      if (!node.id) node.id = slugify(node.textContent);
      sectionId = node.id;
      sectionName = node.textContent.trim();
      return;
    }
    if (node.tagName !== 'TABLE' || !sectionId) return;
    [...node.querySelectorAll('tbody tr')].forEach(row => {
      const region = row.cells[0]?.textContent.trim();
      if (!region) return;
      row.id = `${sectionId}-${slugify(region)}`;
      row.classList.add('delivery-region-row');
      if (sectionName !== 'Полная таблица') return;

      const cities = state.cdekCities[region];
      if (!Array.isArray(cities) || !cities.length) return;

      const cityRow = el('tr', 'delivery-cities-row');
      cityRow.id = `${row.id}-города`;
      cityRow.hidden = true;
      cityRow.dataset.deliveryRegion = region;
      const cityCell = el('td');
      cityCell.colSpan = row.cells.length;
      const cityList = el('div', 'delivery-city-list');
      cities.forEach(city => {
        const item = el('span', 'delivery-city');
        item.id = `${row.id}-${slugify(city)}`;
        item.textContent = city;
        item.dataset.deliveryCity = city;
        cityList.appendChild(item);
      });
      cityCell.appendChild(cityList);
      cityRow.appendChild(cityCell);
      row.after(cityRow);

      const firstCell = row.cells[0];
      firstCell.textContent = '';
      const toggle = el('button', 'delivery-region-toggle');
      toggle.type = 'button';
      toggle.setAttribute('aria-expanded', 'false');
      toggle.setAttribute('aria-controls', cityRow.id);
      toggle.innerHTML = `<span class="delivery-region-plus" aria-hidden="true">+</span>
        <span>${escHtml(region)}</span><small>${cities.length} г.</small>`;
      if (interactive) {
        toggle.addEventListener('click', () => {
          const opening = cityRow.hidden;
          cityRow.hidden = !opening;
          toggle.setAttribute('aria-expanded', String(opening));
          toggle.querySelector('.delivery-region-plus').textContent = opening ? '\u2212' : '+';
        });
      }
      firstCell.appendChild(toggle);
    });
  });
}

/* Отдельный стабильный якорь для каждого блока, который попадает в поиск. */
function prepareSearchAnchors(root) {
  root.querySelectorAll('h2,h3').forEach(h => {
    if (!h.id) h.id = slugify(h.textContent);
  });

  let sectionId = 'раздел';
  let sequence = 0;
  [...root.children].forEach(node => {
    if (node.tagName === 'H2') {
      sectionId = node.id;
      sequence = 0;
      return;
    }
    if (node.tagName === 'TABLE' || node.textContent.trim().length <= 12) return;
    if (!node.id) node.id = `${sectionId}-поиск-${++sequence}`;
    node.dataset.searchAnchor = 'true';
  });
}

function buildNav() {
  const nav = $('#nav');
  nav.innerHTML = '';

  (state.links || []).forEach(l => {
    if (!l || !l.url) return;
    const li = el('li');
    const a = el('a', 'part link-out');
    a.href = l.url;
    a.innerHTML = `<span class="num">→</span>
      <span class="ttl">${l.title || l.url}</span>
      <span class="sub">${l.subtitle || ''}</span>`;
    li.appendChild(a);
    if (Array.isArray(l.sections) && l.sections.length) {
      const ol = el('ol');
      l.sections.forEach(sec => {
        if (!sec || !sec.url) return;
        const s2 = el('li'), a2 = el('a');
        a2.href = sec.url; a2.textContent = sec.title || sec.url;
        s2.appendChild(a2); ol.appendChild(s2);
      });
      li.appendChild(ol);
    }
    nav.appendChild(li);
  });

  state.parts.forEach((p, i) => {
    const li = el('li');
    const a = el('a', 'part');
    a.href = '#/' + p.slug;
    a.innerHTML = `<span class="num">${String(i + 1).padStart(2, '0')}</span>
      <span class="ttl">${p.title}</span>
      <span class="sub">${p.subtitle}</span>`;
    li.appendChild(a);

    if (p.noSub) { nav.appendChild(li); return; }
    const ol = el('ol');
    headingsOf(p).forEach(h => {
      const s = el('li');
      const sa = el('a');
      sa.href = '#/' + p.slug + '/' + h.id;
      sa.textContent = h.text;
      s.appendChild(sa); ol.appendChild(s);
    });
    li.appendChild(ol);
    nav.appendChild(li);
  });

}

function textForClipboard(node) {
  if (!node.querySelector('br')) return node.innerText.trim();
  const copy = node.cloneNode(true);
  copy.querySelectorAll('br').forEach(br => {
    br.replaceWith(document.createTextNode('\n'));
  });
  return copy.textContent.replace(/\r\n?/g, '\n').trim();
}

async function writeClipboard(text) {
  try {
    await navigator.clipboard.writeText(text);
    return;
  } catch { /* для браузеров, где Clipboard API недоступен */ }

  const input = el('textarea');
  input.value = text;
  input.setAttribute('readonly', '');
  input.style.position = 'fixed';
  input.style.opacity = '0';
  document.body.appendChild(input);
  input.select();
  const copied = document.execCommand('copy');
  input.remove();
  if (!copied) throw new Error('Не удалось скопировать текст');
}

/* ---------- медиа каталога: загружаем только раскрытый цвет ---------- */
const mediaImageQueue = [];
let activeMediaImages = 0;
const MEDIA_IMAGE_LIMIT = 4;

function runMediaImageQueue() {
  while (activeMediaImages < MEDIA_IMAGE_LIMIT && mediaImageQueue.length) {
    const image = mediaImageQueue.shift();
    if (!image.isConnected || !image.dataset.src) continue;
    activeMediaImages++;
    let settled = false;
    let timeoutId;
    const finish = loaded => {
      if (settled) return;
      settled = true;
      clearTimeout(timeoutId);
      image.removeEventListener('load', onLoad);
      image.removeEventListener('error', onError);
      activeMediaImages--;
      delete image.dataset.queued;
      if (loaded) {
        delete image.dataset.src;
      } else if (image.isConnected && Number(image.dataset.retries || 0) < 1) {
        image.dataset.retries = String(Number(image.dataset.retries || 0) + 1);
        image.removeAttribute('src');
        image.dataset.queued = '1';
        setTimeout(() => {
          mediaImageQueue.push(image);
          runMediaImageQueue();
        }, 700);
      }
      runMediaImageQueue();
    };
    const onLoad = () => finish(true);
    const onError = () => finish(false);
    image.addEventListener('load', onLoad);
    image.addEventListener('error', onError);
    image.src = image.dataset.src;
    timeoutId = setTimeout(() => {
      image.removeAttribute('src');
      finish(false);
    }, 12000);
  }
}

function queueMediaImages(root) {
  root.querySelectorAll('img[data-src]:not([data-queued])').forEach(image => {
    image.dataset.queued = '1';
    mediaImageQueue.push(image);
  });
  runMediaImageQueue();
}

function clearLiveMedia(group) {
  const row = group.querySelector('[data-live-media]');
  if (!row || !row.dataset.mounted) return;
  row.querySelectorAll('video').forEach(video => {
    video.pause();
    video.removeAttribute('src');
    video.load();
  });
  row.replaceChildren();
  delete row.dataset.mounted;
  delete row.dataset.next;
}

function appendLiveMediaBatch(group) {
  const row = group.querySelector('[data-live-media]');
  const template = group.querySelector('.live-media-template');
  if (!row || !template) return;
  row.querySelector('.live-media-more')?.remove();
  const items = [...template.content.children];
  const start = Number(row.dataset.next || 0);
  const end = Math.min(start + 8, items.length);
  const batch = document.createDocumentFragment();
  items.slice(start, end).forEach(item => batch.appendChild(item.cloneNode(true)));
  row.appendChild(batch);
  row.dataset.next = String(end);
  if (end < items.length) {
    const more = document.createElement('button');
    more.type = 'button';
    more.className = 'live-media-more';
    more.textContent = `Показать ещё (${items.length - end})`;
    row.appendChild(more);
  }
  queueMediaImages(row);
}

function mountLiveMedia(group) {
  const card = group.closest('.model-card');
  if (!group.open || (card && !card.open)) return;
  const row = group.querySelector('[data-live-media]');
  const template = group.querySelector('.live-media-template');
  if (!row || !template || row.dataset.mounted) return;
  row.dataset.mounted = '1';
  row.dataset.next = '0';
  appendLiveMediaBatch(group);
}

function mountExtraMedia(card) {
  card.querySelectorAll('[data-extra-media]').forEach(row => {
    if (row.dataset.mounted) return;
    const template = row.nextElementSibling;
    if (!template?.matches('.extra-media-template')) return;
    row.appendChild(template.content.cloneNode(true));
    row.dataset.mounted = '1';
    queueMediaImages(row);
  });
}

function clearExtraMedia(card) {
  card.querySelectorAll('[data-extra-media][data-mounted]').forEach(row => {
    row.replaceChildren();
    delete row.dataset.mounted;
  });
}

function setupLazyMedia(root) {
  const groups = [...root.querySelectorAll('.media-color')];
  groups.forEach(group => {
    const row = group.querySelector('[data-live-media]');
    group.addEventListener('toggle', () => {
      if (group.open) {
        mountLiveMedia(group);
      } else {
        clearLiveMedia(group);
      }
    });
    row?.addEventListener('click', event => {
      const more = event.target.closest('.live-media-more');
      if (more) {
        appendLiveMediaBatch(group);
        return;
      }
      const button = event.target.closest('.live-video-play');
      if (!button) return;
      const video = document.createElement('video');
      video.src = button.dataset.videoSrc;
      video.poster = button.dataset.videoPoster || '';
      video.controls = true;
      video.autoplay = true;
      video.preload = 'metadata';
      video.playsInline = true;
      button.replaceWith(video);
    });
  });

  root.querySelectorAll('.model-card').forEach(card => {
    card.addEventListener('toggle', () => {
      if (card.open) mountExtraMedia(card);
      else clearExtraMedia(card);
      card.querySelectorAll('.media-color').forEach(group => {
        if (card.open && group.open) mountLiveMedia(group);
        else if (!card.open) clearLiveMedia(group);
      });
    });
  });
}

/* ---------- отрисовка раздела ---------- */
function render(slug, anchor) {
  const p = state.byslug[slug] || state.parts[0];
  if (!p) return;
  unmountStock?.();
  unmountStock = null;
  state.current = p.slug;

  const doc = $('#doc');
  doc.innerHTML = '';
  const isCatalog = p.slug === 'models' || p.slug === 'accessories';
  doc.classList.toggle('catalog-doc', isCatalog);
  document.body.classList.toggle('catalog-page', isCatalog);

  const head = el('header', 'doc-head');
  const n = state.parts.indexOf(p) + 1;
  head.innerHTML = `<div class="doc-eyebrow">Часть ${n}</div>
    <h1>${p.title}</h1><p>${p.subtitle}</p>
    <button type="button" class="fb-open">\u{1F4AC} Замечание</button>`;
  head.querySelector('.fb-open').addEventListener('click', () => openFeedback(p.title));
  doc.appendChild(head);

  const wrap = el('div');
  wrap.innerHTML = p.html;

  wrap.querySelectorAll('h2,h3').forEach(h => { if (!h.id) h.id = slugify(h.textContent); });
  prepareDeliveryContent(wrap, p, true);
  prepareSearchAnchors(wrap);
  wrap.querySelectorAll('input[type=checkbox]').forEach(i => i.disabled = false);
  wrap.querySelectorAll('table').forEach(t => {
    const box = el('div', 'tw');
    t.parentNode.insertBefore(box, t); box.appendChild(t);
  });
  wrap.querySelectorAll('blockquote').forEach(q => {
    const phrase = textForClipboard(q);
    const b = el('button', 'copy');
    b.type = 'button'; b.textContent = 'Копировать';
    b.addEventListener('click', () => {
      writeClipboard(phrase)
        .then(() => {
          b.textContent = 'Скопировано'; b.classList.add('done');
          setTimeout(() => { b.textContent = 'Копировать'; b.classList.remove('done'); }, 1600);
        })
        .catch(() => { b.textContent = 'Выделите вручную'; });
    });
    q.appendChild(b);
  });

  wrap.querySelectorAll('button.zipall').forEach(btn => {
    btn.addEventListener('click', () => zipDownload(btn));
  });

  [...wrap.childNodes].forEach(n => doc.appendChild(n));
  setupLazyMedia(doc);
  if (p.slug === "stock") unmountStock = window.mountStock?.(doc);
  if (p.slug === "models") unmountStock = window.mountModelStock?.(doc);
  if (p.slug === "04-returns") window.mountReturns?.(doc);

  const modelQ = doc.querySelector('#model-q');
  if (modelQ) {
    const cards = [...doc.querySelectorAll('.model-card')];
    const chips = [...doc.querySelectorAll('[data-model-chip]')];
    const count = doc.querySelector('#model-count');
    const searchEntries = new Map(cards.map(card => [card, window.catalogSearch.readEntries(card)]));
    modelQ.addEventListener('input', () => {
      let visible = 0;
      cards.forEach(card => {
        const show = window.catalogSearch.matches(searchEntries.get(card), modelQ.value);
        card.hidden = !show;
        if (show) visible++;
      });
      chips.forEach(chip => {
        let id; try { id = decodeURIComponent(chip.getAttribute('href').split('/').pop()); } catch { id = ''; }
        const card = cards.find(card => card.id === id);
        chip.hidden = card ? card.hidden : !window.catalogSearch.matches([chip.dataset.modelChip], modelQ.value);
      });
      count.textContent = visible ? `Показано: ${visible}` : 'Ничего не найдено. Попробуйте другой артикул или цвет.';
    });
    chips.forEach(chip => chip.addEventListener('click', e => {
      e.preventDefault();
      const id = decodeURIComponent(chip.getAttribute('href').split('/').pop());
      const card = document.getElementById(id);
      if (!card) return;
      cards.forEach(item => { item.open = item === card; });
      history.replaceState(null, '', chip.getAttribute('href'));
      card.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }));
  }

  $('#results').hidden = true;
  doc.hidden = false;

  document.querySelectorAll('.nav a').forEach(a => a.removeAttribute('aria-current'));
  const cur = document.querySelector(`.nav a.part[href="#/${p.slug}"]`);
  if (cur) cur.setAttribute('aria-current', 'true');

  if (anchor) {
    const t = document.getElementById(anchor);
    const sub = document.querySelector(`.nav ol a[href="#/${p.slug}/${anchor}"]`);
    if (sub) sub.setAttribute('aria-current', 'true');
    if (t) {
      const cityRow = t.closest('.delivery-cities-row');
      if (cityRow) {
        cityRow.hidden = false;
        const toggle = cityRow.previousElementSibling?.querySelector('.delivery-region-toggle');
        if (toggle) {
          toggle.setAttribute('aria-expanded', 'true');
          toggle.querySelector('.delivery-region-plus').textContent = '\u2212';
        }
      }
      const disclosure = t.matches('details') ? t : t.closest('details');
      if (disclosure) disclosure.open = true;
      if (p.slug === 'models' && pendingModelOpen === anchor && t.matches('details')) {
        t.open = true;
        pendingModelOpen = '';
      }
      t.scrollIntoView({ behavior: 'smooth', block: 'start' });
      return;
    }
  }
  window.scrollTo({ top: 0 });
}

/* ---------- поиск ---------- */
let INDEX = [];
let pendingModelOpen = '';

// Для поставок поддерживаем артикул вместе с цветом и сокращение «ТК».
function normalizeArrivalSearch(value) {
  return String(value || '').toLowerCase().replace(/ё/g, 'е')
    .replace(/темно\s*[-–—]?\s*коричнев(?:ый|ая|ое|ые)/g, 'тк')
    .replace(/борд(?:овый|овая|овое|овые)/g, 'бордо')
    .replace(/черн(?:ая|ое|ые)/g, 'черный')
    .replace(/коричнев(?:ая|ое|ые)/g, 'коричневый')
    .replace(/красн(?:ая|ое|ые)/g, 'красный')
    .replace(/син(?:яя|ее|ие)/g, 'синий')
    .replace(/[^0-9a-zа-я]+/gi, ' ').trim();
}

function buildSearchIndex() {
  INDEX = [];
  state.parts.forEach(p => {
    const d = document.createElement('div');
    d.innerHTML = p.html;
    prepareDeliveryContent(d, p);
    const modelCards = [...d.querySelectorAll('.model-card')];
    if (modelCards.length) {
      modelCards.forEach(card => {
        const name = card.querySelector('.model-art')?.textContent || 'Модель';
        INDEX.push({ part: p, h2: name, id: card.id, text: card.textContent.trim(), catalogEntries: window.catalogSearch.readEntries(card) });
      });
      return;
    }
    prepareSearchAnchors(d);
    let h2 = '', h2id = '';
    [...d.children].forEach(node => {
      if (node.tagName === 'H2') { h2 = node.textContent; h2id = node.id; return; }
      if (node.tagName === 'TABLE') {
        // Индексируем все таблицы, включая промокоды; города добавляются ниже.
        node.querySelectorAll('tbody tr:not(.delivery-cities-row)').forEach(tr => {
          const cells = [...tr.children].map(td => td.textContent.trim());
          const cityRow = tr.nextElementSibling;
          const region = cityRow?.classList.contains('delivery-cities-row')
            ? cityRow.dataset.deliveryRegion
            : cells[0];
          const prices = cells.slice(1).join(' · ');
          const arrival = p.slug === '07-arrivals';
          INDEX.push({
            part: p, h2, id: tr.id || h2id,
            text: `${region} · ${prices}`,
            arrival,
            arrivalSearch: arrival ? normalizeArrivalSearch(`${region} ${prices} ${h2} поставка поступление приедет`) : ''
          });
          if (!cityRow?.classList.contains('delivery-cities-row')) return;
          cityRow.querySelectorAll('[data-delivery-city]').forEach(city => {
            INDEX.push({
              part: p,
              h2: `${h2} · ${cityRow.dataset.deliveryRegion}`,
              id: city.id,
              text: `${city.dataset.deliveryCity} · ${cityRow.dataset.deliveryRegion} · ${prices}`
            });
          });
        });
        return;
      }
      const txt = node.textContent.trim();
      if (txt.length > 12) INDEX.push({ part: p, h2, id: node.id || h2id, text: txt });
    });
  });
}

const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const escHtml = s => String(s == null ? '' : s).replace(/[<>&]/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' }[c]));

// Русские написания и слитные варианты названия ведут к условиям Sample sale.
function isSampleSaleQuery(query) {
  return String(query).toLowerCase().replace(/ё/g, 'е')
    .split(/[^a-zа-я]+/).some(word =>
      /^(?:samples?(?:sale)?|samp[el]l?sale|[сc][еэа]мпл[а-я]*)$/.test(word));
}

function search(q) {
  const box = $('#results');
  const query = q.trim();
  if (query.length < 2) {
    box.hidden = true; $('#doc').hidden = false;
    if ($('#doc .loading')) route();
    return;
  }

  if (!backgroundFinished) prepareBackground();

  const re = new RegExp(esc(query), 'i');
  // Название раздела точнее отвечает на общий запрос, чем упоминание в тексте.
  const sectionHits = state.parts.filter(p => re.test(p.title)).map(p => ({
    part: p, id: '', h2: '', text: p.subtitle || 'Открыть раздел целиком'
  }));
  const arrivalWords = normalizeArrivalSearch(query).split(/\s+/).filter(Boolean);
  const arrivalHits = arrivalWords.length ? INDEX.filter(i => i.arrival &&
    arrivalWords.every(word => i.arrivalSearch.includes(word))) : [];
  const catalogCard = i => ['models', 'accessories'].includes(i.part.slug) && i.id;
  const modelHits = INDEX.filter(catalogCard).flatMap(i => {
    const matched = window.catalogSearch.matchingEntry(i.catalogEntries || [i.h2], query);
    // A full article/colour query must match one variant, not unrelated words
    // scattered across all colours in the same model card.
    if (matched !== undefined) return [{...i, text:matched}];
    if (!/\d/.test(query) && re.test(i.text)) return [i];
    return [];
  });
  const hits = [...modelHits, ...arrivalHits, ...sectionHits,
    ...INDEX.filter(i => !i.arrival && !catalogCard(i) && re.test(i.text))];

  if (isSampleSaleQuery(query)) {
    const sampleSale = state.parts.find(p => p.slug === '08-sample-sale');
    if (sampleSale && !sectionHits.some(hit => hit.part === sampleSale)) hits.unshift({
      part: sampleSale, id: '', h2: '', text: sampleSale.subtitle
    });
  }

  // Оба названия страны и их падежные формы ведут к тарифам доставки.
  if (/беларус|белорус/i.test(query)) {
    const delivery = state.parts.find(p => p.slug === '03-delivery');
    const heading = delivery && headingsOf(delivery).find(h => /доставка в беларус/i.test(h.text));
    if (heading) hits.unshift({
      part: delivery, id: heading.id, h2: heading.text,
      text: 'Беларусь / Белоруссия — доставка СДЭК в Минск и другие города. Тарифы и условия доставки в Брест.'
    });
  }

  // Общие запросы о коже сначала показывают раздел с материалами и уходом.
  if (/(^|[^а-яё])кож(?:а|и|е|у|ей|ою)?(?=$|[^а-яё])/i.test(query)) {
    const materials = state.parts.find(p => p.slug === 'materials');
    if (materials) hits.unshift({
      part: materials, id: '', h2: '',
      text: 'Натуральная кожа: виды, свойства материалов и рекомендации по уходу.'
    });
  }

  // Запрос о велюре ведёт к готовым ответам о натуральных материалах.
  if (/велюр/i.test(query)) {
    const materialFaq = state.parts.find(p => p.slug === 'faq');
    if (materialFaq) hits.unshift({
      part: materialFaq, id: 'faq-материал', h2: 'Материал',
      text: 'Что такое натуральный велюр и натуральная замша? Готовые ответы о материалах.'
    });
  }

  hits.sort((a, b) => Number(modelHits.includes(b)) - Number(modelHits.includes(a)));
  hits.splice(80);

  box.innerHTML = '';
  const meta = el('p', 'results-meta');
  meta.textContent = !backgroundFinished
    ? `Поиск по сайту загружается… Найдено: ${hits.length}`
    : backgroundFailed ? `Часть данных недоступна. Найдено: ${hits.length}. Обновите страницу, чтобы повторить загрузку.`
    : hits.length ? `Найдено: ${hits.length}` : 'Ничего не нашлось';
  box.appendChild(meta);

  if (!hits.length && backgroundFinished && !backgroundFailed) {
    const e = el('p', 'empty');
    e.textContent = 'Попробуйте другое слово — например, название региона, модель или «догон».';
    box.appendChild(e);
  }

  hits.forEach(h => {
    const a = el('a', 'hit');
    a.href = h.url ? h.url : '#/' + h.part.slug + (h.id ? '/' + h.id : '');
    let t = h.text;
    if (t.length > 240) {
      const at = t.search(new RegExp(esc(query), 'i'));
      t = (at > 90 ? '…' : '') + t.slice(Math.max(0, at - 90), Math.max(0, at - 90) + 240) + '…';
    }
    a.innerHTML = `<div class="hit-where">${escHtml(h.part.title)}${h.h2 ? ' · ' + escHtml(h.h2) : ''}</div>
      <p class="hit-text">${t.replace(/[<>&]/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' }[c]))
        .replace(new RegExp(esc(query), 'gi'), m => `<mark>${m}</mark>`)}</p>`;
    if (!h.url) {
      a.addEventListener('click', e => {
        e.preventDefault();
        if (h.part.slug === 'models' && h.id) pendingModelOpen = h.id;
        setSearchValue('');
        syncMobileSearch('');
        $('#qMobile').blur();
        const target = a.getAttribute('href');
        if (location.hash === new URL(target, location.href).hash) route();
        else location.hash = target;
      });
    }
    box.appendChild(a);
  });

  box.hidden = false;
  $('#doc').hidden = true;
  window.scrollTo({ top: 0 });
}

/* ---------- «Сейчас» ---------- */
function tickNow() {
  const msk = new Date(new Date().toLocaleString('en-US', { timeZone: 'Europe/Moscow' }));
  const h = msk.getHours() + msk.getMinutes() / 60;
  const hh = String(msk.getHours()).padStart(2, '0');
  const mm = String(msk.getMinutes()).padStart(2, '0');

  $('#nowTime').textContent = `${hh}:${mm}`;

  let shift, shortShift;
  if (h >= 8 && h < 14) { shift = 'Утренняя смена · до 17:00'; shortShift = 'утренняя'; }
  else if (h >= 14 && h < 17) { shift = 'Обе смены — время передачи'; shortShift = 'передача смены'; }
  else if (h >= 17 && h < 23) { shift = 'Вечерняя смена · до 23:00'; shortShift = 'вечерняя'; }
  else { shift = 'Вне смен — отвечает бот'; shortShift = 'вне смен'; }
  $('#nowShift').textContent = shift + ' · Мск';
  $('#nowShiftShort').textContent = shortShift;

  const early = h < 15;
  $('#nowSlot').textContent = early
    ? 'сегодня в 21:00 — вечерней смене'
    : 'завтра в 08:00 — утренней смене';
  $('#nowSlotShort').textContent = early ? 'догон → сегодня 21:00' : 'догон → завтра 08:00';
}

/* ---------- маршрутизация ---------- */
async function route() {
  const version = ++routeVersion;
  const m = location.hash.match(/^#\/([\w-]+)(?:\/([^/]*))?/);
  const p = (m && state.byslug[m[1]]) || state.parts[0];
  if (!p) return;
  closeSide();
  try {
    if (!p.loaded) {
      const loading = el('div', 'loading');
      loading.textContent = 'Загружаю раздел…';
      $('#doc').replaceChildren(loading);
      $('#doc').hidden = false;
      $('#results').hidden = true;
    }
    await loadPart(p);
    if (version !== routeVersion) return;
    let anchor = m && m[2];
    try { anchor = anchor ? decodeURIComponent(anchor) : null; } catch { anchor = null; }
    render(p.slug, anchor);
  } catch (error) {
    console.error('Загрузка раздела:', error);
    if (version === routeVersion) showLoadError();
  }
}

/* ---------- события ---------- */
window.addEventListener('hashchange', route);

const side = $('#side'), scrim = $('#scrim'), mobileResults = $('#mobileResults');
function openSide() { side.classList.add('open'); scrim.hidden = false; $('#burger').setAttribute('aria-expanded', 'true'); }
function closeSide() { side.classList.remove('open'); scrim.hidden = true; $('#burger').setAttribute('aria-expanded', 'false'); }

function syncMobileSearch(val) {
  const active = val.trim().length >= 2 && window.matchMedia('(max-width: 900px)').matches;
  side.classList.toggle('searching', active);
  mobileResults.hidden = !active;
  mobileResults.innerHTML = active ? $('#results').innerHTML : '';
}

$('#burger').addEventListener('click', () => side.classList.contains('open') ? closeSide() : openSide());
scrim.addEventListener('click', closeSide);
// Reserve the actual header height, including safe areas, wrapping and font changes.
const mobileLayout = window.matchMedia('(max-width: 900px)');
function measureMobileChrome() {
  const height = mobileLayout.matches ? $('#mobileChrome').getBoundingClientRect().height : 0;
  document.documentElement.style.setProperty('--mobile-chrome-height', `${height}px`);
}
new ResizeObserver(measureMobileChrome).observe($('#mobileChrome'));
mobileLayout.addEventListener('change', () => {
  closeSide();
  syncMobileSearch($('#q').value);
  measureMobileChrome();
});
measureMobileChrome();

function setSearchValue(value) {
  clearTimeout(timer);
  ['q', 'q2', 'qMobile'].forEach(id => { const input = $('#' + id); if (input && input.value !== value) input.value = value; });
}

let timer;
function onSearchInput(val) {
  routeVersion++; // Pending navigation must not replace newer search results.
  setSearchValue(val);
  timer = setTimeout(() => {
    search(val);
    syncMobileSearch(val);
  }, 130);
}
$('#q').addEventListener('input', e => onSearchInput(e.target.value));
const q2 = $('#q2');
if (q2) q2.addEventListener('input', e => onSearchInput(e.target.value));
$('#qMobile').addEventListener('input', e => onSearchInput(e.target.value));

mobileResults.addEventListener('click', e => {
  const link = e.target.closest('a.hit');
  if (!link) return;
  const target = link.getAttribute('href') || '';
  if (!target.startsWith('#/')) return;
  e.preventDefault();
  if (target.startsWith('#/models/')) pendingModelOpen = decodeURIComponent(target.split('/').pop());
  setSearchValue('');
  search('');
  syncMobileSearch('');
  closeSide();
  if (location.hash === new URL(target, location.href).hash) route();
  else location.hash = target;
});

document.addEventListener('keydown', e => {
  if (e.key === '/' && !document.activeElement.matches('input,textarea,select,[contenteditable=true]')) { e.preventDefault(); $(mobileLayout.matches ? '#qMobile' : '#q').focus(); }
  if (e.key === 'Escape') { setSearchValue(''); search(''); syncMobileSearch(''); document.activeElement.blur(); closeSide(); }
});

boot();


/* ---- Скачать все файлы артикула одним ZIP-архивом ---- */
// aprellshop.ru не отдаёт CORS, поэтому его файлы тянем через прокси Netlify.
function proxied(url) {
  const m = String(url).match(/^https?:\/\/aprellshop\.ru\/(.*)$/i);
  return m ? '/dl-proxy/' + m[1] : url;
}

// Полноразмерное фото вместо сжатого превью cache_image.
// '.../cache_image/.../goods/0182-1/595025_500x775_8af.jpg' -> '.../goods/0182-1/595025.jpg'
function fullRes(url) {
  let u = String(url);
  const gi = u.indexOf('/goods/');
  if (gi < 0) return u;
  const origin = u.slice(0, u.indexOf('/', u.indexOf('://') + 3));
  let path = u.slice(gi); // начиная с /goods/
  const slash = path.lastIndexOf('/');
  const dir = path.slice(0, slash + 1);
  let file = path.slice(slash + 1);
  const stripped = file.replace(/_\d+x\d+[^/]*$/i, '');
  if (stripped !== file) {
    const ext = (file.match(/\.[a-z0-9]+$/i) || [''])[0];
    file = stripped + ext;
  }
  return origin + dir + file;
}

async function zipDownload(btn) {
  let cfg;
  try { cfg = JSON.parse(btn.dataset.zip); } catch { return; }
  if (typeof JSZip === 'undefined') { alert('Не удалось загрузить архиватор. Обновите страницу.'); return; }
  const label = btn.textContent;
  btn.disabled = true;
  const zip = new JSZip();
  let done = 0, ok = 0;
  const seen = {};
  for (const url of cfg.files) {
    done++;
    btn.textContent = 'Скачиваю ' + done + '/' + cfg.files.length + '…';
    try {
      const src = fullRes(url);
      const res = await fetch(proxied(src));
      if (!res.ok) continue;
      const blob = await res.blob();
      let name = (src.split('/').pop() || 'file').split('?')[0];
      if (seen[name]) name = (++seen[name]) + '-' + name; else seen[name] = 1;
      zip.file(name, blob);
      ok++;
    } catch (e) { /* пропускаем недоступный файл */ }
  }
  if (!ok) {
    btn.textContent = 'Не удалось — попробуйте позже';
    setTimeout(() => { btn.textContent = label; btn.disabled = false; }, 2500);
    return;
  }
  btn.textContent = 'Собираю архив…';
  const out = await zip.generateAsync({ type: 'blob' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(out);
  a.download = String(cfg.name).replace(/[^\w\dа-яё .()-]+/gi, '_') + '.zip';
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  btn.textContent = label; btn.disabled = false;
}


/* ---- Замечание менеджера -> Telegram (через Netlify-функцию) ---- */
function openFeedback(section) {
  const prevName = localStorage.getItem('fb_name') || '';
  const back = document.createElement('div');
  back.className = 'fb-back';
  back.innerHTML = `
    <div class="fb-box" role="dialog" aria-modal="true">
      <h3>Замечание к разделу</h3>
      <p class="fb-sec">${section}</p>
      <input class="fb-name" type="text" placeholder="Ваше имя" value="${prevName.replace(/"/g,'&quot;')}" maxlength="80">
      <textarea class="fb-text" rows="5" placeholder="Что поправить или добавить?" maxlength="2000"></textarea>
      <div class="fb-row">
        <button type="button" class="fb-cancel">Отмена</button>
        <button type="button" class="fb-send">Отправить</button>
      </div>
      <p class="fb-msg" hidden></p>
    </div>`;
  document.body.appendChild(back);

  const close = () => back.remove();
  back.addEventListener('click', e => { if (e.target === back) close(); });
  back.querySelector('.fb-cancel').addEventListener('click', close);

  const nameEl = back.querySelector('.fb-name');
  const textEl = back.querySelector('.fb-text');
  const msgEl = back.querySelector('.fb-msg');
  const sendBtn = back.querySelector('.fb-send');
  setTimeout(() => (prevName ? textEl : nameEl).focus(), 50);

  sendBtn.addEventListener('click', async () => {
    const name = nameEl.value.trim();
    const text = textEl.value.trim();
    if (!text) { textEl.focus(); return; }
    localStorage.setItem('fb_name', name);
    sendBtn.disabled = true; sendBtn.textContent = 'Отправляю...';
    msgEl.hidden = true;
    try {
      const res = await fetch('/.netlify/functions/feedback', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, section, text })
      });
      if (!res.ok) throw new Error(await res.text());
      msgEl.textContent = 'Спасибо! Замечание отправлено.';
      msgEl.className = 'fb-msg ok'; msgEl.hidden = false;
      setTimeout(close, 1400);
    } catch (e) {
      msgEl.textContent = 'Не удалось отправить. Попробуйте позже.';
      msgEl.className = 'fb-msg err'; msgEl.hidden = false;
      sendBtn.disabled = false; sendBtn.textContent = 'Отправить';
    }
  });
}
