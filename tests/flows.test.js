const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const read = file => fs.readFileSync(path.resolve(__dirname, '..', file), 'utf8');

function fakeElement(){
  return {
    children:[], style:{}, classList:{add(){},remove(){}},
    setAttribute(key,value){this[key]=value},
    append(...children){this.children.push(...children)},
    replaceChildren(...children){this.children=children}
  };
}

function mockAniList(count){
  const elements={}, calls=[];
  const rows=Array.from({length:count},(_,i)=>({
    mal_id:i+1,score:i===3?4:9,aniListFetched:false,apiGenres:[]
  }));
  const c=vm.createContext({
    console,URL, navigator:{onLine:true}, isOnline:true, enriched:rows,
    document:{createElement:fakeElement,createTextNode:text=>({textContent:text})},
    el:id=>elements[id]??=fakeElement(),
    busy:()=>false, setStatus(){}, populateFilters(){}, refreshFilteredView(){}, renderProfile(){},
    async persist(){}, parseNonNegativeInt:value=>Number(value)||0, getFilteredAnime:()=>rows.filter(r=>r.score>=7)
  });
  vm.runInContext(read('recommendations.js')+'\n'+read('anilist.js'),c);
  c.fetchAniListGraphQL=async (query,params)=>{
    calls.push(params);
    const media=(params.ids||[4,97,98]).map(id=>({
      id:id+1000,idMal:id,genres:['Drama'],duration:47,averageScore:81,
      title:{english:'Anime '+id},tags:[],isAdult:false
    }));
    return {Page:{media}};
  };
  return {c,rows,calls,elements};
}

test('Shadow Fetch immediately recommends, excluding the whole list and manual matches',async()=>{
  const {c,rows,calls,elements}=mockAniList(4);
  rows.push({mal_id:300,aniListId:1097,aniListFetched:true,score:1,apiGenres:[]});
  await c.runShadowFetch();
  assert.equal(calls.length,2);
  assert.deepEqual(Array.from(calls[0].ids),[1,2,3,4]);
  assert.deepEqual(JSON.parse(JSON.stringify(calls[1])),{genres:['Drama']});
  assert.equal(rows[0].aniListDuration,47);
  assert.equal(rows[0].aniListAverageScore,8.1);
  const items=elements.recsContent.children[1].children;
  assert.deepEqual(items.map(item=>item.children[0].textContent),['Anime 98']);
});

test('Pause after a batch and resume only the outstanding records',async()=>{
  const {c,rows,calls,elements}=mockAniList(21);
  const request=c.fetchAniListGraphQL;
  c.fetchAniListGraphQL=async(q,p)=>{
    if (!calls.length) elements.pauseBtn.onclick();
    return request(q,p);
  };
  await c.runShadowFetch();
  assert.equal(rows.filter(r=>r.aniListFetched).length,20);
  assert.equal(elements.shadowBtn.textContent,'Nastavi dohvat');
  assert.equal(calls.length,1);
  await c.runShadowFetch();
  assert.deepEqual(Array.from(calls[1].ids),[21]);
  assert.equal(rows.filter(r=>r.aniListFetched).length,21);
});

test('Older localStorage arrays migrate without losing custom fields, failed writes keep a fallback',async()=>{
  const key='nitro_last_enriched_data';
  const map=new Map([[key,JSON.stringify([{mal_id:1,malScore:'8.5',custom:true}])]]);
  const c=vm.createContext({
    localStorage:{getItem:k=>map.get(k),setItem:(k,v)=>map.set(k,v),removeItem:k=>map.delete(k)},
    console:{log(){},warn(){},error(){}}
  });
  vm.runInContext(read('storage.js'),c);
  let stored;
  c.readStoredValue=async()=>stored;
  c.writeStoredValue=async(k,record)=>{stored=record};
  const rows=await c.loadAnalysis();
  assert.equal(rows[0].malScore,'8.5');
  assert.equal(stored.data[0].custom,true);
  assert.equal(map.has(key),false);
  c.writeStoredValue=async()=>{throw new Error('test failure')};
  assert.equal(await c.saveAnalysis([{mal_id:22}]),true);
  assert.equal((await c.loadAnalysis())[0].mal_id,22);
});

test('Offline PWA installs all runtime files and opens the last-analysis shortcut from a subpath',async()=>{
  const events={},files=new Map();
  const scope='https://example.test/nitro/';
  const cache={
    async addAll(requests){
      for(const req of requests){
        assert.ok(req.url.startsWith(scope));
        files.set(req.url,read(req.url.slice(scope.length)));
      }
    },
    async match(req){return files.get(req.url||String(req))}
  };
  const c=vm.createContext({
    self:{registration:{scope},addEventListener:(key,handler)=>events[key]=handler,skipWaiting(){}},
    caches:{open:async()=>cache,match:async req=>cache.match(req)},
    URL,Request,Response,fetch:async()=>{throw new Error('offline')}
  });
  vm.runInContext(read('sw.js'),c);
  let wait;
  events.install({waitUntil:p=>wait=p});
  await wait;
  const html=read('index.html');
  for(const [,asset] of html.matchAll(/(?:src|href)="\.\/([^"]+)"/g)) {
    assert.ok(files.has(scope+asset),'missing '+asset);
  }
  assert.ok(files.has(scope+'horizon.svg'));
  const deploy=read('.github/workflows/ci.yml');
  for(const url of files.keys()) assert.ok(deploy.includes(url.slice(scope.length).split('/')[0]),'deployment misses '+url);
  for(const request of [
    {url:scope+'index.html?action=last',method:'GET',mode:'navigate'},
    {url:scope+'vendor/chart.umd.js',method:'GET'},
    {url:scope+'vendor/papaparse.min.js',method:'GET'}
  ]){
    let response;
    events.fetch({request,respondWith:p=>response=p});
    assert.equal(await response,files.get(request.mode==='navigate'?scope+'index.html':request.url));
  }
});
