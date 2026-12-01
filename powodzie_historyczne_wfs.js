/* Geoportal DRK — Historyczne powodzie, Wody Polskie WORP, WFS 2.0.
   Brak lokalnych geometrii, bez QGIS. Intersects jest wykonywany na serwerze.
   IMPORTANT: dates do not necessarily identify unique floods. Unknown dates remain unknown.
   Integrates with #moduleEsg and custom event drk:location-selected {detail:{lat,lon}}.
*/
(() => {
  'use strict';
  const BASE = 'https://wody.isok.gov.pl/wss/INSPIRE/INSPIRE_NZ_HY_WORP_WFS';
  const NS = {wfs:'http://www.opengis.net/wfs/2.0', nz:'http://inspire.ec.europa.eu/schemas/nz-core/4.0'};
  const MAX_RECORDS = 1000;
  const TIMEOUT_MS = 25000;
  const section = document.getElementById('moduleEsg');
  if (!section) { console.warn('[DRK WORP] Brak #moduleEsg'); return; }

  // Do not display both the old historic-flood prototype and this WFS module.
  const old = section.querySelector('.drk-history-results');
  if (old) { console.warn('[DRK WORP] Wykryto starszy moduł. Wyłącz powodzie_historyczne.js w index.html.'); }

  const panel = document.createElement('section');
  panel.id = 'drkWorpHistory';
  panel.className = 'drk-worp';
  panel.innerHTML = `
    <h3 class="drk-worp__title">Powodzie historyczne — WORP (WFS)</h3>
    <p class="drk-worp__description">Analiza punktu wskazanego na mapie lub wyszukanego adresu. Zapytanie przestrzenne wykonują Wody Polskie.</p>
    <div class="drk-worp__state" id="drkWorpState" role="status" aria-live="polite">Wskaż lokalizację na mapie lub wyszukaj adres.</div>
    <div class="drk-worp__results" id="drkWorpResults" hidden>
      <div class="drk-worp__metrics">
        <div><small>Różne daty w WORP</small><strong id="drkWorpDates">—</strong></div>
        <div><small>Poligony bez daty</small><strong id="drkWorpUnknown">—</strong></div>
        <div><small>Poligony łącznie</small><strong id="drkWorpFeatures">—</strong></div>
      </div>
      <div class="drk-worp__date-list"><b>Daty zdarzeń:</b> <span id="drkWorpDateList">—</span></div>
      <div class="drk-worp__point" id="drkWorpPoint"></div>
    </div>
    <button id="drkWorpRetry" class="drk-worp__retry" type="button" disabled>Sprawdź ponownie</button>
    <p class="drk-worp__footnote">„Różne daty” nie oznaczają automatycznie liczby odrębnych powodzi. Jedno zdarzenie może mieć wiele poligonów; część dat jest nieznana. Brak wyniku nie dowodzi braku historycznego zalania. Analiza dotyczy punktu, nie całej nieruchomości. Źródło: PGW Wody Polskie, WORP — ObservedEvent.</p>`;
  section.appendChild(panel);

  const $ = id => panel.querySelector('#' + id);
  const state = $('drkWorpState');
  const result = $('drkWorpResults');
  const retry = $('drkWorpRetry');
  let lastPoint = null;
  let activeController = null;
  let generation = 0;
  let lastCallAt = 0;

  function setStatus(message, kind='info') {
    state.textContent = message;
    state.dataset.kind = kind;
  }
  function escapeXml(s) { return String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[c])); }
  function filterForPoint(lat, lon) {
    // EPSG:4258 is latitude,longitude in gml:pos; NOT GeoJSON's lon,lat.
    return `<fes:Filter xmlns:fes="http://www.opengis.net/fes/2.0" xmlns:gml="http://www.opengis.net/gml/3.2" xmlns:nz-core="${NS.nz}">`+
      `<fes:Intersects><fes:ValueReference>nz-core:geometry</fes:ValueReference>`+
      `<gml:Point srsName="urn:ogc:def:crs:EPSG::4258"><gml:pos>${escapeXml(lat)} ${escapeXml(lon)}</gml:pos></gml:Point>`+
      `</fes:Intersects></fes:Filter>`;
  }
  function makeUrl(request, lat, lon, extra={}) {
    const params = new URLSearchParams({SERVICE:'WFS', VERSION:'2.0.0', REQUEST:request,
      TYPENAMES:'nz-core:ObservedEvent', FILTER:filterForPoint(lat,lon), ...extra});
    return `${BASE}?${params.toString()}`;
  }
  function parseXml(str) {
    const doc = new DOMParser().parseFromString(str,'application/xml');
    if (doc.querySelector('parsererror')) throw new Error('Niepoprawna odpowiedź XML z WFS.');
    const ex = doc.getElementsByTagNameNS('*','ExceptionText')[0];
    if (ex) throw new Error('WFS: '+(ex.textContent||'błąd usługi').trim());
    return doc;
  }
  async function getXml(url, signal) {
    const res = await fetch(url, {mode:'cors', signal, cache:'no-store'});
    if (!res.ok) throw new Error(`WFS odpowiedział HTTP ${res.status}.`);
    return parseXml(await res.text());
  }
  const nodes = (root, local) => [...root.getElementsByTagNameNS('*',local)];
  function readDates(doc) {
    // Only direct property elements from member elements, not unrelated XML tags.
    const members = nodes(doc,'member');
    return members.map(member => {
      const field = member.getElementsByTagNameNS(NS.nz,'validFrom')[0];
      if (!field) return null;
      if (field.getAttributeNS('http://www.w3.org/2001/XMLSchema-instance','nil')==='true') return null;
      const value = (field.textContent||'').trim();
      return /^\d{4}-\d{2}-\d{2}/.test(value) ? value.slice(0,10) : null;
    });
  }
  function formatDate(s) {const [y,m,d]=s.split('-'); return `${d}.${m}.${y}`;}
  async function run(lat,lon) {
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat)>90 || Math.abs(lon)>180) return;
    // Avoid duplicate fetch when app.js dispatches location-selected on a map click.
    const now = Date.now();
    if (lastPoint && Math.abs(lastPoint.lat-lat)<1e-8 &&
        Math.abs(lastPoint.lon-lon)<1e-8 && now-lastCallAt<500) return;
    lastCallAt = now;
    lastPoint = {lat,lon};
    retry.disabled=false;
    if (activeController) activeController.abort();
    const controller = new AbortController(); activeController=controller;
    const seq=++generation;
    const timeout=setTimeout(()=>controller.abort(),TIMEOUT_MS);
    result.hidden=true;
    setStatus('Sprawdzam historyczne zdarzenia powodziowe w WFS Wód Polskich…');
    try {
      const hitsUrl=makeUrl('GetFeature',lat,lon,{RESULTTYPE:'hits'});
      const datesUrl=makeUrl('GetPropertyValue',lat,lon,{
        VALUEREFERENCE:'nz-core:validFrom',COUNT:String(MAX_RECORDS)});
      const [hitsXml,datesXml]=await Promise.all([
        getXml(hitsUrl,controller.signal),getXml(datesUrl,controller.signal)
      ]);
      if(seq!==generation) return;
      const collection=nodes(hitsXml,'FeatureCollection')[0];
      const countStr=collection?.getAttribute('numberMatched');
      const total=Number(countStr);
      if (!countStr || !Number.isInteger(total) || total<0) throw new Error('Nie można potwierdzić kompletności wyników WFS.');
      const dates=readDates(datesXml);
      if (dates.length!==total) throw new Error(`Niekompletna odpowiedź WFS: otrzymano ${dates.length} z ${total} rekordów. Nie wyświetlam niepewnego wyniku.`);
      const unknown=dates.filter(x=>x===null).length;
      const distinct=[...new Set(dates.filter(Boolean))].sort();
      $('drkWorpDates').textContent=String(distinct.length);
      $('drkWorpUnknown').textContent=String(unknown);
      $('drkWorpFeatures').textContent=String(total);
      $('drkWorpDateList').textContent=distinct.length ? distinct.map(formatDate).join(', ') : 'Nie ustalono dat';
      $('drkWorpPoint').textContent=`Punkt: ${lat.toFixed(6)}°N, ${lon.toFixed(6)}°E`;
      result.hidden=false;
      setStatus(total===0
        ? 'Nie znaleziono udokumentowanych poligonów WORP przecinających wskazany punkt.'
        : `Znaleziono ${total} poligonów WORP przecinających wskazany punkt.`,
        total===0?'neutral':'success');
    } catch (e) {
      if(seq!==generation) return;
      const msg = e?.name==='AbortError' ? 'Przekroczono czas oczekiwania na WFS.' : (e?.message||String(e));
      setStatus('BRAK WYNIKU: '+msg+' Jeśli przeglądarka zgłasza CORS, potrzebny będzie pośrednik API; nie oznacza to braku powodzi.', 'error');
      console.error('[DRK WORP]',e);
    } finally {clearTimeout(timeout); if(seq===generation) activeController=null;}
  }
  retry.addEventListener('click',()=> {if(lastPoint) run(lastPoint.lat,lastPoint.lon);});
  document.addEventListener('drk:location-selected',ev=>{
    const lat=Number(ev.detail?.lat), lon=Number(ev.detail?.lon ?? ev.detail?.lng);
    run(lat,lon);
  });
  // Existing portal should dispatch drk:location-selected also for map clicks.
  // Fallback if current app.js does not dispatch that event on map click:
  if (typeof map !== 'undefined' && map && typeof map.on==='function') {
    map.on('click',ev=>{
      if(ev?.latlng) run(Number(ev.latlng.lat),Number(ev.latlng.lng));
    });
  }
  // Optional external API for integration/tests.
  window.DRK_WORP = {check:run, getLastPoint:()=>lastPoint};
})();
