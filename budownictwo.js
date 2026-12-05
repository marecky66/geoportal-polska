'use strict';
/* DRK v19 — placeholder + independent BDOT10k basemap. No WFS. */
(() => {
  const m = typeof map !== 'undefined' ? map : null;
  const $ = id => document.getElementById(id);
  if (!m || typeof L === 'undefined' || !$('tabBud')) return;
  const others = ['Admin','Esg','Dem','Rcn'];
  $('tabBud').addEventListener('click', () => {
    others.forEach(k => {
      $('tab'+k)?.classList.remove('active');
      $('tab'+k)?.setAttribute('aria-selected','false');
      if ($('module'+k)) $('module'+k).hidden = true;
    });
    $('tabBud').classList.add('active');
    $('tabBud').setAttribute('aria-selected','true');
    $('moduleBud').hidden = false;
    ['rightLayersAdmin','rightLayersEsg','rightLayersRcn'].forEach(id => { if ($(id)) $(id).hidden = true; });
  });
  others.forEach(k => $('tab'+k)?.addEventListener('click', () => {
    $('tabBud').classList.remove('active');
    $('tabBud').setAttribute('aria-selected','false');
    $('moduleBud').hidden = true;
  }));
  const select = $('basemapSelect');
  if (!select) return;
  const WMS = 'https://mapy.geoportal.gov.pl/wss/service/pub/guest/kompozycja_BDOT10k_WMS/MapServer/WMSServer';
  // Optional: insert confirmed GetCapabilities layer name(s) here, not a guessed numeric ID.
  const MANUAL_LAYERS = '';
  let base = null, removed = [], generation = 0, internal = false;
  const status = (message, error = false) => {
    const el = $('bdotBaseStatus'); if (!el) return;
    el.hidden = !message; el.textContent = message; el.dataset.error = String(error);
  };
  const children = (el, name) => Array.from(el?.children || []).filter(x => x.localName === name);
  async function config() {
    if (MANUAL_LAYERS) return {layers:MANUAL_LAYERS, crs:L.CRS.EPSG3857};
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 12000);
    try {
      const r = await fetch(WMS+'?SERVICE=WMS&VERSION=1.3.0&REQUEST=GetCapabilities', {signal:controller.signal});
      if (!r.ok) throw Error('HTTP '+r.status);
      const xml = new DOMParser().parseFromString(await r.text(),'application/xml');
      const root = children(children(xml.documentElement,'Capability')[0],'Layer')[0];
      if (!root || xml.querySelector('parsererror')) throw Error('Niepoprawny GetCapabilities');
      const names = el => children(el,'Name').map(n=>n.textContent.trim()).filter(Boolean);
      const named = el => names(el).length ? names(el) : children(el,'Layer').flatMap(named);
      const layers = named(root);
      if (!layers.length) throw Error('Brak nazw warstw');
      const advertised = children(root,'CRS').map(n=>n.textContent.trim());
      const crs = advertised.includes('EPSG:3857') ? L.CRS.EPSG3857 : advertised.includes('EPSG:4326') ? L.CRS.EPSG4326 : null;
      if (!crs) throw Error('Nie potwierdzono EPSG:3857 ani EPSG:4326');
      return {layers:layers.join(','),crs};
    } finally { clearTimeout(timeout); }
  }
  function detach() {
    if (base && m.hasLayer(base)) m.removeLayer(base);
    base = null;
    removed.forEach(layer => { if (!m.hasLayer(layer)) m.addLayer(layer); });
    removed = [];
  }
  function osm() {
    internal = true;
    try { select.value = 'osm'; select.dispatchEvent(new Event('change',{bubbles:true})); }
    finally { internal = false; }
  }
  function fallback(message, token) {
    if (token !== generation) return;
    ++generation; detach(); osm(); status(message+' — powrót do OSM.', true);
  }
  select.addEventListener('change', async e => {
    if (internal) return;
    const token = ++generation;
    if (select.value !== 'bdot10k') { detach(); status(''); return; }
    e.stopImmediatePropagation();
    detach(); osm(); select.value = 'bdot10k';
    status('BDOT10k: sprawdzanie konfiguracji WMS…');
    try {
      const options = await config();
      if (token !== generation || select.value !== 'bdot10k') return;
      const pane = 'drkBdotBase';
      if (!m.getPane(pane)) { m.createPane(pane); m.getPane(pane).style.zIndex = '190'; }
      const osmLayers = [];
      m.eachLayer(layer => {
        if (layer instanceof L.TileLayer && /openstreetmap|\bosm\b/i.test((layer._url||'')+' '+(layer.options?.attribution||''))) osmLayers.push(layer);
      });
      if (!osmLayers.length) throw Error('Nie rozpoznano aktywnego podkładu OSM');
      removed = osmLayers;
      removed.forEach(layer => m.removeLayer(layer));
      base = L.tileLayer.wms(WMS, {...options, version:'1.3.0', format:'image/png', transparent:false, pane, maxZoom:22, attribution:'GUGiK – BDOT10k'});
      let good = 0, bad = 0;
      base.on('loading', () => { good=0; bad=0; status('BDOT10k: pobieranie kafelków…'); });
      base.on('tileload', () => { if (token===generation) good++; });
      base.on('tileerror', () => { if (token===generation) bad++; });
      base.on('load', () => {
        if (token!==generation) return;
        if (!good && bad) fallback('BDOT10k: serwer nie zwrócił obrazów WMS',token);
        else status(bad?'BDOT10k: część kafelków niedostępna':'BDOT10k: kafelki WMS odebrane',!!bad);
      });
      base.addTo(m);
      setTimeout(() => { if (token===generation && !good && base?.isLoading()) fallback('BDOT10k: przekroczono czas pobierania',token); }, 20000);
    } catch (error) {
      console.warn('DRK BDOT10k:',error);
      fallback('BDOT10k: '+error.message,token);
    }
  },true);
})();
