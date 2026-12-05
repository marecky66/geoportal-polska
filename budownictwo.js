'use strict';
/* Geoportal DRK — Budownictwo v18
   WMS: kompozycja BDOT10k GUGiK. WFS: INSPIRE Buildings, bu-core2d:Building.
   Nie zakładamy, że INSPIRE udostępnia pełną krajową klasyfikację BDOT10k.
*/
(() => {
  const m = typeof map !== 'undefined' ? map : null;
  const $ = id => document.getElementById(id);
  if (!m || typeof L === 'undefined' || typeof turf === 'undefined' || !$('moduleBud')) {
    console.error('DRK Budownictwo: brak mapy Leaflet, Turf lub elementów HTML');return;
  }
  const WFS='https://mapy.geoportal.gov.pl/wss/service/wfsBU/guest';
  const WMS='https://mapy.geoportal.gov.pl/wss/service/pub/guest/kompozycja_BDOT10k_WMS/MapServer/WMSServer';
  const MAX_RADIUS=1000, PAGE_SIZE=500, MAX_FEATURES=20000;
  const categories=[
    ['individualResidence','Jednorodzinne'],
    ['twoDwellings','Dwulokalowe / dwurodzinne'],
    ['moreThanTwoDwelling','Wielorodzinne'],
    ['collectiveResidence','Mieszkalne zbiorowe'],
    ['residential','Mieszkalne — inne'],
    ['office','Biurowe'],
    ['trade','Handlowe'],
    ['commerceAndServices','Handlowe i usługowe'],
    ['industrial','Przemysłowe'],
    ['agriculture','Rolnicze'],
    ['transport','Transportu i łączności'],
    ['publicServices','Usług publicznych'],
    ['residenceForCommunities','Zamieszkania zbiorowego'],
    ['ancillary','Pomocnicze'],
    ['other','Inna funkcja INSPIRE'],
    ['unknown','Brak informacji o funkcji']
  ];
  const labels=Object.fromEntries(categories);
  const selected=new Set(categories.map(x=>x[0]));
  let center=null,all=[],loaded=false,loading=false, incomplete=false,controller=null,seq=0;
  let rad=Number($('budRadius').value), factor=Number($('budFactor').value);
  const fmt=(n,d=0)=>Number(n).toLocaleString('pl-PL',{maximumFractionDigits:d,minimumFractionDigits:d});
  const status=(msg,level='unknown')=>{$('budStatus').textContent=msg;$('budStatus').dataset.level=level;};
  const active=()=> $('tabBud').getAttribute('aria-selected')==='true';
  const types=$('budTypes');
  const typeCheckboxes=new Map();
  categories.forEach(([key,name])=>{
    const lab=document.createElement('label');lab.className='bud-type';
    const cb=document.createElement('input');cb.type='checkbox';cb.checked=true;cb.value=key;
    const txt=document.createElement('span');txt.textContent=name;
    const ct=document.createElement('small');ct.dataset.categoryCount=key;ct.textContent='—';
    lab.append(cb,txt,ct);types.append(lab);typeCheckboxes.set(key,cb);
    cb.addEventListener('change',()=>{if(cb.checked)selected.add(key);else selected.delete(key);$('budAll').textContent=selected.size===categories.length?'Odznacz wszystkie':'Zaznacz wszystkie';render();});
  });
  $('budAll').addEventListener('click',()=>{
    const chooseAll=selected.size!==categories.length;
    selected.clear();typeCheckboxes.forEach((cb,key)=>{cb.checked=chooseAll;if(chooseAll)selected.add(key);});render();
    $('budAll').textContent=chooseAll?'Odznacz wszystkie':'Zaznacz wszystkie';
  });
  $('budRadius').addEventListener('input',e=>{rad=Number(e.target.value);$('budRadiusValue').textContent=rad+' m';render();});
  $('budFactor').addEventListener('input',e=>{factor=Number(e.target.value);$('budFactorValue').textContent=fmt(factor,2);render();});
  // Map panes: WFS obrysy nad podkładem, bez zasłaniania popupów i innych modułów.
  const pane='drkBuildingsPane';
  if(!m.getPane(pane)){m.createPane(pane);m.getPane(pane).style.zIndex='435';}
  const palette=['#26834a','#55a868','#1464a0','#7952a0','#70a9d8','#a05a20','#d97706','#c59b20','#a33c36','#74842c','#546e7a','#b04c89','#7868b0','#8c7764','#64748b','#909090'];
  const colors=Object.fromEntries(categories.map(([key],i)=>[key,palette[i]]));
  typeCheckboxes.forEach((cb,key)=>{const swatch=document.createElement('span');swatch.className='bud-swatch';swatch.style.backgroundColor=colors[key];swatch.setAttribute('aria-hidden','true');cb.after(swatch);});
  $('budAll').textContent='Odznacz wszystkie';
  const featureLayer=L.geoJSON(null,{pane,style:f=>({color:colors[getType(f)],weight:1.4,fillColor:colors[getType(f)],fillOpacity:0.28})});
  const bufferLayer=L.circle([52.2297,21.0122],{radius:rad,color:'#167b93',weight:2,fillColor:'#249bb1',fillOpacity:0.08,interactive:false,pane});
  const showLayers=()=>{
    const visible=active()&&center;
    const showBuildings=visible&&$('budBuildingsToggle').checked;
    const showBuffer=visible&&$('budBufferToggle').checked;
    if(showBuildings&&!m.hasLayer(featureLayer))featureLayer.addTo(m);
    if(!showBuildings&&m.hasLayer(featureLayer))m.removeLayer(featureLayer);
    if(showBuffer&&!m.hasLayer(bufferLayer))bufferLayer.addTo(m);
    if(!showBuffer&&m.hasLayer(bufferLayer))m.removeLayer(bufferLayer);
  };
  $('budBuildingsToggle').addEventListener('change',showLayers);
  $('budBufferToggle').addEventListener('change',showLayers);
  // Klasyfikacja INSPIRE — nigdy nie dopowiadamy funkcji z liczby kondygnacji.
  function getType(feature){
    const v=feature?.properties?.currentUse;
    const item=v?.CurrentUse?.currentUse?.['@href'] || v?.currentUse?.['@href'] || v?.['@href'];
    if(!item)return 'unknown';
    const code=String(item).split('/').pop();
    return labels[code]?code:'other';
  }
  const getFloors=f=>{const n=Number(f.properties?.numberOfFloorsAboveGround);return Number.isInteger(n)&&n>=1&&n<=250?n:null;};
  function uniqueId(f){return f?.properties?.inspireId?.localId || f?.id || JSON.stringify(f?.geometry?.coordinates?.[0]?.[0]);}
  function makeCircle(){if(!center || rad<=0)return null;return turf.circle([center.lng,center.lat],rad,{steps:64,units:'meters'});}
  function clippedArea(f,circle){
    try {
      if(!circle)return 0;
      if(!turf.booleanIntersects(f,circle))return 0;
      const clipped=turf.intersect(f,circle);
      return clipped ? turf.area(clipped) : 0;
    } catch(e) {console.warn('DRK bud: błąd geometrii',e);return null;}
  }
  function render(){
    bufferLayer.setLatLng(center||[52.2297,21.0122]);bufferLayer.setRadius(rad);
    showLayers();featureLayer.clearLayers();
    const counts=new Map(categories.map(x=>[x[0],{count:0,foot:0,floors:0,missing:0}]));
    const circle=makeCircle();let count=0,foot=0,floor=0,unknownFloors=0,geometryErrors=0;
    for(const f of all){
      const typ=getType(f), cl=counts.get(typ), area=rad===0?0:clippedArea(f,circle);
      if(area===null){geometryErrors++;continue;}
      if(rad===0){ // Jeden punkt: uwzględnij budynek, w którym punkt leży; jego powierzchnia w buforze = 0.
        try{if(!turf.booleanPointInPolygon(turf.point([center.lng,center.lat]),f))continue;}catch(e){continue;}
      } else if(area<=0)continue;
      cl.count++;cl.foot+=area;
      const floors=getFloors(f);
      if(floors!==null)cl.floors+=area*floors*factor;else cl.missing++;
      if(!selected.has(typ))continue;
      count++;foot+=area;
      if(floors!==null)floor+=area*floors*factor;else unknownFloors++;
      const popup=document.createElement('div');
      popup.textContent=`${labels[typ]} · ${floors===null?'brak liczby kondygnacji':floors+' kond.'} · ${fmt(area)} m² w buforze`;
      featureLayer.options.onEachFeature=(_feature,layer)=>layer.bindPopup(popup);
      featureLayer.addData(f);
    }
    $('budCount').textContent=loaded?fmt(count):'—';
    $('budFootprint').textContent=loaded?fmt(foot)+' m²':'—';
    $('budFloorArea').textContent=loaded?fmt(floor)+' m²':'—';
    // Kategoria pokazuje liczbę niezależnie od zaznaczenia, filtr stosujemy do sum.
    const out=$('budResults');out.replaceChildren();
    categories.forEach(([code,name])=>{
      const item=counts.get(code);const tag=types.querySelector(`[data-category-count="${code}"]`);
      if(tag)tag.textContent=loaded?fmt(item.count):'—';
      if(!loaded||!item.count)return;
      const row=document.createElement('div');row.className='bud-row';
      const title=document.createElement('div');title.textContent=name;
      if(item.missing){const note=document.createElement('small');note.textContent=`Bez kondygnacji: ${item.missing}`;title.append(note);}
      const a=document.createElement('strong');a.textContent=fmt(item.count);
      const b=document.createElement('strong');b.textContent=fmt(item.floors)+' m²';
      row.append(title,a,b);out.append(row);
    });
    if(!loaded)out.textContent='Brak przeprowadzonej analizy.';
    if(loaded && !out.children.length)out.textContent='W tym promieniu nie znaleziono budynków.';
    // Gdy liczba kondygnacji niekompletna, powierzchnia jest sumą wyłącznie rekordów kompletnych.
    if(loaded){
      let msg=`${fmt(count)} budynków wybranych typów; zasięg ${rad} m.`;
      if(unknownFloors)msg+=` ${unknownFloors} bez liczby kondygnacji — nie uwzględniono ich w szacowanej powierzchni.`;
      if(geometryErrors)msg+=` Błędy geometrii: ${geometryErrors}.`;
      if(incomplete)msg='NIEPEŁNE DANE WFS — '+msg+' Wynik może być zaniżony.';
      status(msg,incomplete?'bad':'ok');
    }
  }
  function bbox4258(p){
    const bounds=L.latLng(p).toBounds(2*(MAX_RADIUS+50));
    // WFS EPSG:4258 w formacie BBOX w kolejności szerokość,długość.
    return [bounds.getSouth(),bounds.getWest(),bounds.getNorth(),bounds.getEast(),'urn:ogc:def:crs:EPSG::4258'].join(',');
  }
  async function fetchAll(p,mine){
    const bbox=bbox4258(p), seen=new Set(),rows=[];
    for(let start=0;start<MAX_FEATURES;start+=PAGE_SIZE){
      if(mine!==seq)throw Error('Anulowano');
      const q=new URLSearchParams({SERVICE:'WFS',VERSION:'2.0.0',REQUEST:'GetFeature',TYPENAMES:'bu-core2d:Building',
        BBOX:bbox,OUTPUTFORMAT:'application/json',COUNT:String(PAGE_SIZE),STARTINDEX:String(start)});
      const response=await fetch(WFS+'?'+q,{signal:controller.signal,mode:'cors'});
      if(!response.ok)throw Error('WFS HTTP '+response.status);
      const body=await response.json();
      if(!Array.isArray(body.features))throw Error('WFS nie zwrócił GeoJSON FeatureCollection');
      const before=seen.size;
      for(const f of body.features){
        if(!f.geometry||!['Polygon','MultiPolygon'].includes(f.geometry.type))continue;
        const id=uniqueId(f);if(seen.has(id))continue;seen.add(id);rows.push(f);
      }
      if(mine!==seq)throw Error('Anulowano');
      status(`WFS: pobrano ${fmt(rows.length)} budynków…`);
      if(body.features.length && seen.size===before){console.warn('WFS: stronicowanie zwróciło powtarzającą się stronę');return {rows,incomplete:true};}
      if(body.features.length<PAGE_SIZE)return {rows,incomplete:false};
      if(start+PAGE_SIZE>=MAX_FEATURES)return {rows,incomplete:true};
    }
    return {rows,incomplete:true};
  }
  async function analyze(lat,lng){
    if(!Number.isFinite(lat)||!Number.isFinite(lng))return;
    const mine=++seq;if(controller)controller.abort();controller=new AbortController();
    center=L.latLng(lat,lng);all=[];loaded=false;incomplete=false;loading=true;
    try {render();} catch(error){loading=false;status('Błąd przygotowania mapy: '+error.message,'bad');console.error('DRK mapa:',error);return;}
    status('Pobieranie budynków GUGiK WFS INSPIRE w zasięgu 1 km…');
    let result;
    try { result=await fetchAll(center,mine); }
    catch(error){
      if(mine!==seq)return;loading=false;loaded=false;all=[];
      status('Błąd pobierania lub odczytu WFS: '+error.message+'. Sprawdź kartę Network i konsolę przeglądarki.','bad');
      console.error('DRK Budownictwo WFS:',error);return;
    }
    if(mine!==seq)return;
    all=result.rows;incomplete=result.incomplete;loaded=true;loading=false;
    try {render();} catch(error){status('Pobrano '+fmt(all.length)+' budynków, ale wystąpił błąd analizy lub wizualizacji: '+error.message,'bad');console.error('DRK analiza:',error);}
  }
  function clear(){++seq;controller?.abort();all=[];center=null;loaded=false;incomplete=false;loading=false;featureLayer.clearLayers();render();status('Wyszukaj adres lub działkę albo kliknij mapę w module Budownictwo.');}
  $('budClear').addEventListener('click',clear);
  $('resetBtn')?.addEventListener('click',clear);
  document.addEventListener('drk:location-selected',e=>{const lat=Number(e.detail?.lat??NaN),lng=Number(e.detail?.lon??e.detail?.lng??NaN);if(Number.isFinite(lat)&&Number.isFinite(lng))analyze(lat,lng);});
  m.on('click',e=>{if(active())analyze(e.latlng.lat,e.latlng.lng);});
  // Moduł istniejącej aplikacji ma cztery zakładki — obsługujemy piątą bez zmiany moduly.js.
  const others=['Admin','Esg','Dem','Rcn'];
  $('tabBud').addEventListener('click',()=>{
    others.forEach(k=>{const t=$('tab'+k),section=$('module'+k);t?.classList.remove('active');t?.setAttribute('aria-selected','false');if(section)section.hidden=true;});
    $('tabBud').classList.add('active');$('tabBud').setAttribute('aria-selected','true');$('moduleBud').hidden=false;
    ['rightLayersAdmin','rightLayersEsg','rightLayersRcn'].forEach(id=>{if($(id))$(id).hidden=true;});
    $('rightLayersBud').hidden=false;showLayers();
    if(center&&!loaded&&!loading)analyze(center.lat,center.lng);
  });
  others.forEach(k=>$('tab'+k)?.addEventListener('click',()=>{
    $('tabBud').classList.remove('active');$('tabBud').setAttribute('aria-selected','false');$('moduleBud').hidden=true;
    $('rightLayersBud').hidden=true;showLayers();
  }));
  // Alternatywny podkład WMS. Warstwę inicjalizujemy po stwierdzeniu nazwy w GetCapabilities.
  // Gdy przeglądarka zablokuje GetCapabilities przez CORS, korzystamy z nazwy 0 jako awaryjnej,
  // a w konsoli jasno raportujemy brak weryfikacji. Nie dotyka to pozostałych podkładów.
  const select=$('basemapSelect');let baseWms=null;
  const wmsConfig={layers:'0',format:'image/png',transparent:false,version:'1.3.0',attribution:'GUGiK – BDOT10k',maxZoom:19};
  async function getWmsLayer(){
    try{
      const resp=await fetch(WMS+'?SERVICE=WMS&VERSION=1.3.0&REQUEST=GetCapabilities',{mode:'cors'});
      if(!resp.ok)throw Error('HTTP '+resp.status);
      const xml=new DOMParser().parseFromString(await resp.text(),'application/xml');
      if(xml.getElementsByTagName('parsererror').length)throw Error('Niepoprawny XML');
      const allLayers=[...xml.getElementsByTagName('Layer')];
      const candidates=allLayers.map(layer=>{
        const name=[...layer.children].find(x=>x.localName==='Name')?.textContent?.trim();
        const title=[...layer.children].find(x=>x.localName==='Title')?.textContent?.trim()||'';
        return {name,title};
      }).filter(x=>x.name);
      // Nazwa nadrzędnej warstwy złożonej jest lepsza niż pojedynczy symbol budynku/drogi.
      const match=candidates.find(x=>/^(BDOT10k|Kompozycja_BDOT10k|kompozycja_BDOT10k)$/i.test(x.name))
        ||candidates.find(x=>/kompozycja.*bdot10k|bdot10k.*kompozycja/i.test(x.title));
      if(match)return match.name;
      if(candidates.length===1)return candidates[0].name;
      console.warn('DRK WMS BDOT10k: nie rozpoznano warstwy całej kompozycji:',candidates.slice(0,20));
      return '0';
    }catch(e){console.warn('DRK WMS BDOT10k: brak możliwości odczytu GetCapabilities. Próba warstwy 0.',e);return '0';}
  }
  if(select){
    select.addEventListener('change',ev=>{
      if(select.value!=='bdot10k'){
        if(baseWms&&m.hasLayer(baseWms))m.removeLayer(baseWms);
        return;
      }
      // Powstrzymaj starszy kod panel-map.js, który nie zna wartości 'bdot10k'.
      ev.stopImmediatePropagation();
      select.value='osm';select.dispatchEvent(new Event('change',{bubbles:true}));select.value='bdot10k';
      (async()=>{
        if(!baseWms){
          const layerName=await getWmsLayer();
          baseWms=L.tileLayer.wms(WMS,{...wmsConfig,layers:layerName});
          baseWms.on('tileerror',()=>console.warn('WMS BDOT10k: serwer zwrócił błąd kafla. Sprawdź LAYERS w GetCapabilities.'));
        }
        if(select.value!=='bdot10k')return;
        baseWms.addTo(m);baseWms.bringToFront();
      })().catch(e=>console.error('DRK WMS BDOT10k:',e));
    },true);
  }
  render();
  window.drkBudownictwo={analyze,clear,get state(){return {center,loaded,incomplete,features:all.length};}};
})();
