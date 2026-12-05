'use strict';
console.info('Geoportal DRK Otoczenie v28');
(() => {
  const m=typeof map!=='undefined'?map:null, $=id=>document.getElementById(id);
  if(!m||typeof L==='undefined'||!$('tabOto'))return;
  const endpoints=['https://overpass.private.coffee/api/interpreter'];
  const cats=[
    ['school','Szkoła','Edukacja','#315fa0','S',['[amenity=school]']],
    ['kindergarten','Przedszkole','Edukacja','#315fa0','P',['[amenity=kindergarten]']],
    ['childcare','Żłobek / opieka nad dziećmi','Edukacja','#315fa0','Ż',['[amenity=childcare]']],
    ['bus','Przystanek autobusowy','Komunikacja','#976222','A',['[highway=bus_stop]','[public_transport=platform][bus=yes]']],
    ['tram','Przystanek tramwajowy','Komunikacja','#976222','T',['[railway=tram_stop]','[public_transport=platform][tram=yes]']],
    ['metro','Stacja metra','Komunikacja','#976222','M',['[railway=station][station=subway]']],
    ['train','Stacja / przystanek kolejowy','Komunikacja','#976222','K',['[railway~"^(station|halt)$"][station!=subway][subway!=yes][tram!=yes]']],
    ['grocery','Sklep spożywczy','Handel i usługi','#8655a2','H',['[shop~"^(supermarket|convenience|grocery)$"]']],
    ['mall','Centrum handlowe','Handel i usługi','#8655a2','C',['[shop=mall]']],
    ['restaurant','Restauracja','Handel i usługi','#8655a2','R',['[amenity=restaurant]']],
    ['locker','Automat paczkowy','Handel i usługi','#8655a2','L',['[amenity=parcel_locker]']],
    ['atm','Bankomat','Handel i usługi','#8655a2','B',['[amenity=atm]']],
    ['fuel','Stacja paliw','Handel i usługi','#8655a2','F',['[amenity=fuel]']],
    ['church','Kościół / chrześcijańskie miejsce kultu','Obiekty sakralne','#657381','K',['[amenity=place_of_worship][religion=christian]','[building=church][religion=christian]']],
    ['pharmacy','Apteka','Zdrowie','#b34b58','A',['[amenity=pharmacy]']],
    ['clinic','Przychodnia','Zdrowie','#b34b58','P',['[amenity=clinic]','[healthcare=clinic]','[amenity=doctors]']],
    ['hospital','Szpital','Zdrowie','#b34b58','S',['[amenity=hospital]','[healthcare=hospital]']],
    ['park','Park','Zieleń i rekreacja','#36864b','P',['[leisure=park]']],
    ['play','Plac zabaw','Zieleń i rekreacja','#36864b','Z',['[leisure=playground]']],
    ['sport','Obiekt sportowy','Zieleń i rekreacja','#36864b','S',['[leisure~"^(sports_centre|stadium|fitness_centre|pitch)$"]']]
  ].map(([id,label,group,color,symbol,filters])=>({id,label,group,color,symbol,filters}));
  // The same selectors are used for querying and local classification.
  function matches(tags,filter){return [...filter.matchAll(/\[([^!=~\]]+)(!=|=|~)([^\]]+)\]/g)].every(([,key,op,value])=>{const v=tags[key];value=value.replace(/^"|"$/g,'');return op==='='?v===value:op==='!='?v!==value:typeof v==='string'&&new RegExp(value).test(v);});}
  function query(lat,lon,r){
    const dy=r/110500, dx=r/(110500*Math.max(0.01,Math.cos(lat*Math.PI/180)));
    const bbox=[lat-dy,lon-dx,lat+dy,lon+dx].map(x=>x.toFixed(7)).join(',');
    const selectors=[
      'nwr["amenity"~"^(school|kindergarten|childcare|pharmacy|clinic|hospital|restaurant|atm|fuel|parcel_locker|doctors)$"]',
      'nwr["highway"="bus_stop"]',
      'nwr["railway"~"^(tram_stop|station|halt)$"]',
      'nwr["shop"~"^(supermarket|convenience|grocery|mall)$"]',
      'nwr["amenity"="place_of_worship"]["religion"="christian"]',
      'nwr["leisure"~"^(park|playground|sports_centre|stadium|fitness_centre|pitch)$"]',
      'nwr["public_transport"="platform"]["bus"="yes"]',
      'nwr["public_transport"="platform"]["tram"="yes"]',
      'nwr["building"="church"]["religion"="christian"]',
      'nwr["healthcare"~"^(clinic|hospital)$"]'
    ];
    return '[out:json][timeout:25][bbox:'+bbox+'];(\n'+selectors.map(f=>f+';').join('\n')+'\n);out center;';
  }
  function decodeResponse(raw){
    raw=raw.trim().replace(/^\uFEFF/,'');
    if(raw.startsWith('{'))return JSON.parse(raw);
    if(!raw.startsWith('<'))throw Error('Nieznany format odpowiedzi');
    const xml=new DOMParser().parseFromString(raw,'application/xml');
    const remark=xml.querySelector('remark, error, parsererror');
    if(remark)throw Error(remark.textContent.trim().slice(0,250));
    if(xml.documentElement.localName!=='osm')throw Error('Odpowiedź XML/HTML nie jest zbiorem OSM: '+xml.documentElement.textContent.trim().slice(0,180));
    const coord=(el,key)=>el?.hasAttribute(key)?Number(el.getAttribute(key)):undefined;
    return {elements:[...xml.documentElement.children].filter(n=>['node','way','relation'].includes(n.localName)).map(n=>{
      const center=n.querySelector('center');
      return {type:n.localName,id:Number(n.getAttribute('id')),lat:coord(n,'lat'),lon:coord(n,'lon'),center:center?{lat:coord(center,'lat'),lon:coord(center,'lon')}:undefined,tags:Object.fromEntries([...n.querySelectorAll('tag')].map(t=>[t.getAttribute('k'),t.getAttribute('v')]))};
    })};
  }
  const e=(tag,cls,text)=>{const a=document.createElement(tag);if(cls)a.className=cls;if(text!==undefined)a.textContent=text;return a;};
  const active=()=>$('tabOto').getAttribute('aria-selected')==='true';
  const status=(text,level='unknown')=>{$('otoStatus').textContent=text;$('otoStatus').dataset.level=level;};
  const groups=[...new Set(cats.map(c=>c.group))], enabled=new Set(groups), toggles=new Map();
  const layers=L.layerGroup();let radius=500,location=null,rows=[],resultKey='',timer=null,controller=null,serial=0,focused=null,lastRequest=0;
  const cache=new Map();
  const key=()=>location?`${location.lat.toFixed(7)},${location.lon.toFixed(7)},${radius}`:'';
  const distance=(a,b)=>m.distance([a.lat,a.lon],[b.lat,b.lon]);
  const fmt=d=>d<1000?`${Math.round(d)} m`:`${(d/1000).toLocaleString('pl-PL',{maximumFractionDigits:2})} km`;
  const other=['Admin','Esg','Dem','Rcn','Bud'];
  function showTab(){other.forEach(k=>{ $('tab'+k)?.classList.remove('active');$('tab'+k)?.setAttribute('aria-selected','false');if($('module'+k))$('module'+k).hidden=true;if($('rightLayers'+k))$('rightLayers'+k).hidden=true;});$('tabOto').classList.add('active');$('tabOto').setAttribute('aria-selected','true');$('moduleOto').hidden=false;$('rightLayersOto').hidden=false;draw();if(location&&resultKey!==key())schedule();}
  $('tabOto').addEventListener('click',showTab);
  other.forEach(k=>$('tab'+k)?.addEventListener('click',()=>{$('tabOto').classList.remove('active');$('tabOto').setAttribute('aria-selected','false');$('moduleOto').hidden=true;$('rightLayersOto').hidden=true;cancel();if(m.hasLayer(layers))m.removeLayer(layers);}));
  for(const g of groups){const label=e('label','map-tools-check'),check=e('input');check.type='checkbox';check.checked=true;check.addEventListener('change',()=>{if(check.checked)enabled.add(g);else enabled.delete(g);draw();});label.append(check,document.createTextNode(' '+g));$('otoGroups').append(label);toggles.set(g,check);}
  $('otoBuffer').addEventListener('change',draw);$('otoLines').addEventListener('change',draw);
  function cancel(){clearTimeout(timer);timer=null;++serial;if(controller){controller.abort();controller=null;}}
  function invalidate(){cancel();rows=[];resultKey='';focused=null;$('otoResults').replaceChildren();$('otoCsv').disabled=true;draw();}
  function setLocation(lat,lon){if(!Number.isFinite(lat)||!Number.isFinite(lon)||Math.abs(lat)>90||Math.abs(lon)>180)return;if(location&&Math.abs(location.lat-lat)<1e-8&&Math.abs(location.lon-lon)<1e-8)return;location={lat,lon};invalidate();status('Lokalizacja wybrana.');if(active())schedule();}
  document.addEventListener('drk:location-selected',ev=>{const d=ev.detail||{};if(d.lat!=null&&(d.lon??d.lng)!=null)setLocation(Number(d.lat),Number(d.lon??d.lng));});
  m.on('click',ev=>{if(active())setLocation(ev.latlng.lat,ev.latlng.lng);});
  $('resetBtn')?.addEventListener('click',()=>{location=null;invalidate();status('Wyszukaj adres, działkę lub kliknij mapę.');});
  $('otoRadius').addEventListener('click',ev=>{const b=ev.target.closest('button[data-radius]');if(!b)return;const r=Number(b.dataset.radius);if(![500,1000,2000,5000].includes(r)||r===radius)return;radius=r;$('otoRadius').querySelectorAll('button').forEach(x=>{x.classList.toggle('active',x===b);x.setAttribute('aria-pressed',String(x===b));});invalidate();if(location&&active())schedule();});
  $('otoRun').addEventListener('click',()=>{if(!location){status('Najpierw wybierz lokalizację.');return;}invalidate();schedule(true);});
  function schedule(force=false){cancel();if(!location||!active())return;status('Oczekiwanie na zapytanie OSM…');timer=setTimeout(()=>run(force),Math.max(500,2000-(Date.now()-lastRequest)));}
  function classify(data,origin,r){const nearest=new Map();for(const obj of data.elements){const t=obj.tags||{};if(t.disused==='yes'||t.abandoned==='yes'||t.access==='no'||t.access==='private')continue;const lat=obj.lat??obj.center?.lat,lon=obj.lon??obj.center?.lon;if(!Number.isFinite(lat)||!Number.isFinite(lon))continue;const d=distance(origin,{lat,lon});if(d>r+0.01)continue;for(const c of cats){if(!c.filters.some(f=>matches(t,f)))continue;const old=nearest.get(c.id);if(!old||d<old.distance)nearest.set(c.id,{cat:c,lat,lon,distance:d,name:t['name:pl']||t.name||t.brand||t.operator||'Nazwa niedostępna',type:obj.type,id:obj.id,center:obj.type!=='node'});}}return cats.map(cat=>nearest.get(cat.id)||{cat});}
  async function run(force){
    if(!location||!active())return;
    const origin={...location},r=radius,k=key(),mine=++serial;
    const cached=cache.get(k);
    const prefix=k.slice(0,k.lastIndexOf(',')+1);
    const candidates=[...cache.entries()].filter(([id,v])=>id.startsWith(prefix)&&Date.now()-v.time<300000).map(([id,v])=>({...v,r:Number(id.slice(prefix.length))}));
    const larger=candidates.filter(v=>v.r>=r).sort((a,b)=>a.r-b.r)[0];
    const smaller=candidates.filter(v=>v.r<r).sort((a,b)=>b.r-a.r)[0];
    if(!force&&larger){rows=larger.rows.map(x=>Number.isFinite(x.distance)&&x.distance<=r?x:{cat:x.cat});resultKey=k;render();return;}
    if(!force&&cached&&Date.now()-cached.time<300000){rows=cached.rows;resultKey=k;render();return;}
    const errors=[];
    for(const endpoint of endpoints){
      if(mine!==serial||!active()||key()!==k)return;
      const local=new AbortController();controller=local;
      const timeout=setTimeout(()=>local.abort(),55000);
      lastRequest=Date.now();
      const host=new URL(endpoint).hostname;
      status('Pobieranie OSM: '+host+'…');
      try{
        const res=await fetch(endpoint,{method:'POST',body:new URLSearchParams({data:query(origin.lat,origin.lon,r)}),signal:local.signal});
        if(!res.ok){const body=await res.text();console.warn('Overpass HTTP',res.status,body.slice(0,1500));const err=Error('HTTP '+res.status);err.http=res.status;throw err;}
        const raw=await res.text();
        const data=decodeResponse(raw);
        if(!Array.isArray(data.elements)||data.remark)throw Error('Niepełna odpowiedź Overpass API');
        if(mine!==serial||!active()||key()!==k)return;
        rows=classify(data,origin,r);resultKey=k;
        cache.set(k,{rows,time:Date.now()});if(cache.size>15)cache.delete(cache.keys().next().value);
        render();return;
      }catch(err){
        if(mine!==serial)return;
        errors.push(host+': '+(err.name==='AbortError'?'limit czasu':err.message));
        console.warn('Otoczenie Overpass',host,err);
        if(err.http===429||err.http===400||err.http===403||err.http===406)break;
      }finally{clearTimeout(timeout);if(controller===local)controller=null;}
    }
    if(mine===serial){
      if(smaller){radius=smaller.r; $('otoRadius').querySelectorAll('button').forEach(b=>{const on=Number(b.dataset.radius)===radius;b.classList.toggle('active',on);b.setAttribute('aria-pressed',String(on));});rows=smaller.rows;resultKey=key();render();status(`Nie udało się rozszerzyć analizy do ${fmt(r)}. Przywrócono ostatni poprawny wynik dla ${fmt(radius)}. CSV dotyczy ${fmt(radius)}. (v28)`,'unknown');}
      else {status('Nie udało się pobrać danych OSM (v28). '+errors.join('; ')+'. Spróbuj mniejszego promienia lub ponów później.','bad');$('otoCsv').disabled=true;}
    }
  }
  function render(){const root=$('otoResults');root.replaceChildren();let group='';for(const row of rows){const c=row.cat;if(group!==c.group){group=c.group;root.append(e('h4','oto-group',group));}const found=Number.isFinite(row.distance),card=e(found?'button':'div','oto-card');if(found)card.type='button';const dot=e('span','oto-symbol',c.symbol);dot.style.backgroundColor=c.color;const text=e('span','oto-info');text.append(e('strong','',c.label),e('small','',found?row.name:'Nie znaleziono w promieniu '+fmt(radius)));card.append(dot,text,e('strong','oto-distance',found?fmt(row.distance):'—'));if(found)card.addEventListener('click',()=>{focused=c.id;enabled.add(c.group);toggles.get(c.group).checked=true;draw();const bounds=L.latLngBounds([[location.lat,location.lon],[row.lat,row.lon]]);m.fitBounds(bounds,{padding:[40,40],maxZoom:17});});root.append(card);}status(`Znaleziono ${rows.filter(x=>Number.isFinite(x.distance)).length} z ${cats.length} kategorii. Promień: ${fmt(radius)}. (v28)`,'ok');$('otoCsv').disabled=false;draw();}
  function draw(){layers.clearLayers();if(!active()||!location){if(m.hasLayer(layers))m.removeLayer(layers);return;}if(!m.hasLayer(layers))layers.addTo(m);const origin=[location.lat,location.lon];if($('otoBuffer').checked)L.circle(origin,{radius,color:'#26738c',weight:1.5,dashArray:'6 5',fillOpacity:.04,interactive:false}).addTo(layers);L.circleMarker(origin,{radius:8,color:'white',weight:2,fillColor:'#b42525',fillOpacity:1,bubblingMouseEvents:false}).bindTooltip('Analizowana lokalizacja').addTo(layers);for(const row of rows){if(!Number.isFinite(row.distance)||!enabled.has(row.cat.group))continue;const c=row.cat,pt=[row.lat,row.lon],is=focused===c.id;if($('otoLines').checked)L.polyline([origin,pt],{color:c.color,weight:is?4:1.5,dashArray:'5 4',opacity:is?1:.75,interactive:false}).addTo(layers);const marker=L.circleMarker(pt,{radius:is?10:7,color:'white',weight:2,fillColor:c.color,fillOpacity:1,bubblingMouseEvents:false}).addTo(layers);const content=e('div');content.append(e('strong','',c.label),e('div','',row.name),e('div','',fmt(row.distance)+' – w linii prostej'));const link=e('a','','Obiekt w OpenStreetMap');link.href=`https://www.openstreetmap.org/${row.type}/${row.id}`;link.target='_blank';link.rel='noopener noreferrer';content.append(link);marker.bindPopup(content);if(is)marker.openPopup();}}
  $('otoCsv').addEventListener('click',()=>{if(!resultKey||resultKey!==key())return;const dec=n=>Number.isFinite(n)?String(Math.round(n*1e7)/1e7).replace('.',','):'';const cell=x=>{let s=String(x??'');if(/^\s*[=+@-]/.test(s)&&!/^[-+]?\d+(,\d+)?$/.test(s))s="'"+s;return '"'+s.replace(/"/g,'""')+'"';};const list=[['Kategoria','Nazwa','Odległość m','Szerokość WGS84','Długość WGS84','Typ OSM','ID OSM','Promień m','Status','Źródło'],...rows.map(r=>[r.cat.label,r.name,dec(r.distance),dec(r.lat),dec(r.lon),r.type,r.id,radius,Number.isFinite(r.distance)?(r.center?'Środek obiektu (przybliżenie)':'Punkt OSM'):'Nie znaleziono','© OpenStreetMap contributors'])];const url=URL.createObjectURL(new Blob(['\uFEFF'+list.map(a=>a.map(cell).join(';')).join('\r\n')],{type:'text/csv;charset=utf-8'}));const a=e('a');a.href=url;a.download='Otoczenie_OSM_'+new Date().toISOString().slice(0,10)+'.csv';document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);});
})();
