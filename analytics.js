'use strict';

// Values in the UI and in exported backups share the MAL 0–10 scale.
function aniListScore(raw) {
  const score = Number(raw);
  if (!Number.isFinite(score) || score <= 0 || score > 100) return null;
  return score > 10 ? score / 10 : score;
}

function mergeAniList(fresh, prior) {
  const previous = new Map(prior.map(row => [Number(row.mal_id), row]));
  return fresh.map(row => {
    const known = previous.get(row.mal_id);
    if (!known) return row;
    const metadata = {};
    for (const [key,value] of Object.entries(known)) {
      if (key.startsWith('aniList') || key === 'apiGenres' || key === 'apiTags') metadata[key] = value;
    }
    return {...row, ...metadata, releaseYear: known.aniListStartDate?.year || row.releaseYear || known.releaseYear};
  });
}

function summarize(rows) {
  let completed=0, rated=0, total=0, episodes=0, tens=0, minutes=0, estimatedEpisodes=0;
  let lowest=null, longest=null;
  for (const row of rows) {
    if (row.status === 'Completed') completed++;
    if (row.score > 0) {
      rated++;
      total += row.score;
      if (row.score === 10) tens++;
      if (!lowest || row.score < lowest.score) lowest=row;
    }
    if (row.watched > 0) {
      if (!longest || row.watched > longest.watched) longest=row;
      episodes += row.watched;
      if (!row.aniListDuration) estimatedEpisodes += row.watched;
      minutes += row.watched * (row.aniListDuration || 24);
    }
  }
  return {completed,rated,episodes,mean:rated ? total / rated : null,tens,minutes,estimatedEpisodes,lowest,longest};
}

function watchTime(minutes) {
  const parts = [Math.floor(minutes/1440)+' d', Math.floor(minutes%1440/60)+' h', minutes%60+' min'];
  return parts.filter(p=>!p.startsWith('0 ')).join(' ') || '0 min';
}

function pageOf(rows,requested,size,sort) {
  const pages = Math.max(1,Math.ceil(rows.length/size));
  const page = Math.min(pages, Math.max(1,requested));
  const start = (page-1)*size;
  const [field,order] = sort.split('-');
  const direction = order==='asc' ? 1 : -1;
  let sorted=rows;
  if (field!=='original') {
    const collator=new Intl.Collator('hr',{sensitivity:'base',numeric:true});
    sorted=[...rows].sort((a,b)=>{
      if (field==='title') return direction*collator.compare(a.title,b.title);
      if (field==='score' || field==='releaseYear' || field==='year') {
        if (!a[field] || !b[field]) return Number(Boolean(b[field]))-Number(Boolean(a[field]));
      }
      return direction*((a[field]||0)-(b[field]||0));
    });
  }
  return {rows:sorted.slice(start,start+size),page,pages,start};
}

function getPersonality(enriched) {
  const {mean,tens,completed,rated}=summarize(enriched);
  if (!rated && completed<=300) return {archetype:'Profil u nastajanju',desc:'Dodaj ocjene za otkrivanje arhetipa.',quote:''};
  let archetype='The Balanced Viewer', desc='Uživaš u raznolikosti.', quote='„Solidan ukus.“';
  if(mean>8.7){ archetype='The Generous God'; desc='Voliš sve.'; quote='„Za tebe je sve 9+.“'; }
  else if(mean>8.2){ archetype='The Soft Critic'; desc='Daješ visoke ocjene.'; quote='„Voliš anime.“'; }
  else if(rated && mean<6.5){ archetype='The Harsh Judge'; desc='Samo najbolje prolazi.'; quote='„Poštovanje.“'; }
  if(tens>25){ archetype='The 10/10 Chad'; desc='Perfekcionist.'; quote='„Ti si legenda.“'; }
  if(completed>300){ archetype='The Eternal Marathoner'; desc='Živiš anime.'; quote='„Ti si MAL statistika.“'; }
  const allCompleted = enriched.filter(a => a.status === 'Completed').length;
  const allDropped = enriched.filter(a => a.status === 'Dropped').length;
  if(allCompleted > 0 && allDropped / allCompleted > 0.30){ archetype='The Drop Specialist'; desc='Pažljivo biraš što zaslužuje tvoje vrijeme.'; quote='„Tri epizode su bile dovoljne.“'; }
  return {archetype,desc,quote};
}

function getBadges(enriched) {
  const fullList = enriched;
  const {completed,mean,tens,episodes:totalEpisodes,minutes}=summarize(fullList);
  const days = Math.floor(minutes / 1440);
  const scored = fullList.filter(a => a.score > 0);
  const badges = [];

  // Achievementi se računaju iz cijele liste, ne iz trenutačno filtriranih rezultata.
  const droppedCount = fullList.filter(a => a.status === 'Dropped').length;
  const watchingCount = fullList.filter(a => a.status === 'Watching').length;
  const onHoldCount = fullList.filter(a => a.status === 'On-Hold').length;
  const threeEpisodeDrops = fullList.filter(a => a.status === 'Dropped' && a.watched === 3).length;
  const oneEpisodeDrops = fullList.filter(a => a.status === 'Dropped' && a.watched === 1).length;
  const marathonTitles = fullList.filter(a => a.status === 'Completed' && a.watched >= 100).length;
  const centristCount = scored.filter(a => a.score >= 7 && a.score <= 8).length;
  const perfectionist = completed >= 100 && mean >= 7.00 && mean <= 7.50;
  const guiltyPleasures = fullList.filter(a => a.score === 10 && a.aniListAverageScore != null && parseFloat(a.aniListAverageScore) < 6.5).length;
  const bigThree = new Set();
  fullList.filter(a => a.status === 'Completed').forEach(a => {
    const title = String(a.title || '').toLocaleLowerCase();
    if (/\bone piece\b/.test(title)) bigThree.add('one piece');
    if (/\bnaruto\b/.test(title)) bigThree.add('naruto');
    if (/\bbleach\b/.test(title)) bigThree.add('bleach');
  });

  const allGenres = {};
  fullList.forEach(a => (a.apiGenres || []).forEach(g => allGenres[g] = (allGenres[g] || 0) + 1));
  const distinctGenres = Object.keys(allGenres).length;

  // Pomoćna funkcija za pronalazak kontroverznih naslova
  // Kontroverza: Tvoja ocjena je 3.0+ boda veća od API prosjeka
  const controversialTitles = enriched.filter(a => a.score > 0 && a.aniListAverageScore != null)
      .map(a => ({
          title: a.title,
          gap: a.score - parseFloat(a.aniListAverageScore)
      }))
      .filter(item => item.gap >= 3.0);

  if(totalEpisodes >= 5000) badges.push('Episodic Titan (5000+ epizoda)');
  if(marathonTitles > 0) badges.push('Marathon Runner (100+ epizoda u naslovu)');
  if(bigThree.size >= 2) badges.push('The Big Three Survivor (2 od 3)');
  if(completed >= 1000) badges.push('MyAnimeDeity (1000+)');
  else if(completed >= 500) badges.push('Completionist Legend (500+)');
  else if(completed >= 250) badges.push('Veteran Viewer (250+)');
  else if(completed >= 50) badges.push('Intermediate Viewer (50+)');
  else if(completed >= 5) badges.push('The Tester (5+)');

  if(days >= 100) badges.push('Time Traveler (100+ dana)');
  else if(days >= 25) badges.push('Time Watcher (25+ dana)');
  else if(days >= 1) badges.push('First Day (1+ dan)');

  if(scored.length && centristCount / scored.length > 0.60) badges.push('The Decimal Sniper / Centrist (>60% ocjena 7–8)');
  if(perfectionist) badges.push('Absolute Perfectionist (100+ dovršenih, prosjek 7.00–7.50)');
  if(guiltyPleasures >= 3) badges.push('Guilty Pleasure (3+ desetki, AniList prosjek < 6.5)');
  if(mean > 9.0) badges.push('Golden Standard (Prosjek > 9.0)');
  else if(mean > 8.5) badges.push('Generous Heart (Prosjek > 8.5)');

  if(scored.length && mean < 6.0 && completed > 50) badges.push('The Executioner (Prosjek < 6.0)');
  else if(scored.length && mean < 7.0 && completed > 25) badges.push('Soft Critic (Prosjek < 7.0)');

  if(tens >= 30) badges.push('Masterpiece Hunter (30x 10/10)');
  else if(tens >= 1) badges.push('Starter Kit (Prva 10/10)');

  if(scored.filter(a=>a.score===1).length >= 15) badges.push('Doom Bringer (15x 1/10)');
  else if(scored.filter(a=>a.score===1).length >= 5) badges.push('The Low Bar (5x 1/10)');

  if (threeEpisodeDrops >= 10) badges.push('The Three-Episode Rule (10+ odustajanja nakon 3 epizode)');
  if (oneEpisodeDrops >= 5) badges.push('No Mercy (5+ odustajanja nakon 1 epizode)');
  if (onHoldCount >= 20) badges.push('Commitment Issues (20+ na pauzi)');
  if (droppedCount >= 20) badges.push('The Quitter (20+ odustajanja)');
  else if (droppedCount >= 5) badges.push('The Chooser (5+ odustajanja)');

  if (watchingCount >= 10) badges.push('Current Runner (10+ u gledanju)');
  else if (watchingCount >= 3) badges.push('Active Watcher (3+ u gledanju)');

  if (distinctGenres >= 15 && completed >= 15) badges.push('Genre Explorer (15+ žanrova)');

  if(controversialTitles.length >= 5) {
      badges.push(`Controversialist (${controversialTitles.length} izbora)`);
  }
  return badges;
}
