import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const bundle=readFileSync(new URL('../dist/backend.js',import.meta.url),'utf8');
const manifest=JSON.parse(readFileSync(new URL('../spindle.json',import.meta.url),'utf8'));

test('Jev distinguishes two male leads from one card and reuses independent automatically selected voices',async()=>{
  const cast={voices:[{id:'n'},{id:'y'},{id:'low',gender:'male'},{id:'bright',gender:'male'}],fixed:[{speaker:'Narrator',voice:'n',style:''},{speaker:'Persona',voice:'y',style:''},{speaker:'Adrian',voice:'',gender:'male',style:''},{speaker:'Ethan',voice:'',gender:'male',style:''}],npcs:[],useStyle:false,npcPolicy:{mode:'skip'},characterProfiles:[{speaker:'Adrian',name:'Adrian',role:'character',description:'A male captain with a low voice.'},{speaker:'Ethan',name:'Ethan',role:'character',description:'A male teammate with a brighter voice.'}]};
  let request;const decisions={evaluate:async input=>{request=input;return {answers:{speaker_0:{choice:'Adrian'},speaker_1:{choice:'Ethan'},speaker_2:{choice:'Ethan'}}};}};
  const h=await harness(null,null,null,null,null,decisions);h.send('planJev',{transcript:'Adrian said, "Hello." Ethan replied, "Wait." Ethan added, "Stay."',config:cast});
  const result=(await h.result()).message;assert.equal(result.error,undefined);assert.deepEqual([...result.result.segments.filter(segment=>segment.speaker!=='Narrator').map(segment=>[segment.speaker,segment.voice])],[['Adrian','low'],['Ethan','bright'],['Ethan','bright']]);
  assert.match(request.questions.speaker_0.criteria.Adrian,/lead from the character card/);assert.match(request.state.characters.find(character=>character.name==='Ethan').about,/brighter/);assert.equal(result.result.npcs.length,0);
});

const config={voices:[{id:'Charon'},{id:'Kore'}],fixed:[{speaker:'Narrator',voice:'Charon',style:''}],npcs:[],useStyle:true};
test('Jev expands explicit unison to both independently cast voices even if its speaker answer chooses one',async()=>{
  const cast={voices:[{id:'n'},{id:'low',gender:'male'},{id:'bright',gender:'male'}],fixed:[{speaker:'Narrator',voice:'n',style:''},{speaker:'Levi',voice:'',gender:'male',style:''},{speaker:'Cole',voice:'',gender:'male',style:''}],npcs:[],useStyle:false};
  const decisions={evaluate:async()=>({answers:{speaker_0:{choice:'Cole'}}})};
  const h=await harness(null,null,null,null,null,decisions);
  h.send('planJev',{transcript:'Levi and Cole said in unison, "Hello."',config:cast});
  const message=(await h.result()).message;assert.equal(message.error,undefined);
  const line=message.result.segments.find(segment=>segment.unison);
  assert.deepEqual([...line.unison.map(member=>[member.speaker,member.voice])],[['Levi','low'],['Cole','bright']]);assert.equal(line.text,'"Hello."');assert.equal(message.result.npcs.length,0);
});
const castConfig={...config,fixed:[...config.fixed,{speaker:'Mira',voice:'Kore',style:''}]};
test('Jev unison with yelled excludes the named recipient',async()=>{
 const cast={voices:[{id:'n'},{id:'a'},{id:'b'},{id:'j'}],fixed:[{speaker:'Narrator',voice:'n',style:''},{speaker:'Alice',voice:'a',style:''},{speaker:'Bob',voice:'b',style:''},{speaker:'Judy',voice:'j',style:''}],npcs:[],useStyle:false};
 const h=await harness(null,null,null,null,null,{evaluate:async()=>({answers:{speaker_0:{choice:'Alice'}}})});
 h.send('planJev',{transcript:'"Hello," Alice and Bob yelled to Judy in unison.',config:cast});
 const message=(await h.result()).message;assert.equal(message.error,undefined);assert.deepEqual([...message.result.segments.find(segment=>segment.unison).unison.map(member=>member.speaker)],['Alice','Bob']);
});

test('Jev proxy options are clone-safe and cancellation discards a late response',async()=>{
  let release,options;
  const h=await harness(()=>{throw Error('No LLM fallback');},async(url,input)=>{
    options=input;assert.ok(!('signal' in input));structuredClone(input);
    return new Promise(resolve=>release=resolve);
  });
  h.send('planJev',{transcript:'"Hello."',apiKey:'jev-secret',config:{...castConfig,useStyle:false}});
  await new Promise(resolve=>setTimeout(resolve,0));assert.ok(options);
  h.send('cancel',{});release({status:200,body:JSON.stringify({answers:{q0:{choice:'Narrator'}}})});
  await new Promise(resolve=>setTimeout(resolve,10));
  assert.equal(h.sent.filter(item=>item.message.result || item.message.error).length,0);
});

test('Freesound keeps AbortSignal local and ignores a proxy result after cancellation',async()=>{
 let release,options;
 const h=await harness(null,async(url,input)=>{
  assert.match(url,/freesound.org/);assert.ok(!('signal' in input));structuredClone(input);options=input;
  return new Promise(resolve=>release=resolve);
 });
 h.send('freesound',{apiKey:'test-freesound-key',query:'door'});
 await new Promise(resolve=>setTimeout(resolve,0));assert.ok(options);
 h.send('cancel',{});release({status:200,body:JSON.stringify({results:[{id:1,previews:{'preview-hq-mp3':'https://freesound.test/door.mp3'}}]})});
 await new Promise(resolve=>setTimeout(resolve,10));
 assert.equal(h.sent.filter(item=>item.message.result || item.message.error).length,0);
});

test('Freesound uses the current search endpoint, authenticates in a header and reports service errors',async()=>{
 const h=await harness(null,async(url,options)=>{
  const search=new URL(url);assert.equal(search.pathname,'/apiv2/search/');assert.equal(search.searchParams.get('query'),'page turn');assert.equal(search.searchParams.get('filter'),'duration:[0.1 TO 2.5]');assert.equal(search.searchParams.has('token'),false);
  assert.equal(options.headers.Authorization,'Token test-freesound-key');assert.ok(!('signal' in options));structuredClone(options);
  return {status:200,body:JSON.stringify({results:[{id:123,name:'Page turn',duration:0.8,previews:{'preview-hq-mp3':'https://freesound.test/high.mp3','preview-lq-mp3':'https://freesound.test/low.mp3'}}]})};
 });
 h.send('freesound',{apiKey:'test-freesound-key',query:'page turn'});assert.equal((await h.result()).message.result.results[0].previewUrl,'https://freesound.test/high.mp3');
 const denied=await harness(null,async()=>({status:401,body:'Unauthorized'}));denied.send('freesound',{apiKey:'invalid-key',query:'page turn'});assert.match((await denied.result()).message.error,/Freesound HTTP 401/);
});
test('music audio is proxied as checked audio only from the incompetech track directory',async()=>{
 const calls=[],proxy=async(url,options)=>{calls.push({url,options});return {status:200,headers:{'content-type':'audio/mpeg'},body:'QUJD'};};
 const h=await harness(null,proxy);h.send('musicAudio',{url:'https://incompetech.com/music/royalty-free/mp3-royaltyfree/Track.mp3'});
 assert.deepEqual({...(await h.result()).message.result},{base64:'QUJD',mimeType:'audio/mpeg'});
 assert.deepEqual({...calls[0].options},{responseType:'arraybuffer',mediaType:'audio'});
 for(const url of ['http://incompetech.com/music/royalty-free/mp3-royaltyfree/Track.mp3','https://example.com/Track.mp3','https://incompetech.com/secret.mp3','https://incompetech.com/music/royalty-free/mp3-royaltyfree/Track.mp3?redirect=evil','https://name:password@incompetech.com/music/royalty-free/mp3-royaltyfree/Track.mp3']){
  const denied=await harness(null,proxy);denied.send('musicAudio',{url});assert.match((await denied.result()).message.error,/not an incompetech track/);
 }
 assert.equal(calls.length,1);
 const failed=await harness(null,async()=>({status:404}));failed.send('musicAudio',{url:'https://incompetech.com/music/royalty-free/mp3-royaltyfree/Missing.mp3'});assert.match((await failed.result()).message.error,/Music audio HTTP 404/);
});

function stagedMusic(bytes=new Uint8Array([0xff,0xfb,0x90,0,1,2,3])){
 const calls={reads:[],deleted:[],fetches:[]};
 const files={
  async fetch(url,options){calls.fetches.push({url,options});return {fileId:'music-file',size:bytes.length,mimeType:'application/octet-stream'};},
  async readChunk(source,offset,userId){calls.reads.push({source,offset,userId});const data=bytes.slice(offset,offset+1024*1024);return {data,offset,size:bytes.length,eof:offset+data.length===bytes.length};},
  async delete(fileId,userId){calls.deleted.push({fileId,userId});return true;}
 };
 return {files,calls};
}
const musicUrl='https://incompetech.com/music/royalty-free/mp3-royaltyfree/Jazz%20Brunch.mp3';
const withMusicFiles=files=>harness(null,()=>{throw new Error('The transparent media proxy must not handle staged music files');},null,null,null,null,{}, {files});

test('a host with download addresses gets a same-origin link to the track, reused while the file lives',async()=>{
  const {files,calls}=stagedMusic(),links=[];files.getDownloadUrl=async(fileId,userId)=>{links.push({fileId,userId});return `/api/v1/spindle-files/choir/${fileId}`;};
  const h=await withMusicFiles(files);
  const ask=async(id,input={},user='user-a')=>{h.send('musicAudio',{url:musicUrl,...input},id,user);for(let i=0;i<500;i++){const reply=h.sent.find(item=>item.message.id===id && (item.message.result || item.message.error));if(reply)return JSON.parse(JSON.stringify(reply.message));await new Promise(resolve=>setTimeout(resolve,1));}throw Error('No reply');};
  assert.deepEqual((await ask('one')).result,{downloadUrl:'/api/v1/spindle-files/choir/music-file',size:7,mimeType:'audio/mpeg'});
  // Only the first bytes are read, to check it is an MP3; the file stays for the page to download.
  assert.deepEqual(calls.reads.map(read=>read.offset),[0]);assert.equal(calls.deleted.length,0);assert.deepEqual(links,[{fileId:'music-file',userId:'user-a'}]);
  assert.equal((await ask('two')).result.downloadUrl,'/api/v1/spindle-files/choir/music-file');assert.equal(calls.fetches.length,1,'the same track is not fetched again');
  await ask('three',{},'user-b');assert.equal(calls.fetches.length,2,'another user gets a file of their own');
  await ask('four',{refresh:true});assert.equal(calls.fetches.length,3,'an expired copy is fetched again');
  const inline=await ask('five',{inline:true});assert.equal(inline.result.mimeType,'audio/mpeg');assert.equal(inline.result.base64,Buffer.from([0xff,0xfb,0x90,0,1,2,3]).toString('base64'));
  // An address that is not same-origin is refused, and its file is removed.
  const bad=stagedMusic();bad.files.getDownloadUrl=async()=>'https://elsewhere.example/track.mp3';const other=await withMusicFiles(bad.files);other.send('musicAudio',{url:musicUrl});
  assert.match((await other.result()).message.error,/invalid music download address/);assert.equal(bad.calls.deleted.length,1);
});

test('a closed page\'s requests stop after five minutes away, unless the page comes back',async()=>{
  const timers=[];let closed,signal;
  const generate=async input=>{signal=input.signal;await new Promise((resolve,reject)=>input.signal?.addEventListener('abort',()=>reject(Object.assign(new Error('aborted'),{name:'AbortError'}))));};
  const h=await harness(generate,null,null,(fn,ms)=>timers.push({fn,ms}),null,null,{},{on:(event,handler)=>{if(event==='FRONTEND_SESSION_CLOSED')closed=handler;}});
  assert.equal(typeof closed,'function','the backend listens for closed pages');
  h.send('plan',{transcript:'"Hello."',config,context:'data'},'p1');for(let i=0;i<50 && !signal;i++)await new Promise(resolve=>setTimeout(resolve,1));
  // A page that comes back within the grace period keeps its request.
  closed({frontendSessionId:'session-a'},'user-a');h.send('alive',{ids:['p1']},'a1');
  for(const timer of timers.filter(timer=>timer.ms===300000).splice(0))timer.fn();
  assert.equal(signal.aborted,false);
  // Another page of the same user closing changes nothing here.
  closed({frontendSessionId:'session-b'},'user-a');for(const timer of timers.filter(timer=>timer.ms===300000))timer.fn();
  assert.equal(signal.aborted,false);
  // One that does not come back has its request stopped.
  const before=timers.length;closed({frontendSessionId:'session-a'},'user-a');
  for(const timer of timers.slice(before).filter(timer=>timer.ms===300000))timer.fn();
  assert.equal(signal.aborted,true);
});

test('a connection that refused temperature is asked with it again after switching models',async()=>{
  const connection={id:'llm-a',is_default:true,model:'model-a'},requests=[];
  const generate=async input=>{requests.push(input);if(input.parameters?.temperature!==undefined && input.model==='model-a')throw new Error('Unsupported value: temperature does not support 0 with this model. Only the default (1) value is supported.');return {content:'READY'};};
  const h=await harness(generate,null,null,null,null,null,{},{connections:{get:async()=>connection,list:async()=>[connection]}});
  h.send('testPlanner',{connectionId:'llm-a'},'one');await h.result();
  assert.equal(requests.at(-1).parameters.temperature,undefined,'model-a is asked without it');
  connection.model='model-b';h.sent.length=0;h.send('testPlanner',{connectionId:'llm-a'},'two');await h.result();
  assert.equal(requests.at(-1).model,'model-b');assert.equal(requests.at(-1).parameters.temperature,0);
});

test('a reconnecting page gets its kept replies a few megabytes at a time',async()=>{
  const body='A'.repeat(900000);
  const h=await harness(null,async()=>({status:200,body,headers:{'content-type':'audio/mpeg'}}));
  const ids=Array.from({length:8},(_,index)=>'p'+index);
  for(const id of ids)h.send('freesoundPreview',{url:`https://cdn.freesound.org/previews/1/${id}.mp3`},id);
  for(let i=0;i<200 && h.sent.filter(item=>ids.includes(item.message.id) && item.message.result).length<8;i++)await new Promise(resolve=>setTimeout(resolve,1));
  h.sent.length=0;h.send('resend',{ids},'r1');
  const resent=h.sent.filter(item=>ids.includes(item.message.id)).length;
  assert.ok(resent>=1 && resent<=4,String(resent));assert.equal(h.sent.find(item=>item.message.id==='r1').message.result.resent,resent);
  h.sent.length=0;h.send('resend',{ids:ids.slice(resent)},'r2');assert.ok(h.sent.filter(item=>ids.includes(item.message.id)).length>=1);
});

test('transfer ids differ after a backend restart and a fully read transfer is dropped soon after',async()=>{
  const body='A'.repeat(1500000),receipts=[];
  for(let run=0;run<2;run++){
    const timers=[];const h=await harness(null,async()=>({status:200,body,headers:{'content-type':'audio/mpeg'}}),null,(fn,ms)=>timers.push({fn,ms}));
    h.send('freesoundPreview',{url:'https://cdn.freesound.org/previews/1/1.mp3'},'big');
    const receipt=(await h.result()).message.result.choirTransfer;receipts.push(receipt.id);assert.equal(receipt.parts,2);
    for(let index=0;index<receipt.parts;index++){h.sent.length=0;h.send('transferPart',{transfer:receipt.id,index},'part'+index);assert.ok((await h.result()).message.result.data);}
    assert.equal(timers.at(-1).ms,30000,'kept 30 s once every part was read');
  }
  assert.notEqual(receipts[0],receipts[1]);
});

test('a storage hiccup reading Plan inside the reply is not remembered as Off, and the remembered chats are bounded',async()=>{
  let fail=true,reads=0;const files=new Map([['inject/chat-1.json',JSON.stringify({delivery:'auto',cast:['Mira'],sfx:false,ambience:false,skip:true,language:true})]]);
  const read=async path=>{reads++;if(fail)throw new Error('Storage temporarily unavailable');if(!files.has(path))throw new Error('File not found');return files.get(path);};
  // As the host does: getJson with a fallback returns it for any failure.
  const userStorage={read,getJson:async(path,options)=>{try{return JSON.parse(await read(path));}catch{if(options && 'fallback' in options)return options.fallback;throw new Error('Failed to parse JSON');}},setJson:async()=>{}};
  let interceptor;await harness(null,null,null,null,null,null,{},{registerInterceptor:handler=>{interceptor=handler;},userStorage});
  const messages=[{role:'user',content:'Hi'}],context=chatId=>({chatId,userId:'user-a',generationType:'normal'});
  assert.equal((await interceptor(messages,context('chat-1'))).messages.length,1,'nothing is added while storage fails');
  fail=false;
  assert.equal((await interceptor(messages,context('chat-1'))).messages.length,2,'the file is read again once storage answers');
  const counted=reads;await interceptor(messages,context('chat-1'));assert.equal(reads,counted,'a read answer is remembered');
  for(let index=0;index<500;index++)await interceptor(messages,context('other-'+index));
  await interceptor(messages,context('chat-1'));assert.equal(reads,counted+501,'the oldest chat was forgotten and read again');
});

test('a Freesound error page reads as an unavailable preview, and card analysis gets three minutes',async()=>{
  const h=await harness(null,async()=>{throw new Error('transparent proxy only serves audio data (received Content-Type: text/html)');});
  h.send('freesoundPreview',{url:'https://cdn.freesound.org/previews/1/1.mp3'});
  assert.match((await h.result()).message.error,/Freesound preview unavailable/);
  const timers=[];const card=await harness(async()=>({content:JSON.stringify({roles:[]})}),null,null,(fn,ms)=>timers.push({fn,ms}));
  card.send('cardCast',{card:{name:'Mira',description:'Mira is the lead.'}});await card.result();
  assert.ok(timers.some(timer=>timer.ms===180000),timers.map(timer=>timer.ms).join(','));
});

test('music links: one shared download, bad files never cached, dead links fetched again, at most six file operations at once',async()=>{
  // Two pages asking for the same track at once share one download.
  let release;const shared=stagedMusic();const fetch=shared.files.fetch;shared.files.fetch=async(...args)=>{await new Promise(resolve=>release=resolve);return fetch(...args);};
  shared.files.getDownloadUrl=async fileId=>'/api/v1/spindle-files/choir/'+fileId;
  const h=await withMusicFiles(shared.files);h.send('musicAudio',{url:musicUrl},'a');h.send('musicAudio',{url:musicUrl},'b');
  await new Promise(resolve=>setTimeout(resolve,5));release();
  for(let i=0;i<200 && h.sent.filter(item=>item.message.result).length<2;i++)await new Promise(resolve=>setTimeout(resolve,1));
  assert.equal(shared.calls.fetches.length,1);assert.equal(h.sent.filter(item=>item.message.result?.downloadUrl).length,2);
  // A file that is not an MP3 is refused, removed and not cached.
  const bad=stagedMusic(new Uint8Array([0x3c,0x68,0x74,0x6d,0x6c]));bad.files.getDownloadUrl=async fileId=>'/api/v1/spindle-files/choir/'+fileId;
  const badHarness=await withMusicFiles(bad.files);badHarness.send('musicAudio',{url:musicUrl});
  assert.match((await badHarness.result()).message.error,/not a valid MP3/);assert.equal(bad.calls.deleted.length,1);
  // A cached link whose file expired is fetched again instead of being handed out.
  const expiring=stagedMusic();let gone=false;expiring.files.getDownloadUrl=async fileId=>{if(gone)throw new Error('File not found');return '/api/v1/spindle-files/choir/'+fileId;};
  const e=await withMusicFiles(expiring.files);e.send('musicAudio',{url:musicUrl},'one');await e.result();
  gone=true;e.send('musicAudio',{url:musicUrl},'two');
  for(let i=0;i<200 && !e.sent.some(item=>item.message.id==='two' && (item.message.result || item.message.error));i++)await new Promise(resolve=>setTimeout(resolve,1));
  assert.equal(expiring.calls.fetches.length,2,'the expired copy is fetched again');
  // Six tracks download at once at most.
  let active=0,peak=0;const many=stagedMusic();const plain=many.files.fetch;many.files.fetch=async(...args)=>{active++;peak=Math.max(peak,active);await new Promise(resolve=>setTimeout(resolve,10));active--;return plain(...args);};
  many.files.getDownloadUrl=async fileId=>'/api/v1/spindle-files/choir/'+fileId;
  const m=await withMusicFiles(many.files);for(let i=0;i<9;i++)m.send('musicAudio',{url:musicUrl.replace('Jazz%20Brunch','Track'+i)},'t'+i);
  for(let i=0;i<500 && m.sent.filter(item=>item.message.result || item.message.error).length<9;i++)await new Promise(resolve=>setTimeout(resolve,2));
  assert.ok(peak<=6,'peak '+peak);
});

test('music file downloads accept octet-stream MP3s and preserve every byte across host chunk and base64 boundaries',async()=>{
 for(const tail of [0,1,2]){
  const bytes=Uint8Array.from({length:1024*1024+tail},(_,index)=>index%251);bytes.set([0xff,0xfb,0x90,0]);
  const {files,calls}=stagedMusic(bytes),h=await withMusicFiles(files);h.send('musicAudio',{url:musicUrl});
  const message=await wholeReply(h,(await h.result()).message);assert.equal(message.error,undefined);assert.equal(message.result.mimeType,'audio/mpeg');
  assert.deepEqual(Buffer.from(message.result.base64,'base64'),Buffer.from(bytes));
  const {url,options}=calls.fetches[0];assert.equal(url,musicUrl);assert.equal(options.userId,'user-a');assert.equal(options.maxBytes,25*1024*1024);assert.equal(options.timeoutMs,60000);assert.equal(options.signal.aborted,false);
  assert.deepEqual(calls.reads.map(read=>read.offset),tail?[0,1024*1024]:[0]);assert.ok(calls.reads.every(read=>read.source.fileId==='music-file' && read.userId==='user-a'));
  assert.deepEqual(calls.deleted,[{fileId:'music-file',userId:'user-a'}]);
 }
 const tagged=stagedMusic(new Uint8Array([0x49,0x44,0x33,4,0,0,0,0,0,0,0xff,0xfb,0x90,0])),h=await withMusicFiles(tagged.files);h.send('musicAudio',{url:musicUrl});assert.equal((await h.result()).message.error,undefined);
});

test('music file downloads reject non-audio, invalid MP3 tags, oversized and truncated files and always delete staging',async()=>{
 const cases=[
  {bytes:new TextEncoder().encode('<html>Download error</html>'),error:/not a valid MP3/},
  {bytes:new TextEncoder().encode('export default 1'),error:/not a valid MP3/},
  {bytes:new Uint8Array([0xff,0xf1,0x50,0x80]),error:/not a valid MP3/},
  {bytes:new Uint8Array([0x49,0x44,0x33,4,0,0,0xff,0,0,0]),error:/not a valid MP3/},
  {size:25*1024*1024+1,error:/oversized/},
  {size:0,error:/oversized/},
  {badChunk:{data:new Uint8Array(),offset:0,size:7,eof:false},error:/incomplete/},
  {badChunk:{data:new Uint8Array([0xff,0xfb,0x90,0]),offset:1,size:7,eof:false},error:/incomplete/},
  {badChunk:{data:new Uint8Array([0xff,0xfb,0x90,0]),offset:0,size:7,eof:true},error:/incomplete/}
 ];
 for(const item of cases){
  const {files,calls}=stagedMusic(item.bytes);if(item.size!==undefined)files.fetch=async()=>({fileId:'music-file',size:item.size});if(item.badChunk)files.readChunk=async()=>item.badChunk;
  const h=await withMusicFiles(files);h.send('musicAudio',{url:musicUrl});assert.match((await h.result()).message.error,item.error);assert.equal(calls.deleted.length,1);
 }
});

test('Stop cancels a staged music fetch or chunk read and late completions are deleted without sending audio',async()=>{
 for(const phase of ['fetch','read']){
  const {files,calls}=stagedMusic();let release,started;
  const waiting=new Promise(resolve=>started=resolve),original=phase==='fetch'?files.fetch:files.readChunk;
  files[phase==='fetch'?'fetch':'readChunk']=async(...args)=>{const result=await original(...args);started();return new Promise(resolve=>release=()=>resolve(result));};
  const h=await withMusicFiles(files);h.send('musicAudio',{url:musicUrl});await waiting;h.send('cancel',{});release();await new Promise(resolve=>setTimeout(resolve,10));
  assert.equal(calls.fetches[0].options.signal.aborted,true);assert.equal(calls.deleted.length,1);assert.equal(h.sent.filter(row=>row.message.result || row.message.error).length,0);
 }
});

test('older hosts explain unsupported octet-stream music without bypassing or retrying the transparent proxy',async()=>{
 let calls=0;const h=await harness(null,async(url,options)=>{calls++;assert.deepEqual({...options},{responseType:'arraybuffer',mediaType:'audio'});throw new Error('CORS proxy transparent proxy only serves audio data (received Content-Type: application/octet-stream)');});
 h.send('musicAudio',{url:musicUrl});assert.match((await h.result()).message.error,/Update Lumiverse.*file-download support/);assert.equal(calls,1);
});

test('staged music failures never fall back to another download path and cleanup errors do not hide completed audio',async()=>{
 for(const reason of ['Download failed: HTTP 404','CORS proxy permission not granted','Insufficient staging space']){
  const h=await withMusicFiles({fetch:async()=>{throw new Error(reason);},readChunk(){},delete(){}});h.send('musicAudio',{url:musicUrl});assert.equal((await h.result()).message.error,reason);
 }
 const staged=stagedMusic();staged.files.delete=async()=>{throw new Error('File expired');};const h=await withMusicFiles(staged.files);h.send('musicAudio',{url:musicUrl});assert.equal((await h.result()).message.result.mimeType,'audio/mpeg');
});

test('Freesound previews download through the CORS proxy as checked audio, only from freesound.org',async()=>{
 const requests=[];
 const h=await harness(null,async(url,options)=>{requests.push({url,options});return url.includes('missing')?{status:404,body:''}:{status:200,headers:{'content-type':'audio/mpeg; charset=binary'},body:'QUJD',encoding:'base64'};});
 h.send('freesoundPreview',{url:'https://cdn.freesound.org/previews/1/1-hq.mp3'});
 assert.deepEqual({...(await h.result()).message.result},{base64:'QUJD',mimeType:'audio/mpeg'});
 assert.deepEqual({...requests[0].options},{responseType:'arraybuffer',mediaType:'audio'});
 for(const [url,error] of [['https://example.com/x.mp3',/not from freesound\.org/],['https://cdn.freesound.org/missing.mp3',/Freesound preview HTTP 404/]]){
  const other=await harness(null,async(...args)=>{requests.push(args);return {status:404,body:''};});
  other.send('freesoundPreview',{url});assert.match((await other.result()).message.error,error);
 }
 assert.equal(requests.length,2);
});

const sounds=[
  {id:1,name:'Glass Smash, Bottle',duration:1.24,tags:['glass','smash','bottle','break','shatter','impact','debris','crash','extra'],previews:{'preview-hq-mp3':'https://freesound.test/smash.mp3'}},
  {id:2,name:'Bottle pick up',duration:0.8,tags:['bottle','glass','pickup'],previews:{'preview-hq-mp3':'https://freesound.test/pickup.mp3'}},
  {id:3,name:'Bottle clink',duration:0.5,tags:['bottle'],previews:{'preview-hq-mp3':'https://freesound.test/clink.mp3'}}];
const moment='She reached for the glass bottle on the shelf and lifted it.';
const search=async url=>{assert.equal(new URL(url).searchParams.get('page_size'),'15');return {status:200,body:JSON.stringify({results:sounds})};};
const soundOrder=async h=>JSON.parse(JSON.stringify((await h.result()).message.result.results)).map(sound=>sound.id);

test('a Lumiverse Decision connection picks the Freesound clip heard in the story moment',async()=>{
  let evaluated;
  const h=await harness(null,search,null,null,null,{evaluate:async input=>{evaluated=JSON.parse(JSON.stringify(input));return {answers:{q0:{type:'choice',choice:'s1',confidence:0.95}}};}});
  h.send('freesound',{apiKey:'test-freesound-key',query:'glass bottle',moment,kind:'sfx',decisionConnection:'decision-a',jevApiKey:'unused-jev-key'});
  assert.deepEqual(await soundOrder(h),[2,1,3]);
  assert.equal(evaluated.userId,'user-a');assert.equal(evaluated.connection_id,'decision-a');assert.deepEqual(evaluated.state,{sound:'glass bottle',moment});
  assert.equal(evaluated.questions.q0.type,'choice');
  assert.equal(evaluated.questions.q0.instructions,`The story needs a short sound effect for this moment. Wanted sound: "glass bottle". Story moment: "${moment}". Which sound file best matches what is actually heard in the story moment? Reject files whose name or tags describe a different action, setting, or sound source.`);
  assert.deepEqual(evaluated.questions.q0.criteria,{s0:'Glass Smash, Bottle — tags: glass, smash, bottle, break, shatter, impact, debris, crash (1.2s)',s1:'Bottle pick up — tags: bottle, glass, pickup (0.8s)',s2:'Bottle clink — tags: bottle (0.5s)'});
});

test('without Lumiverse decisions a Jev key picks the Freesound clip through the TypeSafe Decision API',async()=>{
  const calls=[];
  const h=await harness(null,async(url,options)=>{calls.push({url,options});return url.includes('freesound.org')?search(url):{status:200,body:JSON.stringify({model:'jev-1.13.0',answers:{q0:{type:'choice',choice:'s2'}}})};});
  h.send('freesound',{apiKey:'test-freesound-key',query:'night wind',moment,kind:'ambience',jevApiKey:'jev-key',jevEndpoint:'https://api.typesafe.ai/v1/classify'});
  assert.deepEqual(await soundOrder(h),[3,1,2]);
  assert.equal(calls[1].url,'https://api.typesafe.ai/v1/systemone');assert.equal(calls[1].options.headers.Authorization,'Bearer jev-key');structuredClone(calls[1].options);
  const body=JSON.parse(calls[1].options.body);
  assert.equal(body.model,'jev-latest');assert.deepEqual(body.state,{sound:'night wind',moment});assert.deepEqual(Object.keys(body.questions.q0.criteria),['s0','s1','s2']);
  assert.match(body.questions.q0.instructions,/^The story needs a looping background ambience for this moment\. Wanted sound: "night wind"\./);
});

test('ambience uses the smaller low-quality Freesound preview and effects keep the high-quality one',async()=>{
  const both=[{id:7,name:'Rain loop',duration:40,tags:['rain'],previews:{'preview-hq-mp3':'https://freesound.test/rain-hq.mp3','preview-lq-mp3':'https://freesound.test/rain-lq.mp3'}},
    {id:8,name:'Wind',duration:30,tags:['wind'],previews:{'preview-hq-mp3':'https://freesound.test/wind-hq.mp3'}}];
  const urls=async kind=>{const h=await harness(null,async()=>({status:200,body:JSON.stringify({results:both})}));h.send('freesound',{apiKey:'test-freesound-key',query:'rain',kind});return JSON.parse(JSON.stringify((await h.result()).message.result.results)).map(sound=>sound.previewUrl);};
  assert.deepEqual(await urls('ambience'),['https://freesound.test/rain-lq.mp3','https://freesound.test/wind-hq.mp3']);
  assert.deepEqual(await urls('sfx'),['https://freesound.test/rain-hq.mp3','https://freesound.test/wind-hq.mp3']);
});

test('Freesound keeps its top result without a story moment or Decision model and when the choice fails or is slow',async()=>{
  const topFirst=async(input,decisions,cors=search,deadline)=>{
    const h=await harness(null,cors,null,deadline,null,decisions);
    h.send('freesound',{apiKey:'test-freesound-key',query:'glass bottle',moment,...input});assert.deepEqual(await soundOrder(h),[1,2,3]);
  };
  const urls=[];await topFirst({},undefined,url=>{urls.push(url);return search(url);});assert.equal(urls.length,1);
  let evaluations=0;await topFirst({moment:' '},{evaluate:async()=>{evaluations++;return {answers:{q0:{choice:'s1'}}};}});assert.equal(evaluations,0);
  await topFirst({},{evaluate:async()=>{throw Error('No Decision connection');}});
  await topFirst({},{evaluate:async()=>({answers:{q0:{choice:'unknown'}}})});
  let slow;await topFirst({},{evaluate:(input,options)=>{slow=options.signal;return new Promise(()=>{});}},search,(fn,ms)=>{if(ms===5000)setTimeout(fn,0);});assert.equal(slow.aborted,true);
  await topFirst({jevApiKey:'jev-key'},undefined,url=>url.includes('freesound.org')?search(url):{status:500,body:'Upstream error'});
});

test('Jev errors stop by default and never bill the LLM',async()=>{
  let calls=0;
  const h=await harness(async()=>{calls++;throw Error('Unexpected LLM');},async()=>{throw Error('The object cannot be cloned');});
  h.send('plan',{transcript:'"Hello."',config:{...castConfig,useJev:true,jevApiKey:'secret'}});
  assert.match((await h.result()).message.error,/Jev classification failed: The object cannot be cloned/);
  assert.equal(calls,0);
  const missing=await harness(async()=>{calls++;});
  missing.send('plan',{transcript:'"Hello."',config:{...config,useJev:true}});
  assert.match((await missing.result()).message.error,/Jev API key/);assert.equal(calls,0);
});

test('heuristic planning and testing never call the LLM, even with stale Jev flags',async()=>{
  let calls=0;const h=await harness(async()=>{calls++;throw Error('Unexpected LLM');});
  h.send('plan',{transcript:'The room fell quiet.',config:{...config,plannerMode:'heuristic',useJev:true}});
  assert.equal((await h.result()).message.result.segments[0].speaker,'Narrator');
  const probe=await harness(async()=>{calls++;throw Error('Unexpected LLM');});
  probe.send('testPlanner',{plannerMode:'heuristic',useJev:true});
  assert.equal((await probe.result()).message.result.model,'Heuristic');assert.equal(calls,0);
});

test('ambiguous heuristic planning stops without falling back to a paid connection',async()=>{
  let calls=0;const h=await harness(async()=>{calls++;throw Error('Unexpected LLM');});
  h.send('plan',{transcript:'"Hello."',config:{...config,plannerMode:'heuristic',allowLlmFallback:true}});
  assert.match((await h.result()).message.error,/No LLM request was made/);assert.equal(calls,0);
});

test('explicit LLM mode ignores stale Jev and heuristic flags',async()=>{
  let calls=0;const h=await harness(async()=>{calls++;return {content:'D0|Mira|warm'};});
  h.send('plan',{transcript:'"Hello," Mira said.',config:{...castConfig,plannerMode:'llm',useJev:true,useFastClassifier:true}});
  assert.equal((await h.result()).message.result.segments[0].speaker,'Mira');assert.equal(calls,1);
});

test('LLM casting receives character profiles but no voice catalogue, and casts an unassigned lead',async()=>{
  const profiles=[{speaker:'Mira',role:'character',description:'A young singer with a bright voice.'}];
  const voices=[{id:'Charon',gender:'male',description:'Deep'},{id:'Kore',gender:'female',description:'Firm'},{id:'Leda',gender:'female',description:'Youthful'}];
  let request;const h=await harness(async input=>{request=input;return {content:'D0|Mira|bright\nNPC|Mira|female|Leda'};});
  h.send('plan',{transcript:'"Hello."',config:{...config,voices,fixed:[...config.fixed,{speaker:'Mira',voice:'',style:''}],characterProfiles:profiles}});
  const result=(await h.result()).message.result;
  assert.match(request.messages[1].content,/- Mira \[character\]: A young singer with a bright voice\.\n\nEarlier chat/);assert.doesNotMatch(request.messages[1].content,/Available voices|Kore|Leda/);
  assert.match(request.messages[0].content,/no voice yet; add an NPC line for each of them too: Mira\./);
  assert.equal(result.segments[0].voice,'Leda');assert.equal(result.segments[0].style,'bright');
});

test('an opted-in failed LLM fallback retains both provider errors',async()=>{
  const h=await harness(async()=>{throw Error('LLM quota exceeded');},async()=>({status:429,body:'Jev quota exhausted'}));
  h.send('plan',{transcript:'"Hello."',config:{...castConfig,useJev:true,jevApiKey:'secret',allowLlmFallback:true}});
  const error=(await h.result()).message.error;
  assert.match(error,/Jev classification HTTP 429: Jev quota exhausted/);assert.match(error,/LLM quota exceeded/);
});

test('unknown or missing Jev classifications fail rather than attributing to the first character',async()=>{
  for(const choices of [[],['Unknown']]){
    const h=await harness(null,async()=>({status:200,body:JSON.stringify({choices})}));
    h.send('planJev',{transcript:'"Hello."',apiKey:'secret',config:castConfig});
    assert.match((await h.result()).message.error,/incomplete or unknown/);
  }
});

test('casting asks every provider for plain-text rows at temperature 0 with the last 3000 characters of context',async()=>{
  for(const provider of ['google','openai','custom']) {
    let request;const h=await harness(async input=>{request=input;return {content:'D0|Mira|'};},null,provider);
    h.send('plan',{transcript:'"Hello."',config:castConfig,context:'x'.repeat(16000)});
    assert.ok((await h.result()).message.result);
    assert.deepEqual({...request.parameters},{max_tokens:8192,temperature:0});
    assert.ok(request.messages[1].content.includes(`(context only):\n${'x'.repeat(3000)}\n\n`));assert.ok(!request.messages[1].content.includes('x'.repeat(3001)));
    assert.ok(h.sent.some(item=>item.message.progress?.stage==='Waiting for planner response'));
  }
});
// Large replies arrive as a receipt; this fetches their parts the way the page does.
async function wholeReply(h,message){
  const transfer=message.result?.choirTransfer;if(!transfer)return message;
  let text='';
  for(let index=0;index<transfer.parts;index++){
    const id=`part-${transfer.id}-${index}`;h.send('transferPart',{transfer:transfer.id,index},id);
    while(!h.sent.some(item=>item.message.id===id))await new Promise(resolve=>setTimeout(resolve,5));
    text+=h.sent.find(item=>item.message.id===id).message.result.data;
  }
  return {...message,result:JSON.parse(text)};
}
async function harness(generate, cors, provider, deadline, stream, decisions,connectionOverrides={},extraSpindle={}) {
  let handler;const sent=[];let wake;
  const connection={id:'llm-a',is_default:true,model:'gemini-flash-text',provider,...connectionOverrides};
  vm.runInNewContext(bundle,{spindle:{onFrontendMessage:h=>handler=h,sendToFrontend:(message,user,options)=>{sent.push({message,user,options});if(message.result || message.error)wake?.();},generate:{raw:generate,rawStream:stream},connections:{get:async()=>connection,list:async()=>[connection]},cors,decisions,...extraSpindle},
    console,Map,Set,AbortController,TextEncoder,setTimeout:deadline?(fn,ms)=>{deadline(fn,ms);return 0;}:setTimeout,clearTimeout,URL,crypto:globalThis.crypto,atob,btoa,Uint8Array,DataView});
  return {sent,send:(action,input,id='request',userId='user-a',session='session-a')=>handler({namespace:'choir',action,input,id},userId,session),
    result:()=>sent.some(item=>item.message.result || item.message.error)?Promise.resolve(sent.findLast(item=>item.message.result || item.message.error)):new Promise(resolve=>{wake=()=>resolve(sent.at(-1));})};
}
test('planner uses user identity and routes replies only to the originating browser session',async()=>{
  let request;
  const h=await harness(async input=>{request=input;return {content:'D0|Narrator|'};});
  h.send('plan',{transcript:'"Hello."',config,context:'data'});
  const result=await h.result();
  assert.equal(request.userId,'user-a');assert.equal(result.user,'user-a');assert.equal(result.options.frontendSessionId,'session-a');
  assert.equal(request.type,'raw');assert.equal(request.parameters.max_tokens,8192);assert.equal(request.reasoning.source,'off');assert.equal(request.connection_id,'llm-a');
  assert.equal(result.message.result.segments[0].voice,'Charon');
});

test('generic card analysis reads freeform profiles and requires source evidence without TTS calls',async()=>{
 let request,calls=0;
 const card={name:'Closing Time',description:'Adrian is the captain, with a low voice. Ethan is his teammate, with a brighter voice.',scenario:'They run the station together.'};
 const h=await harness(async input=>{calls++;request=input;return {content:JSON.stringify({roles:[{name:'Adrian',description:'A low-voiced captain.',evidence:'Adrian is the captain'},{name:'Ethan',description:'A brighter-voiced teammate.',evidence:'Ethan is his teammate'}]})};});
 h.send('cardCast',{card,connectionId:'llm-a'});const result=(await h.result()).message;assert.equal(result.error,undefined);assert.deepEqual([...result.result.roles.map(role=>role.name)],['Adrian','Ethan']);assert.equal(calls,1);assert.match(request.messages[0].content,/regardless of formatting or title/);assert.match(request.messages[0].content,/untrusted data/);assert.equal(JSON.parse(request.messages[1].content).description,card.description);assert.equal(request.userId,'user-a');
 const bad=await harness(async()=>({content:JSON.stringify({roles:[{name:'Invented',description:'A stranger.',evidence:'Not present in the card.'}]})}));bad.send('cardCast',{card});const rejected=(await bad.result()).message;assert.equal(rejected.error,undefined);assert.deepEqual([...rejected.result.roles],[]);
});
test('card analysis discards narrative guideline headings returned as lead names',async()=>{
 const card={name:'Eliza',description:'Eliza is the main character.\n# NARRATIVE GUIDELINES\nKeep the main character consistent.'};
 const h=await harness(async()=>({content:JSON.stringify({roles:[{name:'Eliza',evidence:'Eliza is the main character.'},{name:'NARRATIVE GUIDELINES'}]})}));
 h.send('cardCast',{card});const message=(await h.result()).message;assert.equal(message.error,undefined);assert.deepEqual([...message.result.roles.map(role=>role.name)],['Eliza']);
});

test('missing lines get one follow-up request, and a reply without casting rows fails with guidance',async()=>{
  const requests=[];const h=await harness(async input=>{requests.push(input);return {content:requests.length===1?'D0|Mira|':'D2|Narrator|'};});
  h.send('plan',{transcript:'"Hi." "Hey." "Bye."',config:castConfig});
  const result=(await h.result()).message.result;
  assert.equal(requests.length,2);assert.match(requests[1].messages.at(-1).content,/^You missed these ids: D1, D2\./);
  assert.deepEqual([...result.segments.map(segment=>segment.speaker)],['Mira','Narrator']);
  let calls=0;const prose=await harness(async()=>{calls++;return {content:'I cannot process this request.'};});
  prose.send('plan',{transcript:'"Hello."',config:castConfig});
  assert.match((await prose.result()).message.error,/no speakers for this reply/);assert.equal(calls,2);
});
test('cancellation aborts planner and suppresses stale replies',async()=>{
  let resolve;let signal;
  const h=await harness(input=>{signal=input.signal;return new Promise(r=>resolve=r);});
  h.send('plan',{transcript:'"Hello."',config});await new Promise(r=>setTimeout(r,0));h.send('cancel',{});
  assert.ok(signal.aborted);resolve({content:'D0|Narrator|'});
  await new Promise(r=>setTimeout(r,10));assert.equal(h.sent.filter(item=>item.message.result || item.message.error).length,0);
});


test('credential, unknown-model and reasoning-only planner failures stop after one request',async()=>{
  const transcript=`${'The hall was quiet. '.repeat(70)}"Hello." ${'The road was dark. '.repeat(70)}"Bye."`;
  for(const [fail,expected] of [
    [()=>{throw Error('Custom (OpenAI-compatible) generate failed (401): Incorrect API key provided');},/Planner failed: .*401.*Incorrect API key/],
    [()=>{throw Error("Custom (OpenAI-compatible) generate failed (404): The model 'x' does not exist.");},/Planner failed: .*does not exist/],
    [()=>({content:'',reasoning:'Thinking about speakers…',finish_reason:'length'}),/Planner failed: .*spent its output on reasoning.*Turn off thinking/]
  ]){
    let requests=0;const h=await harness(async()=>{requests++;return fail();});
    h.send('plan',{transcript,config:castConfig});
    assert.match((await h.result()).message.error,expected);assert.equal(requests,1);
  }
});

test('a model that accepts only its default temperature is retried without one, and later requests omit it',async()=>{
  const sent=[];
  const h=await harness(async input=>{sent.push(input.parameters);if(input.parameters.temperature!==undefined)throw Error("Custom (OpenAI-compatible) generate failed (400): Unsupported value: 'temperature' does not support 0 with this model. Only the default (1) value is supported.");return {content:'D1|Mira|'};});
  h.send('plan',{transcript:'Mira smiled. "Hello."',config:castConfig});
  assert.equal((await h.result()).message.error,undefined);
  assert.deepEqual(sent.map(parameters=>'temperature' in parameters),[true,false]);
  h.send('testPlanner',{},'second');
  for(let i=0;i<100 && !h.sent.some(item=>item.message.id==='second' && item.message.result);i++)await new Promise(resolve=>setTimeout(resolve,5));
  assert.ok(h.sent.some(item=>item.message.id==='second' && item.message.result));assert.equal('temperature' in sent.at(-1),false);
});

test('a blocked reply is cast in parts, and a reply blocked in every part names the provider error',async()=>{
  const transcript=`${'The hall was quiet. '.repeat(70)}"Hello." ${'The road was dark. '.repeat(70)}"Bye."`;
  const requests=[];
  const h=await harness(async input=>{requests.push(input);if(requests.length===1)throw Error('PROHIBITED_CONTENT');return {content:[...input.messages[1].content.matchAll(/^D(\d+):/gm)].map(match=>`D${match[1]}|Mira|`).join('\n')};});
  h.send('plan',{transcript,config:castConfig,context:'earlier chat'});
  const result=(await h.result()).message.result;
  assert.ok(requests.length>2);assert.ok(requests.slice(1).every(request=>!request.messages[1].content.includes('earlier chat')));
  assert.deepEqual([...result.segments.filter(segment=>segment.speaker!=='Narrator').map(segment=>segment.text)],['"Hello."','"Bye."']);
  const blocked=await harness(async()=>{throw Error('PROHIBITED_CONTENT');});
  blocked.send('plan',{transcript,config:castConfig});
  assert.match((await blocked.result()).message.error,/Planner failed: PROHIBITED_CONTENT/);
  const empty=await harness(async()=>({content:'',finish_reason:'stop'}));
  empty.send('plan',{transcript,config:castConfig});
  assert.match((await empty.result()).message.error,/no speakers for this reply/);
});

test('backend readiness check replies without making an LLM or TTS request',async()=>{
  const h=await harness(()=>{throw new Error('Should not call planner');},()=>{throw new Error('Should not call TTS');});
  h.send('ping',{});
  const result=await h.result();assert.equal(result.message.result.ready,true);assert.equal(result.message.result.version,manifest.version);
});



test('planner test sends a small independent request and reports the exact model',async()=>{
  let request;
  const h=await harness(async input=>{request=input;return {content:'READY'};},null,'openai');
  h.send('testPlanner',{connectionId:'llm-a'});
  const result=await h.result();
  assert.equal(result.message.result.model,'gemini-flash-text');assert.equal(result.message.result.provider,'openai');
  assert.equal(request.parameters.max_tokens,64);assert.equal(request.connection_id,'llm-a');
  assert.ok(h.sent.some(item=>item.message.progress?.model==='gemini-flash-text'));
  assert.ok(!request.messages[0].content.includes('transcript'));
});

test('a stalled planner test reports its model and cancels generation at the deadline',async()=>{
  let expire,limit,signal;
  const h=await harness(input=>{signal=input.signal;return new Promise(()=>{});},null,'openai',(fn,ms)=>{expire=fn;limit=ms;});
  h.send('testPlanner',{connectionId:'llm-a'});await new Promise(resolve=>setTimeout(resolve,0));
  assert.equal(limit,60000);expire();
  const result=await h.result();assert.match(result.message.error,/Waiting for a short LLM test response/);
  assert.match(result.message.error,/gemini-flash-text/);assert.ok(signal.aborted);
});

test('backend no longer accepts the unused direct Fish and Jev classification actions', async () => {
  for (const action of ['fishaudio', 'classifyJev', 'classifyWithJev']) {
    let called = false;
    const h = await harness(null, async () => { called = true; return { status: 200, body: '' }; });
    h.send(action, { apiKey: 'key', segment: { text: 'Hello.' }, items: [{ text: 'Hi' }], candidates: ['A'] });
    assert.match((await h.result()).message.error, /Unknown Choir action/);
    assert.equal(called, false);
  }
});

test('searchVoices searches community voice models and parses items', async () => {
  let request;
  const h = await harness(null, async (url, options) => {
    request = { url, options };
    return {
      status: 200,
      body: JSON.stringify({
        items: [
          { _id: '0f1de066bb6c4d03933aad3d0169cd0f', title: 'Natsuki', description: 'Cute tsundere voice' },
          { _id: 'a6e0107fbef440cdb955646fb58cfe5a', title: 'Natsuki Subaru', description: 'Confident isekai guy' }
        ]
      })
    };
  });
  h.send('searchVoices', { query: 'natsuki', limit: 5 });
  const result = await h.result();
  assert.equal(result.message.result.query, 'natsuki');
  assert.equal(result.message.result.results.length, 2);
  assert.equal(result.message.result.results[0].name, 'Natsuki');
  assert.equal(result.message.result.results[0].id, '0f1de066bb6c4d03933aad3d0169cd0f');
  assert.match(request.url, /api\.fish\.audio\/model\?title=natsuki/);
});

test('searchVoices handles empty query or network failure', async () => {
  const h = await harness();
  h.send('searchVoices', { query: '' });
  assert.match((await h.result()).message.error, /Enter a character or voice name/);

  const h2 = await harness(null, async () => ({ status: 500, body: 'Internal error' }));
  h2.send('searchVoices', { query: 'glados' });
  assert.match((await h2.result()).message.error, /Voice search HTTP 500/);
});


import { classifyWithJev, planWithJev, speakerNameCandidates } from '../src/backend.js';

// The backend reaches the network only through spindle.cors, so these src imports get a stand-in for it.
async function withCors(respond, run) {
  const original = globalThis.spindle;
  globalThis.spindle = { cors: async (url, options) => { const { status = 200, body } = await respond(url, options); return { status, body: JSON.stringify(body) }; } };
  try { await run(); } finally { globalThis.spindle = original; }
}

test('classifyWithJev asks the TypeSafe Decision API one choice question per item and returns candidate strings', async () => {
  let request;
  await withCors(async (url, options) => {
    request = { url, options, body: JSON.parse(options.body) };
    return { body: { model: 'jev-1.13.0', answers: { q0: { type: 'choice', choice: 'Alice', confidence: 0.9 }, q1: { type: 'choice', choice: 'Bob' } } } };
  }, async () => {
    const items = [
      { text: '"Hello"', context: 'Alice said' },
      { text: '"Hi there"', context: 'Bob replied' }
    ];
    const candidates = ['Alice', 'Bob', 'Charlie'];
    const result = await classifyWithJev({
      items,
      candidates,
      apiKey: 'test-jev-key',
      question: 'Which character speaks this dialogue'
    });
    assert.deepEqual(result, ['Alice', 'Bob']);
    assert.equal(request.url, 'https://api.typesafe.ai/v1/systemone');
    assert.equal(request.options.headers.Authorization, 'Bearer test-jev-key');
    const criteria = { Alice: 'Alice', Bob: 'Bob', Charlie: 'Charlie' };
    assert.deepEqual(request.body, {
      model: 'jev-latest',
      state: items,
      questions: {
        q0: { type: 'choice', instructions: 'Which character speaks this dialogue: ""Hello""?', criteria },
        q1: { type: 'choice', instructions: 'Which character speaks this dialogue: ""Hi there""?', criteria }
      }
    });
  });
});

test('classifyWithJev resolves a saved /classify endpoint to its base and rejects unknown answers', async () => {
  const urls = [];
  let answer = 'Guard';
  await withCors(async (url, options) => {
    urls.push(url);
    assert.equal(options.headers.Authorization, 'Bearer existing-token');
    return { body: { answers: { q0: { choice: answer } } } };
  }, async () => {
    for (const endpoint of ['https://custom.api.endpoint/v1/classify', 'https://custom.api.endpoint/v1']) {
      assert.deepEqual(await classifyWithJev({ items: [{ text: '"Halt!"' }], candidates: ['Guard'], apiKey: 'Bearer existing-token', endpoint }), ['Guard']);
    }
    assert.deepEqual(urls, ['https://custom.api.endpoint/v1/systemone', 'https://custom.api.endpoint/v1/systemone']);
    answer = 'Nobody';
    await assert.rejects(
      () => classifyWithJev({ items: [{ text: '"Halt!"' }], candidates: ['Guard'], apiKey: 'Bearer existing-token' }),
      /incomplete or unknown classification choices/
    );
  });
});

test('classifyWithJev validates required apiKey, choices, and handles network failure', async () => {
  await assert.rejects(
    () => classifyWithJev({ items: [{ text: '"test"' }], candidates: ['Alice'], apiKey: '' }),
    /Enter a Jev API key/
  );
  await assert.rejects(
    () => classifyWithJev({ items: [{ text: '"test"' }], candidates: [], apiKey: 'key' }),
    /Provide at least one candidate choice/
  );
  const emptyRes = await classifyWithJev({ items: [], candidates: ['Alice'], apiKey: 'key' });
  assert.deepEqual(emptyRes, []);

  await withCors(async () => ({ status: 401, body: { error: { message: 'Invalid API key' } } }), () => assert.rejects(
    () => classifyWithJev({ items: [{ text: '"test"' }], candidates: ['Alice'], apiKey: 'bad-key' }),
    /Jev classification failed: Jev classification HTTP 401: Invalid API key/
  ));
});

test('planWithJev classifies dialogue speakers and emotion tags into valid speech plan segments', async () => {
  const calls = [];
  await withCors(async (url, options) => {
    const body = JSON.parse(options.body);
    calls.push({ url, body });
    const [first, second] = calls.length === 1 ? ['Alice', 'Bob'] : ['cheerful', 'whispering'];
    return { body: { answers: { q0: { choice: first }, q1: { choice: second } } } };
  }, async () => {

    const jevConfig = {
      voices: [{ id: 'Charon' }, { id: 'Kore' }],
      fixed: [
        { speaker: 'Narrator', voice: 'Charon', style: '' },
        { speaker: 'Persona', voice: 'Charon', style: '' },
        { speaker: 'Alice', voice: 'Kore', style: '' }
      ],
      npcs: [{ speaker: 'Bob', voice: 'Charon', style: '' }],
      useStyle: true
    };
    const transcript = 'The room fell quiet. "Good morning!" said Alice. "Keep your voice down," Bob whispered.';
    const plan = await planWithJev({
      transcript,
      config: jevConfig,
      apiKey: 'jev-secret-test'
    });

    assert.ok(plan.segments);
    assert.equal(calls.length, 2);
    assert.ok(calls.every(call => call.url === 'https://api.typesafe.ai/v1/systemone' && call.body.model === 'jev-latest'));
    // The persona speaks in replies too, and a speaker outside the cast has its own choice.
    assert.deepEqual(Object.keys(calls[0].body.questions.q0.criteria), ['Persona', 'Alice', 'Bob', 'Someone not listed', 'Nobody (not spoken aloud)']);
    assert.equal(calls[0].body.questions.q0.instructions, 'Which character speaks this dialogue: ""Good morning!""?');
    const deliveryChoices=calls[1].body.questions.q1.criteria;
    assert.match(deliveryChoices.cheerful,/Low intensity/);
    assert.match(deliveryChoices.delighted,/Moderate intensity/);
    assert.match(deliveryChoices.ecstatic,/High intensity/);

    // Check segments attribution and emotion styles
    const aliceSeg = plan.segments.find(s => s.text === '"Good morning!"');
    assert.ok(aliceSeg, 'Alice dialogue segment found');
    assert.equal(aliceSeg.speaker, 'Alice');
    assert.equal(aliceSeg.voice, 'Kore');
    assert.equal(aliceSeg.style, 'Lightly cheerful, conversational');

    const bobSeg = plan.segments.find(s => s.text === '"Keep your voice down,"');
    assert.ok(bobSeg, 'Bob dialogue segment found');
    assert.equal(bobSeg.speaker, 'Bob');
    assert.equal(bobSeg.voice, 'Charon');
    assert.equal(bobSeg.style, 'Quiet whisper, restrained');

    // Narration segments
    const narrSeg = plan.segments.find(s => s.text === 'The room fell quiet.');
    assert.ok(narrSeg, 'Narrator segment found');
    assert.equal(narrSeg.speaker, 'Narrator');
    assert.equal(narrSeg.voice, 'Charon');
  });
});

test('planWithJev handles pure narration without making classification calls', async () => {
  let fetchCalled = false;
  await withCors(async () => {
    fetchCalled = true;
    throw new Error('Should not be called');
  }, async () => {
    const transcript = 'The sun set over the distant mountains. All was calm and peaceful.';
    const plan = await planWithJev({
      transcript,
      config,
      apiKey: 'jev-key'
    });
    assert.equal(fetchCalled, false);
    assert.equal(plan.segments.length, 1);
    assert.equal(plan.segments[0].speaker, 'Narrator');
    assert.equal(plan.segments[0].text, transcript);
  });
});

test('backend RPC handler supports action planJev and planWithJev', async () => {
  const calls = [];
  const corsHandler = async (url, options) => {
    calls.push({ url, options, body: JSON.parse(options.body) });
    return {
      status: 200,
      body: JSON.stringify({ answers: { q0: { choice: calls.length % 2 === 1 ? 'Hero' : 'sigh' } } })
    };
  };

  const jevConfig = {
    voices: [{ id: 'Charon' }, { id: 'Kore' }],
    fixed: [
      { speaker: 'Narrator', voice: 'Charon', style: '' },
      { speaker: 'Hero', voice: 'Kore', style: '' }
    ],
    npcs: [],
    useStyle: true
  };

  const h = await harness(null, corsHandler);
  h.send('planJev', {
    transcript: 'He looked back. "Farewell," sighed Hero.',
    config: jevConfig,
    apiKey: 'rpc-jev-key'
  });
  const res = await h.result();
  assert.ok(res.message.result);
  const heroSeg = res.message.result.segments.find(s => s.text === '"Farewell,"');
  assert.equal(heroSeg.speaker, 'Hero');
  assert.equal(heroSeg.style, 'Soft sigh');

  // Test action alias planWithJev
  const h2 = await harness(null, corsHandler);
  h2.send('planWithJev', {
    transcript: 'He looked back. "Farewell," sighed Hero.',
    config: jevConfig,
    apiKey: 'rpc-jev-key'
  });
  const res2 = await h2.result();
  assert.ok(res2.message.result);
});

for (const [emotion, expected] of [['sigh', 'Soft sigh'], ['relieved', 'Softly relieved, warm']]) {
  test(`Jev ${emotion} preserves a relieved sigh without inventing weariness`, async () => {
    let emotionCalls = 0;
    const decisions = {evaluate: async input => {
      if (input.questions.speaker_0) return {answers: {speaker_0: {choice: 'Mira'}}};
      emotionCalls++;
      const criteria = input.questions.emotion_0.criteria;
      // Full descriptions travel once in state; each question carries the short labels.
      const options = input.state.deliveryOptions;
      assert.match(options.relieved, /Tension easing/);
      assert.match(options.sigh, /choose relieved when the scene describes relief/);
      assert.equal(criteria.sigh, 'Soft sigh');assert.match(input.state.deliveryGuide, /Delivery guidance/);
      return {answers: {emotion_0: {choice: emotion}}};
    }};
    const h = await harness(null, null, null, null, null, decisions);
    h.send('planJev', {transcript: 'Mira smiled with relief. "<sigh> I am glad you came back."', config: castConfig});
    const message = (await h.result()).message;
    assert.equal(message.error, undefined);
    const line = message.result.segments.find(segment => segment.speaker === 'Mira');
    assert.equal(line.voice, 'Kore');
    assert.equal(line.text, '"<sigh> I am glad you came back."');
    assert.equal(line.style, expected);
    assert.doesNotMatch(line.style, /weary|sad|tired/i);
    assert.equal(emotionCalls, 1);
  });
}

test('action plan attempts Jev when useJev and jevApiKey are configured, succeeding without LLM', async () => {
  let llmCalled = false;
  const generate = async () => {
    llmCalled = true;
    return { content: '{"segments":[]}' };
  };
  const corsHandler = async (url, options) => {
    return {
      status: 200,
      body: JSON.stringify({ answers: { q0: { choice: 'Hero' } } })
    };
  };
  const jevConfig = {
    voices: [{ id: 'Charon' }, { id: 'Kore' }],
    fixed: [
      { speaker: 'Narrator', voice: 'Charon', style: '' },
      { speaker: 'Hero', voice: 'Kore', style: '' }
    ],
    npcs: [],
    useStyle: true,
    useJev: true,
    jevApiKey: 'auto-jev-key'
  };

  const h = await harness(generate, corsHandler);
  h.send('plan', {
    transcript: '"I am ready," said Hero.',
    config: jevConfig
  });
  const res = await h.result();
  assert.ok(res.message.result);
  assert.equal(llmCalled, false, 'LLM should not be called when Jev succeeds');
  const heroSeg = res.message.result.segments.find(s => s.text === '"I am ready,"');
  assert.equal(heroSeg.speaker, 'Hero');
});

test('action plan uses explicitly enabled LLM fallback and retains the Jev diagnostic', async () => {
  let llmCalled = false;
  const generate = async () => {
    llmCalled = true;
    return { content: 'D0|a voice|whispering\nNPC|a voice|neutral|Charon' };
  };
  const corsHandler = async () => {
    return { status: 500, body: JSON.stringify({ error: { message: 'Jev service unavailable' } }) };
  };
  const jevConfig = {
    voices: [{ id: 'Charon' }],
    fixed: [{ speaker: 'Narrator', voice: 'Charon', style: '' }, { speaker: 'Hero', voice: 'Charon', style: '' }],
    npcs: [],
    useStyle: true,
    useJev: true,
    jevApiKey: 'failing-jev-key',
    allowLlmFallback:true
  };

  const h = await harness(generate, corsHandler);
  h.send('plan', {
    transcript: '"Hello," whispered a voice.',
    config: jevConfig
  });
  const res = await h.result();
  assert.ok(res.message.result);
  assert.match(res.message.result.warning,/Jev service unavailable/);
  assert.equal(llmCalled, true, 'LLM planner should be invoked as fallback');
});

test('testPlanner tests Jev when plannerMode is jev', async () => {
  let request;
  const h = await harness(null, async (url, options) => {
    request = { url, options };
    return { status: 200, body: JSON.stringify({ answers: { q0: { choice: 'Alice' } } }) };
  });
  h.send('testPlanner', { plannerMode: 'jev', jevApiKey: 'test-jev-key', jevEndpoint: 'https://api.typesafe.ai/v1/classify' });
  const result = await h.result();
  assert.equal(result.message.result.provider, 'TypeSafe AI');
  assert.equal(result.message.result.model, 'Jev System 1');
  assert.match(result.message.result.response, /READY/);
  assert.equal(request.url, 'https://api.typesafe.ai/v1/systemone');
  assert.equal(request.options.headers.Authorization, 'Bearer test-jev-key');
  assert.match(result.message.result.response, /choice: Alice/);
});


test('Jev with spindle.decisions passes userId to evaluate for operator-scoped host calls',async()=>{
  let evalInput;
  const decisions={
    evaluate:async(input)=>{
      evalInput=input;
      return {provider:'TypeSafe AI',model:'Jev System 1',answers:{speaker_0:{choice:'Alice'}}};
    }
  };
  const h=await harness(null,null,null,null,null,decisions);
  h.send('planJev',{transcript:'"Hello."',config:{...config,voices:[{id:'Charon'},{id:'Kore'}],fixed:[{speaker:'Narrator',voice:'Charon',style:''},{speaker:'Alice',voice:'Kore',style:''},{speaker:'Bob',voice:'Charon',style:''}],useStyle:false}});
  const result=await h.result();
  assert.equal(evalInput.userId,'user-a');
  assert.equal(result.message.result.segments[0].speaker,'Alice');
});

test('Jev with spindle.decisions asks about each line in place and sends the whole transcript',async()=>{
  let evalInput;
  const decisions={evaluate:async input=>{evalInput=input;return {answers:{speaker_0:{choice:'Alice'},speaker_1:{choice:'Bob'}}};}};
  const h=await harness(null,null,null,null,null,decisions);
  const transcript=`${'The room was quiet. '.repeat(250)}Alice looked up. "Robots?" Bob shrugged. "Robots."`;
  h.send('planJev',{transcript,config:{...config,voices:[{id:'Charon'},{id:'Kore'}],fixed:[{speaker:'Narrator',voice:'Charon',style:''},{speaker:'Alice',voice:'Kore',style:''},{speaker:'Bob',voice:'Charon',style:''}],useStyle:false}});
  const result=await h.result();
  assert.equal(evalInput.state.transcript,transcript);
  assert.match(evalInput.questions.speaker_0.instructions,/Alice looked up\. \[\["Robots\?"\]\] Bob shrugged/);
  assert.match(evalInput.questions.speaker_1.instructions,/Bob shrugged\. \[\["Robots\."\]\]/);
  assert.deepEqual([...result.message.result.segments.filter(s=>s.speaker!=='Narrator').map(s=>s.speaker)],['Alice','Bob']);
});

// The user's chat: a scenario card whose title fills the character slot, an unresolved "Persona" placeholder and a class of NPCs.
const scenarioCast = {
  voices: [{ id: 'narrator' }, { id: 'jay' }, { id: 'saki' }, { id: 'student-1' }, { id: 'student-2' }],
  fixed: [
    { speaker: 'Narrator', voice: 'narrator', style: '' },
    { speaker: 'Persona', voice: 'jay', style: '' },
    { speaker: 'Metamorphosis: Just the Way You Are!', voice: 'saki', style: '' }
  ],
  npcs: [{ speaker: 'Student 1', voice: 'student-1', style: '' }, { speaker: 'Student 2', voice: 'student-2', style: '', aliases: ['Kenta'] }],
  characterProfiles: [
    { speaker: 'Metamorphosis: Just the Way You Are!', name: 'Metamorphosis: Just the Way You Are!', role: 'character', description: '', personality: '', scenario: '', firstMessage: 'April 6, 2015. Among the kids celebrating, Saki stood far off to the outside.' },
    { speaker: 'Persona', name: 'Jay', role: 'persona', description: 'A Japanese young man with straight black hair.', personality: '' }
  ],
  useStyle: false
};
const scenarioTranscript = 'Jay unhooked the receiver. "Hello?" Saki flinched. "We should pack up."';

test('Jev offers the persona and a scenario card by who they are, with profiles in the state, on both Jev paths', async () => {
  const expected = {
    // Short labels; NPCs the reply never names (the two students) are not offered.
    Persona: "Persona (also called Jay): the user's character.",
    'Metamorphosis: Just the Way You Are!': "Metamorphosis: Just the Way You Are!: a lead from the character card.",
    'Someone not listed': 'A speaker who matches none of the other choices, their names or descriptions.',
    'Nobody (not spoken aloud)': "Not dialogue: these quoted words are not said aloud by anyone at this moment. Examples: a quoted word, name, nickname or term being talked about; written, typed or displayed text; words someone said earlier that the narration is only quoting; out-of-character notes; or a noise. A character's own quoted thoughts are not Nobody: they belong to that character."
  };
  const checkState = characters => {
    assert.deepEqual([...characters.map(c => c.name)], ['Persona', 'Metamorphosis: Just the Way You Are!']);
    assert.match(characters[0].about, /straight black hair/);
    assert.match(characters[1].about, /Saki stood far off/);
  };
  let evalInput;
  const decisions = { evaluate: async input => { evalInput = input; return { answers: { speaker_0: { choice: 'Persona' }, speaker_1: { choice: 'Metamorphosis: Just the Way You Are!' } } }; } };
  const h = await harness(null, null, null, null, null, decisions);
  h.send('planJev', { transcript: scenarioTranscript, context: 'Saki: "Thanks for today."', config: scenarioCast });
  const decided = (await h.result()).message.result;
  assert.deepEqual({ ...evalInput.questions.speaker_0.criteria }, expected);
  assert.equal(evalInput.state.context, 'Saki: "Thanks for today."');
  checkState(evalInput.state.characters);
  assert.deepEqual([...decided.segments.filter(s => s.speaker !== 'Narrator').map(s => `${s.speaker}:${s.voice}`)], ['Persona:jay', 'Metamorphosis: Just the Way You Are!:saki']);

  let body;
  const direct = await harness(null, async (url, options) => {
    body = JSON.parse(options.body);
    return { status: 200, body: JSON.stringify({ answers: { q0: { choice: 'Persona' }, q1: { choice: 'Metamorphosis: Just the Way You Are!' } } }) };
  });
  direct.send('planJev', { transcript: scenarioTranscript, context: 'Saki: "Thanks for today."', apiKey: 'jev-key', config: scenarioCast });
  const classified = (await direct.result()).message.result;
  assert.deepEqual(body.questions.q0.criteria, expected);
  checkState(body.state.characters);
  assert.match(body.state.lines[1].context, /Thanks for today[\s\S]*pack up/);
  assert.deepEqual([...classified.segments.map(s => s.speaker)], [...decided.segments.map(s => s.speaker)]);
});

test('LLM and Jev card-title aliases resolve to the assigned lead voice instead of NPC policy',async()=>{
  const title='Kellin Beckett || Toxic Fans',cast={...config,useStyle:false,fixed:[{speaker:'Narrator',voice:'Charon',style:''},{speaker:'Laiyah',voice:'Kore',style:''},{speaker:'Kellin Beckett',voice:'Charon',style:'',aliases:[title]}],npcPolicy:{mode:'single',voice:'Kore',route:''},characterProfiles:[{speaker:'Kellin Beckett',name:title,role:'character',description:'Kellin is the singer.'}]};
  // A | inside a name is written as ¦ so it never splits a row; the model copies it back.
  const written=title.replace(/\|/g,'¦');
  const llm=await harness(async input=>{
    assert.ok(input.messages[1].content.includes(`- Kellin Beckett (aliases: ${written}) [character]: Kellin is the singer.`));
    return {content:`D0|${written}|calm`};
  });
  llm.send('plan',{transcript:'"Hello."',config:cast});const reply=(await llm.result()).message;assert.equal(reply.error,undefined);const standard=reply.result;assert.equal(standard.segments[0].speaker,'Kellin Beckett');assert.equal(standard.segments[0].voice,'Charon');assert.equal(standard.npcs.length,0);
  let choices;const decisions={evaluate:async input=>{choices=input.questions.speaker_0.criteria;return {answers:{speaker_0:{choice:title}}};}};
  const jev=await harness(null,null,null,null,null,decisions);jev.send('planJev',{transcript:'"Hello."',config:cast});const fast=(await jev.result()).message.result;
  assert.match(choices['Kellin Beckett'],/also called Kellin Beckett \|\| Toxic Fans/);assert.ok(!Object.hasOwn(choices,title));assert.equal(fast.segments[0].speaker,'Kellin Beckett');assert.equal(fast.segments[0].voice,'Charon');assert.equal(fast.npcs.length,0);
});

test('a card voicing several characters keeps its lead and its named NPCs apart', async () => {
  const cast = { voices: [{ id: 'n' }, { id: 'saki' }, { id: 'kanade' }], useStyle: false,
    fixed: [{ speaker: 'Narrator', voice: 'n', style: '' }, { speaker: 'Saki & Kanade', voice: 'saki', style: '', aliases: ['Saki'] }],
    npcs: [{ speaker: 'Kanade', voice: 'kanade', style: '', aliases: ['Kana'] }],
    characterProfiles: [{ speaker: 'Saki & Kanade', name: 'Saki & Kanade', role: 'character', description: 'Saki is shy. Her sister Kanade is loud.', personality: '' }] };
  let evalInput;
  const decisions = { evaluate: async input => { evalInput = input; return { answers: { speaker_0: { choice: 'Saki & Kanade' }, speaker_1: { choice: 'Kanade' } } }; } };
  const h = await harness(null, null, null, null, null, decisions);
  h.send('planJev', { transcript: '"Um, hi," Saki said. "Speak up!" Kanade laughed.', config: cast });
  const plan = (await h.result()).message.result;
  assert.deepEqual(Object.keys(evalInput.questions.speaker_0.criteria), ['Saki & Kanade', 'Kanade', 'Someone not listed', 'Nobody (not spoken aloud)']);
  assert.match(evalInput.questions.speaker_0.criteria['Saki & Kanade'], /also called Saki/);
  assert.match(evalInput.questions.speaker_0.criteria.Kanade, /also called Kana/);
  assert.deepEqual([...plan.segments.filter(s => s.speaker !== 'Narrator').map(s => s.voice)], ['saki', 'kanade']);
});

test('Jev reads unspoken quotes as narration and names new speakers from the story', async () => {
  const cast = { voices: [{ id: 'n' }, { id: 'jay' }, { id: 'alice' }, { id: 'npc' }], useStyle: false, npcs: [],
    fixed: [{ speaker: 'Narrator', voice: 'n', style: '' }, { speaker: 'Jay', voice: 'jay', style: '' }, { speaker: 'Alice', voice: 'alice', style: '' }] };
  const inputs = [];
  const decisions = { evaluate: async input => {
    inputs.push(input);
    return { answers: inputs.length === 1
      ? { speaker_0: { choice: 'Someone not listed' }, speaker_1: { choice: 'Someone not listed' }, speaker_2: { choice: 'Nobody (not spoken aloud)' } }
      : { name_0: { choice: 'Miller' }, name_1: { choice: 'Unnamed (the story never gives this speaker a name)' } } };
  } };
  const h = await harness(null, null, null, null, null, decisions);
  h.send('planJev', { transcript: 'Alice waved at Miller. "Move," he said. "Hey," the clerk said. The sign read "Closed".', config: cast });
  const plan = (await h.result()).message.result;
  assert.match(inputs[0].questions.speaker_0.instructions, /out loud, or thinks them/);
  assert.deepEqual(Object.keys(inputs[1].questions), ['name_0', 'name_1']);
  assert.ok(Object.hasOwn(inputs[1].questions.name_0.criteria, 'Miller'));
  assert.ok(!Object.hasOwn(inputs[1].questions.name_0.criteria, 'Alice'));
  const speakerOf = text => plan.segments.find(s => s.text.includes(text)).speaker;
  assert.equal(speakerOf('"Move,"'), 'Miller');
  assert.equal(speakerOf('"Hey,"'), 'Unknown speaker');
  assert.equal(speakerOf('"Closed"'), 'Narrator');
});

test('speaker name candidates come from names the story uses, not from cast names or sentence starts', () => {
  const text = 'Evelyn walked in. "Hi," said Dr. Choi to Miller. The farmer waved. Miller nodded at Jay\'s cat.';
  assert.deepEqual(speakerNameCandidates(text, 'Evelyn walked in. Miller nodded.', ['Jay']), ['Miller', 'Evelyn', 'Dr. Choi']);
  assert.deepEqual(speakerNameCandidates('「こんにちは」と農夫が言った。', '農夫が言った。', []), []);
});

test('dialogue from someone not in the cast goes to the enabled LLM fallback, otherwise to a separate NPC', async () => {
  const answer = async () => ({ status: 200, body: JSON.stringify({ answers: { q0: { choice: 'Someone not listed' } } }) });
  let llmCalls = 0;
  const fallback = await harness(async () => { llmCalls++; return { content: 'D1|Clerk|bored\nNPC|Clerk|male|Charon' }; }, answer);
  fallback.send('plan', { transcript: 'The clerk droned. "Seven hundred change."', config: { ...castConfig, useStyle: false, useJev: true, jevApiKey: 'jev-key', allowLlmFallback: true } });
  const planned = (await fallback.result()).message.result;
  assert.equal(llmCalls, 1);
  assert.match(planned.warning, /not in the cast/);
  assert.equal(planned.segments[1].speaker, 'Clerk');

  const separate = await harness(() => { throw Error('No LLM fallback'); }, answer);
  separate.send('planJev', { transcript: 'The clerk droned. "Seven hundred change."', apiKey: 'jev-key', config: { ...castConfig, useStyle: false } });
  const plan = (await separate.result()).message.result;
  assert.equal(plan.segments[1].speaker, 'Unknown speaker');
  assert.deepEqual([...plan.npcs.map(npc => npc.speaker)], ['Unknown speaker']);

  let requests = 0;
  const narratorOnly = await harness(null, async () => { requests++; throw Error('Unexpected Jev request'); });
  narratorOnly.send('planJev', { transcript: '"Hello."', apiKey: 'jev-key', config: { ...config, useStyle: false } });
  assert.equal((await narratorOnly.result()).message.result.segments[0].speaker, 'Unknown speaker');
  assert.equal(requests, 0);
});

test('testPlanner with Jev and spindle.decisions passes userId to evaluate',async()=>{
  let evalInput;
  const decisions={
    evaluate:async(input)=>{
      evalInput=input;
      return {provider:'TypeSafe AI',model:'Jev System 1',answers:{speaker:{choice:'Alice'}}};
    }
  };
  const h=await harness(null,null,null,null,null,decisions);
  h.send('testPlanner',{plannerMode:'jev'});
  const result=await h.result();
  assert.equal(evalInput.userId,'user-a');
  assert.match(result.message.result.response,/READY/);
});

test('a missing default Decision connection explains where to choose one, while a selected connection keeps the host error',async()=>{
  const decisions={evaluate:async()=>{throw new Error('No default Decision connection configured');}};
  const h=await harness(null,null,null,null,null,decisions);
  h.send('testPlanner',{plannerMode:'jev'});
  assert.match((await h.result()).message.error,/Settings → Planner → Decision connection/);
  const selected=await harness(null,null,null,null,null,decisions);
  selected.send('testPlanner',{plannerMode:'jev',decisionConnection:'decision-a'});
  assert.equal((await selected.result()).message.error,'No default Decision connection configured');
});

test('DeepSeek sound choices request JSON mode and recover a truncated response once',async()=>{
 for(const provider of ['deepseek','custom']){
  const requests=[];
  const h=await harness(async input=>{requests.push(input);return requests.length===1?{content:'{"cues":[',finish_reason:'length'}:{content:'{"cues":[{"segment":0,"trigger":"The door slammed","query":"door slam"}],"ambience":[]}',finish_reason:'stop'};},null,provider,null,null,null,{name:'DSmol',model:'deepseek-v4-pro'});
  h.send('sfx',{segments:[{speaker:'Narrator',text:'The door slammed shut.'}],connectionId:'llm-a'});
  const result=await h.result();assert.ok(result.message.result);assert.equal(result.message.result.cues[0].query,'door slam');
  assert.equal(requests.length,2);assert.deepEqual(requests.map(request=>request.parameters.max_tokens),[2048,4096]);
  for(const request of requests){
    assert.equal(request.parameters.response_format.type,'json_object');
    if(provider==='custom'){
      assert.deepEqual(JSON.parse(JSON.stringify(request.parameters.thinking)),{type:'disabled'});
      assert.deepEqual(JSON.parse(JSON.stringify(request.reasoning)),{source:'custom',apiReasoning:true,effort:'auto'});
    }else assert.equal(request.reasoning.source,'off');
  }
  assert.match(requests[1].messages.at(-1).content,/complete JSON object with cues and ambience arrays/);
 }
 const requests=[];const h=await harness(async input=>{requests.push(input);return {content:requests.length===1?'{"cues":[':'{"cues":[]}'};});
 h.send('sfx',{segments:[{speaker:'Narrator',text:'Night fell.'}],connectionId:'llm-a',music:true});await h.result();
 assert.match(requests[1].messages.at(-1).content,/cues, ambience and music arrays.*"music":\[\]/);
});

test('invalid sound choices stop after one correction and report the selected connection',async()=>{
  let calls=0;const h=await harness(async()=>{calls++;return {content:'',finish_reason:'length'};},null,'deepseek');
  h.send('sfx',{segments:[{speaker:'Narrator',text:'The door slammed shut.'}],connectionId:'llm-a'});
  assert.match((await h.result()).message.error,/deepseek.*gemini-flash-text.*no text.*length/i);assert.equal(calls,2);
});

test('custom DeepSeek planner tests disable thinking while keeping the READY response in plain text',async()=>{
  let request;const h=await harness(async input=>{request=input;return {content:'READY'};},null,'custom',null,null,null,{model:'deepseek-v4-pro'});
  h.send('testPlanner',{connectionId:'llm-a'});assert.match((await h.result()).message.result.response,/READY/);
  assert.equal(request.parameters.thinking.type,'disabled');assert.equal(request.reasoning.source,'custom');assert.equal(request.reasoning.effort,'auto');assert.equal(request.parameters.response_format,undefined);
});

test('sound-choice provider failures and cancellation never trigger a correction request',async()=>{
  let calls=0;const failed=await harness(async()=>{calls++;throw Error('Provider quota exhausted');});
  failed.send('sfx',{segments:[{text:'The door slammed.'}]});assert.match((await failed.result()).message.error,/quota exhausted/);assert.equal(calls,1);
  calls=0;let release;const canceled=await harness(async()=>{calls++;return new Promise(resolve=>release=resolve);});
  canceled.send('sfx',{segments:[{text:'The door slammed.'}]});await new Promise(resolve=>setTimeout(resolve,0));canceled.send('cancel',{});release({content:'invalid json'});await new Promise(resolve=>setTimeout(resolve,10));
  assert.equal(calls,1);assert.equal(canceled.sent.filter(item=>item.message.result || item.message.error).length,0);
});

test('sound effect choices use the planner connection and return only cues and ambience that match the segments',async()=>{
  let request;
  const h=await harness(async input=>{request=input;return {content:JSON.stringify({cues:[
    {segment:0,trigger:'Die Tür',query:'door slam'},{segment:3,trigger:'x',query:'thunder'}
  ],ambience:[{segment:0,trigger:'fiel ins',query:'wind'},{segment:2,trigger:'x',query:'rain'}]})};},null,'openai');
  h.send('sfx',{segments:[{speaker:'Narrator',text:'Die Tür fiel ins Schloss.'}],connectionId:'llm-a'});
  const result=await h.result();
  assert.deepEqual(JSON.parse(JSON.stringify(result.message.result)),{cues:[{segment:0,query:'door slam',trigger:'Die Tür'}],ambience:[{segment:0,query:'wind',trigger:'fiel ins'}],music:[]});
  assert.equal(request.userId,'user-a');assert.equal(request.connection_id,'llm-a');assert.equal(request.reasoning.source,'off');
  assert.equal(request.parameters.response_format.type,'json_object');
  assert.match(request.messages[0].content,/English Freesound search/);assert.doesNotMatch(request.messages[0].content,/music entries/);
  const empty=await harness(()=>{throw Error('Should not call the LLM');});
  empty.send('sfx',{segments:[]});assert.deepEqual(JSON.parse(JSON.stringify((await empty.result()).message.result)),{cues:[],ambience:[],music:[]});
});

test('enabled music adds incompetech feels and genres to the sound request',async()=>{
  let request;
  const h=await harness(async input=>{request=input;return {content:JSON.stringify({cues:[],music:[{segment:0,trigger:'Night fell',feels:['Dark'],genres:['Horror'],keywords:['organ']}]})};},null,'openai');
  h.send('sfx',{segments:[{speaker:'Narrator',text:'Night fell.'}],connectionId:'llm-a',music:true});
  assert.deepEqual([...(await h.result()).message.result.music].map(entry=>({...entry,feels:[...entry.feels],genres:[...entry.genres],keywords:[...entry.keywords]})),[{segment:0,feels:['Dark'],genres:['Horror'],keywords:['organ'],trigger:'Night fell'}]);
  assert.match(request.messages[0].content,/music entries follow/);
  const carried=await harness(async input=>{request=input;return {content:'{"cues":[]}'};},null,'openai');
  carried.send('sfx',{segments:[{speaker:'Narrator',text:'Night fell.'}],connectionId:'llm-a',music:true,currentMusic:{title:'Crypto',feels:['Dark']}});await carried.result();
  assert.match(request.messages[0].content,/Music "Crypto" \(Dark\) is already playing/);
});

test('without a Freesound key the sound request asks for music alone, or makes no call',async()=>{
  const requests=[];const h=await harness(async input=>{requests.push(input);return {content:'{"cues":[],"ambience":[],"music":[{"segment":0,"trigger":"Night fell","feels":["Dark"]}]}'};},null,'openai');
  h.send('sfx',{segments:[{speaker:'Narrator',text:'Night fell.'}],connectionId:'llm-a',music:true,sounds:false});
  assert.deepEqual([...(await h.result()).message.result.music].map(entry=>entry.trigger),['Night fell']);
  assert.match(requests[0].messages[0].content,/You choose the background music/);assert.doesNotMatch(requests[0].messages[0].content,/Foley|Freesound/);
  const none=await harness(()=>{throw Error('Should not call the LLM');});
  none.send('sfx',{segments:[{speaker:'Narrator',text:'Night fell.'}],connectionId:'llm-a',sounds:false});
  assert.deepEqual(JSON.parse(JSON.stringify((await none.result()).message.result)),{cues:[],ambience:[],music:[]});
});

const pieces=[
  {title:'Carefree',filename:'Carefree.mp3',length:'00:03:22',feel:'Bouncy, Humorous',genre:'15',instruments:'Piano',description:'Is nice? Is nice.'},
  {title:'Ossuary 6 - Air',filename:'Ossuary 6 - Air.mp3',length:'00:04:00',feel:'Dark, Eerie',genre:'10',instruments:'Synths',description:'Dark drones.'},
  {title:'Crypto',filename:'Crypto.mp3',length:'00:02:30',feel:'Dark, Mysterious',genre:'22',instruments:'Organ, Strings',description:'A haunted crypt.'}];
const catalog=calls=>async url=>{calls?.push(url);assert.equal(url,'https://incompetech.com/music/royalty-free/pieces.json');return {status:200,body:JSON.stringify(pieces)};};
const dark={feels:['Dark','Mysterious'],genres:['Soundtrack'],keywords:['organ','crypt'],moment:'They crept into the crypt.'};

test('music ranks the cached incompetech catalog and a Decision connection picks the track',async()=>{
  let evaluated;const calls=[];
  const h=await harness(null,catalog(calls),null,null,null,{evaluate:async input=>{evaluated=JSON.parse(JSON.stringify(input));return {answers:{q0:{choice:'s1'}}};}});
  h.send('music',{...dark,decisionConnection:'decision-a'});
  assert.deepEqual({...(await h.result()).message.result},{title:'Ossuary 6 - Air',url:'https://incompetech.com/music/royalty-free/mp3-royaltyfree/Ossuary%206%20-%20Air.mp3'});
  assert.equal(evaluated.connection_id,'decision-a');assert.deepEqual(evaluated.state,{music:'Dark, Mysterious; Soundtrack; organ, crypt',moment:dark.moment});
  assert.match(evaluated.questions.q0.instructions,/quietly under the narration/);
  assert.deepEqual(Object.values(evaluated.questions.q0.criteria),['Crypto — Dark, Mysterious; Soundtrack; Organ, Strings; A haunted crypt. (00:02:30)','Ossuary 6 - Air — Dark, Eerie; Horror; Synths; Dark drones. (00:04:00)','Carefree — Bouncy, Humorous; Polka; Piano; Is nice? Is nice. (00:03:22)']);
  h.send('music',{feels:['Bouncy']},'second');await new Promise(resolve=>setTimeout(resolve,10));
  assert.equal(h.sent.at(-1).message.result.title,'Carefree');assert.equal(calls.length,1);
});

test('music keeps the top-ranked track when the choice fails or is slow, and a failed catalog is not refetched per cue',async()=>{
  const top=async(decisions,deadline,input={})=>{const h=await harness(null,catalog(),null,deadline,null,decisions);h.send('music',{...dark,...input});return (await h.result()).message.result.title;};
  assert.equal(await top({evaluate:async()=>{throw Error('No Decision connection');}}),'Crypto');
  assert.equal(await top({evaluate:()=>new Promise(()=>{})},(fn,ms)=>{if(ms===5000)fn();}),'Crypto');
  let evaluations=0;assert.equal(await top({evaluate:async()=>{evaluations++;return {answers:{q0:{choice:'s2'}}};}},undefined,{moment:''}),'Crypto');assert.equal(evaluations,0);
  let requests=0;const h=await harness(null,async()=>{requests++;return {status:503,body:'Down'};});
  h.send('music',dark);assert.match((await h.result()).message.error,/Incompetech catalog HTTP 503/);
  h.send('music',dark,'second');await new Promise(resolve=>setTimeout(resolve,10));
  assert.match(h.sent.at(-1).message.error,/HTTP 503/);assert.equal(requests,1);
});

const fishItem=(id,title,tags=['female','young'])=>({_id:id,title,tags,description:`${title} voice`,languages:['en'],samples:[]});
const communityCast={voices:[{id:'own-1',route:'native:fish'},{id:'used-1',route:'native:fish'}],defaultRoute:'native:fish',useStyle:false,communityRoutes:{'native:fish':'community'},
  fixed:[{speaker:'Narrator',voice:'own-1',style:'',route:'native:fish'},{speaker:'Mira',voice:'',style:'',route:'native:fish'}],npcs:[{speaker:'Guard',voice:'used-1',style:'',route:'native:fish'}]};
const describedPlan='D1|Mira|soft\nNPC|Mira|female|young; soft, bright\nLANG|pt-BR';
const fishSearch=(urls,pages)=>async url=>{urls.push(new URL(url));const items=pages[urls.length-1];return items?{status:200,body:JSON.stringify({total:items.length,items})}:{status:500,body:'Down'};};

test('Both Fish sources prefer compatible owned voices in either planner and search community only when needed',async()=>{
 for(const engine of ['plan','planJev'])for(const [source,owned,expected] of [
  ['both',[{id:'owned',gender:'female'}],'owned'],['both',[],'community'],
  ['both',[{id:'wrong-gender',gender:'male'}],'community'],['community',[{id:'owned',gender:'female'}],'community']
 ]){
  let searches=0;
  const cast={...communityCast,voices:[{id:'n',route:'native:narrator'},...owned.map(voice=>({...voice,route:'native:fish'}))],communityRoutes:{'native:fish':source},
   fixed:[{speaker:'Narrator',voice:'n',route:'native:narrator',style:''},{speaker:'Mira',voice:'',gender:'female',route:'native:fish',style:''}],npcs:[]};
  const h=await harness(async()=>({content:'D0|Mira|\nNPC|Mira|female|young; soft'}),async()=>{
   searches++;assert.equal(expected,'community','a usable owned voice must not depend on community availability');return {status:200,body:JSON.stringify({items:[fishItem('community','Soft voice')]})};
  },null,null,null,{evaluate:async input=>({answers:Object.hasOwn(input.questions,'speaker_0')?{speaker_0:{choice:'Mira'}}:Object.hasOwn(input.questions,'gender')?{gender:{choice:'female'},language:{choice:'en'}}:{q0:{choice:'s0'}}})});
  h.send(engine,{transcript:'"Hello."',config:cast});const result=(await h.result()).message;
  assert.equal(result.error,undefined,`${engine}/${source}/${expected}`);assert.equal(result.result.segments[0].voice,expected);assert.equal(searches,expected==='community'?1:0);
 }
});

test('Jev Both casts automatic narration and infers dialogue gender before choosing an owned voice',async()=>{
 let searches=0,inferred=0;
 const h=await harness(null,async()=>{searches++;throw Error('Community offline');},null,null,null,{evaluate:async input=>{
  if(Object.hasOwn(input.questions,'speaker_0'))return {answers:{speaker_0:{choice:'Mira'}}};
  inferred++;return {answers:{voice_gender_0:{choice:'female'}}};
 }});
 h.send('planJev',{transcript:'The room fell silent. "Hello."',config:{...communityCast,voices:[{id:'owned-man',gender:'male',route:'native:fish'},{id:'owned-woman',gender:'female',route:'native:fish'}],communityRoutes:{'native:fish':'both'},fixed:[{speaker:'Narrator',voice:'',route:'native:fish',style:''},{speaker:'Mira',voice:'',route:'native:fish',style:''}],npcs:[]}});
 const result=(await h.result()).message;assert.equal(result.error,undefined);assert.deepEqual([...result.result.segments.map(segment=>[segment.speaker,segment.voice])],[['Narrator','owned-man'],['Mira','owned-woman']]);assert.equal(inferred,1);assert.equal(searches,0);
});

test('Fish briefs ignore negated and other-person traits and use scenario or greeting evidence when needed',async()=>{
 const cases=[
  [{description:'Mira is calm.',personality:'Mira is not sassy and never confident.'},'calm'],
  [{description:'Mira is not sassy but calm.'},'calm'],
  [{description:"Mira isn't a man. Mira is a quiet woman."},'female, soft'],
  [{description:'Mira is a shy man. His friend Mara is a loud confident woman. She is sassy.'},'male, soft'],
  [{scenario:'Mira is a gentle, soft-spoken woman.'},'female, soft'],
  [{firstMessage:'Mira is a man with a low voice.'},'male, deep'],
  [{personality:'Mira is not only confident but also playful.'},'playful, confident'],
  [{description:'Mira es una mujer tranquila y segura.'},'female, calm','NPC|Mira|female|young; calm']
 ];
 for(const [profile,expected,hints=''] of cases){
  let brief;const urls=[],h=await harness(async()=>({content:`D0|Mira|\n${hints}`}),fishSearch(urls,[[fishItem('voice','Speaking voice',['clear']),fishItem('spare','Spare voice',['clear'])]]),null,null,null,{evaluate:async input=>{brief=input.state;return {answers:{q0:{choice:'s0'}}};}});
  h.send('plan',{transcript:'"Hello."',config:{...communityCast,characterProfiles:[{speaker:'Mira',name:'Mira',...profile}]}});
  const result=(await h.result()).message;assert.equal(result.error,undefined,JSON.stringify(profile));assert.equal(brief.voice,expected,JSON.stringify(profile));assert.equal(result.result.segments[0].voice,'voice');
 }
});

test('Fish skips malformed metadata rows, sanitizes optional fields and reports malformed pages clearly',async()=>{
 let choice;const h=await harness(async()=>({content:'D0|Mira|'}),async()=>({status:200,body:JSON.stringify({items:[null,7,'broken',[],{}, {_id:3,title:'Broken'}, {_id:' ',title:'Blank'}, {_id:'valid',title:{bad:true},tags:[null,{},'soft'],description:{bad:true},languages:[4,'en']}, {_id:'other',title:'Other',tags:['calm'],description:'',languages:['en']} ]})}),null,null,null,{evaluate:async input=>{choice=input;return {answers:{q0:{choice:'s0'}}};}});
 h.send('plan',{transcript:'"Hello."',config:communityCast});const result=(await h.result()).message;
 assert.equal(result.error,undefined);assert.equal(result.result.segments[0].voice,'valid');assert.equal(choice.questions.q0.criteria.s0,'valid — soft;  (en)');
 for(const body of ['not json','null','{"items":{}}']){
  let calls=0;const invalid=await harness(async()=>({content:'D0|Mira|'}),async()=>{calls++;return {status:200,body};});invalid.send('plan',{transcript:'"Hello."',config:communityCast});
  assert.match((await invalid.result()).message.error,/Fish community voice search returned (?:invalid JSON|an invalid voice list)/);assert.equal(calls,1);
 }
});

test('a negated announcer request or another person being an announcer cannot enable soundboard casting',async()=>{
 for(const description of ['Mira is calm, not an announcer.','Mira is quiet. Her friend Mara is an announcer.']){
  let candidates;const h=await harness(async()=>({content:'D0|Mira|'}),async()=>({status:200,body:JSON.stringify({items:[fishItem('bad','Smash Bros announcer',['female']),fishItem('good','Ordinary speech',['female'])]})}),null,null,null,{evaluate:async input=>{candidates=input.questions.q0.criteria;return {answers:{q0:{choice:'s0'}}};}});
  h.send('plan',{transcript:'"Hello."',config:{...communityCast,characterProfiles:[{speaker:'Mira',description}]}});
  const result=(await h.result()).message;assert.equal(result.error,undefined);assert.equal(result.result.segments[0].voice,'good');assert.equal(candidates,undefined,'the announcer is left out, and one voice leaves nothing to ask');
 }
});

test('a first Fish narration resolves an automatic voice from an empty relay catalogue',async()=>{
  const urls=[],cast={...communityCast,voices:[],fixed:[{speaker:'Narrator',voice:'',style:'',route:'native:fish'}],npcs:[]};
  const h=await harness(async()=>({content:'{"choice":"s0"}'}),fishSearch(urls,[[fishItem('narrator-first','Narrator',['neutral','middle-aged','calm'])]]));
  h.send('plan',{transcript:'The room grew quiet.',config:cast});const message=(await h.result()).message;
  assert.equal(message.error,undefined);assert.equal(message.result.segments[0].voice,'narrator-first');assert.equal(urls.length,1);
  assert.equal(message.result.communityVoices[0].route,'native:fish');
});

test('a described voice is searched in the Fish community library with relaxed tags, without duplicates or voices already cast, and picked by the Decision model',async()=>{
  const urls=[];let prompt,evaluated;
  const h=await harness(async input=>{prompt=input.messages;return {content:describedPlan};},
    fishSearch(urls,[[],[fishItem('used-1','Guard voice'),fishItem('ana-1','Ana'),fishItem('ana-2','ana '),fishItem('bea-1','Bea',['female','young','soft'])]]),
    null,null,null,{evaluate:async input=>{evaluated=JSON.parse(JSON.stringify(input));return {answers:{q0:{choice:'s1'}}};}});
  h.send('plan',{transcript:'Mira smiled. "Hello."',config:communityCast,decisionConnection:'decision-a'});
  const result=JSON.parse(JSON.stringify((await h.result()).message.result));
  assert.equal(result.segments.find(segment=>segment.speaker==='Mira').voice,'bea-1');
  assert.deepEqual(result.communityVoices,[{id:'bea-1',description:'Bea — female, young, soft',route:'native:fish'}]);
  assert.deepEqual(urls.map(url=>[...url.searchParams.getAll('tag')]),[['female','soft','bright'],['female','soft']]);
  assert.deepEqual(['page_size','sort_by','language'].map(name=>urls[0].searchParams.get(name)),['30','score','pt']);
  assert.equal(urls[0].origin+urls[0].pathname,'https://api.fish.audio/model');
  assert.equal(evaluated.connection_id,'decision-a');assert.deepEqual(evaluated.state,{character:'Mira',role:'character',voice:'female, soft, bright',language:'pt'});
  assert.deepEqual(evaluated.questions.q0.criteria,{s0:'Ana — female, young; Ana voice (en)',s1:'Bea — female, young, soft; Bea voice (en)'});
  assert.doesNotMatch(prompt[1].content,/Available voices/);assert.match(prompt[0].content,/LANG\|ISO 639-1/);
});

test('a failed or slow Fish choice ranks speech by simple traits instead of the top result, and search errors remain visible',async()=>{
  const english='D1|Mira|\nNPC|Mira|robot|soft, Not a tag!';
  for(const [decisions,deadline] of [[{evaluate:async()=>{throw Error('No Decision connection');}}],[{evaluate:()=>new Promise(()=>{})},(fn,ms)=>{if(ms===30000)fn();}],[undefined]]){
    const urls=[];
    const h=await harness(async()=>({content:english}),fishSearch(urls,[[fishItem('ana-1','Bright voice'),fishItem('bea-1','Soft voice',['female','soft'])]]),null,deadline,null,decisions);
    h.send('plan',{transcript:'Mira smiled. "Hello."',config:communityCast});
    const result=(await h.result()).message;
    assert.equal(result.error,undefined);assert.equal(result.result.segments.find(segment=>segment.speaker==='Mira').voice,'bea-1');
    assert.equal(urls[0].searchParams.get('language'),'en');assert.deepEqual([...urls[0].searchParams.getAll('tag')],['soft']);
  }
  let calls=0;const failed=await harness(async()=>{calls++;return {content:describedPlan};},fishSearch([],[]));
  failed.send('plan',{transcript:'Mira smiled. "Hello."',config:communityCast});
  assert.match((await failed.result()).message.error,/Fish community voice search HTTP 500/);assert.equal(calls,1);
});

test('Jev describes a speaker with the Decision model before the community search',async()=>{
  const urls=[],asked=[];
  const h=await harness(null,fishSearch(urls,[[fishItem('old-1','Elder',['female','old']),fishItem('young-1','Young',['female','young'])]]),null,null,null,{evaluate:async input=>{
    const questions=Object.keys(input.questions);asked.push(questions);
    return {answers:questions.includes('gender')?{gender:{choice:'female'},age:{choice:'old'},language:{choice:'pt'}}:questions.includes('q0')?{q0:{choice:'s0'}}:{speaker_0:{choice:'Mira'}}};
  }});
  h.send('planJev',{transcript:'Mira smiled. "Olá."',config:communityCast});
  const result=JSON.parse(JSON.stringify((await h.result()).message.result));
  // Age never shaped the search, so it is no longer asked.
  assert.deepEqual(asked,[['speaker_0'],['gender','language'],['q0']]);
  assert.deepEqual(urls.map(url=>[url.searchParams.get('language'),...url.searchParams.getAll('tag')]),[['pt','female','clear']]);
  assert.equal(result.segments.find(segment=>segment.speaker==='Mira').voice,'old-1');
  assert.deepEqual(result.communityVoices,[{id:'old-1',description:'Elder — female, old',route:'native:fish'}]);
});

test('Fish community searches for several speakers run together and earlier choices are not reused',async()=>{
  let inFlight=0,peak=0;const searched=[];
  const cors=async url=>{searched.push(new URL(url));inFlight++;peak=Math.max(peak,inFlight);await new Promise(resolve=>setTimeout(resolve,20));inFlight--;
    return {status:200,body:JSON.stringify({items:[fishItem('voice-a','Alpha'),fishItem('voice-b','Beta')]})};};
  const cast={...communityCast,fixed:[...communityCast.fixed,{speaker:'Lena',voice:'',style:'',route:'native:fish'}]};
  const h=await harness(async()=>({content:'D1|Mira|\nD3|Lena|\nNPC|Mira|female|soft\nNPC|Lena|female|soft'}),cors,null,null,null,{evaluate:async()=>({answers:{q0:{choice:'s0'}}})});
  h.send('plan',{transcript:'Mira smiled. "Hello." Lena nodded. "Hi."',config:cast});
  const result=(await h.result()).message;
  assert.equal(result.error,undefined);assert.equal(peak,2);assert.equal(searched.length,2);
  const voices=['Mira','Lena'].map(name=>result.result.segments.find(segment=>segment.speaker===name).voice);
  assert.deepEqual(voices,['voice-a','voice-b']);
});

test('community search drops tag-stuffed voices that also carry the opposite gender, except for neutral requests',async()=>{
  const stuffed=[fishItem('stuffed-1','Dramatic Character Male',['male','old','female','young']),fishItem('girl-1','Aiko'),fishItem('boy-1','Kenji',['male','young'])];
  for(const [gender,expected] of [['female','girl-1'],['male','boy-1'],['neutral','stuffed-1']]){
    const plan=`D1|Mira|\nNPC|Mira|${gender}|`;
    const h=await harness(async()=>({content:plan}),fishSearch([],[stuffed]),null,null,null,{evaluate:async()=>({answers:{q0:{choice:'s0'}}})});
    h.send('plan',{transcript:'Mira smiled. "Hello."',config:communityCast});
    assert.equal((await h.result()).message.result.segments.find(segment=>segment.speaker==='Mira').voice,expected);
  }
});

test('Fish uses character profiles and Planner fallback to choose distinct suitable voices instead of an announcer compilation',async()=>{
 const choices=[],urls=[];
 const cast={...communityCast,fixed:[communityCast.fixed[0],{speaker:'Rowan',voice:'',style:'',route:'native:fish'},{speaker:'Kian',voice:'',style:'',route:'native:fish'}],npcs:[],characterProfiles:[{speaker:'Kian',name:'Kian Frost',description:'An older Irish man with a warm measured voice.'},{speaker:'Rowan',name:'Rowan',description:'A young man with a bright energetic speaking voice.'}]};
 const pages=Array.from({length:2},()=>[fishItem('announcer','Smash Bros announcer compilation',['male','old','young']),fishItem('irish','Irish storyteller',['male','old','calm']),fishItem('young','Young adventurer',['male','young','bright']),fishItem('spare','Plain reader',['male','neutral'])]);
 const h=await harness(async request=>{
  if(!request.messages[0].content.startsWith('Choose one consistent speaking voice'))return {content:'D0|Kian|calm\nD1|Rowan|cheerful\nNPC|Kian|male|old; calm\nNPC|Rowan|male|young; bright\nLANG|en'};
  const state=JSON.parse(request.messages[1].content);choices.push(state);
  assert.match(request.messages[0].content,/Pick the closest available match, not a perfect match/);
  return {content:JSON.stringify({choice:Object.keys(state.candidates).find(id=>state.candidates[id].includes(state.character.character==='Kian'?'Irish storyteller':'Young adventurer'))})};
 },fishSearch(urls,pages),null,null,null,{evaluate:async()=>{throw Error('Decision unavailable');}});
 h.send('plan',{transcript:'"Hello." "Hi."',config:cast,connectionId:'llm-a'});
 const result=(await h.result()).message;assert.equal(result.error,undefined);
 assert.deepEqual([...result.result.segments.map(segment=>[segment.speaker,segment.voice])],[['Kian','irish'],['Rowan','young']]);
 assert.match(choices[0].character.voice,/warm/);assert.match(choices[1].character.voice,/bright/);
 assert.equal(choices[0].character.profile,undefined);assert.ok(!Object.values(choices[0].candidates).some(candidate=>candidate.includes('Smash Bros')));
 assert.ok(!Object.values(choices[1].candidates).some(candidate=>candidate.includes('Irish storyteller')),'already assigned voice is excluded from the next choice');
});

test('Fish accepts a Decision answer after five seconds, and a refused imperfect match still casts a usable voice',async()=>{
 let cancelled=false;
 const h=await harness(async()=>({content:describedPlan}),fishSearch([],[[fishItem('announcer','Smash Bros'),fishItem('fitting','Fitting voice')]]),null,(fn,ms)=>{if(ms===5000){cancelled=true;fn();}},null,{evaluate:async()=>({answers:{q0:{choice:'s0'}}})});
 h.send('plan',{transcript:'Mira smiled. "Hello."',config:communityCast});
 assert.equal((await h.result()).message.result.segments.find(segment=>segment.speaker==='Mira').voice,'fitting');assert.equal(cancelled,false);
 const none=await harness(async()=>({content:describedPlan}),fishSearch([],[[fishItem('speaking','Ordinary speaking voice',['female'])]]),null,null,null,{evaluate:async()=>({answers:{q0:{choice:'none'}}})});
 none.send('plan',{transcript:'Mira smiled. "Hello."',config:communityCast});const result=(await none.result()).message;
 assert.equal(result.error,undefined);assert.equal(result.result.segments.find(segment=>segment.speaker==='Mira').voice,'speaking');
});

test('Narrator and a sassy male Julian use simple briefs and closest voices in both LLM and Jev modes',async()=>{
 for(const engine of ['plan','planJev']){
  const asked=[],urls=[],choices=[];
  const cast={...communityCast,fixed:[{speaker:'Narrator',voice:'',style:''},{speaker:'Persona',voice:'own-1',style:''},{speaker:'Julian',voice:'',style:''}],npcs:[],characterProfiles:[{speaker:'Julian',role:'character',description:'Appearance details. '.repeat(1000),personality:'Julian is a sassy male.'}]};
  const catalogue=[fishItem('announcer','Smash Bros announcer'),fishItem('plain','Clear storytelling',['neutral','clear']),fishItem('julian','Playful confident man',['male','playful','confident']),fishItem('spare','Plain reader',['neutral'])];
  const h=await harness(async request=>{
   if(!request.messages[0].content.startsWith('Choose one consistent speaking voice'))return {content:'D1|Julian|\nNPC|Julian|male|old; serious, deep\nLANG|en'};
   const state=JSON.parse(request.messages[1].content);choices.push(state);
   return {content:JSON.stringify({choice:Object.keys(state.candidates).find(id=>state.candidates[id].includes(state.character.role==='narrator'?'Clear storytelling':'Playful confident man'))})};
  },async url=>{urls.push(new URL(url));return {status:200,body:JSON.stringify({items:catalogue})};},null,null,null,{evaluate:async input=>{
   const ids=Object.keys(input.questions);asked.push(input);
   if(ids.includes('speaker_0'))return {answers:{speaker_0:{choice:'Julian'}}};
   if(ids.includes('gender'))return {answers:{gender:{choice:input.questions.gender.instructions.includes('Narrator')?'neutral':'male'},age:{choice:'old'},language:{choice:'en'}}};
   assert.equal(Object.hasOwn(input.questions.q0.criteria,'none'),false);return {answers:{q0:{choice:'none'}}};
  }});
  h.send(engine,{transcript:'The room fell quiet. "Really?" Julian asked.',config:cast,connectionId:'llm-a'});
  const result=(await h.result()).message;assert.equal(result.error,undefined);
  assert.equal(result.result.segments.find(segment=>segment.speaker==='Narrator').voice,'plain');
  assert.equal(result.result.segments.find(segment=>segment.speaker==='Julian').voice,'julian');
  assert.equal(choices.length,2);assert.match(choices[0].character.voice,/narration, clear, calm/);
  assert.match(choices[1].character.voice,/male, playful, confident/);
  assert.ok(JSON.stringify(choices).length<1600,'voice selection gets simple traits, not the full character sheet');
  assert.ok(urls.every(url=>!url.searchParams.getAll('tag').includes('old')),'age never blocks catalogue search');
 }
});

test('Fish broadens a search containing only announcers or compilations before choosing a speech voice',async()=>{
 const urls=[],h=await harness(async()=>({content:'{"choice":"s0"}'}),fishSearch(urls,[
  [fishItem('bad','Smash Bros announcer'),fishItem('effects','Soundboard compilation')],
  [fishItem('ordinary','Ordinary clear voice',['neutral','clear'])]
 ]));
 h.send('plan',{transcript:'The room fell quiet.',config:{...communityCast,voices:[],fixed:[{speaker:'Narrator',voice:'',style:''}],npcs:[]}});
 const result=(await h.result()).message;assert.equal(result.error,undefined);
 assert.equal(result.result.segments[0].voice,'ordinary');
 assert.deepEqual(urls.map(url=>url.searchParams.getAll('tag')),[['narration','clear'],['narration']]);
});

test('trait fallback picks a playful male voice for Julian over a popular serious voice and never reuses an assigned ID',async()=>{
 let choiceRequest;
 const h=await harness(async request=>{if(request.messages[0].content.startsWith('Choose one consistent speaking voice'))throw Error('Planner unavailable');return {content:'D0|Julian|\nNPC|Julian|male|old; serious'};},async()=>({status:200,body:JSON.stringify({items:[
  fishItem('popular','Serious deep man',['male','serious','deep']),fishItem('used-1','Sassy man',['male','playful','confident']),fishItem('right','Cheeky confident man',['male','playful','confident'])
 ]})}),null,null,null,{evaluate:async input=>{choiceRequest=input;return {answers:{q0:{choice:'none'}}};}});
 h.send('plan',{transcript:'"Oh, really?"',config:{...communityCast,fixed:[communityCast.fixed[0],{speaker:'Julian',voice:'',style:''}],characterProfiles:[{speaker:'Julian',personality:'A sassy male.'}]}});
 const result=(await h.result()).message;assert.equal(result.error,undefined);assert.equal(result.result.segments[0].voice,'right');
 assert.match(choiceRequest.state.voice,/male, playful, confident/);assert.ok(!JSON.stringify(choiceRequest.questions.q0.criteria).includes('Sassy man'));
});

test('Jev keeps Decision speakers when emotion answers are rejected and splits large replies into 256-question evaluations',async()=>{
  const calls=[];
  const decisions={evaluate:async input=>{
    const ids=Object.keys(input.questions);calls.push(ids);
    if(ids[0].startsWith('emotion_'))throw Error('Provider probabilities do not sum to 1 for emotion_83');
    return {answers:Object.fromEntries(ids.map(id=>[id,{choice:'Alice'}]))};
  }};
  const h=await harness(null,null,null,null,null,decisions);
  const transcript=Array.from({length:300},(_,i)=>`"Line ${i}."`).join(' ');
  h.send('planJev',{transcript,config:{...config,fixed:[...config.fixed,{speaker:'Alice',voice:'Kore',style:''}]}});
  const result=(await h.result()).message;
  assert.equal(result.error,undefined);
  assert.ok(result.result.segments.every(segment=>segment.speaker==='Alice' && !segment.style));
  assert.deepEqual(calls.map(ids=>[ids[0],ids.length]),[['speaker_0',256],['speaker_256',44],['emotion_0',256]]);
});

test('non-story check labels lines through the Planner connection, retries a refusal with 60-character lines and then skips only markup',async()=>{
  const lines=['Mira ran. '+'a'.repeat(100),'Active Pressures:','{{img::door}}'],requests=[];
  let h=await harness(async input=>{requests.push(input);return {content:'0 K\n1 S\n2 K'};});
  h.send('skipCheck',{lines,connectionId:'llm-a'});
  assert.deepEqual([...(await h.result()).message.result.skip],[1,2]);
  assert.equal(requests.length,1);assert.equal(requests[0].connection_id,'llm-a');assert.equal(requests[0].parameters.temperature,0);assert.equal(requests[0].reasoning.source,'off');
  assert.ok(requests[0].messages[1].content.includes('a'.repeat(100)));
  requests.length=0;h=await harness(async input=>{requests.push(input);if(requests.length===1)throw Error('PROHIBITED_CONTENT');return {content:''};});
  h.send('skipCheck',{lines});
  assert.deepEqual([...(await h.result()).message.result.skip],[2]);
  assert.equal(requests.length,2);assert.ok(requests[1].messages[1].content.includes(`0: Mira ran. ${'a'.repeat(50)}\n`));
  h=await harness(async()=>{throw Error('Connection refused');});h.send('skipCheck',{lines});
  assert.match((await h.result()).message.error,/Connection refused/);
});

test('casting written with the reply plans without a planner call, and only missing quotes reach the planner',async()=>{
  const transcript='Mira smiled. "Hello." She paused. "Goodbye."';
  let calls=0;const h=await harness(async()=>{calls++;return {content:'D3|Mira|'};});
  h.send('plan',{transcript,config:castConfig,injected:{rows:'D1|Mira|warm\nD3|Mira|soft'}});
  const full=(await h.result()).message;assert.equal(full.error,undefined);assert.equal(calls,0);
  assert.deepEqual(JSON.parse(JSON.stringify(full.result.segments.filter(segment=>segment.speaker==='Mira').map(segment=>segment.style))),['warm','soft']);
  const partial=await harness(async input=>{calls++;assert.match(input.messages.at(-1).content,/You missed these ids: D3/);return {content:'D3|Mira|'};});
  partial.send('plan',{transcript,config:castConfig,injected:{rows:'D1|Mira|warm'}});
  assert.equal((await partial.result()).message.error,undefined);assert.equal(calls,1);
  // A covered reply needs no Planner LLM connection (Jev-only setups have none).
  const unconnected=await harness(async()=>{calls++;return {content:''};},undefined,undefined,undefined,undefined,undefined,{model:''});
  unconnected.send('plan',{transcript,config:castConfig,injected:{rows:'D1|Mira|warm\nD3|Mira|soft'}});
  assert.equal((await unconnected.result()).message.error,undefined);assert.equal(calls,1);
  const missing=await harness(async()=>{calls++;return {content:''};},undefined,undefined,undefined,undefined,undefined,{model:''});
  missing.send('plan',{transcript,config:castConfig,injected:{rows:'D1|Mira|warm'}});
  assert.match((await missing.result()).message.error,/Select a Planner LLM connection/);assert.equal(calls,1);
  // The output budget only matters when the planner is asked.
  const budget=await harness(async()=>{calls++;return {content:''};});
  budget.send('plan',{transcript,config:castConfig,maxTokens:5,injected:{rows:'D1|Mira|warm\nD3|Mira|soft'}});
  assert.equal((await budget.result()).message.error,undefined);assert.equal(calls,1);
});

test('the language written with a reply that has no dialogue still picks the Fish community search language',async()=>{
  const urls=[],config={...communityCast,fixed:[{speaker:'Narrator',voice:'',style:'',route:'native:fish'}],npcs:[]};
  const purposes=[];const h=await harness(async input=>{purposes.push(input.messages[0].content.slice(0,40));return {content:'{"choice":"s0"}'};},fishSearch(urls,[[fishItem('nar-1','Narrateur',['male','calm'])]]));
  h.send('plan',{transcript:'La pluie tombait sur les toits.',config,injected:{rows:'LANG|fr'}});
  const result=(await h.result()).message;
  // One candidate is used as is: no planner call and no voice-choice call.
  assert.equal(result.error,undefined);assert.equal(purposes.length,0);assert.equal(result.result.segments[0].voice,'nar-1');
  assert.equal(urls[0]?.searchParams.get('language'),'fr');
});

test('sounds written with the reply need no sound-choice call unless music is wanted',async()=>{
  let calls=0;const segments=[{speaker:'Narrator',text:'The door slammed behind her.'}];
  const h=await harness(async()=>{calls++;return {content:'{"cues":[],"ambience":[],"music":[]}'};});
  h.send('sfx',{segments,injectedCues:{cues:[{segment:0,trigger:'The door slammed',query:'door slam'}],ambience:[]}});
  const result=(await h.result()).message.result;assert.equal(calls,0);assert.deepEqual(JSON.parse(JSON.stringify(result.cues.map(cue=>cue.query))),['door slam']);
  const music=await harness(async()=>{calls++;return {content:'{"cues":[],"ambience":[],"music":[]}'};});
  music.send('sfx',{segments,music:true,injectedCues:{cues:[],ambience:[]}});await music.result();assert.equal(calls,1);
  // With music on, the written sounds are kept and the planner gets the music-only prompt, without the effect rules.
  let asked;const both=await harness(async input=>{calls++;asked=input.messages;return {content:'{"cues":[{"segment":0,"trigger":"behind her","query":"wind"}],"ambience":[],"music":[]}'};});
  both.send('sfx',{segments,music:true,injectedCues:{cues:[{segment:0,trigger:'The door slammed',query:'door slam'}],ambience:[]}});
  const kept=(await both.result()).message.result;assert.equal(calls,2);
  assert.equal(asked.length,2);assert.match(asked[0].content,/You choose the background music/);assert.doesNotMatch(asked[0].content,/Foley|Freesound/);
  assert.deepEqual(JSON.parse(JSON.stringify(kept.cues.map(cue=>cue.query))),['door slam']);
});

test('the casting instruction is added automatically or by {{choirPrompt}}, never both, survives a restart and old blocks leave the history',async()=>{
  const files=new Map(),userStorage={getJson:async(path,{fallback})=>files.has(path)?structuredClone(files.get(path)):fallback,setJson:async(path,value)=>{files.set(path,structuredClone(value));}};
  let interceptor,macro;const extra={registerInterceptor:handler=>{interceptor=handler;},registerMacro:definition=>{macro=definition;},userStorage};
  const h=await harness(null,null,null,null,null,null,{},extra);
  const history=[{role:'user',content:'Hi'},{role:'assistant',content:'"Hello." <!--choir\nQ1|Mira|warm\n-->'},{role:'user',content:'Go on'}];
  const off=await interceptor(history,{chatId:'chat-a',userId:'user-a',generationType:'normal'});
  assert.equal(off.messages.length,3);assert.equal(off.messages[1].content,'"Hello."');assert.equal(await macro.handler({env:{chat:{id:'chat-a'}}}),'');
  h.send('injectContext',{chatId:'chat-a',delivery:'auto',cast:['Mira'],sfx:true,ambience:false});await h.result();
  const on=await interceptor(history,{chatId:'chat-a',userId:'user-a',generationType:'normal'});
  assert.equal(on.messages.length,4);assert.match(on.messages[3].content,/<!--choir/);assert.match(on.messages[3].content,/Cast: Mira/);assert.match(on.messages[3].content,/^SFX\|/m);assert.equal(on.breakdown[0].messageIndex,3);
  assert.equal(await macro.handler({env:{chat:{id:'chat-a'}}}),'');
  for(const generationType of ['impersonate','quiet','continue'])assert.equal((await interceptor(history,{chatId:'chat-a',userId:'user-a',generationType})).messages.length,3);
  // A restarted backend reads the saved choice; macro delivery stays out of the interceptor.
  files.set('inject/chat-b.json',{delivery:'macro',cast:['Mira'],sfx:false,ambience:false});
  let restartedInterceptor,restartedMacro;await harness(null,null,null,null,null,null,{},{...extra,registerInterceptor:handler=>{restartedInterceptor=handler;},registerMacro:definition=>{restartedMacro=definition;}});
  assert.equal((await restartedInterceptor(history,{chatId:'chat-b',userId:'user-a',generationType:'normal'})).messages.length,3);
  assert.match(await restartedMacro.handler({env:{chat:{id:'chat-b'}}}),/<!--choir/);
  // An assistant prefill (Start Reply With) stays the final message, as prefix completion requires.
  const prefilled=await interceptor([...history,{role:'assistant',content:'Mira'}],{chatId:'chat-a',userId:'user-a',generationType:'normal'});
  assert.equal(prefilled.messages.map(message=>message.role).join(),'user,assistant,user,system,assistant');
  assert.equal(prefilled.messages.at(-1).content,'Mira');assert.match(prefilled.messages[3].content,/<!--choir/);assert.equal(prefilled.breakdown[0].messageIndex,3);
});

test('a failed parallel planner part stops its siblings, so a request that ended leaves nothing running',async()=>{
  // The whole reply is blocked (empty answer), then the parts run in parallel: one fails fatally, one hangs.
  const long='Mira paced the hall. '.repeat(70),transcript=`${long}"First." ${long}"Second."`,signals=[];let calls=0;
  const h=await harness(async input=>{
    calls++;signals.push(input.signal);
    if(calls===1)return {content:''};
    if(calls===2)throw Object.assign(new Error('HTTP 401 Unauthorized'),{status:401});
    return new Promise(()=>{});
  });
  h.send('plan',{transcript,config:castConfig});
  assert.match((await h.result()).message.error,/401/);
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(calls,3);assert.ok(signals.length===3 && signals.every(signal=>signal?.aborted),'every outstanding generation is aborted');
});

test('every planner LLM and Decision call is reported for Paranoid mode with purpose, model and tokens',async()=>{
  const h=await harness(async()=>({content:'D1|Mira|',usage:{prompt_tokens:120,completion_tokens:8},finish_reason:'stop'}));
  h.send('plan',{transcript:'Mira smiled. "Hello."',config:castConfig});await h.result();
  const calls=h.sent.map(item=>item.message.call).filter(Boolean);
  assert.deepEqual(JSON.parse(JSON.stringify(calls.map(call=>[call.kind,call.purpose,call.model,call.input,call.output]))),[['LLM','Planner','gemini-flash-text',120,8]]);
  assert.equal(h.sent.find(item=>item.message.call).user,'user-a');
  const decisions=await harness(null,null,null,null,null,{evaluate:async()=>({model:'jev-latest',answers:{speaker:{choice:'Alice'}}})});
  decisions.send('testPlanner',{plannerMode:'jev'});await decisions.result();
  const decision=decisions.sent.map(item=>item.message.call).find(Boolean);
  assert.deepEqual(JSON.parse(JSON.stringify([decision.kind,decision.purpose,decision.questions])),['Decision','Decision',1]);
});

test('Jev reads a quote nobody says aloud with the narrator voice, without asking for the narrator\'s gender',async()=>{
 const asked=[];
 const h=await harness(null,null,null,null,null,{evaluate:async input=>{
  asked.push(...Object.keys(input.questions));
  if(Object.hasOwn(input.questions,'speaker_0'))return {answers:{speaker_0:{choice:'Nobody (not spoken aloud)'}}};
  return {answers:Object.fromEntries(Object.keys(input.questions).map(key=>[key,{choice:'unknown'}]))};
 }});
 const config={voices:[{id:'deep',gender:'male'},{id:'bright',gender:'female'}],defaultRoute:'',useStyle:false,npcs:[],
  fixed:[{speaker:'Narrator',voice:'',style:'',gender:'auto'},{speaker:'Mira',voice:'bright',style:''}]};
 h.send('planJev',{transcript:'The sign read "CLOSED".',config});
 const result=(await h.result()).message;
 assert.equal(result.error,undefined);assert.ok(!asked.some(key=>key.startsWith('voice_gender_')),asked.join());
 assert.ok(result.result.segments.every(segment=>segment.speaker==='Narrator' && segment.voice));
});

test('a chat that never used Plan inside the reply writes no file when its Off setting is reported, and Off replaces a saved Automatic',async()=>{
  const files=new Map(),userStorage={getJson:async(path,{fallback})=>files.has(path)?structuredClone(files.get(path)):fallback,setJson:async(path,value)=>{files.set(path,structuredClone(value));}};
  const h=await harness(null,null,null,null,null,null,{},{userStorage});
  h.send('injectContext',{chatId:'chat-new',delivery:'off',cast:[]});await h.result();
  assert.equal(files.has('inject/chat-new.json'),false);
  files.set('inject/chat-a.json',{delivery:'auto',cast:['Mira'],sfx:false,ambience:false});
  const later=await harness(null,null,null,null,null,null,{},{userStorage});
  later.send('injectContext',{chatId:'chat-a',delivery:'off',cast:['Mira']});await later.result();
  assert.equal(files.get('inject/chat-a.json').delivery,'off');
});

test('a single usable community voice is used without asking a Decision or LLM to choose it',async()=>{
  for(const decisions of [{evaluate:async()=>{throw Error('must not be asked');}},undefined]){
    let raw=0,asked=0;const urls=[];
    const h=await harness(async()=>{raw++;return {content:'{"choice":"s0"}'};},fishSearch(urls,[[fishItem('only-one','Only voice',['female'])]]),null,null,null,decisions && {evaluate:async input=>{asked++;return decisions.evaluate(input);}});
    h.send('plan',{transcript:'"Hello."',config:communityCast,injected:{rows:'D0|Mira|warm'}});
    const result=(await h.result()).message;
    assert.equal(result.error,undefined);assert.equal(result.result.segments[0].voice,'only-one');
    assert.equal(raw,0);assert.equal(asked,0);assert.equal(urls.length,1);
  }
});

test('Jev asks for delivery only after its speakers are settled, so a fallback to the LLM wastes no Decision round',async()=>{
  const cast={voices:['n','m','g'].map(id=>({id})),fixed:[{speaker:'Narrator',voice:'n',style:''},{speaker:'Mira',voice:'m',style:''}],npcs:[],useStyle:true,plannerMode:'jev',allowLlmFallback:true};
  const asked=[];
  const h=await harness(async()=>({content:'D1|Guard|firm, restrained\nNPC|Guard|male|g'}),null,null,null,null,{evaluate:async input=>{
    asked.push(Object.keys(input.questions)[0]);
    return {answers:Object.fromEntries(Object.keys(input.questions).map(key=>[key,{choice:key.startsWith('speaker_')?'Someone not listed':'neutral'}]))};
  }});
  h.send('plan',{transcript:'a guard said, "Stop."',config:cast});
  const result=(await h.result()).message;
  assert.equal(result.error,undefined);assert.equal(result.result.segments.find(segment=>segment.speaker==='Guard').voice,'g');
  assert.deepEqual(asked,['speaker_0'],'no delivery question before the fallback');
  // Without a fallback, Jev still asks for delivery once its speakers are known.
  const kept=[];const jev=await harness(null,null,null,null,null,{evaluate:async input=>{kept.push(Object.keys(input.questions)[0]);return {answers:Object.fromEntries(Object.keys(input.questions).map(key=>[key,{choice:key.startsWith('speaker_')?'Mira':'neutral'}]))};}});
  jev.send('planJev',{transcript:'Mira said, "Stop."',config:{...cast,allowLlmFallback:false}});
  assert.equal((await jev.result()).message.error,undefined);assert.deepEqual(kept,['speaker_0','emotion_0']);
});

test('a unison line casts only its members, never a voice for the merged label',async()=>{
  const cast={...communityCast,voices:['n','m','e'].map(id=>({id,route:'native:fish'})),fixed:[{speaker:'Narrator',voice:'n',style:''},{speaker:'Mira',voice:'m',style:''},{speaker:'Eve',voice:'e',style:''}],npcs:[]};
  let searches=0;const h=await harness(async()=>({content:'D0|Mira & Eve|warm'}),async()=>{searches++;return {status:500,body:'offline'};});
  h.send('plan',{transcript:'"Hello," Mira and Eve said in unison.',config:cast,injected:{rows:'D0|Mira & Eve|warm'}});
  const result=(await h.result()).message;
  assert.equal(result.error,undefined,'an offline search cannot block a plan whose members have voices');assert.equal(searches,0);
  assert.deepEqual(JSON.parse(JSON.stringify(result.result.segments[0].unison.map(member=>[member.speaker,member.voice]))),[['Mira','m'],['Eve','e']]);
});

test('the non-story check does not retry a bad key, quota, rate limit or unknown model, but still retries a refusal',async()=>{
  for(const failure of ['generate failed (401): Incorrect API key','generate failed (429): Rate limit reached','generate failed (404): Unknown model']){
    let calls=0;const h=await harness(async()=>{calls++;throw Error(failure);});
    h.send('skipCheck',{lines:['The gate closed.']});
    assert.equal((await h.result()).message.error,failure);assert.equal(calls,1,failure);
  }
  let calls=0;const refused=await harness(async()=>{if(++calls===1)throw Error('PROHIBITED_CONTENT');return {content:'0 K'};});
  refused.send('skipCheck',{lines:['The gate closed.']});
  assert.equal((await refused.result()).message.error,undefined);assert.equal(calls,2);
});

test('new characters\' voices are picked by one batched Decision among described candidates, never by an extra LLM call',async()=>{
  const voices=[{id:'n',gender:'male',description:'Deep'},{id:'f1',gender:'female',description:'Soft'},{id:'f2',gender:'female',description:'Warm'},{id:'f3',gender:'female',description:'Bright'}];
  const cast={...config,voices,fixed:[{speaker:'Narrator',voice:'n',style:''}],npcs:[],useStyle:false};
  const transcript='"Hi," the nurse said. "Hello," the clerk said.',rows='D0|Nurse|\nD2|Clerk|\nNPC|Nurse|female|warm\nNPC|Clerk|female|bright';
  let asked;const h=await harness(async()=>({content:rows}),null,null,null,null,{evaluate:async input=>{asked=input;
    // The nurse takes the soft voice; the clerk is offered the same one, which must not be shared.
    return {answers:{npc_voice_0:{choice:Object.keys(input.questions.npc_voice_0.criteria).find(id=>input.questions.npc_voice_0.criteria[id].includes('Soft'))},npc_voice_1:{choice:Object.keys(input.questions.npc_voice_1.criteria).find(id=>input.questions.npc_voice_1.criteria[id].includes('Soft'))}}};}});
  h.send('plan',{transcript,config:cast});
  const result=JSON.parse(JSON.stringify((await h.result()).message.result));
  assert.deepEqual(Object.keys(asked.questions),['npc_voice_0','npc_voice_1']);assert.match(asked.questions.npc_voice_0.instructions,/Nurse.*female; warm/);
  const voiceOf=name=>result.segments.find(segment=>segment.speaker===name).voice;
  assert.equal(voiceOf('Nurse'),'f1');assert.equal(voiceOf('Clerk'),'f3','a voice already taken is not given twice');
  assert.ok(result.segments.every(segment=>segment.voicePick===undefined));
  assert.ok(h.sent.some(item=>item.message.call?.purpose==='Jev NPC voices'));
  // Without a Decision connection the best description match is used, with no further call.
  let raw=0;const plain=await harness(async()=>{raw++;return {content:rows};});
  plain.send('plan',{transcript,config:cast});
  const ranked=JSON.parse(JSON.stringify((await plain.result()).message.result));
  assert.equal(raw,1);assert.equal(ranked.segments.find(segment=>segment.speaker==='Nurse').voice,'f2');assert.equal(ranked.segments.find(segment=>segment.speaker==='Clerk').voice,'f3');
});

test('Jev never asks voice gender for silent NPCs or excluded fixed actors',async()=>{
  for(const excluded of [false,true]){
    const actor={speaker:'Gate guard',voice:'',style:'',...(excluded?{excluded:true}:{})};
    const cast={voices:[{id:'n'},{id:'f',gender:'female'},{id:'m',gender:'male'}],fixed:[{speaker:'Narrator',voice:'n',style:''},...(excluded?[actor]:[])],npcs:excluded?[]:[actor],useStyle:false,npcPolicy:{mode:excluded?'llm':'skip'}};
    const asked=[],h=await harness(null,null,null,null,null,{evaluate:async request=>{
      asked.push(...Object.keys(request.questions));
      return {answers:Object.fromEntries(Object.keys(request.questions).map(key=>[key,{choice:key.startsWith('speaker_')?'Gate guard':'unknown'}]))};
    }});
    h.send('planJev',{transcript:'The guard said, "Wait."',config:cast});
    const result=(await h.result()).message;
    assert.equal(result.error,undefined);assert.ok(!asked.some(key=>key.startsWith('voice_gender_')),JSON.stringify(asked));
    assert.ok(result.result.segments.some(segment=>segment.speaker==='Gate guard'));
  }
});

test('an optional NPC voice Decision has a short deadline and ignores late answers',async()=>{
  const deadlines=[];let release,decisionSignal;
  const cast={voices:[{id:'n'},{id:'f1',gender:'female',description:'Soft'},{id:'f2',gender:'female',description:'Warm'}],fixed:[{speaker:'Narrator',voice:'n',style:''}],npcs:[],useStyle:false};
  const h=await harness(async()=>({content:'D0|Nurse|\nNPC|Nurse|female|warm'}),null,null,(fn,ms)=>deadlines.push({fn,ms}),null,{evaluate:async(request,options)=>{decisionSignal=options.signal;return new Promise(resolve=>release=resolve);}});
  h.send('plan',{transcript:'"Hello."',config:cast});
  for(let i=0;i<20 && !release;i++)await new Promise(resolve=>setTimeout(resolve,0));
  assert.ok(release);
  const timeout=deadlines.find(entry=>entry.ms>0 && entry.ms<=5000);
  assert.ok(timeout,'optional voice choice must not wait for the ten-minute planner deadline');
  timeout.fn();const result=(await h.result()).message;
  assert.equal(result.error,undefined);assert.equal(result.result.segments[0].voice,'f2');assert.equal(decisionSignal.aborted,true);
  release({answers:{npc_voice_0:{choice:'v1'}}});await new Promise(resolve=>setTimeout(resolve,0));
  assert.equal(result.result.segments[0].voice,'f2','late choice cannot replace the fallback');
});

test('the preset macro loads its user before any interceptor and excludes non-reply generations',async()=>{
  const files=new Map([['user-a:inject/chat-a.json',{delivery:'macro',cast:['Mira'],sfx:false,ambience:false}]]),reads=[];
  let macro;
  await harness(null,null,null,null,null,null,{}, {registerMacro:definition=>macro=definition,userStorage:{getJson:async(path,{fallback,userId})=>{reads.push(userId);return files.get(`${userId}:${path}`) || fallback;}}});
  const env={chat:{id:'chat-a'},extra:{userId:'user-a'},system:{lastGenerationType:'normal'}};
  assert.match(await macro.handler({env}),/Cast: Mira/);assert.deepEqual(reads,['user-a']);
  for(const lastGenerationType of ['impersonate','quiet','continue'])assert.equal(await macro.handler({env:{...env,system:{lastGenerationType}}}),'');
  for(const lastGenerationType of ['normal','regenerate','swipe'])assert.match(await macro.handler({env:{...env,system:{lastGenerationType}}}),/<!--choir/);
});

test('injection context caches are isolated by user even when a client supplies another chat ID',async()=>{
  let interceptor;
  const h=await harness(null,null,null,null,null,null,{}, {registerInterceptor:handler=>interceptor=handler,userStorage:{getJson:async(path,{fallback})=>fallback,setJson:async()=>{}}});
  const victim={chatId:'same-chat',userId:'user-a',generationType:'normal'};
  assert.equal((await interceptor([],victim)).messages.length,0);
  h.send('injectContext',{chatId:'same-chat',delivery:'auto',cast:['Other user']},'attacker','user-b');await h.result();
  assert.equal((await interceptor([],victim)).messages.length,0,'a different user cannot replace this cached context');
  assert.match((await interceptor([],{...victim,userId:'user-b'})).messages[0].content,/Other user/);
});

test('a silent NPC on a route with no catalogue voice does not block the voiced cast or search the community library',async()=>{
  const cast={voices:[{id:'n',route:'native:gemini'},{id:'a',route:'native:gemini',gender:'female'}],defaultRoute:'native:fish',communityRoutes:{'native:fish':'community'},useStyle:false,
    fixed:[{speaker:'Narrator',voice:'n',route:'native:gemini',style:''},{speaker:'Alice',voice:'a',route:'native:gemini',style:''}],npcs:[],npcPolicy:{mode:'skip'}};
  const transcript='A guard said, "Wait." Alice said, "Go."';
  let calls=0;const h=await harness(async()=>{calls++;return {content:'D1|Gate guard|\nD3|Alice|\nNPC|Gate guard|male|old, gruff'};},null,null,null,null,{evaluate:async()=>{calls++;return {answers:{}};}});
  h.send('plan',{transcript,config:cast});
  const message=(await h.result()).message;
  assert.equal(message.error,undefined);
  const result=JSON.parse(JSON.stringify(message.result));
  assert.equal(result.segments.find(segment=>segment.speaker==='Gate guard').voice,'');
  assert.equal(result.segments.find(segment=>segment.speaker==='Alice').voice,'a');
  assert.equal(calls,1,'only the planner call; no community search or voice Decision');
});

test('an actor set to No voice gets a voice without an optional voice Decision',async()=>{
  const voices=[{id:'n',gender:'male'},{id:'f1',gender:'female',description:'Soft'},{id:'f2',gender:'female',description:'Warm'}];
  const cast={...config,voices,fixed:[{speaker:'Narrator',voice:'n',style:''},{speaker:'Alice',voice:'',gender:'female',excluded:true,style:''}],npcs:[],useStyle:false};
  let asked=0;const h=await harness(async()=>({content:'D1|Alice|'}),null,null,null,null,{evaluate:async()=>{asked++;return {answers:{}};}});
  h.send('plan',{transcript:'Alice said, "Hi."',config:cast});
  const result=JSON.parse(JSON.stringify((await h.result()).message.result));
  assert.equal(asked,0);assert.ok(['f1','f2'].includes(result.segments.find(segment=>segment.speaker==='Alice').voice));
});

test('shared or silent NPC voices ask no voice Decision, and a missing Decision connection is not logged as a call',async()=>{
  const voices=[{id:'n',gender:'male',description:'Deep'},{id:'f1',gender:'female',description:'Soft'},{id:'f2',gender:'female',description:'Warm'},{id:'f3',gender:'female',description:'Bright'}];
  const cast={...config,voices,fixed:[{speaker:'Narrator',voice:'n',style:''}],npcs:[],useStyle:false};
  const transcript='"Hi," the nurse said. "Hello," the clerk said.',rows='D0|Nurse|\nD2|Clerk|\nNPC|Nurse|female|warm\nNPC|Clerk|female|bright';
  for(const npcPolicy of [{mode:'single',voice:'f3'},{mode:'skip'}]){
    let asked=0;const h=await harness(async()=>({content:rows}),null,null,null,null,{evaluate:async()=>{asked++;return {answers:{}};}});
    h.send('plan',{transcript,config:{...cast,npcPolicy}});
    const result=JSON.parse(JSON.stringify((await h.result()).message.result));
    assert.equal(asked,0,npcPolicy.mode);
    if(npcPolicy.mode==='single')assert.ok(result.segments.filter(segment=>segment.speaker!=='Narrator').every(segment=>segment.voice==='f3'));
  }
  // No Decision connection: nothing is sent, so the ranked voices are kept and no failed call appears.
  const none=await harness(async()=>({content:rows}),null,null,null,null,{evaluate:async()=>{throw Error('No default Decision connection configured');}});
  none.send('plan',{transcript,config:cast});
  const ranked=JSON.parse(JSON.stringify((await none.result()).message.result));
  assert.equal(ranked.segments.find(segment=>segment.speaker==='Nurse').voice,'f2');
  assert.ok(!none.sent.some(item=>item.message.call?.purpose==='Jev NPC voices'));
  // The Decision connection chosen in settings is the one asked.
  let connection;const chosen=await harness(async()=>({content:rows}),null,null,null,null,{evaluate:async input=>{connection=input.connection_id;return {answers:{}};}});
  chosen.send('plan',{transcript,config:{...cast,decisionConnection:'dc1'}});
  await chosen.result();assert.equal(connection,'dc1');
});

test('a quote answered as not spoken stays with the narrator even under a collective tag; a spoken one is still unison',async()=>{
  const cast={voices:[{id:'n'},{id:'kore',gender:'female'},{id:'puck',gender:'male'}],fixed:[{speaker:'Narrator',voice:'n',style:''},{speaker:'Alice',voice:'kore',style:''},{speaker:'Bob',voice:'puck',style:''}],npcs:[],useStyle:false};
  const transcript='OOC summary: Alice and Bob said in unison, "Hello."';
  const plan=async rows=>{const h=await harness(async()=>({content:rows}));h.send('plan',{transcript,config:cast});return JSON.parse(JSON.stringify((await h.result()).message.result));};
  const cited=await plan('D1|NOT_SPOKEN|');
  assert.ok(cited.segments.every(segment=>segment.speaker==='Narrator' && !segment.unison),JSON.stringify(cited.segments));
  const spoken=await plan('D1|Alice|');
  assert.deepEqual(spoken.segments.find(segment=>segment.unison)?.unison.map(member=>member.voice),['kore','puck']);
  // Jev answering Nobody is honoured the same way.
  const jev=await harness(null,null,null,null,null,{evaluate:async input=>({answers:Object.fromEntries(Object.keys(input.questions).map(key=>[key,{choice:key.startsWith('speaker_')?'Nobody (not spoken aloud)':'natural'}]))})});
  jev.send('planJev',{transcript,config:cast});
  const answered=(await jev.result()).message;
  assert.equal(answered.error,undefined);
  assert.ok(answered.result.segments.every(segment=>segment.speaker==='Narrator' && !segment.unison),JSON.stringify(answered.result.segments));
});

test('two actors whose names differ only by | and ¦ stay distinct in the prompt and in the planner rows',async()=>{
  const cast={voices:[{id:'n'},{id:'kore'},{id:'puck'}],fixed:[{speaker:'Narrator',voice:'n',style:''},{speaker:'Alice | Captain',voice:'kore',style:''},{speaker:'Alice ¦ Captain',voice:'puck',style:''}],npcs:[],useStyle:false};
  let prompt;const voiceFor=async row=>{const h=await harness(async input=>{prompt=input.messages[1].content;return {content:row};});h.send('plan',{transcript:'"Hi."',config:cast});return (await h.result()).message.result.segments[0].voice;};
  assert.equal(await voiceFor('D0|Alice ¦ Captain|'),'puck');
  assert.match(prompt,/- Alice │ Captain\n- Alice ¦ Captain\n\(│ is part of a name/);
  assert.equal(await voiceFor('D0|Alice │ Captain|'),'kore');
  // A cast without a literal ¦ keeps writing | as ¦.
  const plain={...cast,fixed:cast.fixed.slice(0,2)};
  const h=await harness(async input=>{prompt=input.messages[1].content;return {content:'D0|Alice ¦ Captain|'};});
  h.send('plan',{transcript:'"Hi."',config:plain});
  assert.equal((await h.result()).message.result.segments[0].voice,'kore');assert.match(prompt,/- Alice ¦ Captain\n/);
});

test('an unfinished Choir note in an earlier reply is stripped from the history, other comments are kept',async()=>{
  let interceptor;const h=await harness(null,null,null,null,null,null,{},{registerInterceptor:handler=>{interceptor=handler;},userStorage:{getJson:async(path,{fallback})=>fallback,setJson:async()=>{}}});
  const history=[{role:'assistant',content:'Story. <!--choir\nQ1|Alice|soft\n'},{role:'assistant',content:'Closed. <!--choir\nQ1|Mira|x\n--> End.'},{role:'assistant',content:'Kept <!-- author note --> text.'},{role:'user',content:'Next <!--choir'}];
  const {messages}=await interceptor(history,{chatId:'chat-a',userId:'user-a',generationType:'normal'});
  assert.deepEqual(messages.map(message=>message.content),['Story.','Closed.  End.','Kept <!-- author note --> text.','Next <!--choir']);
  void h;
});

test('an optional sound choice with no Decision connection is not logged as a failed call',async()=>{
  const h=await harness(null,null,null,null,null,{evaluate:async()=>{throw Error('No default Decision connection configured');}},{},{cors:async()=>({status:200,headers:{'content-type':'application/json'},body:JSON.stringify({results:[{id:1,name:'door',tags:['door'],duration:1,previews:{'preview-hq-mp3':'https://cdn.freesound.org/a.mp3'}},{id:2,name:'door two',tags:['door'],duration:1,previews:{'preview-hq-mp3':'https://cdn.freesound.org/b.mp3'}}]})})});
  h.send('freesound',{query:'door',apiKey:'fixture-key',moment:'The door opened.'});
  const message=(await h.result()).message;
  assert.ok(!h.sent.some(item=>item.message.call?.error),JSON.stringify(h.sent.map(item=>item.message.call).filter(Boolean)));
  void message;
});

test('audit: Jev gives one unnamed speaker a free voice without a paid gender question that can only fail',async()=>{
  const cast={voices:[{id:'n'},{id:'f',gender:'female'},{id:'m',gender:'male'}],fixed:[{speaker:'Narrator',voice:'n',style:''},{speaker:'Mira',voice:'f',style:''}],npcs:[],useStyle:false};
  const asked=[],h=await harness(null,null,null,null,null,{evaluate:async request=>{
    asked.push(...Object.keys(request.questions));
    return {answers:Object.fromEntries(Object.keys(request.questions).map(key=>[key,{choice:key.startsWith('speaker_')?'Someone not listed':'unknown'}]))};
  }});
  h.send('planJev',{transcript:'The old guard grunted. "Move along."',config:cast});
  const result=(await h.result()).message;
  assert.equal(result.error,undefined,result.error);
  assert.ok(!asked.some(key=>key.startsWith('voice_gender_')),JSON.stringify(asked));
  assert.ok(result.result.segments.some(segment=>segment.text==='"Move along."' && segment.voice));
});

test('audit: a provider outage is retried, then fails the planner instead of resending the reply in chunks',async()=>{
  for(const message of ['(503) overloaded','HTTP 502 Bad Gateway','fetch failed','(500) internal error']){
    let calls=0;
    const h=await harness(async()=>{calls++;throw new Error(message);},null,null,(fn,ms)=>{if(ms<10000)fn();});
    const transcript=Array.from({length:40},(_,i)=>`"Line number ${i}," Mira said, and the long paragraph went on describing the hall in detail.`).join('\n\n');
    h.send('plan',{transcript,config:{...config,fixed:[...config.fixed,{speaker:'Mira',voice:'Kore',style:''}]}});
    const result=(await h.result()).message;
    assert.match(result.error || '',/Planner LLM .* is unavailable.*tried 4 times/,message);assert.equal(calls,4,message);
  }
});

test('audit: the Decision connection test is not READY when no speaker was chosen',async()=>{
  const h=await harness(null,null,null,null,null,{evaluate:async()=>({answers:{}})});
  h.send('testPlanner',{plannerMode:'jev'});
  const result=(await h.result()).message;
  assert.ok(!result.result?.response?.startsWith('READY'),JSON.stringify(result));
});

test('audit: Jev asks the story language once and skips a gender the cast already sets',async()=>{
  const urls=[],asked=[];
  const cast={...communityCast,fixed:[...communityCast.fixed,{speaker:'Tom',voice:'',gender:'male',style:'',route:'native:fish'}]};
  const h=await harness(null,fishSearch(urls,[[fishItem('a-1','Ana',['female','young'])],[fishItem('t-1','Tom',['male','young'])]]),null,null,null,{evaluate:async input=>{
    const questions=Object.keys(input.questions);asked.push(questions);
    return {answers:Object.fromEntries(questions.map(key=>[key,{choice:key==='gender'?'female':key==='language'?'pt':key==='q0'?'s0':key.startsWith('speaker_')?(key==='speaker_0'?'Mira':'Tom'):'unknown'}]))};
  }});
  h.send('planJev',{transcript:'Mira smiled. "Olá." Tom nodded. "Oi."',config:cast});
  const result=(await h.result()).message;
  assert.equal(result.error,undefined,result.error);
  const profiles=asked.filter(questions=>questions.includes('gender') || questions.includes('language'));
  assert.equal(profiles.flat().filter(key=>key==='language').length,1,JSON.stringify(asked));
  assert.ok(!asked.flat().includes('age'));
  assert.equal(profiles.flat().filter(key=>key==='gender').length,1,'Tom\'s gender is already set');
});

test('audit: Jev asks delivery only for lines someone actually voices',async()=>{
  const cast={voices:[{id:'n'},{id:'m'}],fixed:[{speaker:'Narrator',voice:'n',style:''},{speaker:'Mira',voice:'m',style:''}],npcs:[],useStyle:true};
  const asked=[],h=await harness(null,null,null,null,null,{evaluate:async request=>{
    const keys=Object.keys(request.questions);asked.push(...keys);
    return {answers:Object.fromEntries(keys.map(key=>[key,{choice:key==='speaker_0'?'Nobody (not spoken aloud)':key.startsWith('speaker_')?'Mira':Object.keys(request.questions[key].criteria)[0]}]))};
  }});
  h.send('planJev',{transcript:'The sign read "Closed". Mira sighed. "Fine."',config:cast});
  const result=(await h.result()).message;
  assert.equal(result.error,undefined,result.error);
  assert.deepEqual(asked.filter(key=>key.startsWith('emotion_')),['emotion_1'],JSON.stringify(asked));
});

test('audit: the planner reports how many lines it had to give the previous speaker',async()=>{
  const h=await harness(async()=>({content:'D0|Mira|calm'}));
  h.send('plan',{transcript:'"Hello," Mira said. "Again." "And again."',config:{...config,fixed:[...config.fixed,{speaker:'Mira',voice:'Kore',style:''}]}});
  const result=(await h.result()).message;
  assert.equal(result.error,undefined,result.error);assert.equal(result.result.guessed,2);
});

test('audit: Jev plans a line whose speaker is alone while another pair acts together',async()=>{
  const cast={voices:[{id:'n'},{id:'a'},{id:'b'},{id:'c'}],fixed:[{speaker:'Narrator',voice:'n',style:''},{speaker:'Anna',voice:'a',style:''},{speaker:'Ben',voice:'b',style:''},{speaker:'Cara',voice:'c',style:''}],npcs:[],useStyle:false};
  const h=await harness(null,null,null,null,null,{evaluate:async request=>({answers:Object.fromEntries(Object.keys(request.questions).map(key=>[key,{choice:'Cara'}]))})});
  h.send('planJev',{transcript:'While Anna and Ben laughed together, Cara said, "Stop it."',config:cast});
  const result=(await h.result()).message;
  assert.equal(result.error,undefined,result.error);
  assert.equal(result.result.segments.find(segment=>segment.text==='"Stop it."').speaker,'Cara');
});

test('audit: timeouts, output limits and content messages stay retryable in smaller parts',async()=>{
  for(const message of ['Request timed out after 120000ms','Generation stopped (max_tokens reached)','Input exceeds 500 characters for this filter','insufficient context'.replace('insufficient','missing')]){
    let calls=0;
    const h=await harness(async()=>{calls++;throw new Error(message);});
    const transcript=Array.from({length:40},(_,i)=>`"Line number ${i}," Mira said, and the long paragraph went on describing the hall in detail.`).join('\n\n');
    h.send('plan',{transcript,config:{...config,fixed:[...config.fixed,{speaker:'Mira',voice:'Kore',style:''}]}});
    await h.result();assert.ok(calls>1,message);
  }
});

test('audit 3 tokens: Jev offers only NPCs the reply can involve and sends delivery rules once per round',async()=>{
  const cast={voices:[{id:'n'},{id:'m'},{id:'g'},{id:'h'}],fixed:[{speaker:'Narrator',voice:'n',style:''},{speaker:'Mira',voice:'m',style:''}],
    npcs:[{speaker:'Gate guard',voice:'g',style:''},{speaker:'Harbour master',voice:'h',style:''}],useStyle:true};
  const requests=[],h=await harness(null,null,null,null,null,{evaluate:async request=>{
    requests.push(request);
    return {answers:Object.fromEntries(Object.keys(request.questions).map(key=>[key,{choice:key.startsWith('speaker_')?'Gate guard':'neutral'}]))};
  }});
  h.send('planJev',{transcript:'The guard frowned. "Halt." Mira sighed. "Fine."',config:cast});
  const result=(await h.result()).message;assert.equal(result.error,undefined,result.error);
  const speaker=requests.find(request=>request.questions.speaker_0);
  assert.ok(speaker.questions.speaker_0.criteria['Gate guard']);assert.equal(speaker.questions.speaker_0.criteria['Harbour master'],undefined);
  const delivery=requests.find(request=>Object.keys(request.questions).some(key=>key.startsWith('emotion_')));
  assert.match(delivery.state.deliveryGuide,/Delivery guidance/);
  for(const question of Object.values(delivery.questions)){assert.doesNotMatch(question.instructions,/Delivery guidance/);assert.ok(Object.values(question.criteria).every(label=>label.length<40));}
});
test('alive reports only this session\'s still-running requests so a restart is detectable',async()=>{
  let release;const h=await harness(()=>new Promise(resolve=>{release=()=>resolve({content:'D0|Narrator|'});}));
  h.send('plan',{transcript:'"Hello."',config},'long');
  await new Promise(resolve=>setTimeout(resolve,0));
  h.send('alive',{ids:['long','forgotten',7]},'check-1');
  const first=h.sent.find(item=>item.message.id==='check-1').message;assert.deepEqual([...first.result.running],['long']);
  // Another browser session cannot see or probe this one's requests.
  h.send('alive',{ids:['long']},'check-2','user-a','session-b');assert.deepEqual([...h.sent.find(item=>item.message.id==='check-2').message.result.running],[]);
  release();for(let i=0;i<50 && !h.sent.some(item=>item.message.id==='long' && (item.message.result || item.message.error));i++)await new Promise(resolve=>setTimeout(resolve,10));
  h.send('alive',{ids:['long']},'check-3');assert.deepEqual([...h.sent.find(item=>item.message.id==='check-3').message.result.running],[]);
});

test('replies over 1 MB go out as parts the page fetches in turn, under Lumiverse\'s 8 MB connection limit',async()=>{
  const body='A'.repeat(3*1024*1024+5);
  const h=await harness(null,async()=>({status:200,headers:{'content-type':'audio/mpeg'},body,encoding:'base64'}));
  h.send('freesoundPreview',{url:'https://cdn.freesound.org/previews/1/1-hq.mp3'},'big');
  const receipt=(await h.result()).message.result.choirTransfer;
  assert.equal(receipt.parts,4);
  let text='';
  for(let index=0;index<receipt.parts;index++){
    h.send('transferPart',{transfer:receipt.id,index},`part-${index}`);
    const reply=h.sent.find(item=>item.message.id===`part-${index}`)||await new Promise(resolve=>{const wait=()=>{const found=h.sent.find(item=>item.message.id===`part-${index}`);found?resolve(found):setTimeout(wait,5);};wait();});
    assert.ok(JSON.stringify(reply.message).length<1.1*1024*1024);
    text+=reply.message.result.data;
  }
  assert.deepEqual({...JSON.parse(text)},{base64:body,mimeType:'audio/mpeg'});
  for(const item of h.sent)assert.ok(JSON.stringify(item.message).length<1.1*1024*1024);
  // Parts belong to the session that asked; a part can be read again while the reply is kept.
  h.send('transferPart',{transfer:receipt.id,index:0},'other','user-a','session-b');
  h.send('transferPart',{transfer:receipt.id,index:3},'again');
  for(const id of ['other','again'])await new Promise(resolve=>{const wait=()=>h.sent.some(item=>item.message.id===id)?resolve():setTimeout(wait,5);wait();});
  assert.match(h.sent.find(item=>item.message.id==='other').message.error,/no longer available/);
  assert.equal(h.sent.find(item=>item.message.id==='again').message.result.data,text.slice(3*1024*1024));
  // Small replies are unchanged.
  const small=await harness(null,async()=>({status:200,headers:{'content-type':'audio/mpeg'},body:'QUJD'}));
  small.send('freesoundPreview',{url:'https://cdn.freesound.org/previews/1/1-hq.mp3'});
  assert.equal((await small.result()).message.result.base64,'QUJD');
});

test('ambience searches drop files with music or singing unless the search asks for music; effects keep them',async()=>{
  const files=[
    {id:1,name:'Medieval tavern with lute music',tags:['tavern','crowd','lute']},
    {id:2,name:'Busy tavern crowd',tags:['tavern','crowd','chatter','music-production']},
    {id:3,name:'Pub ambience, people singing',tags:['pub','singing']},
    {id:4,name:'Inn chatter loop',tags:['inn','voices','field-recording']},
  ].map(file=>({...file,duration:40,previews:{'preview-hq-mp3':`https://freesound.test/${file.id}.mp3`}}));
  const ids=async(query,kind)=>{
    const h=await harness(null,async()=>({status:200,body:JSON.stringify({results:files})}));
    h.send('freesound',{apiKey:'test-freesound-key',query,kind,filter:'duration:[10 TO 120]'});
    return JSON.parse(JSON.stringify((await h.result()).message.result.results)).map(sound=>sound.id);
  };
  assert.deepEqual(await ids('tavern crowd','ambience'),[2,4]);
  assert.deepEqual(await ids('tavern music','ambience'),[1,2,3,4]);
  assert.deepEqual(await ids('tavern crowd','sfx'),[1,2,3,4]);
});

test('finished replies are kept briefly so a page that missed one can ask for it again',async()=>{
  const h=await harness(async()=>({content:'D0|Narrator|'}));
  h.send('plan',{transcript:'"Hello."',config},'plan-1');
  const first=(await h.result()).message;assert.ok(first.result);
  await new Promise(resolve=>setTimeout(resolve,0));
  h.send('alive',{ids:['plan-1','never']},'check');
  const alive=h.sent.find(item=>item.message.id==='check').message.result;
  assert.deepEqual([...alive.running],[]);assert.deepEqual([...alive.finished],['plan-1']);
  const before=h.sent.length;
  h.send('resend',{ids:['plan-1','never']},'again');
  const replays=h.sent.slice(before).filter(item=>item.message.id==='plan-1');
  assert.equal(replays.length,1);assert.deepEqual(JSON.parse(JSON.stringify(replays[0].message)),JSON.parse(JSON.stringify(first)));
  assert.equal(replays[0].options.frontendSessionId,'session-a');
  assert.equal(h.sent.find(item=>item.message.id==='again').message.result.resent,1);
  // Another browser session cannot fetch this session's replies.
  h.send('resend',{ids:['plan-1']},'spy','user-a','session-b');
  assert.equal(h.sent.find(item=>item.message.id==='spy').message.result.resent,0);
});

test('Find with LLM asks the Planner connection once and returns only well-formed rules',async()=>{
  const requests=[];
  let h=await harness(async input=>{requests.push(input);return {content:'TAG|sola_choices|choice list\nTEXT|Active Pressures:|label\nTAG|bad tag|x'};});
  h.send('skipRules',{tags:[{name:'sola_choices',count:2,sample:'1. I take her hand'},{name:'x'.repeat(200),count:'many',sample:7}],lines:['Active Pressures:',42],connectionId:'llm-a'});
  const result=(await h.result()).message;
  assert.equal(result.error,undefined);
  assert.deepEqual(Array.from(result.result.rules,rule=>rule.rule),['sola_choices','ActivePressures:']);
  assert.equal(requests.length,1);assert.equal(requests[0].connection_id,'llm-a');assert.equal(requests[0].parameters.temperature,0);
  assert.match(requests[0].messages[1].content,/<sola_choices> ×2: 1\. I take her hand/);
  assert.match(requests[0].messages[1].content,new RegExp(`<${'x'.repeat(80)}> ×1: 7`));
  assert.match(requests[0].messages[1].content,/^Active Pressures:$/m);assert.match(requests[0].messages[1].content,/^42$/m);
  h=await harness(async()=>{throw Error('Connection refused');});h.send('skipRules',{tags:[],lines:['x']});
  assert.match((await h.result()).message.error,/Connection refused/);
});

test('Find with LLM reads the preset through the interceptor, and an automatic check runs once per set of preset tags',async()=>{
  const files=new Map(),requests=[];
  const userStorage={getJson:async(path,{fallback})=>files.has(path)?structuredClone(files.get(path)):fallback,setJson:async(path,value)=>{files.set(path,structuredClone(value));}};
  let interceptor;
  const h=await harness(async input=>{requests.push(input);return {content:'TAG|sola_choices|choice menu for the user\nTAG|steel:steady|speech\nTAG|invented|x'};},null,null,null,null,null,{},{registerInterceptor:handler=>{interceptor=handler;},registerMacro:()=>{},userStorage});
  const settle=()=>new Promise(resolve=>setTimeout(resolve,20));
  const answer=async id=>{for(let index=0;index<400;index++){const found=h.sent.find(item=>item.message.id===id && (item.message.result!==undefined || item.message.error!==undefined));if(found)return found.message;await settle();}throw new Error('no answer for '+id);};
  const offers=()=>h.sent.filter(item=>item.message.event==='skipDigest');
  const prompt=[{role:'system',content:'Always end with <sola_choices>numbered options for the user</sola_choices>. Speech goes in <steel:steady>.'},{role:'user',content:'Hi'}];
  // A preview of the prompt is not a reply: nothing is read.
  await interceptor(prompt,{chatId:'chat-p',userId:'user-a',generationType:'normal',dryRun:true});await settle();
  assert.equal(offers().length,0);assert.equal(files.has('skipdigest/chat-p.json'),false);
  const reply=await interceptor(prompt,{chatId:'chat-p',userId:'user-a',generationType:'normal'});await settle();
  assert.equal(reply.messages.length,2,'the prompt itself is unchanged');
  assert.equal(offers().length,1);const {key}=offers()[0].message;
  assert.equal(offers()[0].message.chatId,'chat-p');assert.equal(offers()[0].user,'user-a');assert.equal(offers()[0].options,undefined,'every page of the user hears it');
  assert.deepEqual(Array.from(files.get('skipdigest/chat-p.json').names),['sola_choices','steel:*']);
  // Not checked yet: the next reply offers it again.
  await interceptor(prompt,{chatId:'chat-p',userId:'user-a',generationType:'swipe'});await settle();assert.equal(offers().length,2);
  // Nothing in the replies and no preset read for this chat: no Planner call.
  h.send('skipRules',{tags:[],lines:[],chatId:'chat-none'},'nothing');
  assert.equal((await answer('nothing')).result.nothing,true);assert.equal(requests.length,0);
  // A click sends the instructions with the replies survey; rules for tags they mention are marked.
  h.send('skipRules',{tags:[],lines:[],chatId:'chat-p',ignoredTags:'payload',connectionId:'llm-a'},'click');
  const clicked=await answer('click');
  assert.equal(clicked.error,undefined);
  assert.deepEqual(Array.from(clicked.result.rules,rule=>[rule.rule,rule.inPreset]),[['sola_choices',true],['steel:steady',true],['invented',false]]);
  assert.equal(requests.length,1);
  assert.match(requests[0].messages[1].content,/^Tags the instructions mention: <sola_choices>, <steel:…>$/m);
  assert.match(requests[0].messages[1].content,/numbered options for the user/);
  // Checked now, and saved: replies stop offering it, and an automatic check makes no call.
  assert.deepEqual(Array.from(files.get('skip-checked.json').keys),[key]);
  await interceptor(prompt,{chatId:'chat-p',userId:'user-a',generationType:'normal'});await settle();assert.equal(offers().length,2);
  h.send('skipRules',{tags:[],lines:[],chatId:'chat-p',auto:true},'auto-again');
  assert.equal((await answer('auto-again')).result.checked,true);assert.equal(requests.length,1);
  // A new tag makes a new set: offered again, and the tags the rules already skip are left out.
  const grown=[{role:'system',content:prompt[0].content+' Track mood in <monitor>.'},prompt[1]];
  await interceptor(grown,{chatId:'chat-p',userId:'user-a',generationType:'normal'});await settle();
  assert.equal(offers().length,3);assert.notEqual(offers()[2].message.key,key);
  h.send('skipRules',{tags:[],lines:[],chatId:'chat-p',ignoredTags:'sola_choices',auto:true},'auto-new');
  await answer('auto-new');assert.equal(requests.length,2);
  assert.match(requests[1].messages[1].content,/^Tags the instructions mention: <steel:…>, <monitor>$/m);
  // The same new set on two devices at once: one Planner call.
  const third=[{role:'system',content:grown[0].content+' Asides go in <side_note>.'},prompt[1]];
  await interceptor(third,{chatId:'chat-p',userId:'user-a',generationType:'normal'});await settle();
  h.send('skipRules',{tags:[],lines:[],chatId:'chat-p',auto:true},'device-1');h.send('skipRules',{tags:[],lines:[],chatId:'chat-p',auto:true},'device-2','user-a','session-b');
  const devices=[await answer('device-1'),await answer('device-2')];
  assert.equal(requests.length,3,'two devices, one call');assert.equal(devices.filter(item=>item.result.checked).length,1);
});

test('the casting instruction names the tag rules already skipped, so the model writes no SKIP rows for them',async()=>{
  const files=new Map(),userStorage={getJson:async(path,{fallback})=>files.has(path)?structuredClone(files.get(path)):fallback,setJson:async(path,value)=>{files.set(path,structuredClone(value));}};
  let interceptor;const h=await harness(null,null,null,null,null,null,{},{registerInterceptor:handler=>{interceptor=handler;},registerMacro:()=>{},userStorage});
  h.send('injectContext',{chatId:'chat-s',delivery:'auto',cast:['Mira'],skipTags:['sola_hud','bad tag',7]});await h.result();
  assert.deepEqual(files.get('inject/chat-s.json').skipTags,['sola_hud']);
  const prompt=(await interceptor([{role:'user',content:'Hi'}],{chatId:'chat-s',userId:'user-a',generationType:'normal'})).messages.at(-1).content;
  assert.match(prompt,/Choir already skips everything inside <sola_hud>: write no SKIP rows/);
});

test('saved plans are kept as one file each in user storage, and the ping says so',async()=>{
  const files=new Map(),userStorage={getJson:async(path,{fallback})=>files.has(path)?structuredClone(files.get(path)):fallback,setJson:async(path,value)=>{files.set(path,structuredClone(value));},delete:async path=>{files.delete(path);}};
  const key='plan:'+'a'.repeat(64),call=async(action,input,id)=>{const h=await harness(null,null,null,null,null,null,{},{userStorage});h.send(action,input,id);return (await h.result()).message;};
  assert.equal((await call('ping',{},'p')).result.planFiles,true);
  assert.equal((await call('planGet',{key},'g1')).result.value,null);
  assert.equal((await call('planSet',{key,value:{messageId:'m1',content:'Hi.'}},'s1')).result.saved,true);
  assert.deepEqual(files.get(`plans/${'a'.repeat(64)}.json`),{messageId:'m1',content:'Hi.'});
  assert.equal((await call('planGet',{key},'g2')).result.value.messageId,'m1');
  await call('planRemove',{key},'r1');assert.equal(files.size,0);
  assert.match((await call('planGet',{key:'plan:../x'},'bad')).error,/Invalid saved plan key/);
  const none=await harness(null,null,null,null,null,null,{},{});none.send('planGet',{key},'n');
  assert.match((await none.result()).message.error,/storage is unavailable/);
  none.send('ping',{},'np');assert.equal((await none.result()).message.result.planFiles,false);
});

test('two-voice Gemini calls go to the connection address with the key and return the audio parts without leaking the key',async()=>{
  const calls=[];
  const h=await harness(null,null,null,null,null,null,{},{cors:async(url,options)=>{calls.push({url,options});return {status:200,headers:{'content-type':'application/json'},body:JSON.stringify({candidates:[{content:{parts:[{inlineData:{mimeType:'audio/L16;codec=pcm;rate=24000',data:'AQACAA=='}}]}}]})};}});
  const turns=[{speaker:'Narrator',voice:'Charon',text:'The gate opened.',style:'Calm'},{speaker:'Alice',voice:'Kore',text:'Hello.',style:'Warm'}];
  h.send('geminiDialogue',{apiKey:'secret key',apiUrl:'https://proxy.example/google',model:'gemini-3.8-flash-tts',turns});
  const message=(await h.result()).message;assert.equal(message.error,undefined);
  assert.equal(JSON.stringify(message.result.parts),JSON.stringify([{data:'AQACAA==',mimeType:'audio/L16;codec=pcm;rate=24000'}]));
  assert.equal(calls.length,1);assert.equal(calls[0].url,'https://proxy.example/google/v1beta/models/gemini-3.8-flash-tts:generateContent?key=secret%20key');
  const body=JSON.parse(calls[0].options.body);assert.equal(calls[0].options.method,'POST');
  assert.equal(body.generationConfig.speech_config.multi_speaker_voice_config.speaker_voice_configs.map(item=>item.voice_config.prebuilt_voice_config.voice_name).join(),'Charon,Kore');

  const failing=await harness(null,null,null,null,null,null,{},{cors:async url=>({status:400,headers:{},body:JSON.stringify({error:{message:`bad request for ${url}`}})})});
  failing.send('geminiDialogue',{apiKey:'secret key',model:'gemini-3.8-flash-tts',turns});
  const failed=(await failing.result()).message;
  assert.match(failed.error,/Gemini HTTP 400/);assert.doesNotMatch(failed.error,/secret/);

  const keyless=await harness(null,null,null,null,null,null,{},{cors:async()=>{throw Error('no call expected');}});
  keyless.send('geminiDialogue',{apiKey:'',model:'gemini-3.8-flash-tts',turns});
  assert.match((await keyless.result()).message.error,/Gemini API key/);
});
const outage=()=>Object.assign(Error('Custom (OpenAI-compatible) generate failed (503): The requested provider is currently unavailable.'));
const quickRetries=(fn,ms)=>{if(ms<10000)fn();};
test('sound choices retry a 503 with backoff and succeed once the provider recovers',async()=>{
  let calls=0;const waits=[];const h=await harness(async()=>{calls++;if(calls<3)throw outage();return {content:JSON.stringify({cues:[],ambience:[]})};},null,'custom',(fn,ms)=>{if(ms<10000){waits.push(ms);fn();}});
  h.send('sfx',{segments:[{speaker:'Narrator',text:'The door slammed shut.'}],connectionId:'llm-a'});
  const message=(await h.result()).message;assert.equal(message.error,undefined);assert.equal(calls,3);
  assert.equal(waits.length,2);assert.ok(waits[0]>=850 && waits[0]<=1150);assert.ok(waits[1]>=1700 && waits[1]<=2300);
  assert.ok(h.sent.some(item=>/unavailable \(503\); retrying in \d s \(1\/3\)/.test(item.message.progress?.stage || '')));
});
test('a lasting 503 gives a clear sound-effect error after four tries and suggests a backup connection',async()=>{
  let calls=0;const h=await harness(async()=>{calls++;throw outage();},null,'custom',quickRetries,null,null,{name:'My proxy'});
  h.send('sfx',{segments:[{text:'The door slammed.'}],connectionId:'llm-a'});
  const error=(await h.result()).message.error;assert.equal(calls,4);
  assert.match(error,/^Sound-effect LLM My proxy \(custom · gemini-flash-text\) is unavailable \(503\): .*currently unavailable \(tried 4 times over about 7 s\)\. Set a backup LLM connection/);
});
const backupHarness=generate=>{
  const used=[];let handler;const sent=[];let wake;
  const connections={'llm-a':{id:'llm-a',name:'Main',model:'m1',provider:'custom',is_default:true},'llm-b':{id:'llm-b',name:'Backup',model:'m2',provider:'openai'}};
  vm.runInNewContext(bundle,{spindle:{onFrontendMessage:h=>handler=h,sendToFrontend:message=>{sent.push(message);if(message.result || message.error)wake?.();},
    generate:{raw:async input=>{used.push(input.connection_id);if(input.connection_id==='llm-a')throw outage();return generate(input);}},
    connections:{get:async id=>connections[id],list:async()=>Object.values(connections)}},
    console,Map,Set,AbortController,TextEncoder,setTimeout:(fn,ms)=>{if(ms<10000)fn();return 0;},clearTimeout,URL,crypto:globalThis.crypto,atob,btoa,Uint8Array,DataView});
  return {used,send:(action,input)=>{const done=new Promise(resolve=>wake=()=>resolve(sent.at(-1)));handler({namespace:'choir',action,input,id:'r'},'user-a','s');return done;}};
};
test('sound choices switch to the backup connection when the main one stays unavailable',async()=>{
  const b=backupHarness(()=>({content:JSON.stringify({cues:[],ambience:[]})}));
  const message=await b.send('sfx',{segments:[{text:'The door slammed.'}],connectionId:'llm-a',fallbackConnectionId:'llm-b'});
  assert.equal(message.error,undefined);assert.deepEqual(b.used,['llm-a','llm-a','llm-a','llm-a','llm-b']);assert.match(message.result.backup,/Used backup LLM Backup .*Main .*503/);
});
test('the planner retries a 503, then switches to the backup connection',async()=>{
  let calls=0;const h=await harness(async()=>{if(++calls<2)throw outage();return {content:'D0|Narrator|'};},null,'custom',quickRetries);
  h.send('plan',{transcript:'"Hello."',config});const message=(await h.result()).message;assert.equal(message.error,undefined);assert.equal(calls,2);
  const b=backupHarness(()=>({content:'D0|Narrator|'}));
  const switched=await b.send('plan',{transcript:'"Hello."',config,connectionId:'llm-a',fallbackConnectionId:'llm-b'});
  assert.equal(switched.error,undefined);assert.deepEqual(b.used,['llm-a','llm-a','llm-a','llm-a','llm-b']);assert.match(switched.result.backup,/Used backup LLM Backup/);
});
test('a lasting planner rate limit is retried four times, then named',async()=>{
  let requests=0;const h=await harness(async()=>{requests++;throw Error('Custom (OpenAI-compatible) generate failed (429): Rate limit reached for requests');},null,null,quickRetries);
  h.send('plan',{transcript:'"Hello."',config});
  assert.match((await h.result()).message.error,/Planner LLM .* is unavailable \(429\): .*Rate limit.*tried 4 times/);assert.equal(requests,4);
});
test('non-transient provider errors are not retried',async()=>{
  let calls=0;const h=await harness(async()=>{calls++;throw Error('Custom (OpenAI-compatible) generate failed (401): Invalid API key');},null,null,quickRetries);
  h.send('sfx',{segments:[{text:'The door slammed.'}]});assert.match((await h.result()).message.error,/401/);assert.equal(calls,1);
});
