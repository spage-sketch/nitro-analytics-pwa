const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const sandbox = vm.createContext({console, URL, setTimeout, clearTimeout});
const app = read('app.js');
const helpers = app.slice(app.indexOf('function parseNonNegativeInt('), app.indexOf('async function go('));
vm.runInContext(read('analytics.js') + '\n' + helpers, sandbox);
const {normalizeStoredAnime, validateBackupPayload, summarize, getBadges, getPersonality, pageOf, mergeAniList, normalizeRow} = sandbox;
const restore = data => validateBackupPayload(JSON.parse(JSON.stringify(data))).rows.map(normalizeStoredAnime);

test('Legacy MAL and V10 arrays restore on scale 0–10, even after another export', () => {
  const input = [
    {mal_id:'45',title:'V9',status:'completed',malScore:'8.50',apiGenres:['Drama'],score:9,watched:5,year:2021},
    {series_animedb_id:46,series_title:'V10',my_status:'2',apiScore:7.8,my_score:8,my_tags:'x, y'},
    {idMal:47,title:'Manual',aniListId:78,aniListMatchStatus:'matched',aniListAverageScore:8.1,aniListDuration:90,
      apiTags:[{name:'Name',rank:94,isMediaSpoiler:true}],custom:'keep'},
    {mal_id:48,title:'Retry',aniListFetched:false,aniListMatchStatus:'error'},
    {mal_id:49,title:'Not found',aniListFetched:true,aniListMatchStatus:'not_found',aniListLastCheckedAt:'2026-01-03'}
  ];
  const rows = restore(input);
  assert.deepEqual(Array.from(rows,r=>r.aniListAverageScore),[8.5,7.8,8.1,null,null]);
  assert.equal(rows[1].status,'Completed');
  assert.equal(rows[2].aniListId,78);
  assert.equal(rows[2].apiTags[0].isMediaSpoiler,true);
  assert.equal(rows[2].custom,'keep');
  assert.equal(rows[4].aniListMatchStatus,'not_found');
  assert.deepEqual(JSON.parse(JSON.stringify(restore(rows))), JSON.parse(JSON.stringify(rows)));
});

test('Fresh imports reuse matched data by MAL ID but preserve new scores, tags and progress', () => {
  const prior=restore([{mal_id:1,score:4,watched:1,aniListId:8,aniListDuration:110,apiGenres:['Drama'],tags:['old']}]);
  const next=mergeAniList([{mal_id:1,title:'New',score:10,watched:2,tags:['new']},{mal_id:2}],prior);
  assert.equal(next[0].aniListId,8);
  assert.equal(next[0].aniListDuration,110);
  assert.equal(next[0].score,10);
  assert.equal(next[0].watched,2);
  assert.deepEqual(next[0].tags,['new']);
  assert.equal(next[1].aniListId,undefined);
});

test('Statistics ignore unrated plans, use duration and distinguish missing times', () => {
  const planned={score:0,watched:0,totalEp:1000,status:'Plan to Watch'};
  const film={score:4,watched:1,aniListDuration:120,status:'Completed'};
  const series={score:8,watched:12,status:'Completed'};
  const stats=summarize([planned,film,series]);
  assert.equal(stats.lowest,film);
  assert.equal(stats.longest,series);
  assert.equal(stats.mean,6);
  assert.equal(stats.minutes,408);
  assert.equal(stats.estimatedEpisodes,12);
  assert.equal(summarize([planned]).mean,null);
  assert.equal(summarize([planned]).longest,null);
  assert.equal(summarize([planned]).lowest,null);
});

test('Unrated viewers cannot unlock critic badges or be judged by a zero average', () => {
  const rows=Array.from({length:51},()=>({score:0,status:'Completed',watched:1}));
  assert.notEqual(getPersonality(rows).archetype,'The Harsh Judge');
  assert.doesNotMatch(getBadges(rows).join(' '),/Executioner|Soft Critic|First Day/);
  assert.match(getBadges(rows.slice(0,15).map(r=>({...r,score:1}))).join(' '),/Doom Bringer/);
});

test('All 156 items are reachable, sorting is stable, does not mutate the source and page resets safely', () => {
  const rows=Array.from({length:156},(_,i)=>({title:'T '+(i+1),score:i%10}));
  const last=pageOf(rows,99,25,'original');
  assert.equal(last.page,7);
  assert.equal(last.rows.at(-1),rows[155]);
  assert.equal(pageOf(rows,1,25,'score-desc').rows[0].score,9);
  assert.equal(rows[0].score,0);
  assert.equal(pageOf([],10,25,'original').page,1);
});

test('A start date alone is not a completion date',()=>{
  const row=normalizeRow({my_status:'completed',my_start_date:'2022-01-01',my_finish_date:'0000-00-00'});
  assert.equal(row.year,2022);
  assert.equal(row.finishYear,0);
});
