'use strict';

const statusNames = {
  'Completed':'Završeno', 'Watching':'Gledam', 'On-Hold':'Na pauzi',
  'Dropped':'Odustao', 'Plan to Watch':'U planu', 'Unknown':'Nepoznato'
};
const matchNames = {matched:'Povezano',not_found:'Nije pronađeno',error:'Greška · ponovit će se',pending:'Na čekanju'};
const filters=['filterSearch','filterStatus','filterYear','filterReleaseYear','filterGenre','filterAniListTag','filterScore'];
const decimal=(n,d=2)=>n.toLocaleString('hr-HR',{minimumFractionDigits:d,maximumFractionDigits:d});
const labelFor=value=>Object.hasOwn(statusNames,value)?statusNames[value]:value;
function titleCount(n){
  const singular=n%10===1 && n%100!==11;
  return n.toLocaleString('hr-HR')+(singular?' naslov':' naslova');
}
const visibleTags=row=>row.apiTags.filter(tag=>!tag.isMediaSpoiler && !tag.isGeneralSpoiler);
let currentPage=1;
let filterOpen=false;
const charts=new Map();
let comparisonScore=null;

function renderComparison(visible){
  const rows=visible.filter(a=>Number(a.score)>0 && Number(a.aniListAverageScore)>0);
  const overview=el('comparisonOverview'),filters=el('comparisonFilters'),titles=el('comparisonTitles');
  overview.replaceChildren();filters.replaceChildren();titles.replaceChildren();
  el('comparisonCount').textContent=rows.length?titleCount(rows.length)+' za usporedbu':'';
  el('comparisonEmpty').hidden=rows.length>0;
  el('comparisonEmpty').textContent=visible.length?'Nema naslova s obje ocjene u odabiru.':'Nema rezultata za odabrane filtre.';
  if(!rows.length)return;
  const groups=[...new Set(rows.map(a=>Number(a.score)))].map(score=>{
    const items=rows.filter(a=>Number(a.score)===score);
    const mean=items.reduce((sum,a)=>sum+Number(a.aniListAverageScore),0)/items.length;
    return {score,items,mean};
  }).sort((a,b)=>b.items.length-a.items.length||b.score-a.score);
  if(comparisonScore!==null&&!groups.some(g=>g.score===comparisonScore))comparisonScore=null;
  el('comparisonDetailNote').textContent=comparisonScore===null?'Za svaku tvoju ocjenu izdvojen je naslov s najvećim odstupanjem.':'Najveće razlike za tvoju ocjenu '+comparisonScore+'.';
  for(const group of groups){
    const card=document.createElement('div');card.className='comparison-grade';
    const head=document.createElement('div');head.className='comparison-grade-head';
    const name=document.createElement('strong');name.textContent='Tvoja '+group.score;
    const count=document.createElement('small');count.textContent=titleCount(group.items.length);
    head.append(name,count);
    const track=document.createElement('div');track.className='comparison-track';
    track.setAttribute('aria-label','Tvoja ocjena '+group.score+', AniList prosjek '+decimal(group.mean,1));
    const own=document.createElement('span');own.className='comparison-own';own.style.width=(group.score*10)+'%';
    const anilist=document.createElement('span');anilist.className='comparison-anilist';anilist.style.left=(group.mean*10)+'%';
    track.append(own,anilist);
    const foot=document.createElement('div');foot.className='comparison-grade-foot';
    const average=document.createElement('span');average.textContent='AniList '+decimal(group.mean,1);
    const delta=document.createElement('b');delta.className=group.score>=group.mean?'comparison-positive':'comparison-negative';
    delta.textContent=(group.score>=group.mean?'+':'−')+decimal(Math.abs(group.score-group.mean),1);
    foot.append(average,delta);card.append(head,track,foot);overview.append(card);
  }
  const addButton=(label,value)=>{
    const button=document.createElement('button');button.type='button';button.className='comparison-filter';
    button.textContent=label;button.setAttribute('aria-pressed',String(comparisonScore===value));
    button.onclick=()=>{comparisonScore=value;renderComparison(visible)};
    filters.append(button);
  };
  addButton('Po ocjenama',null);
  groups.forEach(g=>addButton(String(g.score),g.score));
  const gap=a=>Number(a.score)-Number(a.aniListAverageScore);
  const ranked=items=>[...items].sort((a,b)=>Math.abs(gap(b))-Math.abs(gap(a))||a.title.localeCompare(b.title,'hr'));
  const selected=comparisonScore===null?groups.map(g=>ranked(g.items)[0]):ranked(groups.find(g=>g.score===comparisonScore).items).slice(0,8);
  for(const a of selected){
    const item=document.createElement('div');item.className='comparison-title';
    const name=document.createElement('strong');name.textContent=a.title;
    const values=document.createElement('div');values.className='comparison-values';
    const own=document.createElement('span');own.textContent='Ti '+a.score;
    const anilist=document.createElement('span');anilist.textContent='AniList '+decimal(Number(a.aniListAverageScore),1);
    const difference=document.createElement('b');difference.className=gap(a)>=0?'comparison-positive':'comparison-negative';
    difference.textContent=(gap(a)>=0?'+':'−')+decimal(Math.abs(gap(a)),1);
    values.append(own,anilist,difference);item.append(name,values);titles.append(item);
  }
}

function getFilteredAnime(){
  const [query,status,year,releaseYear,genre,tag,min]=filters.map(id=>el(id).value.trim());
  const title=query.toLocaleLowerCase('hr');
  return enriched.filter(a=>
    (!title || a.title.toLocaleLowerCase('hr').includes(title)) &&
    (!status || a.status===status) &&
    (!year || a.year===Number(year)) &&
    (!releaseYear || a.releaseYear===Number(releaseYear)) &&
    (!genre || a.apiGenres.includes(genre) || a.tags.includes(genre)) &&
    (!tag || visibleTags(a).some(t=>t.name===tag)) &&
    a.score>=Number(min)
  );
}

function fillFilter(id,values,label) {
  const select=el(id), prior=select.value;
  select.replaceChildren(new Option(label,''));
  const unique=[...new Set(values.filter(Boolean).map(String))].sort(new Intl.Collator('hr',{numeric:true}).compare);
  for (const value of unique) select.add(new Option(id==='filterStatus'?labelFor(value):value,value));
  if (unique.includes(prior)) select.value=prior;
}
function populateFilters(){
  fillFilter('filterStatus',enriched.map(a=>a.status),'Svi statusi');
  fillFilter('filterYear',enriched.map(a=>a.year),'Sve godine');
  fillFilter('filterReleaseYear',enriched.map(a=>a.releaseYear),'Sve godine izlaska');
  fillFilter('filterGenre',enriched.flatMap(a=>[...a.apiGenres,...a.tags]),'Svi žanrovi i oznake');
  fillFilter('filterAniListTag',enriched.flatMap(a=>visibleTags(a).map(tag=>tag.name)),'Sve AniList oznake');
}
function resetFilters(){
  for (const id of filters) el(id).value=id==='filterScore'?'0':'';
  currentPage=1;
}
function clearSelection(){
  resetFilters();
  filterOpen=false;
  el('sortOrder').value='original';
}

function showView(name){
  view=name;
  document.querySelectorAll('[data-view]').forEach(button=>{
    const active=button.dataset.view===view;
    button.setAttribute('aria-pressed',String(active));
    el(button.dataset.view).hidden=!active;
  });
  el('filterBar').hidden=view==='profile';
  setFiltersVisible(filterOpen);
  if(view!=='overview') destroyCharts();
  refreshFilteredView(false);
}
function setFiltersVisible(open){
  filterOpen=open;
  el('quickClear').hidden=open || !filters.some(id=>el(id).value.trim() && (id!=='filterScore' || el(id).value!=='0'));
  el('filterPanel').hidden=!open || view==='profile';
  el('toggleFilters').setAttribute('aria-expanded',String(open));
}
function changeFilter(){
  currentPage=1;
  refreshFilteredView();
}
function initializeFilters(){
  for(const id of filters) el(id).addEventListener(id==='filterSearch'?'input':'change',changeFilter);
  for(const id of ['clearFiltersBtn','quickClear']) el(id).onclick=()=>{resetFilters();changeFilter()};
  el('toggleFilters').onclick=()=>setFiltersVisible(!filterOpen);
  document.querySelectorAll('[data-view]').forEach(button=>button.onclick=()=>showView(button.dataset.view));
  for (const id of ['sortOrder','pageSize']) el(id).onchange=()=>{
    currentPage=1;
    renderAnimeRows(getFilteredAnime());
  };
  document.querySelectorAll('[data-step]').forEach(button=>button.onclick=()=>{
    currentPage+=Number(button.dataset.step);
    renderAnimeRows(getFilteredAnime());
    el('library').scrollIntoView({block:'start'});
  });
}

function renderAnimeRows(visible){
  const {rows,page,pages,start}=pageOf(visible,currentPage,Number(el('pageSize').value),el('sortOrder').value);
  currentPage=page;
  const fragment=document.createDocumentFragment();
  const labels=Array.from(el('library').querySelectorAll('th'),th=>th.textContent);
  for (const a of rows) {
    const row=document.createElement('tr');
    const link=document.createElement('a');
    link.textContent=a.title;
    link.href='https://myanimelist.net/anime/'+encodeURIComponent(a.mal_id);
    link.target='_blank';
    link.rel='noopener noreferrer';
    row.insertCell().append(link);
    const tags=visibleTags(a).sort((a,b)=>b.rank-a.rank).slice(0,6).map(t=>t.name);
    const format=[a.malType||a.aniListFormat,a.aniListSeason,a.aniListSeasonYear].filter(Boolean).join(' · ');
    const total=a.totalEp||a.aniListEpisodes;
    const values=[labelFor(a.status),a.year,a.releaseYear,format,matchNames[a.aniListMatchStatus],tags.join(', '),
      a.score?a.score+'/10':'—',String(a.watched)+(total?'/'+total:''),[...new Set([...a.apiGenres,...a.tags])].join(', ')];
    values.forEach((value,i)=>{
      const cell=row.insertCell();
      cell.dataset.label=labels[i+1];
      cell.textContent=value||'—';
      if (!value) cell.classList.add('empty');
    });
    fragment.append(row);
  }
  el('animeRows').replaceChildren(fragment);
  el('filterSummary').textContent=visible.length ? visible.length===1 ? '1 naslov' : (start+1)+'–'+(start+rows.length)+' od '+visible.length+' naslova' : 'Nema rezultata. Pokušaj promijeniti filtre.';
  document.querySelectorAll('.paging .actions, .paging.actions').forEach(n=>n.hidden=pages<=1);
  document.querySelectorAll('.pageCounter').forEach(n=>n.textContent=page+' / '+pages);
  document.querySelectorAll('[data-step]').forEach(btn=>btn.disabled=Number(btn.dataset.step)<0?page===1:page===pages);
  el('library').querySelector('.table-scroll').hidden=!rows.length;
}

function refreshFilteredView(selectionChanged=true){
  if (!enriched.length) return;
  const visible=getFilteredAnime();
  const selected=[];
  for(const id of filters) {
    const field=el(id), value=field.value.trim();
    if (!value || id==='filterScore' && value==='0') continue;
    if (id==='filterSearch') selected.push('„'+value+'“');
    else if (id==='filterYear') selected.push('Na listi '+value);
    else if (id==='filterReleaseYear') selected.push('Izlazak '+value);
    else selected.push(field.selectedOptions[0].textContent);
  }
  el('scope').textContent=(selected.length?'Odabrano '+visible.length+' od '+enriched.length+' · '+selected.join(' / '):'Cijela lista · '+titleCount(visible.length));
  el('quickClear').hidden=!selected.length || filterOpen;
  el('infoBtn').disabled=!visible.length;
  if (view==='library') renderAnimeRows(visible);
  if (view==='overview') {
    const stats=summarize(visible);
    updateStats(stats,visible.length);
    renderCharts(visible);
    renderInsights(visible,stats);
  }
  if(selectionChanged) void renderRecommendations({fetchFresh:false});
}

function updateStats(stats,total){
  el('completed').textContent=stats.completed.toLocaleString('hr-HR');
  el('completedNote').textContent='Ukupno · '+titleCount(total);
  el('mean').textContent=stats.mean===null?'—':decimal(stats.mean);
  el('meanNote').textContent=stats.rated?'Broj ocjena · '+stats.rated:'Bez ocjena';
  el('eps').textContent=stats.episodes.toLocaleString('hr-HR');
  el('epsNote').textContent='pogledano ukupno';
  el('days').textContent=(stats.estimatedEpisodes?'≈ ':'')+watchTime(stats.minutes);
  el('daysNote').textContent=!stats.episodes?'Bez pogledanih epizoda':stats.estimatedEpisodes?'Procjena · '+stats.estimatedEpisodes+' × 24 min':'Prema trajanju epizoda';
  el('tens').textContent=stats.tens;
  el('tensNote').textContent=stats.rated?decimal(stats.tens/stats.rated*100,1)+' % ocjena':'Bez ocjena';
}

function destroyCharts(){
  charts.forEach(chart=>chart.destroy());
  charts.clear();
}

function renderCharts(visible=getFilteredAnime()){
  if (view!=='overview' || !enriched.length) return;
  destroyCharts();
  renderComparison(visible);
  const css=getComputedStyle(document.body);
  const color=key=>css.getPropertyValue('--'+key).trim();
  const colors=['mint','blue','pink','gold','purple','orange'].map(color);
  const label=color('muted'),grid=color('line');
  const animate=window.matchMedia('(prefers-reduced-motion: reduce)').matches ? false : {duration:260};
  const legend={position:'right',labels:{color:label,usePointStyle:true,pointStyle:'circle',boxWidth:9,padding:12}};
  const axis={beginAtZero:true,grid:{color:grid},ticks:{color:label,precision:0}};
  const draw=(id,config,reason,description)=>{
    const canvas=el(id),placeholder=el(id+'Empty');
    if (!window.Chart) reason='Grafikoni nisu dostupni. Ponovno otvori aplikaciju.';
    placeholder.hidden=!reason;
    placeholder.textContent=reason||'';
    canvas.parentElement.hidden=Boolean(reason);
    if(reason) return;
    canvas.setAttribute('aria-label',description);
    charts.set(id,new Chart(canvas,{...config,options:{responsive:true,maintainAspectRatio:false,animation:animate,color:label,...config.options}}));
  };
  const noData=visible.length ? '' : 'Nema rezultata za odabrane filtre.';
  function donut(id,entries,filter,reason,palette){
    const labels=entries.map(e=>filter==='filterStatus'?labelFor(e[0]):e[0]);
    const options={
      plugins:{legend:{...legend,position:el(id).parentElement.clientWidth<410?'bottom':'right'}},
      cutout:'68%',
      onClick:(_,points)=>{
        if (!points.length) return;
        const field=el(filter),value=entries[points[0].index][0];
        field.value=field.value===value?'':value;
        changeFilter();
      },
      onHover:(evt,points,chart)=>{chart.canvas.style.cursor=points.length?'pointer':''}
    };
    draw(id,{type:'doughnut',data:{labels,datasets:[{data:entries.map(e=>e[1]),backgroundColor:palette,borderWidth:3,borderColor:color('surface')}]},options},
      noData||reason,labels.map((v,i)=>v+' '+entries[i][1]).join(', '));
  }
  const counts=new Map(), years=new Map(), genres=new Map();
  let legacyDates=false;
  const add=(m,key)=>m.set(key,(m.get(key)||0)+1);
  for (const a of visible) {
    add(counts,a.status);
    for(const g of a.apiGenres) add(genres,g);
    if (a.status!=='Completed') continue;
    const year=a.finishYear??a.year;
    if(year) {add(years,year); if(a.finishYear==null) legacyDates=true;}
  }
  const statusColor={'Completed':colors[0],'Watching':colors[1],'On-Hold':colors[3],'Dropped':colors[2],'Plan to Watch':colors[4],'Unknown':label};
  donut('statusChart',[...counts],'filterStatus','',[...counts.keys()].map(s=>statusColor[s]));
  const top=[...genres].sort((a,b)=>b[1]-a[1]).slice(0,10);
  donut('genreChart',top,'filterGenre',top.length?'':'Nema žanrova u odabiru. Provjeri podatke AniLista.',[...colors,...['aqua','lilac','coral','lime'].map(color)]);
  const sorted=[...years].sort((a,b)=>a[0]-b[0]);
  el('timelineChartNote').textContent=legacyDates?'Za starije kopije koristi se dostupna godina na listi.':'Samo naslovi s datumom završetka.';
  draw('timelineChart',{type:'line',data:{labels:sorted.map(v=>v[0]),datasets:[{label:'Završeno',data:sorted.map(v=>v[1]),
    borderColor:colors[1],pointBackgroundColor:colors[1],backgroundColor:colors[1]+'1c',tension:.25,fill:true}]},
    options:{scales:{x:{ticks:{color:label},grid:{display:false}},y:axis},plugins:{legend:{display:false}}}},
    noData||(!years.size?'Nema poznatih godina završetka.':''),sorted.map(row=>row.join(' · ')).join(', '));
}

function renderProfile(){
  const {archetype,desc,quote}=getPersonality(enriched);
  el('personality-title').textContent=archetype;
  el('personality-desc').textContent=desc;
  el('personality-comment').textContent=quote;
  const badges=getBadges(enriched);
  el('badgeCount').textContent=badges.length;
  const container=el('achievementsContent');
  container.replaceChildren();
  if (!badges.length) container.textContent='Nastavi s gledanjem i ocjenjivanjem kako bi otključao prve bedževe.';
  for (const badge of badges) {
    const node=document.createElement('div'),name=document.createElement('strong'),meta=document.createElement('small');
    const cut=badge.indexOf(' (');
    name.textContent=cut<0?badge:badge.slice(0,cut);
    meta.textContent=cut<0?'':badge.slice(cut+2,-1);
    node.append(name,meta);
    container.append(node);
  }
}

function renderInsights(visible,stats){
  const rated=visible.filter(a=>Number(a.score)>0);
  const average=items=>items.length?items.reduce((sum,item)=>sum+Number(item.score),0)/items.length:0;
  const median=values=>{const sorted=[...values].sort((a,b)=>a-b);if(!sorted.length)return null;const mid=Math.floor(sorted.length/2);return sorted.length%2?sorted[mid]:(sorted[mid-1]+sorted[mid])/2;};
  const scores=rated.map(a=>Number(a.score));
  if(scores.length){
    const mean=average(rated),variance=scores.reduce((sum,score)=>sum+(score-mean)**2,0)/scores.length;
    el('insight-rating-profile').textContent=`Prosjek ${decimal(mean,2)}/10 · medijan ${decimal(median(scores),1)} · raspon ${scores.reduce((a,b)=>Math.min(a,b))}–${scores.reduce((a,b)=>Math.max(a,b))} · ${decimal(Math.sqrt(variance))} standardne devijacije (n=${scores.length}).`;
  }else el('insight-rating-profile').textContent='Nema ocijenjenih naslova u odabiru.';

  const compared=rated.filter(a=>Number.isFinite(Number(a.aniListAverageScore))&&Number(a.aniListAverageScore)>0);
  if(compared.length){
    const gaps=compared.map(a=>a.score-Number(a.aniListAverageScore));
    const meanGap=gaps.reduce((sum,gap)=>sum+gap,0)/gaps.length;
    const close=gaps.filter(gap=>Math.abs(gap)<=1).length;
    const direction=Math.abs(meanGap)<0.15?'Odstupaš od prosjeka':meanGap>0?'U prosjeku ocjenjuješ više':'U prosjeku ocjenjuješ niže';
    el('insight-consensus').textContent=`${direction} za ${decimal(Math.abs(meanGap))} boda; ${Math.round(close/compared.length*100)}% ocjena je unutar ±1 boda (n=${compared.length}).`;
  }else el('insight-consensus').textContent='Nema dovoljno AniList usporedbi za odabrane naslove.';

  const genreGroups=new Map();
  rated.forEach(a=>(a.apiGenres||[]).forEach(genre=>{if(!genreGroups.has(genre))genreGroups.set(genre,[]);genreGroups.get(genre).push(Number(a.score));}));
  const topGenres=[...genreGroups.entries()].filter(([,values])=>values.length>=5).map(([genre,values])=>({genre,count:values.length,mean:values.reduce((s,v)=>s+v,0)/values.length})).sort((a,b)=>b.mean-a.mean);
  el('insight-genre-taste').textContent=topGenres.length?`${topGenres.slice(0,3).map(x=>`${x.genre} ${decimal(x.mean)}/10 (n=${x.count})`).join(' · ')}. Usporedba uključuje samo žanrove s barem 5 ocijenjenih naslova.`:'Treba barem 5 ocijenjenih naslova u istom AniList žanru.';

  const formatGroups=new Map();
  visible.filter(a=>['Completed','Dropped'].includes(a.status)).forEach(a=>{const format=String(a.aniListFormat||a.malType||'').trim();if(!format)return;if(!formatGroups.has(format))formatGroups.set(format,{completed:0,dropped:0});formatGroups.get(format)[a.status==='Completed'?'completed':'dropped']++;});
  const formats=[...formatGroups.entries()].map(([format,count])=>({format,...count,total:count.completed+count.dropped,rate:count.completed/(count.completed+count.dropped)})).filter(x=>x.total>=5).sort((a,b)=>b.rate-a.rate);
  el('insight-format').textContent=formats.length?`${formats.slice(0,3).map(x=>`${x.format}: ${Math.round(x.rate*100)}% završeno (n=${x.total})`).join(' · ')}. Računaju se samo završeni i odbačeni naslovi.`:'Premalo povezanih ili označenih naslova po formatu (potrebno n≥5).';

  const eraGroups=new Map();
  rated.forEach(a=>{const year=Number(a.releaseYear);if(!Number.isInteger(year)||year<1900)return;const decade=Math.floor(year/10)*10;if(!eraGroups.has(decade))eraGroups.set(decade,[]);eraGroups.get(decade).push(Number(a.score));});
  const eras=[...eraGroups.entries()].filter(([,values])=>values.length>=5).map(([decade,values])=>({decade,count:values.length,mean:values.reduce((s,v)=>s+v,0)/values.length})).sort((a,b)=>b.mean-a.mean);
  el('insight-era').textContent=eras.length?`${eras[0].decade}-e: prosjek ${decimal(eras[0].mean)}/10 na ${eras[0].count} ocijenjenih naslova. Sljedeće: ${eras.slice(1,3).map(x=>`${x.decade}-e (${decimal(x.mean)})`).join(', ')||'nema dovoljno podataka'}.`:'Nema dovoljno podataka o godini izlaska (potrebno n≥5 u desetljeću).';


  el('insight-marathon').textContent=stats.longest ? stats.longest.title+' · '+stats.longest.watched+' ep.' : 'Nema pogledanih epizoda.';
  const unusual=[...compared].sort((a,b)=>Math.abs(b.score-b.aniListAverageScore)-Math.abs(a.score-a.aniListAverageScore))[0];
  el('insight-controversial').textContent=unusual ? unusual.title+' · ti '+unusual.score+', AniList '+decimal(Number(unusual.aniListAverageScore),1) : 'Nema ocjena za usporedbu.';
  el('insight-gap').textContent=stats.lowest ? stats.lowest.title+' · '+stats.lowest.score+'/10' : 'Nema ocijenjenih naslova.';
}
