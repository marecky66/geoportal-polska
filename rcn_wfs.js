'use strict';
// Geoportal DRK - RCN WFS, transakcje, statystyki, promien i lista.
(() => {
  const mapInstance = typeof map !== 'undefined' ? map : null;
  const status = document.getElementById('rcnStatus');
  const results = document.getElementById('rcnResults');
  const clear = document.getElementById('rcnClear');
  if (!mapInstance || !status || !results || !clear || typeof proj4 === 'undefined') {
    console.error('rcn_wfs.js: brak mapy, proj4 lub elementow RCN'); return;
  }
  window.drkRcnWfsEnabled = true;
  proj4.defs('EPSG:2180', '+proj=tmerc +lat_0=0 +lon_0=19 +k=0.9993 +x_0=500000 +y_0=-5300000 +ellps=GRS80 +units=m +no_defs +type=crs');
  const ENDPOINT = 'https://mapy.geoportal.gov.pl/wss/service/rcn';
  const PAGE_SIZE = 100, MAX_RECORDS = 1000;
  let generation = 0, allRecords = [], selected = 'mieszkalna';
  let skippedGeometry = 0, diagnostic = null, bboxFallback = false;
  let truncated = false, lastLocation = null, radius = 30, running = false;
  const fmt = (n,d=0) => Number(n).toLocaleString('pl-PL',{useGrouping:true,minimumFractionDigits:d,maximumFractionDigits:d}).replace(/[\u202f\u00a0]/g,'\u00a0');
  const esc = x => String(x??'');
  const elt = (tag,cls,txt) => {const n=document.createElement(tag); if(cls)n.className=cls; if(txt!==undefined)n.textContent=esc(txt); return n;};
  const numeric = raw => {const s=String(raw??'').replace(/\s/g,'').replace(',','.'); if(!s)return null; const n=Number(s);return Number.isFinite(n)&&n>0?n:null;};
  const dateISO = raw => { const m=String(raw||'').match(/\d{4}-\d{2}-\d{2}/); return m?m[0]:''; };
  const missing = x => x === null || x === undefined || x === '';
  
function setStatus(message) {
  status.textContent = message;
  status.dataset.level = 'unknown';
}


const getKind = r => {
  const f = (r.funkcja || '').trim().toLowerCase();

  if (f === 'mieszkalna') return 'mieszkalna';

  if (/garaż|garaz|postoj/.test(f)) {
    return 'postojowe';
  }

  return 'pozostale';
};

  // Elementy sa tworzone w JS, nie wymagaja podmiany calego index.html.
  const rcnPanel = document.getElementById('drkRcnPanel');
  const tabAvm = document.getElementById('drkTabAvm');
  const tabRcn = document.getElementById('drkTabRcn');
  let submode = 'avm', currentLocation = null;
  const mainActive = () => document.getElementById('tabRcn')?.getAttribute('aria-selected') === 'true';
  const rcnActive = () => mainActive() && submode === 'rcn';
  const avmActive = () => mainActive() && submode === 'avm';
  const heading = document.querySelector('#drkRcnPanel .risk-heading');
  if(heading)heading.textContent='Rejestr Cen Nieruchomości';
  const control = elt('div','rcn-radius-control');
  const lbl = elt('label','rcn-radius-label','Promień wyszukiwania RCN');
  lbl.htmlFor='rcnRadius';
  const slider = elt('input'); slider.type='range';slider.id='rcnRadius';slider.min='0';slider.max='300';slider.step='5';slider.value=String(radius);
  const sliderValue=elt('strong','rcn-radius-value',radius+' m');
  const sliderRow=elt('div','rcn-radius-line'); sliderRow.append(slider,sliderValue);
  const endLabels=elt('div','rcn-radius-ends');endLabels.append(elt('span','','0 m'),elt('span','','300 m'));
  control.append(lbl,sliderRow,endLabels);
  // Slajder pomiedzy tytulem a "Identyfikacja transakcji RCN".
  const section = document.getElementById('moduleRcn');
  if(heading)heading.after(control);else section?.prepend(control);
  const stats = elt('div','rcn-stats'); stats.id='rcnStats';stats.hidden=true;
  const listTitle = [...(section?.querySelectorAll('.risk-title')||[])].find(x => x.textContent.includes('Lista transakcji RCN'));
  if(listTitle)listTitle.before(stats);else results.before(stats);
  const fmtPrice = n => n===null?'Brak danych':fmt(n)+' zł';
  function addPair(target, name, value){const row=elt('div','rcn-detail-row');row.append(elt('span','',name),elt('strong','',missing(value)?'—':value));target.append(row);}
  const detailFields=[
    ['TRAN_RODZAJ_TRANS','Rodzaj transakcji'],['TRAN_RODZAJ_RYNKU','Rodzaj Rynku'],
    ['TRAN_SPRZEDAJACY','Sprzedający'],['TRAN_KUPUJACY','Kupujący'],
    ['TRAN_CENA_BRUTTO','Cena z Aktu notarialnego'],['LOK_CENA_BRUTTO','Cena lokalu'],
    ['DOK_DATA','Data transakcji'],['NIER_UDZIAL','Udział w nieruchomości'],
    ['LOK_FUNKCJA','Funkcja lokalu'],['LOK_LICZBA_IZB','Liczba izb'],
    ['LOK_NR_KOND','Kondygnacja'],['LOK_POW_UZYT','Pow. użytkowa'],
    ['LOK_POW_PRZYN','Pow. przynależna']
  ];
  function findAddress(raw, record) {
    const text = String(raw || '');
    const field = name => {
      const match = text.match(new RegExp('(?:^|[;,])\\s*'+name+':\\s*([^;,]+)','i'));
      return match?.[1]?.trim() || '';
    };
    const city = field('MSC') || field('MIEJSCOWOSC');
    const street = field('UL').replace(/^(ulica|ul\.)\s+/i,'').trim();
    const building = field('NR_PORZ');
    // Numer lokalu pokazujemy tylko, gdy WFS przekazał go jawnie.
    // Końcówka LOK_ID_LOKALU nie musi być numerem porządkowym mieszkania.
   
const unit =
  field('NR_LOK') ||
  field('NR_LOKALU') ||
  record?.props?.LOK_NR_LOK ||
  (record?.identyfikator?.match(/(?:^|[._])(\d+)_LOK$/i)?.[1] || '');

   
if (city && street && building) {
  return `${city}, ${street} ${building}` +
    (unit ? `, lokal ${unit}` : '');
}

    return text.replace(/;/g, ', ').replace(/\b(MSC|UL|NR_PORZ|NR_LOK):/gi,'').trim()
      || 'Adres nieudostępniony w RCN';
  }
  function titleFor(r,i){return (getKind(r)==='mieszkalna'?'Lokal mieszkalny':r.funkcja?'Lokal '+r.funkcja:'Lokal')+' #'+(i+1);}
  function selectRecords() {
  return allRecords
    .filter(r => getKind(r) === selected)
    .sort((a, b) =>
      b.date.localeCompare(a.date) ||
      String(a.key).localeCompare(String(b.key))
    );
}
  // Priorytet: cena lokalu -> cena calego aktu (z jawnym ostrzezeniem).
  // Cena aktu moze zawierac garaz lub inne skladniki; nie jest cena czystego lokalu.
  function applyPackagePrices(items) {
    for (const r of items) {
      r.effectivePrice = r.price ?? r.transactionPrice ?? null;
      r.priceBasis = r.price !== null ? 'lokal' :
        (r.transactionPrice !== null ? 'akt' : 'brak');
      r.unit = r.area !== null && r.area > 0 && r.effectivePrice !== null
        ? r.effectivePrice / r.area : null;
    }
  }
  function renderStats(records) {
    stats.replaceChildren();
    stats.hidden = true;
    if (bboxFallback) return;
    if (records.length <= 1) return;
    const parking = selected === 'postojowe';
    const valid = records.filter(r =>
      ['2025', '2026'].includes(r.date.slice(0, 4)) &&
      (parking ? r.effectivePrice !== null : r.unit !== null)
    );
    const label = parking ? 'Ceny całkowite' : 'Ceny jednostkowe';
    stats.append(
      elt('div','rcn-stats-title',`${label} — transakcje 2025–2026`),
      elt('p','rcn-stats-sub',`Statystyka dotyczy wybranego filtra i otoczenia punktu dla ${valid.length} rekordów.`)
    );
    if (!valid.length) {
      stats.append(elt('p','rcn-stats-sub','Brak danych do wyliczenia statystyk.'));
      stats.hidden = false;
      return;
    }
    const values = valid.map(r => parking ? r.effectivePrice : r.unit).sort((a,b) => a-b);
    const n = values.length;
    const mean = values.reduce((a,b)=>a+b,0) / n;
    const median = n%2 ? values[(n-1)/2] : (values[n/2-1]+values[n/2])/2;
    const measures = [['Średnia',mean],['Mediana',median],['Minimum',values[0]],['Maksimum',values[n-1]]];
    const grid = elt('div','rcn-stats-grid');
    for (const [name,value] of measures) {
      const cell = elt('div','rcn-stat');
      cell.append(elt('small','',name),elt('strong','',fmt(Math.round(value)) + (parking ? ' zł' : ' zł/m²')));
      grid.append(cell);
    }
    stats.append(grid);
    stats.hidden = false;
  }
  function render(){
    results.replaceChildren();const chosen=selectRecords();renderStats(chosen);
    results.append(elt('div','rcn-list-head',`RCN WFS: ${chosen.length} z ${allRecords.length} pobranych rekordów`));
    results.append(elt('p','rcn-detail-note',`Wyniki z otoczenia punktu (promień ${radius} m), niekoniecznie z jednego budynku.`));
    if(bboxFallback)results.append(elt('p','rcn-detail-note', 'UWAGA: wyświetlono dane z prostokąta BBOX, nie potwierdzono przynależności do koła. Statystyki wyłączono.'));
    if(skippedGeometry)results.append(elt('p','rcn-detail-note',`Pominięto ${skippedGeometry} rekordów bez współrzędnych, których nie można zweryfikować względem bufora.`));
    if(truncated)results.append(elt('p','rcn-detail-note',`Osiągnięto limit ${MAX_RECORDS} rekordów. Wyniki i statystyki mogą być niepełne.`));
    if(!chosen.length){results.append(elt('p','rcn-detail-note','Brak rekordów dla wybranego filtra.'));return;}
    if(chosen.some(r=>r.priceBasis==='akt'))results.append(elt('p','rcn-detail-note','* Cena całego aktu jest zastępcza i może obejmować inne składniki (np. garaż).')); 
    for(const [i,r] of chosen.entries()){
      const card=elt('details','rcn-list-item');const summary=elt('summary');
      summary.append(elt('div','rcn-list-title',titleFor(r,i)));
      summary.append(elt('div','rcn-list-address',findAddress(r.props.LOK_ADRES, r)));
      const grid=elt('div','rcn-list-grid');
      const vals=[['Powierzchnia',r.area===null?'Brak danych':fmt(r.area,2)+' m²'],['Cena',fmtPrice(r.effectivePrice)],['Źródło ceny',r.priceBasis==='lokal'?'Cena lokalu':r.priceBasis==='akt'?'Cena całego aktu*':'Brak'],['Cena za m²',r.unit===null?'Brak danych':fmt(Math.round(r.unit))+' zł/m²'],['Data transakcji',r.date||'Brak danych']];
      for(const [k,v] of vals){const cell=elt('div','rcn-list-cell');cell.append(elt('small','',k),elt('strong','',v));grid.append(cell);}
      summary.append(grid);card.append(summary);
      const detail=elt('div','rcn-detail');
      detail.append(elt('p','rcn-detail-title','Dane transakcji RCN'));
            for(const [key,label] of detailFields){let val=r.props[key]||'';
        if(key==='LOK_CENA_BRUTTO')val=missing(val)?'—':fmtPrice(numeric(val));
        if(key==='TRAN_CENA_BRUTTO')val=missing(val)?'—':fmtPrice(numeric(val));
        if(key==='LOK_POW_UZYT'||key==='LOK_POW_PRZYN')val=missing(val)?'—':(numeric(val)===null?val:fmt(numeric(val),2)+' m²');
        if(key==='LOK_CENA_BRUTTO'&&getKind(r)==='mieszkalna')addPair(detail,'Cena lokalu mieszkalnego',val);
        else addPair(detail,label,val);
      }
      card.append(detail);results.append(card);
    }
  }
  function setupFilters(){let bar=document.getElementById('rcnWfsFilters');if(bar)return;bar=elt('div','rcn-wfs-filters');bar.id='rcnWfsFilters';for(const [v,title] of [
  ['mieszkalna','Mieszkalne'],
  ['postojowe','Miejsca postojowe'],
  ['pozostale','Pozostałe']
]){const btn=elt('button','',title);btn.type='button';btn.dataset.filter=v;btn.addEventListener('click',()=>{selected=v;updateFilter();render();});bar.append(btn);}results.parentElement.insertBefore(bar,results);updateFilter();}
  function updateFilter(){document.querySelectorAll('#rcnWfsFilters button').forEach(b=>{const active=b.dataset.filter===selected;b.classList.toggle('active',active);b.setAttribute('aria-pressed',String(active));});}
  function parseXml(xml){
    if(xml.getElementsByTagName('parsererror').length)throw Error('Nieprawidłowy XML WFS');
    if(xml.documentElement.localName==='ExceptionReport')throw Error(xml.documentElement.textContent.trim().slice(0,300));
    const members=[...xml.getElementsByTagName('*')].filter(n=>n.localName==='member'||n.localName==='featureMember');
    return members.map(member=>{
      const obj=member.firstElementChild;if(!obj)return null;const props={};for(const c of obj.children)props[c.localName]=c.textContent.trim();
      const area=numeric(props.LOK_POW_UZYT),price=numeric(props.LOK_CENA_BRUTTO),transactionPrice=numeric(props.TRAN_CENA_BRUTTO);
      const geom = [...obj.children].find(c=>c.localName==='GEOMETRIA');
      const posText = geom && [...geom.getElementsByTagName('*')].find(c=>c.localName==='pos')?.textContent.trim();
      const pair = posText?.split(/\s+/).map(Number);
      const point2180 = pair?.length>=2 && pair.slice(0,2).every(Number.isFinite)
        ? {x: pair[1], y: pair[0]} : null;
      return {key:obj.getAttributeNS('http://www.opengis.net/gml/3.2','id')||obj.getAttribute('gml:id')||[props.TRAN_LOKALNY_ID_IIP,props.LOK_ID_LOKALU,props.DOK_OZNACZENIE].join('|'),identyfikator:props.LOK_ID_LOKALU||'',funkcja:props.LOK_FUNKCJA||'',date:dateISO(props.DOK_DATA),area,price,transactionPrice,point2180,props};
    }).filter(Boolean);
  }
  async function fetchPage(filter,offset){const q=new URLSearchParams({SERVICE:'WFS',VERSION:'2.0.0',REQUEST:'GetFeature',TYPENAMES:'ms:lokale',COUNT:String(PAGE_SIZE),STARTINDEX:String(offset),FILTER:filter});const response=await fetch(ENDPOINT+'?'+q);if(!response.ok)throw Error('WFS HTTP '+response.status);return parseXml(new DOMParser().parseFromString(await response.text(),'application/xml'));}
  function makeFilter(lat,lon,searchRadius=radius){const [x,y]=proj4('EPSG:4326','EPSG:2180',[lon,lat]);if(!Number.isFinite(x)||!Number.isFinite(y))throw Error('Błąd transformacji do EPSG:2180');const r=Math.max(0.5,searchRadius);return `<fes:Filter xmlns:fes="http://www.opengis.net/fes/2.0" xmlns:gml="http://www.opengis.net/gml/3.2"><fes:BBOX><fes:ValueReference>geom</fes:ValueReference><gml:Envelope srsName="EPSG:2180"><gml:lowerCorner>${y-r} ${x-r}</gml:lowerCorner><gml:upperCorner>${y+r} ${x+r}</gml:upperCorner></gml:Envelope></fes:BBOX></fes:Filter>`;}
  async function search(lat,lon){
    if(!Number.isFinite(lat)||!Number.isFinite(lon))return;
    const mine=++generation;
    lastLocation={lat,lon};allRecords=[];truncated=false;skippedGeometry=0;
    bboxFallback=false;diagnostic=null;running=true;updateBuffer();
    stats.hidden=true;setStatus('Pobieranie rekordów RCN…');results.textContent='Trwa pobieranie…';
    try {
      const filter=makeFilter(lat,lon),seen=new Set();
      let complete=false;
      const [cx,cy]=proj4('EPSG:4326','EPSG:2180',[lon,lat]);
      const bboxRecords=[];
      const counts={received:0,unique:0,inside:0,outside:0,missingGeometry:0};
      const sample=[];
      for(let offset=0;offset<MAX_RECORDS;offset+=PAGE_SIZE){
        const page=await fetchPage(filter,offset);
        if(mine!==generation)return;
        counts.received+=page.length;
        for(const r of page){
          if(seen.has(r.key))continue;
          seen.add(r.key);counts.unique++;
          bboxRecords.push(r);
          if(!r.point2180){counts.missingGeometry++;continue;}
          const dx=r.point2180.x-cx,dy=r.point2180.y-cy;
          const dist=Math.hypot(dx,dy);
          if(sample.length<5)sample.push({key:r.key,x:r.point2180.x,y:r.point2180.y,distance_m:Math.round(dist)});
          if(dist<=Math.max(0.5,radius)){allRecords.push(r);counts.inside++;}
          else counts.outside++;
        }
        if(page.length<PAGE_SIZE){complete=true;break;}
      }
      if(mine!==generation)return;
      truncated=!complete;
      skippedGeometry=counts.missingGeometry;
      diagnostic={lat,lon,radius,center2180:{x:cx,y:cy},counts,sample};
      window.drkRcnWfsDebug=diagnostic;
      console.info('RCN WFS DIAGNOSTYKA:',diagnostic);
      if(allRecords.length===0 && bboxRecords.length>0){
        bboxFallback=true;
        allRecords=bboxRecords;
        skippedGeometry=0;
      }
      applyPackagePrices(allRecords);running=false;
      if(bboxFallback){
        setStatus(`WFS zwrócił ${bboxRecords.length} rekordów, ale filtr kołowy nie potwierdził żadnego. Pokazano BBOX (wynik poglądowy).`);
      }else{
        setStatus(allRecords.length
          ? `${allRecords.length} rekordów z otoczenia punktu${truncated?' (osiągnięto limit)':''}.`
          : `Brak rekordów WFS w buforze ${radius} m. Sprawdź diagnostykę.`);
      }
      render();
    }catch(error){
      if(mine!==generation)return;
      running=false;console.error('RCN WFS',error);
      setStatus('Błąd pobierania danych: '+error.message);
      results.textContent='Nie udało się pobrać danych.';
    }
  }

  function reset(){++generation;allRecords=[];lastLocation=null;truncated=false;skippedGeometry=0;bboxFallback=false;diagnostic=null;running=false;updateBuffer();selected='mieszkalna';updateFilter();stats.hidden=true;results.textContent='Nie wybrano lokalizacji.';setStatus('Wyszukaj adres, działkę lub kliknij mapę w module Rzeczoznawca.');}
  // Półprzezroczysty, rzeczywisty bufor pomiarowy w Leaflet.
  // WFS używa BBOX tylko do pobrania kandydatów, powyżej stosujemy filtr kołowy.
  const bufferPane = 'rcnBufferPane';
  if (!mapInstance.getPane(bufferPane)) {
    mapInstance.createPane(bufferPane);
    mapInstance.getPane(bufferPane).style.zIndex = 420;
    mapInstance.getPane(bufferPane).style.pointerEvents = 'none';
  }
  let bufferLayer = null;
  function updateBuffer() {
    if (bufferLayer) { mapInstance.removeLayer(bufferLayer); bufferLayer = null; }
    const active = rcnActive();
    if (!active || !lastLocation || radius <= 0) return;
    bufferLayer = L.circle([lastLocation.lat,lastLocation.lon], {
      pane: bufferPane, radius, color: '#26738c', weight: 2,
      opacity: 0.85, fillColor: '#26738c', fillOpacity: 0.12,
      interactive: false
    }).addTo(mapInstance);
  }
  ['tabAdmin','tabEsg','tabDem','tabRcn','tabBud'].forEach(id => {
    document.getElementById(id)?.addEventListener('click', () => setTimeout(()=>{
      updateBuffer(); syncAvmLayers();
      if(rcnActive()) ensureRcnLocation();
    },0));
  });
  slider.addEventListener('input',()=>{radius=Number(slider.value);sliderValue.textContent=radius+' m';updateBuffer();});
  slider.addEventListener('change',()=>{if(lastLocation)search(lastLocation.lat,lastLocation.lon);});


  /* AVM: niezalezna sekcja; nie zmienia dzialania dotychczasowej listy RCN. */
  const avmSection = elt('section', 'drk-avm-panel');
  avmSection.id = 'drkAvmPanel';
  avmSection.style.cssText = 'margin:14px 0;padding:14px;border:1px solid #b8cbd5;border-radius:10px;background:#fff;';
  const avmTitle = elt('h3', '', 'Automatyczne oszacowanie lokalu (AVM)');
  avmTitle.style.margin = '0 0 8px';
  const avmInfo = elt('p', 'rcn-detail-note', 'Wybierz adres albo kliknij mapę w module Rzeczoznawca. Podaj powierzchnię i uruchom analizę. Dane: ostatnie 24 miesiące, minimum 30 i maksymalnie 100 najbliższych transakcji po odrzuceniu skrajnie odstających cen.');
  const avmAreaLabel = elt('label','','Powierzchnia użytkowa wycenianego lokalu [m²]');
  avmAreaLabel.htmlFor = 'drkAvmArea';
  const avmArea = elt('input');
  avmArea.id = 'drkAvmArea'; avmArea.type = 'number'; avmArea.min = '1';
  avmArea.max = '10000'; avmArea.step = '0.01'; avmArea.placeholder = 'np. 50';
  avmArea.style.cssText='display:block;width:100%;box-sizing:border-box;margin:6px 0 10px;padding:8px;';
  const avmBtn = elt('button','','Oblicz wartość AVM');
  avmBtn.type = 'button'; avmBtn.id = 'drkAvmRun';
  avmBtn.style.cssText='padding:9px 14px;cursor:pointer;';
  const avmMessage = elt('p','rcn-detail-note','Nie wybrano lokalizacji.');
  avmMessage.setAttribute('role','status');
  const avmOutput = elt('div','drk-avm-output');
  avmSection.append(avmTitle,avmInfo,avmAreaLabel,avmArea,avmBtn,avmMessage,avmOutput);
  rcnPanel.before(avmSection);
  let avmGeneration = 0, avmLocation = null, avmLayer = null, avmBuffer = null;
  const AVM_RADII = [2, 5, 10, 15, 20, 30, 50, 75, 100, 150, 200, 300, 500, 750, 1000, 1500, 2500, 5000];
  const AVM_MIN = 30;
  const AVM_MAX = 100;
  // Kontrola jakości danych wejściowych, niezależna od wag podobieństwa.
  const AVM_OUTLIER_MIN_RATIO = 0.25; // < 25% mediany wymaga odrzucenia
  const AVM_OUTLIER_MAX_RATIO = 4.0;  // > 400% mediany wymaga odrzucenia
  const AVM_OUTLIER_MAD_Z = 3.5;
  const AVM_OUTLIER_MAD_MIN_FACTOR = 2.5; // nie odrzucamy umiarkowanych odchyleń

  const avmPaneName='drkAvmPane';
  if(!mapInstance.getPane(avmPaneName)){
    mapInstance.createPane(avmPaneName);
    mapInstance.getPane(avmPaneName).style.zIndex='610';
  }
  function syncAvmLayers(){
    for(const layer of [avmLayer,avmBuffer]){
      if(!layer)continue;
      if(avmActive()&&!mapInstance.hasLayer(layer))layer.addTo(mapInstance);
      if(!avmActive()&&mapInstance.hasLayer(layer))mapInstance.removeLayer(layer);
    }
  }
  function clearAvmLayers(){
    if(avmLayer){mapInstance.removeLayer(avmLayer);avmLayer=null;}
    if(avmBuffer){mapInstance.removeLayer(avmBuffer);avmBuffer=null;}
  }
  function clearAvmOutput(){
    ++avmGeneration;
    avmOutput.replaceChildren();clearAvmLayers();avmBtn.disabled=false;
  }
  function avmSetLocation(lat,lon,label=""){
    if(!Number.isFinite(lat)||!Number.isFinite(lon))return;
    avmLocation={lat,lon,label};clearAvmOutput();
    avmMessage.textContent='Lokalizacja wybrana: '+lat.toFixed(5)+', '+lon.toFixed(5)+'. Podaj powierzchnię i kliknij Oblicz.';
  }
  function cutoff24Months(){
    const now=new Date(), y=now.getFullYear(),m=now.getMonth(),d=now.getDate();
    const first=new Date(y,m-24,1);
    const lastDay=new Date(first.getFullYear(),first.getMonth()+1,0).getDate();
    const cutoff=new Date(first.getFullYear(),first.getMonth(),Math.min(d,lastDay));
    const formatDate=x=>`${x.getFullYear()}-${String(x.getMonth()+1).padStart(2,'0')}-${String(x.getDate()).padStart(2,'0')}`;
    return {start:formatDate(cutoff),end:formatDate(now)};
  }
  // Kompletnosc zapytania jest obowiazkowa. Nie liczymy wyceny z ucietej strony WFS.
  async function fetchCompleteAvmRadius(lat,lon,r){
    const filter=makeFilter(lat,lon,r), seen=new Set(), items=[];
    let complete=false;
    for(let offset=0;offset<MAX_RECORDS;offset+=PAGE_SIZE){
      const page=await fetchPage(filter,offset);
      for(const row of page){
        if(!seen.has(row.key)){seen.add(row.key);items.push(row);}
      }
      if(page.length<PAGE_SIZE){complete=true;break;}
    }
    if(!complete)throw Error(`WFS osiągnął limit ${MAX_RECORDS} rekordów dla promienia ${r} m. Nie można zagwarantować doboru najbliższych transakcji. Zmniejsz obszar lub zastosuj pobieranie dzielone / serwerowe.`);
    return items;
  }
  function avmLocationPoints(lat,lon){
    const xy=proj4('EPSG:4326','EPSG:2180',[lon,lat]);
    if(!xy.every(Number.isFinite))throw Error('Nie można ustalić współrzędnych EPSG:2180');
    return xy;
  }
  function avmSimilarity(distance,area,subjectArea){
    const locationScore=distance<=30?70:distance<=50?60:distance<=100?50:distance<=200?40:distance<=500?25:distance<=1000?10:0;
    const diff=Math.abs(area-subjectArea)/subjectArea;
    const areaScore=diff<=0.20+1e-10?30:diff<=0.30+1e-10?20:diff<=0.50+1e-10?10:0;
    return {locationScore,areaScore,weight:locationScore+areaScore};
  }
  function avmMedian(values){
    const v=values.filter(Number.isFinite).sort((a,b)=>a-b);
    if(!v.length)return null;
    const i=Math.floor(v.length/2);
    return v.length%2?v[i]:(v[i-1]+v[i])/2;
  }
  // Odrzucenie ewidentnych błędów (np. brak przecinka w cenie),
  // a nie automatyczna korekta danych źródłowych RCN.
  // Mediana i MAD w skali logarytmicznej chronią przed pojedynczymi
  // cenami 10x/100x większymi od typowych dla lokalnej próby.
  function avmFilterOutliers(rows){
    const positive=rows.filter(r=>Number.isFinite(r.unit)&&r.unit>0);
    const rejected=rows.filter(r=>!Number.isFinite(r.unit)||r.unit<=0).map(r=>({...r,qualityReason:'Nieprawidłowa cena jednostkowa'}));
    if(positive.length<AVM_MIN)return {accepted:positive,rejected,median:null,low:null,high:null};
    const logPrices=positive.map(r=>Math.log(r.unit));
    const center=avmMedian(logPrices);
    const mad=avmMedian(logPrices.map(v=>Math.abs(v-center)));
    const factor=Math.min(AVM_OUTLIER_MAX_RATIO,Math.max(AVM_OUTLIER_MAD_MIN_FACTOR,Math.exp(AVM_OUTLIER_MAD_Z*1.4826*mad)));
    const median=Math.exp(center);
    const low=Math.max(median*AVM_OUTLIER_MIN_RATIO,median/factor);
    const high=Math.min(median*AVM_OUTLIER_MAX_RATIO,median*factor);
    const accepted=[];
    positive.forEach(r=>{
      if(r.unit<low||r.unit>high)rejected.push({...r,qualityReason:'Cena za m² poza odpornym przedziałem lokalnym'});
      else accepted.push(r);
    });
    return {accepted,rejected,median,low,high};
  }
  function avmConfidence(rows){
    const n=rows.length;
    const similar90=rows.filter(r=>r.weight>=90).length;
    const similar70=rows.filter(r=>r.weight>=70).length;
    const sumW=rows.reduce((s,r)=>s+r.weight,0);
    const sumW2=rows.reduce((s,r)=>s+r.weight*r.weight,0);
    const neff=sumW2?(sumW*sumW/sumW2):0;
    const mean=rows.reduce((s,r)=>s+r.unit*r.weight,0)/sumW;
    const variance=rows.reduce((s,r)=>s+r.weight*(r.unit-mean)**2,0)/sumW;
    const cv=Math.sqrt(variance)/mean;
    const fallback=rows.filter(r=>r.priceBasis==='akt').length;
    // Jedynie robocze, jawne progi. Nie jest to statystyczny przedzial ufnosci.
    // Poziomy wiarygodnosci AVM: kryteria liczby podobnych transakcji,
    // efektywnej wielkosci proby i wspolczynnika zmiennosci cen (CV).
    // Warunki sa laczne; wysoka wiarygodnosc ma pierwszenstwo przed srednia.
    const level=(similar90>=3&&neff>=30&&cv<=0.20)?'Wysoka (robocza)':
      (similar70>=3&&neff>=15&&cv<=0.35)?'Średnia (robocza)':'Niska (robocza)';
    return {similar90,similar70,neff,cv,fallback,level};
  }
  function showAvmResult(rows,subjectArea,windowDates,searchRadius,incomplete,quality){
    const sum=rows.reduce((a,r)=>a+r.weight,0);
    if(!sum)throw Error('Wybrane transakcje mają zerowe podobieństwo.');
    const price=rows.reduce((a,r)=>a+r.unit*r.weight,0)/sum;
    const estimated=price*subjectArea;
    const conf=avmConfidence(rows);
    const maxDist=Math.max(...rows.map(r=>r.distance));
    avmOutput.replaceChildren();
    const title=elt('h4','','Wynik orientacyjny AVM');
    title.style.margin='12px 0 8px';
    avmOutput.append(title);
    for(const [label,value] of [
      ['Cena za 1 m²',fmt(Math.round(price))+' zł/m²'],
      ['Wartość całkowita',fmt(Math.round(estimated))+' zł'],
      ['Liczba porównań',String(rows.length)+' (minimum 30, maksimum 100)'],
      ['Odrzucone odstające ceny RCN',String(quality.rejected.length)],
      ['Transakcje z punktacją ≥ 90',String(conf.similar90)],
      ['Transakcje z punktacją ≥ 70',String(conf.similar70)],
      ['Wskaźnik wiarygodności',conf.level],
      ['Efektywna liczba transakcji',fmt(conf.neff,1)],
      ['Rozproszenie cen (ważony CV)',fmt(conf.cv*100,1)+'%'],
      ['Okres według daty dokumentu',windowDates.start+' – '+windowDates.end]
    ])addPair(avmOutput,label,value);
    avmOutput.append(elt('p','rcn-detail-note','Wagi: maks. 70 pkt odległość + 30 pkt powierzchnia. Data jest tylko filtrem 24 miesięcy. Ceny nie są aktualizowane do dnia wyceny.'));
    if(quality.median!==null){
      avmOutput.append(elt('p','rcn-detail-note',`Kontrola cen: mediana lokalnej próby ${fmt(Math.round(quality.median))} zł/m²; zaakceptowany zakres ${fmt(Math.round(quality.low))}–${fmt(Math.round(quality.high))} zł/m². Ceny spoza zakresu wykluczono przed naliczeniem wag.`));
    }
    if(quality.rejected.length){
      const rejectedDetails=elt('details');
      rejectedDetails.append(elt('summary','',`Odrzucone rekordy RCN (${quality.rejected.length}) — kontrola jakości`));
      const list=elt('div','rcn-detail-note');
      quality.rejected.slice(0,30).forEach(r=>{
        list.append(elt('div','',`${r.date||'Brak daty'} · ${Number.isFinite(r.unit)?fmt(Math.round(r.unit))+' zł/m²':'cena niepoprawna'} · ${r.qualityReason}`));
      });
      if(quality.rejected.length>30)list.append(elt('div','',`…oraz ${quality.rejected.length-30} kolejnych`));
      rejectedDetails.append(list);avmOutput.append(rejectedDetails);
    }

    if(conf.fallback)avmOutput.append(elt('p','rcn-detail-note','Uwaga: cena całego aktu może zawierać miejsca postojowe, komórki lub inne składniki, co zawyża cenę jednostkową lokalu.'));
    if(incomplete)avmOutput.append(elt('p','rcn-detail-note',`Użyto ${rows.length} transakcji; mniej niż docelowe 100. Wynik wymaga ostrożniejszej interpretacji.`));
    const details=elt('details','');
    details.append(elt('summary','','Transakcje przyjęte do oszacowania ('+rows.length+')'));
    const table=elt('table');
    table.style.cssText='width:100%;font-size:12px;border-collapse:collapse;table-layout:auto;';
    const thead=elt('thead'), tr=elt('tr');
    ['Lp.','Adres lokalu','Data transakcji','Pow. m²','Cena zł/m²','Pkt'].forEach(x=>{const cell=elt('th','',x);cell.style.textAlign='left';cell.style.padding='4px';tr.append(cell);});
    thead.append(tr);table.append(thead);
    const tbody=elt('tbody');
    const displayRows=[...rows].sort((a,b)=>b.weight-a.weight || b.date.localeCompare(a.date) || a.distance-b.distance || String(a.key).localeCompare(String(b.key)));
    displayRows.forEach((r,i)=>{
      const line=elt('tr');
      [i+1,findAddress(r.props?.LOK_ADRES,r),r.date?r.date.split('-').reverse().join('.'):'—',fmt(r.area,2),fmt(Math.round(r.unit))+(r.priceBasis==='akt'?'*':''),r.weight].forEach(x=>{
        const cell=elt('td','',x);cell.style.padding='5px 4px';cell.style.borderTop='1px solid #ddd';cell.style.overflowWrap='anywhere';line.append(cell);
      });tbody.append(line);
    });
    table.append(tbody);
    const tableWrap=elt('div','drk-avm-table-wrap');tableWrap.append(table);details.append(tableWrap);
    if(conf.fallback)details.append(elt('p','rcn-detail-note','* Cena jednostkowa obliczona z ceny całego aktu, nie z ceny samego lokalu.'));
    avmOutput.append(details);
    const [reportX,reportY]=avmLocationPoints(avmLocation.lat,avmLocation.lon);
    const reportData={subjectArea,windowDates:{...windowDates},searchRadius,incomplete,price,estimated,conf:{...conf},maxDist,
      center:{x:reportX,y:reportY},location:{...avmLocation},locationLabel:avmLocation.label||'',
      created:new Date().toLocaleDateString('pl-PL'),filename:'AVM_'+(avmLocation.label||`${avmLocation.lat.toFixed(5)}_${avmLocation.lon.toFixed(5)}`).replace(/[^\p{L}\p{N}._-]+/gu,'_').slice(0,100)+'_'+new Date().toLocaleDateString('sv-SE'),
      rows:displayRows.map(r=>({address:findAddress(r.props?.LOK_ADRES,r),date:r.date,area:r.area,unit:r.unit,weight:r.weight,distance:r.distance,priceBasis:r.priceBasis,x:r.point2180.x,y:r.point2180.y})),
      quality:{median:quality.median,low:quality.low,high:quality.high,rejected:quality.rejected.map(r=>({date:r.date,unit:r.unit,reason:r.qualityReason}))}};
    const pdfBtn=elt('button','secondary','Generuj raport PDF');pdfBtn.type='button';
    pdfBtn.style.cssText='display:block;width:100%;margin:14px 0 6px;padding:10px;font-weight:700;cursor:pointer;';
    const pdfStatus=elt('p','rcn-detail-note');pdfStatus.setAttribute('role','status');
    pdfBtn.addEventListener('click',()=>{try{if(!window.drkAvmPdf)throw Error('Nie załadowano avm_pdf.js');window.drkAvmPdf.open(reportData);pdfStatus.textContent='';}catch(e){pdfStatus.textContent='Nie można otworzyć raportu: '+e.message;}});
    avmOutput.append(pdfBtn,pdfStatus);
    clearAvmLayers();
    avmLayer=L.layerGroup();
    rows.forEach(r=>{
      const ll=proj4('EPSG:2180','EPSG:4326',[r.point2180.x,r.point2180.y]);
      if(!ll.every(Number.isFinite))return;
      const color=r.weight>=90?'#228b22':r.weight>=70?'#e6a51a':'#d95d39';
      const item=L.circleMarker([ll[1],ll[0]],{pane:avmPaneName,radius:5,color:'#fff',weight:1.2,fillColor:color,fillOpacity:0.9});
      const popup=elt('div');
      popup.append(elt('strong','',`Cena: ${fmt(Math.round(r.unit))} zł/m²`));
      popup.append(elt('div','',`Odległość: ${fmt(Math.round(r.distance))} m; powierzchnia: ${fmt(r.area,2)} m²`));
      popup.append(elt('div','',`Waga: ${r.weight}/100; data: ${r.date}; ${r.priceBasis==='akt'?'cena aktu*':'cena lokalu'}`));
      item.bindPopup(popup);item.addTo(avmLayer);
    });
    if(maxDist>0){avmBuffer=L.circle([avmLocation.lat,avmLocation.lon],{
      radius:maxDist,color:'#087e8b',weight:2,fillOpacity:0.06,interactive:false
    });}
    syncAvmLayers();
  }
  async function runAvm(){
    const subjectArea=numeric(avmArea.value);
    if(!avmLocation){avmMessage.textContent='Wybierz najpierw lokalizację na mapie lub wyszukaj adres.';return;}
    if(subjectArea===null){avmMessage.textContent='Podaj prawidłową powierzchnię lokalu.';return;}
    const mine=++avmGeneration;
    avmBtn.disabled=true;clearAvmLayers();avmOutput.replaceChildren();
    const {lat,lon}=avmLocation;
    try{
      const [cx,cy]=avmLocationPoints(lat,lon);
      const windowDates=cutoff24Months();
      let chosen=[],usedRadius=0,limitRadius=null,quality={rejected:[],median:null,low:null,high:null};
      for(const r of AVM_RADII){
        if(mine!==avmGeneration)return;
        usedRadius=r;
        avmMessage.textContent=`Pobieranie WFS: promień ${r} m…`;
        let rows;
        try {
          rows=await fetchCompleteAvmRadius(lat,lon,r);
        } catch(error) {
          // Nie wykorzystujemy uciętej próby WFS. W mniejszym, kompletnym
          // promieniu możemy jednak mieć już wystarczające >= 30 porównań.
          if(String(error.message).includes('osiągnął limit')) {
            limitRadius=r;
            if(chosen.length>=AVM_MIN) break;
            throw Error(`WFS przekroczył limit ${MAX_RECORDS} rekordów w promieniu ${r} m, a w mniejszym kompletnym obszarze jest tylko ${chosen.length} kwalifikujących się transakcji (minimum ${AVM_MIN}). Nie obliczono wyceny.`);
          }
          throw error;
        }
        if(mine!==avmGeneration)return;
        applyPackagePrices(rows);
        const eligible=rows.filter(row=>{
          if(getKind(row)!=='mieszkalna'||!row.point2180||row.unit===null)return false;
          if(!row.date||row.date<windowDates.start||row.date>windowDates.end)return false;
          row.distance=Math.hypot(row.point2180.x-cx,row.point2180.y-cy);
          return Number.isFinite(row.distance)&&row.distance<=r;
        });
        eligible.sort((a,b)=>a.distance-b.distance||String(a.key).localeCompare(String(b.key)));
        // Filtrujemy ceny PRZED wyborem 100 najbliższych, aby błędna
        // transakcja nie zajmowała miejsca poprawnej transakcji.
        quality=avmFilterOutliers(eligible);
        chosen=quality.accepted.slice(0,AVM_MAX);
        // Minimum 30 dotyczy rekordów PO kontroli jakości.
        // Jeżeli ich brakuje, próbujemy kolejnego kompletnego promienia.
        if(chosen.length>=AVM_MIN)break;
      }
      if(mine!==avmGeneration)return;
      if(chosen.length<AVM_MIN) throw Error(`Po kontroli odstających cen pozostało tylko ${chosen.length} transakcji w dostępnym obszarze (minimum ${AVM_MIN}). Nie obliczono wyceny.`);
      const scored=chosen.map(row=>({...row,...avmSimilarity(row.distance,row.area,subjectArea)})).filter(row=>row.weight>0);
      if(scored.length<AVM_MIN)throw Error(`Tylko ${scored.length} transakcji ma dodatnią wagę podobieństwa (minimum ${AVM_MIN}). Nie obliczono wartości.`);
      avmMessage.textContent=`Analiza zakończona: ${scored.length} transakcji; odrzucono ${quality.rejected.length} rekordów z podejrzaną ceną.`;
      showAvmResult(scored,subjectArea,windowDates,usedRadius,scored.length<AVM_MAX,quality);
    }catch(error){
      if(mine!==avmGeneration)return;
      avmMessage.textContent='Nie można obliczyć wyceny: '+error.message;
      console.error('DRK AVM:',error);
    }finally{
      if(mine===avmGeneration)avmBtn.disabled=false;
    }
  }
  function ensureRcnLocation(){
    if(!currentLocation)return;
    if(!lastLocation || lastLocation.lat!==currentLocation.lat || lastLocation.lon!==currentLocation.lon)
      search(currentLocation.lat,currentLocation.lon);
  }
  function setSubmode(mode){
    submode=mode;
    avmSection.hidden=mode!=='avm';rcnPanel.hidden=mode!=='rcn';
    for(const [button,active] of [[tabAvm,mode==='avm'],[tabRcn,mode==='rcn']]){
      button.classList.toggle('active',active);button.setAttribute('aria-pressed',String(active));
    }
    updateBuffer();syncAvmLayers();
    if(rcnActive())ensureRcnLocation();
  }
  function selectLocation(lat,lon,label=""){
    if(!Number.isFinite(lat)||!Number.isFinite(lon))return;
    currentLocation={lat,lon};
    avmSetLocation(lat,lon,label);
    if(rcnActive())search(lat,lon);
    else {reset();updateBuffer();}
  }
  avmBtn.addEventListener('click',runAvm);
  tabAvm.addEventListener('click',()=>setSubmode('avm'));
  tabRcn.addEventListener('click',()=>setSubmode('rcn'));
  setupFilters();
  clear.addEventListener('click',reset);
  document.getElementById('resetBtn')?.addEventListener('click',()=>{
    currentLocation=null;avmLocation=null;clearAvmOutput();
    avmMessage.textContent='Nie wybrano lokalizacji.';reset();
  });
  document.addEventListener('drk:location-selected',e=>selectLocation(Number(e.detail?.lat),Number(e.detail?.lon??e.detail?.lng)));
  mapInstance.on('click',e=>{if(mainActive())selectLocation(e.latlng.lat,e.latlng.lng);});
  setSubmode('avm');
})();
