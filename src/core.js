// Apply only edits made since this tab's baseline to the newest saved value.
// Named cast arrays merge by speaker, so editing one voice preserves additions,
// removals and unrelated voice edits made in another tab.
export function mergeSettingsChanges(latest, baseline, local) {
  if(JSON.stringify(local)===JSON.stringify(baseline))return structuredClone(latest);
  const object=value=>value!==null && typeof value==='object' && !Array.isArray(value);
  if(object(local)){
    // An intentional edit wins a concurrent deletion as a complete value.
    // Keeping only changed fields here could drop an actor's speaker or voice.
    if(latest===undefined && baseline!==undefined)return structuredClone(local);
    const before=object(baseline)?baseline:{},current=object(latest)?latest:{};
    return Object.fromEntries([...new Set([...Object.keys(current),...Object.keys(before),...Object.keys(local)])].flatMap(key=>{
      const value=mergeSettingsChanges(current[key],before[key],local[key]);
      return value===undefined?[]:[[key,value]];
    }));
  }
  const named=value=>Array.isArray(value) && value.every(item=>object(item) && typeof item.speaker==='string') && new Set(value.map(item=>item.speaker.trim().toLowerCase())).size===value.length;
  if(named(local) && named(baseline) && named(latest)){
    const index=items=>new Map(items.map(item=>[item.speaker.trim().toLowerCase(),item]));
    const before=index(baseline),current=index(latest),edited=index(local);
    const reordered=JSON.stringify([...before.keys()])!==JSON.stringify([...edited.keys()]);
    const order=[...new Set(reordered?[...edited.keys(),...current.keys()]:[...current.keys(),...edited.keys()])];
    return order.flatMap(key=>{
      const value=mergeSettingsChanges(current.get(key),before.get(key),edited.get(key));
      return value===undefined?[]:[value];
    });
  }
  return structuredClone(local);
}

// Choir's UUIDs come from Lumiverse's own frontend helper, ctx.uuid.v4() (frontend-uuid-v1):
// crypto.randomUUID exists only in secure contexts, so a Lumiverse reached over plain HTTP
// (a LAN or remote host) has none. A Lumiverse older than the helper gets the same v4 IDs
// from getRandomValues, which works everywhere; crypto.randomUUID is never called.
export function hostUuid(ctx,cryptoApi=globalThis.crypto) {
  // The helper throws once the extension's page context is unloaded; a save finishing late still gets an ID.
  if(typeof ctx?.uuid?.v4==='function' && (ctx.host?.capabilities?.['frontend-uuid-v1'] ?? 0)>=1)try{return ctx.uuid.v4();}catch{}
  return randomUuid(cryptoApi);
}
// Without any crypto object the bytes are merely unpredictable enough for request and element IDs.
function randomUuid(cryptoApi=globalThis.crypto) {
  const bytes=new Uint8Array(16);
  if(typeof cryptoApi?.getRandomValues==='function')cryptoApi.getRandomValues(bytes);
  else for(let index=0;index<bytes.length;index++)bytes[index]=Math.floor(Math.random()*256);
  bytes[6]=(bytes[6]&0x0f)|0x40;bytes[8]=(bytes[8]&0x3f)|0x80;
  const hex=Array.from(bytes,byte=>byte.toString(16).padStart(2,'0')).join('');
  return `${hex.slice(0,8)}-${hex.slice(8,12)}-${hex.slice(12,16)}-${hex.slice(16,20)}-${hex.slice(20)}`;
}

const SHA256_ROUND_CONSTANTS = new Uint32Array([
  0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,
  0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,
  0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,
  0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,
  0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,
  0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,
  0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,
  0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2
]);

export async function sha256Hex(value,cryptoApi=globalThis.crypto) {
  const bytes=new TextEncoder().encode(value);
  if(typeof cryptoApi?.subtle?.digest==='function') {
    const digest=await cryptoApi.subtle.digest('SHA-256',bytes);
    return Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,'0')).join('');
  }
  // Saved-plan keys must match the existing SHA-256 keys across HTTP and HTTPS.
  const padded=new Uint8Array(Math.ceil((bytes.length+9)/64)*64);padded.set(bytes);padded[bytes.length]=0x80;
  const view=new DataView(padded.buffer);
  view.setUint32(padded.length-8,Math.floor(bytes.length/0x20000000));view.setUint32(padded.length-4,(bytes.length*8)>>>0);
  const hash=new Uint32Array([0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19]);
  const words=new Uint32Array(64),rotate=(word,bits)=>(word>>>bits)|(word<<(32-bits));
  for(let offset=0;offset<padded.length;offset+=64) {
    for(let i=0;i<16;i++)words[i]=view.getUint32(offset+i*4);
    for(let i=16;i<64;i++) {
      const x=words[i-15],y=words[i-2];
      words[i]=words[i-16]+(rotate(x,7)^rotate(x,18)^(x>>>3))+words[i-7]+(rotate(y,17)^rotate(y,19)^(y>>>10));
    }
    let [a,b,c,d,e,f,g,h]=hash;
    for(let i=0;i<64;i++) {
      const first=(h+(rotate(e,6)^rotate(e,11)^rotate(e,25))+((e&f)^(~e&g))+SHA256_ROUND_CONSTANTS[i]+words[i])>>>0;
      const second=((rotate(a,2)^rotate(a,13)^rotate(a,22))+((a&b)^(a&c)^(b&c)))>>>0;
      h=g;g=f;f=e;e=(d+first)>>>0;d=c;c=b;b=a;a=(first+second)>>>0;
    }
    for(const [i,word] of [a,b,c,d,e,f,g,h].entries())hash[i]+=word;
  }
  return Array.from(hash,word=>word.toString(16).padStart(8,'0')).join('');
}

export const GEMINI_VOICES = [
  ['Zephyr','Bright'], ['Puck','Upbeat'], ['Charon','Informative'], ['Kore','Firm'],
  ['Fenrir','Excitable'], ['Leda','Youthful'], ['Orus','Firm'], ['Aoede','Breezy'],
  ['Callirrhoe','Easy-going'], ['Autonoe','Bright'], ['Enceladus','Breathy'],
  ['Iapetus','Clear'], ['Umbriel','Easy-going'], ['Algieba','Smooth'],
  ['Despina','Smooth'], ['Erinome','Clear'], ['Algenib','Gravelly'],
  ['Rasalgethi','Informative'], ['Laomedeia','Upbeat'], ['Achernar','Soft'],
  ['Alnilam','Firm'], ['Schedar','Even'], ['Gacrux','Mature'],
  ['Pulcherrima','Forward'], ['Achird','Friendly'], ['Zubenelgenubi','Casual'],
  ['Vindemiatrix','Gentle'], ['Sadachbia','Lively'], ['Sadaltager','Knowledgeable'], ['Sulafat','Warm']
].map(([id,description]) => ({id,name:id,description,
  gender:['Zephyr','Kore','Leda','Aoede','Callirrhoe','Autonoe','Despina','Erinome','Laomedeia','Achernar','Gacrux','Pulcherrima','Vindemiatrix','Sulafat'].includes(id)?'female':'male'}));

// Lumiverse's OpenAI provider exposes these built-in IDs without gender metadata.
export const OPENAI_VOICES = ['alloy','ash','ballad','cedar','coral','echo','fable','marin','nova','onyx','sage','shimmer','verse']
  .map(id=>({id,name:id[0].toUpperCase()+id.slice(1)}));

export function additionalVoices(value) {
  return String(value || '').split('\n').filter(line=>line.trim()).map(line=>{
    const [id,...description]=line.split('|');
    return {id:id.trim(),name:id.trim(),description:description.join('|').trim()};
  });
}

export function apiErrorMessage(raw,status) {
  let detail='';
  try {
    const body=JSON.parse(raw);
    detail=[body?.error?.message,body?.error?.detail,body?.error,body?.message,body?.detail,body?.error_description,typeof body==='string'?body:''].find(value=>typeof value==='string' && value.trim()) || '';
  } catch {detail=String(raw || '');}
  detail=detail.replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>|<style\b[^>]*>[\s\S]*?<\/style\s*>/gi,' ')
    .replace(/<[^>]*>/g,' ').replace(/&nbsp;|&#160;/gi,' ').replace(/&amp;/gi,'&').replace(/\s+/g,' ').trim();
  if([502,504].includes(status) && /cloudflare/i.test(detail) && /Host Error/i.test(detail)){
    const ray=/Cloudflare Ray ID:\s*([a-f0-9]+)/i.exec(detail)?.[1];
    detail=`Cloudflare reports a Lumiverse host or gateway failure. Check Lumiverse and reverse proxy logs to identify the cause.${ray?` Cloudflare Ray ID: ${ray}.`:''}`;
  }
  detail=detail.slice(0,500);
  return `Lumiverse API HTTP ${status}${detail?`: ${detail}`:': The server or gateway returned no error details.'}`;
}

// Names a backend action in timeout messages. Speech synthesis goes straight to
// Lumiverse, so no backend action is a TTS request.
export function backendRequestKind(action) {
  return ['plan','planJev','planWithJev','testPlanner','skipCheck','skipRules','cardCast'].includes(action)?'Planner'
    : ['sfx','freesound','freesoundPreview'].includes(action)?'Sound effect'
    : ['music','musicAudio'].includes(action)?'Music'
    : action==='searchVoices'?'Voice search'
    : action==='geminiDialogue'?'Gemini speech':'Choir';
}

// Some presets write braille or Hangul blanks for spaces: "Vic⠀Havoc" is still Vic Havoc.
const BLANK_SPACES=/[⠀ㅤᅟᅠﾠ]/g;
export function normalizeName(value) {
  return String(value || '').normalize('NFKC').replace(BLANK_SPACES, ' ').trim().replace(/\s+/g, ' ').toLowerCase();
}

const roleNames=new Set(['narrator','persona','user','you','character','npc','unknown','the','a','an','guard','captain','doctor','dr','sir','lady','lord','man','woman','soldier','waiter','bartender']);
const personNameParts=name=>{
  const parts=normalizeName(name).split(' ');
  return parts.length<=4 && parts.every(part=>/^[\p{L}\p{M}][\p{L}\p{M}'’-]+$/u.test(part)) && !roleNames.has(parts[0])?parts:[];
};
const fullNameFamilies=names=>{
  const families=new Map();
  for(const name of names){const parts=personNameParts(name);if(parts.length<2)continue;const family=families.get(parts[0]) || new Set();family.add(normalizeName(name));families.set(parts[0],family);}
  return families;
};

// Exact names always win. A short/full-name match must have only one full name
// in the cast and this reply; shared first names and fuzzy collisions stay distinct.
export function castIdentityResolver(actors,extraNames=[]) {
  const names=actor=>[actor.speaker,...(actor.aliases || [])];
  const families=fullNameFamilies([...actors.flatMap(names),...extraNames]);
  const one=matches=>matches.length===1?matches[0]:undefined;
  return name=>{
    const key=normalizeName(name),exact=actors.filter(actor=>normalizeName(actor.speaker)===key);
    if(exact.length)return one(exact);
    const aliases=actors.filter(actor=>(actor.aliases || []).some(alias=>normalizeName(alias)===key));
    if(aliases.length)return one(aliases);
    const loose=actors.filter(actor=>names(actor).some(alias=>castKey(alias)===castKey(name)));
    if(loose.length)return one(loose);
    const parts=personNameParts(name);
    if(!parts.length || families.get(parts[0])?.size!==1)return;
    return one(actors.filter(actor=>names(actor).some(alias=>{
      const other=personNameParts(alias);
      return other[0]===parts[0] && (parts.length===1 || other.length===1);
    })));
  };
}

// Keep the first saved voice and settings. Unique short/full names identify one
// person; the narrator/persona slots and ambiguous first names stay independent.
export function reconcileCastDuplicates(value) {
  if(!Array.isArray(value?.fixed))return value;
  let changed=false;
  const all=[...value.fixed,...Object.values(value.casts || {}).flat(),...(value.npcs || [])];
  const families=fullNameFamilies(all.flatMap(actor=>[actor.speaker,...(actor.aliases || [])]));
  const identity=name=>{const parts=personNameParts(name);return parts.length && families.get(parts[0])?.size===1?parts[0]:normalizeName(name);};
  const combine=(first,actor)=>{
    changed=true;
    const key=normalizeName(first.speaker);
    const spellings=new Map();
    for(const alias of [actor.speaker,...(first.aliases || []),...(actor.aliases || [])])if(normalizeName(alias)!==key && castKey(alias)!==castKey(first.speaker) && !spellings.has(castKey(alias)))spellings.set(castKey(alias),alias);
    const aliases=[...spellings.values()].slice(0,30);
    // The first saved voice wins; a row without one takes the duplicate's voice.
    const voiced=!first.voice && actor.voice?{voice:actor.voice,...(actor.route?{route:actor.route}:{})}:{};
    return {...first,...voiced,...(aliases.length?{aliases}:{})};
  };
  // One row naming the other (ignoring case and punctuation) is the same person.
  const names=actor=>[actor.speaker,...(actor.aliases || [])].map(castKey).filter(Boolean);
  const namesEachOther=(a,b)=>names(a).includes(castKey(b.speaker)) || names(b).includes(castKey(a.speaker));
  const unique=(actors,protectedSlots=0)=>{
    const result=[],positions=new Map(),families=new Map();
    for(const [slot,actor] of actors.entries()){
      const key=normalizeName(actor.speaker),family=identity(actor.speaker);
      const named=slot>=protectedSlots?result.findIndex((other,index)=>index>=protectedSlots && namesEachOther(other,actor)):-1;
      const index=positions.get(key) ?? (slot>=protectedSlots?families.get(family):undefined) ?? (named>=0?named:undefined);
      if(index===undefined){if(key)positions.set(key,result.length);if(slot>=protectedSlots)families.set(family,result.length);result.push(actor);continue;}
      positions.set(key,index);result[index]=combine(result[index],actor);
    }
    return result;
  };
  const fixed=unique(value.fixed,2);
  const clean=actors=>unique(actors.filter(actor=>{
    const matches=fixed.flatMap((lead,index)=>normalizeName(lead.speaker)===normalizeName(actor.speaker) || (lead.aliases || []).some(alias=>normalizeName(alias)===normalizeName(actor.speaker)) || index>=2 && identity(lead.speaker)===identity(actor.speaker)?[index]:[]);
    if(matches.length!==1)return true;
    const index=matches[0];fixed[index]=combine(fixed[index],actor);return false;
  }));
  const casts=Object.fromEntries(Object.entries(value.casts || {}).map(([route,actors])=>[route,clean(actors)]));
  const npcs=Array.isArray(value.npcs)?clean(value.npcs):undefined;
  if(!changed)return value;
  const canonical=new Map([...fixed,...Object.values(casts).flat(),...(npcs || [])].flatMap(actor=>(actor.aliases || []).map(alias=>[normalizeName(alias),actor.speaker])));
  const singleVoices=value.singleVoices && Object.fromEntries(Object.entries(value.singleVoices).map(([route,voices])=>{
    const updated={...voices};
    for(const [name,voice] of Object.entries(voices)){const target=canonical.get(normalizeName(name));if(target && normalizeName(target)!==normalizeName(name)){if(!updated[target])updated[target]=voice;delete updated[name];}}
    return [route,updated];
  }));
  return {...value,fixed,casts,...(npcs?{npcs}:{}),...(singleVoices?{singleVoices}:{})};
}

export const escapePattern = value => value.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');

// Preserve older free-form instructions. Only unambiguous name mappings and
// hyphenated respellings are interpreted as pronunciation rules.
export function namePronunciationTarget(actor) {
  return actor.sayAsName?.trim() || actor.speaker?.trim() || '';
}

export function namePronunciation(actor) {
  if(Object.hasOwn(actor,'sayAs'))return typeof actor.sayAs==='string'?actor.sayAs.trim():'';
  const legacy=actor.pronunciation?.trim() || '';
  const name=escapePattern(namePronunciationTarget(actor));
  const explicit=name && legacy.match(new RegExp(`^(?:pronounce\\s+)?${name}\\s*(?::|=|is pronounced as|is pronounced|as)\\s*["“']?(.+?)["”']?\\.?$`,'iu'));
  const spelling=(explicit?.[1] || (/^[\p{L}\p{M}]+(?:[-‐‑][\p{L}\p{M}]+)+$/u.test(legacy)?legacy:'')).trim();
  return spelling.length<=120 && !/[<>\[\]\r\n]/u.test(spelling)?spelling:'';
}

export function namePronunciations(actors=[]) {
  const rules=new Map();
  for(const actor of actors){
    const name=namePronunciationTarget(actor),sayAs=namePronunciation(actor);
    if(name && normalizeName(actor.speaker)!=='narrator' && sayAs && sayAs!==name)rules.set(normalizeName(name),{name,sayAs});
  }
  return [...rules.values()].sort((a,b)=>b.name.length-a.name.length || a.name.localeCompare(b.name));
}

function wholeNamePattern(names,flags='giu') {
  // Match the same written name through HTML spacing and equivalent accent
  // encodings, while keeping unrelated source text byte-for-byte intact.
  const pattern=name=>name.trim().split(/\s+/u).map(word=>[...word.normalize('NFC')].map(letter=>{
    const composed=escapePattern(letter),decomposed=escapePattern(letter.normalize('NFD'));
    return composed===decomposed?composed:`(?:${composed}|${decomposed})`;
  }).join('')).join('\\s+');
  return names.length?new RegExp(`(?<![\\p{L}\\p{M}\\p{N}_-])(?:${names.map(pattern).join('|')})(?![\\p{L}\\p{M}\\p{N}_-])`,flags):null;
}

export function respellNames(text,actors=[]) {
  // Match the name as written (or in capitals) only: Will and Rose are names,
  // "he will go" and "the sun rose" are not.
  const rules=namePronunciations(actors),pattern=wholeNamePattern(rules.flatMap(rule=>[rule.name,rule.name.toUpperCase()]),'gu');
  const spellings=new Map(rules.map(rule=>[normalizeName(rule.name),rule.sayAs]));
  // One pass prevents rules from rewriting each other's replacement text.
  return pattern?text.replace(pattern,name=>spellings.get(normalizeName(name))):text;
}

// Multi-character cards commonly give each person a top-level heading or named XML section.
// Require those explicit profiles before splitting a title: "War and Peace" is not a cast list.
export function characterCardRoles(card={}) {return characterCardRoleDiscovery(card).roles;}

// These labels describe card structure or authoring rules, not a person's
// identity. A mention of "main character" inside them is not profile evidence.
const cardSectionName=value=>/^(?:speech|personality|appearance|background|history|relationships|likes|dislikes|behavio[u]?r|notes|details|voice|goals|traits|scenario|instructions?|guidelines?|rules?|examples?|example\s*dialogue|(?:narrative|narration|story|storytelling|writing|roleplay|role\s*play|response|dialogue|system|character|formatting|output)\s*(?:guidelines?|rules?|instructions?|requirements?|constraints?|style|format))$/i.test(String(value || '').replace(/[*_`]/g,'').replace(/[-:：]+/g,' ').trim());

// Check all card fields and keep each profile inside its own section.
export function characterCardRoleDiscovery(card={}) {
  // "Name: Weston Vance." ends a sentence; the full stop is not part of the name.
  const clean=value=>value.replace(/[*_`]/g,'').replace(/^character(?:\s+\d+)?\s*:\s*/i,'').replace(/(?:['’]s)?\s+(?:data|profile|details|character sheet)$/i,'').trim().replace(/[\s.,;:!?]+$/u,'');
  const title=String(card.name || '').split(/\s*\|\s*/)[0];
  const titleNames=title.split(/\s+and\s+|\s*[&+]\s*|,\s*/i).map(name=>name.trim()).filter(Boolean);
  // "Name: Shoto Todoroki. Hero name: Shoto. Age: 25." holds more than the name: it ends at the
  // first sentence break, but not after a title such as "Dr." or an initial.
  // Alias lists separate names with ; and |, so only a full stop, ! or ? ends one there.
  const firstSentence=(value,list=false)=>value.split(list?/(?<!\b(?:Dr|Mr|Mrs|Ms|Mx|St|Jr|Sr|Prof|Capt|Lt|Sgt|Gen|Col|Mt|[A-Z]))[.!?]\s+/u:/(?<!\b(?:Dr|Mr|Mrs|Ms|Mx|St|Jr|Sr|Prof|Capt|Lt|Sgt|Gen|Col|Mt|[A-Z]))[.;!?]\s+|\s+\|\s+/u)[0];
  const nameFields=text=>[...text.matchAll(/^\s*(?:[-*]\s*)?(?:\*\*)?(?:Character\s+)?Name(?:\*\*)?\s*:\s*([^\n\r]+)/gim)].map(match=>clean(firstSentence(match[1])));
  // A name in brackets is its own alias: "Great Explosion Murder God Dynamight ("Dynamight")".
  const bracketed=alias=>{const inner=alias.match(/\(\s*["“']?([^()"“”']+)["”']?\s*\)/u)?.[1]?.trim(),outer=alias.replace(/\s*\([^()]*\)\s*/gu,' ').trim();return inner?[outer,inner]:[alias];};
  const aliasFields=text=>[...text.matchAll(/(?:^|[.!?][ \t]+)[ \t]*(?:[-*]\s*)?(?:\*\*)?(?:Alias(?:es)?|Also known as|Nicknames?|(?:Hero|Code|Stage|Pen|Villain)\s+name|Call\s*sign)(?:\*\*)?[ \t]*:[ \t]*([^\n\r]+)/gim)]
    .flatMap(match=>clean(firstSentence(match[1],true)).replace(/[.!?]+$/g,'').split(/[,;|]|\s+\/\s+/u)).flatMap(alias=>bracketed(alias.trim())).map(alias=>alias.trim())
    .filter(alias=>alias && alias.length<=100 && !/[.!?][ \t]+/.test(alias));
  const profiles=[];let needsAnalysis=false;
  const secondary=value=>/^(?:NPCs?|supporting (?:cast|characters?)|secondary (?:cast|characters?)|side characters?|incidental characters?)$/i.test(String(value || '').trim());
  const add=(name,aliases,description,start)=>profiles.push({name,aliases:[...new Set([...aliases,...aliasFields(description)])].slice(0,30),description:description.trim().slice(0,8000),__start:start});
  for(const field of ['description','personality','scenario','first_mes']){
  const fieldStart=profiles.length;
  const description=String(card[field] || '');
  if(!description.trim())continue;
  try{
    const data=JSON.parse(description.replace(/^\s*```(?:json)?\s*|\s*```\s*$/g,''));
    const entries=Array.isArray(data)?data:data.characters || data.cast || data.profiles;
    if(Array.isArray(entries) && entries.length){
      profiles.push(...validateCardRoles(entries.filter(entry=>!secondary(entry.role || entry.category || entry.type)).map(entry=>({name:entry.name,aliases:entry.aliases || [],description:typeof entry.description==='string'?entry.description:JSON.stringify(entry)}))));
      continue;
    }
  }catch{}
  const headings=[...description.matchAll(/^(#{1,6})[ \t]+([^#\n\r]{1,100})[ \t]*$/gm)].map(match=>({name:clean(match[2]),level:match[1].length,start:match.index,end:match.index+match[0].length}));
  const sections=[...description.matchAll(/(?=<([\w-]+)\b[^>]*>([\s\S]*?)<\/\1\s*>)/g)].map(match=>({tag:match[1],text:match[2],start:match.index})).sort((a,b)=>a.text.length-b.text.length);
  const excludedSpans=[...headings.filter(heading=>secondary(heading.name) || cardSectionName(heading.name)).map(heading=>[heading.start,headings.find(next=>next.start>heading.start && next.level<=heading.level)?.start ?? description.length]),...sections.filter(section=>secondary(section.tag.replace(/[_-]/g,' ')) || cardSectionName(section.tag)).map(section=>[section.start,section.start+section.text.length+section.tag.length*2+5])];
  const excludedProfile=(start,text)=>excludedSpans.some(([from,to])=>start>=from && start<to) || /^\s*(?:[-*]\s*)?(?:role|category|type)\s*:\s*(?:NPC|supporting character|secondary character)\b/im.test(text);
  const candidates=headings.flatMap((heading,index)=>{
    const next=headings[index+1];
    const block=description.slice(heading.end,next?.start),names=nameFields(block);
    if(excludedProfile(heading.start,block))return [];
    const inTitle=titleNames.some(name=>normalizeName(name)===normalizeName(heading.name));
    // A prefix such as "QA - " belongs to the card title, not the first
    // person's name. Require that person's own profile before accepting a
    // heading that only matches a decorated part of the title.
    const decoratedTitle=titleNames.some(name=>name.split(/\s+-\s+|\s*[–—:]\s*/u).some(part=>normalizeName(part)===normalizeName(heading.name)));
    const ownProfile=new RegExp(`^\\s*(?:\\*{1,2})?${escapePattern(heading.name)}(?:\\*{1,2})?(?:\\s+(?:is|was|has|uses)\\b|\\s*[:：])`,'iu').test(block);
    const namedSection=sections.some(section=>normalizeName(section.tag.replace(/[_-]/g,' '))===normalizeName(heading.name));
    const explicitLead=/\b(?:lead|primary character|main character|playable character)\b/i.test(block);
    return names.length===1 || inTitle || decoratedTitle && ownProfile || namedSection || explicitLead?[{...heading,fullName:names.length===1?names[0]:undefined}]:[];
  });
  const spans=[],seenSections=new Set();
  for(const section of sections){
    if(excludedProfile(section.start,section.text))continue;
    const names=nameFields(section.text);
    const heading=candidates.find(item=>item.start>=section.start && item.start<section.start+section.text.length && (normalizeName(item.name)===normalizeName(section.tag.replace(/[_-]/g,' ')) || names.some(name=>normalizeName(name)===normalizeName(item.fullName))));
    const sectionTitle=titleNames.find(name=>normalizeName(name)===normalizeName(section.tag.replace(/[_-]/g,' ')));
    if(names.length!==1 && !sectionTitle && (!heading || normalizeName(heading.name)!==normalizeName(section.tag.replace(/[_-]/g,' '))))continue;
    const fullName=names[0] || heading?.name || sectionTitle,key=normalizeName(fullName);
    if(seenSections.has(key))continue;seenSections.add(key);
    const short=titleNames.find(name=>normalizeName(name)===normalizeName(heading?.name) || new RegExp(`^${escapePattern(name)}(?:\\s|$)`,'i').test(fullName));
    add(short || fullName,[...(short && normalizeName(short)!==key?[fullName]:[]),...(!short && fullName.includes(' ')?[fullName.split(' ').find(word=>!/^(?:Dr|Mr|Mrs|Ms|Mx|Prof|Sir|Dame|Lady|Lord|Capt|Lt|Sgt|Gen|Col).?$/i.test(word))].filter(Boolean):[])],section.text,section.start);
    spans.push([section.start,section.start+section.text.length+section.tag.length*2+5]);
  }
  for(const heading of candidates){
    if(spans.some(([start,end])=>heading.start>=start && heading.start<end))continue;
    const next=headings.find(item=>item.start>heading.start && (candidates.some(candidate=>candidate.start===item.start) || item.level<=heading.level && !/^(?:speech|personality|appearance|background|history|relationships|likes|dislikes|behavio[u]?r|notes|details|voice|goals|traits|scenario)$/i.test(item.name)));
    const profile=description.slice(heading.start,next?.start);
    add(heading.name,heading.fullName && normalizeName(heading.fullName)!==normalizeName(heading.name)?[heading.fullName]:[],profile,heading.start);
    spans.push([heading.start,next?.start ?? description.length]);
  }
  let remainder=description;
  for(const [start,end] of spans.sort((a,b)=>b[0]-a[0]))remainder=remainder.slice(0,start)+remainder.slice(end);
  if(remainder.replace(/<[^>]*>|^[ \t]*#{1,6}[^\n]*$/gm,'').trim())needsAnalysis=true;
  profiles.splice(fieldStart,profiles.length-fieldStart,...profiles.slice(fieldStart).sort((a,b)=>a.__start-b.__start));
  }
  const aliasOwners=new Map();
  for(const profile of profiles)for(const alias of profile.aliases){
    const key=normalizeName(alias),owners=aliasOwners.get(key) || new Set();
    owners.add(normalizeName(profile.name));aliasOwners.set(key,owners);
  }
  const ambiguousAliases=new Set([...aliasOwners].filter(([,owners])=>owners.size>1).map(([alias])=>alias));
  const roles=[];
  for(const profile of profiles){
    const names=[profile.name,...profile.aliases].map(normalizeName).filter(name=>!ambiguousAliases.has(name));
    const existing=roles.find(role=>normalizeName(role.name)===normalizeName(profile.name) || [role.name,...role.aliases].some(name=>!ambiguousAliases.has(normalizeName(name)) && names.includes(normalizeName(name))));
    if(existing){
      existing.aliases=[...new Set([...existing.aliases,profile.name,...profile.aliases])].filter(name=>normalizeName(name)!==normalizeName(existing.name));
      if(!existing.description.includes(profile.description))existing.description=(existing.description+'\n'+profile.description).slice(0,8000);
    }else roles.push(profile);
  }
  return {roles:roles.length?validateCardRoles(roles):[],needsAnalysis:needsAnalysis || !roles.length};
}

// Aliases are optional hints, so a card's unusable ones are dropped rather than rejecting the
// card: a JSON card may write "aliases": "Bob, Bobby" as text, and merged or heading-derived
// names may be empty, too long or too many.
export function cardAliases(value,name='') {
  const entries=Array.isArray(value)?value:typeof value==='string'?value.split(/[,;|]|\s+\/\s+/u):[];
  const seen=new Set([normalizeName(name)]),aliases=[];
  for(const entry of entries){
    const alias=typeof entry==='string'?entry.trim():'';
    if(!alias || alias.length>100 || seen.has(normalizeName(alias)))continue;
    seen.add(normalizeName(alias));aliases.push(alias);
    if(aliases.length===30)break;
  }
  return aliases;
}

export function validateCardRoles(roles) {
  if(!Array.isArray(roles) || roles.length>20)throw new Error('Card analysis must return at most 20 lead characters.');
  const names=new Set();
  const result=roles.filter(role=>!cardSectionName(role?.name)).map(role=>{
    const name=typeof role?.name==='string'?role.name.trim():'';
    if(!name || name.length>100 || ['narrator','persona','user','{{user}}','{{char}}'].includes(normalizeName(name)) || names.has(normalizeName(name)))throw new Error('Card analysis returned invalid or duplicate character names.');
    names.add(normalizeName(name));
    return {name,aliases:cardAliases(role.aliases,name),description:String(role.description || '').slice(0,8000)};
  });
  // A short name shared by two people is not a usable alias.
  const aliasCounts=new Map();for(const role of result)for(const alias of new Set(role.aliases.map(normalizeName)))aliasCounts.set(alias,(aliasCounts.get(alias) || 0)+1);
  for(const role of result)role.aliases=[...new Set(role.aliases)].filter(alias=>!names.has(normalizeName(alias)) && aliasCounts.get(normalizeName(alias))===1);
  return result;
}

// Evidence must still occur in one card field. Normalize presentation only;
// paraphrases and invented excerpts are not evidence for a new lead.
// One decoder for every text Choir reads: named basics plus any numeric entity (&#8220;, &#x201C;).
// A single pass, so "&amp;lt;" stays "&lt;" as written.
const HTML_ENTITY=/&(quot|apos|nbsp|amp|lt|gt|mdash|ndash|hellip|lsquo|rsquo|ldquo|rdquo|laquo|raquo|#\d+|#x[a-f0-9]+);/gi;
function decodeEntity(entity,name){
  const known={quot:'"',apos:"'",nbsp:' ',amp:'&',lt:'<',gt:'>',mdash:'—',ndash:'–',hellip:'…',lsquo:'‘',rsquo:'’',ldquo:'“',rdquo:'”',laquo:'«',raquo:'»'},key=name.toLowerCase();
  if(Object.hasOwn(known,key))return known[key];
  const point=key.startsWith('#x')?parseInt(key.slice(2),16):Number(key.slice(1));
  return Number.isInteger(point) && point>0 && point<=0x10ffff && (point<0xd800 || point>0xdfff)?String.fromCodePoint(point):entity;
}
export function cardAnalysisRoles(rawRoles,card={}) {
  const candidates=validateCardRoles(rawRoles);
  const normalize=value=>String(value || '')
    .replace(/<\/?(?:p|div|li|h[1-6]|br|section|article|blockquote)\b[^>]*>/gi,' ').replace(/<[^>]*>/g,'')
    .replace(HTML_ENTITY,decodeEntity)
    .normalize('NFKC').replace(/[\u2018\u2019]/g,"'").replace(/[\u201c\u201d]/g,'"')
    .replace(/(\*{1,3}|_{1,3}|`{1,3})([^\n]*?)\1/g,'$2').replace(/\s+/gu,' ').trim().toLowerCase();
  const sources=['name','description','personality','scenario','first_mes'].map(field=>normalize(card[field]));
  const rawByName=new Map(rawRoles.map(role=>[normalizeName(role?.name),role]));
  const verified=new Set(candidates.flatMap(role=>{
    const quote=rawByName.get(normalizeName(role.name))?.evidence;
    if(typeof quote!=='string' || !quote.trim() || quote.length>600)return [];
    const evidence=normalize(quote);
    return evidence && sources.some(source=>source.includes(evidence))?[normalizeName(role.name)]:[];
  }));
  return validateCardRoles(rawRoles.filter(role=>verified.has(normalizeName(role?.name))));
}

// A decorated single-character card title is another name for an existing lead,
// not an NPC. Require a matching lead identity; scenario titles and group cards
// cannot safely be assigned to one person from their title alone.
export function reconcileCardCast(value,card={}) {
  const title=String(card.name || '').trim(),name=title.split(/\s*\|+\s*/)[0].trim();
  const roles=characterCardRoles(card);
  if(!title || !name || roles.length>1)return value;
  const identities=new Set([title,name].map(normalizeName));
  const profileNames=new Set(roles.flatMap(role=>[role.name,...role.aliases]).map(normalizeName));
  const leads=(value.fixed || []).slice(2).filter(actor=>[actor.speaker,...(actor.aliases || [])].some(alias=>identities.has(normalizeName(alias))) && (!roles.length || profileNames.has(normalizeName(name)) || [actor.speaker,...(actor.aliases || [])].some(alias=>profileNames.has(normalizeName(alias)))));
  if(leads.length!==1)return value;
  const lead=leads[0],canonical=normalizeName(lead.speaker);
  const occupied=new Set((value.fixed || []).filter(actor=>actor!==lead).flatMap(actor=>[actor.speaker,...(actor.aliases || [])]).map(normalizeName));
  const aliases=(lead.aliases || []).filter(alias=>normalizeName(alias)!==canonical);
  for(const alias of [name,title])if(alias.length<=100 && aliases.length<30 && normalizeName(alias)!==canonical && !occupied.has(normalizeName(alias)) && !aliases.some(existing=>normalizeName(existing)===normalizeName(alias)))aliases.push(alias);
  const known=new Set([lead.speaker,...aliases].map(normalizeName));
  const casts=Object.fromEntries(Object.entries(value.casts || {}).map(([route,actors])=>[route,actors.filter(actor=>!known.has(normalizeName(actor.speaker)))]));
  const singleVoices=Object.fromEntries(Object.entries(value.singleVoices || {}).map(([route,voices])=>[route,Object.fromEntries(Object.entries(voices).filter(([speaker])=>normalizeName(speaker)===canonical || !known.has(normalizeName(speaker))))]));
  return {...value,fixed:value.fixed.map(actor=>actor===lead?{...actor,aliases}:actor),casts,singleVoices};
}

export function normalizeVoiceCatalogue(catalogue) {
  return catalogue.map(voice=>{
    const supplied=voice.gender ?? voice.ssmlGender ?? voice.ssml_gender;
    const values=Array.isArray(supplied)?supplied:[supplied];
    const normalized=values.map(value=>String(value || '').toLowerCase().trim());
    let gender=normalized.some(value=>['female','feminine','f'].includes(value))?'female':
      normalized.some(value=>['male','masculine','m'].includes(value))?'male':
      normalized.some(value=>['neutral','androgynous','nonbinary','non-binary'].includes(value))?'neutral':undefined;
    gender ??= GEMINI_VOICES.find(v=>v.id===voice.id || String(voice.id).endsWith(`-Chirp3-HD-${v.id}`))?.gender;
    return {...voice,gender};
  });
}

export function ignoredTagNames(value) {
  const entries=Array.isArray(value)?value:String(value || '').split(/[\s,;]+/);
  return [...new Set(entries.map(tag=>String(tag).trim().replace(/^<\/?|\/?>$/g,'').toLowerCase()).filter(tag=>/^(?:[a-z][\w:-]*(?:[.#][\w:-]+)?|[.#][\w:-]+)$/.test(tag)))].slice(0,100);
}

function speechMarkupRanges(text,ignoredTags) {
  // Use the same DOM-independent filter in the frontend, backend and Cue.
  const tags=/<\/?([a-z][\w:-]*)\b(?:"[^"]*"|'[^']*'|[^'">])*>/gi;
  const selectors=ignoredTagNames(ignoredTags).map(entry=>{
    const selector=/^([a-z][\w:-]*)?([.#])([\w:-]+)$/.exec(entry);
    return selector?{tag:selector[1],attribute:selector[2]==='.'?'class':'id',value:selector[3]}:{tag:entry};
  });
  const metadata=/^(?:think|thinking|reasoning|analysis|redacted_thinking|tracker|stats|status|state|details|script|style|svg|canvas|input|button|select|textarea|option|progress|meter|nav|form|dialog|(?:loom|tool|function|ext_tracker)(?:[_-][\w-]+)?)$/i;
  const voidTags=new Set(['area','base','br','col','embed','hr','img','input','link','meta','param','source','track','wbr']);
  const root={children:[]},stack=[root],nodes=[];let match;
  while((match=tags.exec(text))) {
    const closing=match[0].startsWith('</'),selfClosing=/\/\s*>$/.test(match[0]),tag=match[1].toLowerCase();
    if(closing){
      let index=stack.length-1;while(index>0 && stack[index].tag!==tag)index--;
      if(index>0){
        for(let inner=index+1;inner<stack.length;inner++)stack[inner].end=match.index;
        stack[index].end=tags.lastIndex;stack[index].closed=true;stack.length=index;
      }
      continue;
    }
    const attrs=Object.create(null);
    const attributePattern=/([^\s"'<>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;let attribute;
    const attributeText=match[0].slice(match[1].length+1,-1);
    while((attribute=attributePattern.exec(attributeText)))attrs[attribute[1].toLowerCase()]=(attribute[2] ?? attribute[3] ?? attribute[4] ?? '').toLowerCase();
    const node={tag,attrs,start:match.index,openEnd:tags.lastIndex,end:text.length,closed:false,children:[]};
    nodes.push(node);stack.at(-1).children.push(node);
    const classes=(attrs.class || '').split(/\s+/);
    node.ignored=metadata.test(tag) || selectors.some(selector=>(!selector.tag || selector.tag===tag) && (!selector.attribute || (selector.attribute==='class'?classes.includes(selector.value):attrs.id===selector.value))) ||
      /\b(?:tracker|stats|status-panel|hud)\b/i.test(`${attrs.class || ''} ${attrs.id || ''}`) ||
      /^(?:status|alert|navigation|toolbar|menu|menubar|dialog|alertdialog|progressbar)$/.test(attrs.role || '') ||
      Object.hasOwn(attrs,'hidden') || attrs['aria-hidden']==='true' || /(?:^|;)\s*(?:display\s*:\s*none|visibility\s*:\s*hidden)\s*(?:!important\s*)?(?:;|$)/i.test(attrs.style || '');
    if(selfClosing || voidTags.has(tag)){node.end=tags.lastIndex;node.closed=true;}
    else if(tag==='style' || tag==='script'){
      // CSS and JavaScript can contain strings that look like HTML tags.
      const end=new RegExp(`</${tag}\\s*>`,'gi');end.lastIndex=tags.lastIndex;
      const found=end.exec(text);node.end=found?end.lastIndex:text.length;node.closed=Boolean(found);tags.lastIndex=node.end;
    }else stack.push(node);
  }

  // Recognize complete tabbed and CSS checkbox-controlled UI surfaces.
  // The smallest complete component wins, so a story wrapper around it survives.
  for(let index=nodes.length-1;index>=0;index--){
    const node=nodes[index],{attrs}=node,identity=`${attrs.class || ''} ${attrs.id || ''}`;
    const stats={tabs:attrs.role==='tab'?1:0,panels:attrs.role==='tabpanel' || /(?:^|[\s_-])tab(?:bed)?[-_](?:content|panel)(?:$|[\s_-])/.test(identity)?1:0,groups:new Map(),controls:new Set(),labels:new Set(),hasPanel:false};
    if(node.tag==='input' && attrs.type==='radio' && attrs.name && attrs.id)stats.groups.set(attrs.name,new Set([attrs.id]));
    if(node.tag==='input' && /^(?:checkbox|radio)$/.test(attrs.type) && attrs.id)stats.controls.add(attrs.id);
    if(node.tag==='label' && attrs.for)stats.labels.add(attrs.for);
    for(const child of node.children){
      stats.tabs+=child.stats.tabs;stats.panels+=child.stats.panels;stats.hasPanel ||= child.stats.hasPanel;
      for(const label of child.stats.labels)stats.labels.add(label);
      for(const control of child.stats.controls)stats.controls.add(control);
      for(const [group,ids] of child.stats.groups){if(!stats.groups.has(group))stats.groups.set(group,new Set());for(const id of ids)stats.groups.get(group).add(id);}
    }
    const tabs=stats.tabs>=2 && stats.panels>=1 || stats.panels>=2 && [...stats.groups.values()].some(ids=>[...ids].filter(id=>stats.labels.has(id)).length>=2);
    const css=node.children.filter(child=>child.tag==='style').map(child=>text.slice(child.openEnd,child.end)).join('\n').replace(/\/\*[\s\S]*?\*\//g,'');
    const cssSelectors=[...css.matchAll(/([^{}]+)\{[^{}]*}/g)].map(rule=>rule[1]);
    const toggle=[...stats.controls].some(id=>stats.labels.has(id) && cssSelectors.some(selector=>
      new RegExp(`#${escapePattern(id)}\\s*:\\s*checked\\b`,'i').test(selector)));
    const surface=node.children.some(child=>child.tag==='style') || /(?:^|;)\s*(?:background(?:-color)?|border(?:-[\w-]+)?|box-shadow)\s*:/.test(attrs.style || '') || /(?:^|[\s_-])(?:widget|panel|browser|phone|device|dashboard)(?:$|[\s_-])/.test(identity);
    let directText='',cursor=node.openEnd;
    const separateParts=node.children.filter(child=>child.stats.tabs || child.stats.panels || child.stats.groups.size || child.stats.controls.size || child.stats.labels.size).length>=2;
    if((tabs || toggle) && surface && separateParts && node.closed && !stats.hasPanel && /^(?:div|section|article|aside)$/.test(node.tag)){
      for(const child of node.children){directText+=text.slice(cursor,child.start);cursor=child.end;}
      directText+=text.slice(cursor,text.lastIndexOf('</',node.end-1));
      if(!directText.replace(/&nbsp;|&#160;/gi,' ').trim()){node.ignored=true;stats.hasPanel=true;}
    }
    node.stats=stats;
  }
  const ranges=[];
  for(const node of nodes.filter(node=>node.ignored)){
    const previous=ranges.at(-1);
    if(previous && node.start<=previous[1])previous[1]=Math.max(previous[1],node.end);
    else ranges.push([node.start,node.end]);
  }
  return ranges;
}

// Gemini's documented vocal events are transcript content, not HTML. Keep only
// bare allowlisted tags; attributes, closing tags and ordinary markup still go.
const VOCAL_EVENTS = new Set(['argh','breath','heavy breath','exhales','cackle','cheer','chuckle','chuckles','cough','cry','gasp','giggle','groan','growl','grunt','grr','hiss','laugh','laughter','moan','pant','pff','phew','scream','shout','shriek','sigh','sighs','sneeze','snicker','snort','sob','throat-clearing','tsk','whimper','whispers','whispering','yawn','short pause','long pause']);
export function vocalEvent(tag) {
  const match=/^<([a-z]+(?:[ -][a-z]+)*)>$/i.exec(tag);
  return match && VOCAL_EVENTS.has(match[1].toLowerCase()) ? match[1].toLowerCase() : '';
}
// Skip rules that are not a tag, class or id are text markers: [POV], GABI_MONITOR_START or
// {"mode":"scene-monitor". Every line containing one is left out. Quotes, spaces and case are
// ignored, so a marker typed without its quotation marks still matches. A lowercase word alone
// stays a tag name ("summary" must not drop every line that says summary); a word in CAPITALS
// or with digits or underscores is both.
const skipTextKey=text=>String(text || '').replace(/&quot;|&#34;|&apos;|&#39;/gi,'').replace(/["'`‘’“”\s]/g,'').toLowerCase();
export function ignoredTextRules(value) {
  const entries=Array.isArray(value)?value:String(value || '').split(/[\s,;]+/);
  return [...new Set(entries.map(entry=>String(entry).trim()).filter(entry=>!/^(?:<\/?)?(?:[a-z][a-z-]*(?:[.#][\w:-]+)?|[.#][\w:-]+)\/?>?$/.test(entry)).map(skipTextKey).filter(rule=>[...rule].length>=3))].slice(0,100);
}
function withoutSkippedText(text,ignoredTags) {
  const rules=ignoredTextRules(ignoredTags);
  return rules.length?text.split('\n').filter(line=>{const key=skipTextKey(line);return !rules.some(rule=>key.includes(rule));}).join('\n'):text;
}
export function transcriptFromMessage(value, ignoredTags=[]) {
  // Remove complete metadata panels before unwrapping ordinary story markup.
  // Some presets write blank characters (braille blank, Hangul fillers) in place
  // of spaces. They are spaces to a listener and to text search, not to TTS.
  // Choir's own note goes whole: a row copying "<!-- HTML_START -->" must not end it early and leave its other rows to be read.
  let text=withoutChoirNotes(String(value || '').replace(/\r\n/g,'\n').replace(/\r/g,'\n').replace(/[⠀ㅤᅟᅠﾠ]/g,' '),' ').replace(/<!--[\s\S]*?(?:-->|$)/g,' ');
  // Whole blocks go before text markers. A rule such as sola_hud is a tag and a marker; as a marker
  // it would first remove only the line holding <sola_hud …>, and the rest of the block would be read.
  const ranges=speechMarkupRanges(text,ignoredTags);
  for(const [start,end] of ranges.reverse())text=text.slice(0,start)+' '+text.slice(end);
  text=withoutSkippedText(text,ignoredTags);

    const hudKeys = 'Time|Date|Location|Place|Setting|Costume|Outfit|Clothing|Posture|Position|' +
    'Nearby(?:[ \t]+Races?)?|Races?|Health|HP|MP|SP|Stamina|Mana|Stats?|Status|State|' +
    'Mood|Affection|Love|Trust|Favor|Lust|Arousal|Karma|Gold|Money|Cash|Coins|' +
    'Inventory|Items?|Equipment|Weapons?|Armor|Objective|Quest|Goals?|Targets?|' +
    'Weather|Environment|Temperature|Atmosphere|Context|Scene|System(?:[ \t]+Note)?|OOC|Summary';

  const sysHeaders = 'Approved|Denied|Confirmed|Acknowledged|Response|Output|Roleplay[ \t]+Response|' +
    'Status[ \t]+Window|Character[ \t]+Sheet|Attributes?|Stats?[ \t]+Screen';

  return text
    .replace(/<think\b[^>]*>[\s\S]*?<\/think>/gi, '')
    .replace(/```[\s\S]*?```/g, '')
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/<[^>]+>/g, tag => vocalEvent(tag) ? tag : '')
    .replace(/^[ \t]*[─│┌┐└┘├┤┬┴┼═║╔╗╚╝╠╣╦╩╬+|-]{3,}[ \t]*$/gm, '')
    .replace(/^[ \t]*[-=_~*]{3,}[ \t]*$/gm, '')
    .replace(/^[ \t]*\|.*\|[ \t]*$/gm, '')
    .replace(/\[(?:OOC|System|Note|Author'?s?\s*Note|A\/N|AI\s*Note)[\s:][^\]]*\]/gi, '')
    // Status headers sit in brackets: drop pipe-separated blocks and lines made only of bracketed blocks.
    .replace(/\[[^\]\n]*\|[^\]\n]*\]/g, '')
    .replace(/^[ \t]*[*_]*(?:(?:\[[^\]\n]*\]|【[^】\n]*】|〔[^〕\n]*〕)[ \t]*)+[*_]*[ \t]*$/gm, '')
    .replace(new RegExp(`^[ \t]*(?:#{1,6}[ \t]*)?(?!["“])(?:${hudKeys})[ \t]*:[^\n]*$`, 'gim'), '')
    .replace(new RegExp(`^[ \\t]*(?:#{1,6}[ \\t]*)?(?:${sysHeaders})\\b[.: \\t]*$`, 'gim'), '')
    // A heading is the word plus a number, Roman numeral or number word, alone
    // or followed by a title after punctuation: "Part of me wanted to stay" is prose.
    .replace(/^[ \t]*(?:#{1,6}[ \t]*)?(?:Chapter|Act|Episode|Scene|Part|Book|Volume)[ \t]+(?:\d+|[IVXLCDM]+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty)(?:[ \t]*[:\-.—–][^\n]*)?[ \t]*$/gim, '')
    .replace(/^[ \t]*#{1,6}[ \t]+/gm, '')
    .replace(/\*|`/g, '')
    .replace(HTML_ENTITY, decodeEntity).replace(/ /g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function stripAudioTags(text) {
  return String(text || '')
    .replace(/<\/?[\w\s="'-]+>|\[[\w\s,.:;!?'"-]+\]|\((?:happy|sad|excited|angry|whisper|sigh|fear|calm|cheerful|surprised|confused|shouting|crying|laughing|neutral)\)/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function parsePlanJson(value) {
  const raw = String(value || '').trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  if(!raw)throw new Error('Planner returned no text. Choose a text-generation LLM connection; check its model access and provider response.');
  try { return JSON.parse(raw); } catch {}
  // Locate complete objects without treating braces inside JSON strings as delimiters.
  // Never repair truncated JSON or use prose as a speech segment.
  for (let start=raw.indexOf('{');start>=0;start=raw.indexOf('{',start+1)) {
    let depth=0,quoted=false,escaped=false;
    for(let end=start;end<raw.length;end++) {
      const char=raw[end];
      if(quoted) {
        if(escaped)escaped=false;
        else if(char==='\\')escaped=true;
        else if(char==='"')quoted=false;
      } else if(char==='"')quoted=true;
      else if(char==='{')depth++;
      else if(char==='}' && --depth===0) {
        try {
          const parsed=JSON.parse(raw.slice(start,end+1));
          if(Array.isArray(parsed?.segments))return parsed;
        } catch {}
        break;
      }
    }
  }
  const preview=raw.replace(/\s+/g,' ').slice(0,240);
  throw new Error(`Planner returned no complete JSON speech plan. It may have answered in prose, refused, or stopped early. Response begins: ${preview}`);
}

export function validateCastConfig(config) {
  const communityRoute=route=>['community','both'].includes(config?.communityRoutes?.[route || config?.defaultRoute || '']);
  if (!config || !Array.isArray(config.voices) || !config.voices.length && !Object.values(config.communityRoutes || {}).some(source=>['community','both'].includes(source)) || config.voices.length > 1000) throw new Error('Load an available voice list first.');
  const voices = new Set(config.voices.map(v => v.id));
  const available=(actor)=>config.voices.some(v=>v.id===actor.voice && (v.route || '')===(actor.route || config.defaultRoute || ''));
  if ([...voices].some(id => typeof id !== 'string' || !id || id.length > 200)) throw new Error('Invalid voice catalogue.');
  if (!Array.isArray(config.fixed) || !config.fixed.length || config.fixed.length > 50) throw new Error('Configure narrator, persona and main characters.');
  const names = new Set();
  for (const entry of config.fixed) {
    if(!config.voices.some(v=>(v.route || '')===(entry.route || config.defaultRoute || '')) && !(communityRoute(entry.route) && entry.voice===''))throw new Error(`Load the voice catalogue for ${entry.speaker}'s TTS connection.`);
    if(entry.gender !== undefined && !['auto','female','male','neutral'].includes(entry.gender))throw new Error('Invalid voice gender preference.');
    const name = normalizeName(entry.speaker);
    if (!name || name.length > 100 || names.has(name)) throw new Error('Every fixed speaker must have a unique name.');
    if (entry.voice !== '' && !available(entry)) throw new Error(`Voice for ${entry.speaker} is not in the selected TTS connection's catalogue.`);
    if (typeof entry.style !== 'string' || entry.style.length > 600) throw new Error('Base style must be at most 600 characters.');
    names.add(name);
  }
  if (!names.has('narrator')) throw new Error('The fixed cast must include Narrator.');
  const policy=config.npcPolicy;
  if(policy){
    if(!['llm','skip','single','preferred'].includes(policy.mode))throw new Error('Choose a valid Automatic casting mode.');
    const route=policy.route || config.defaultRoute || '',available=id=>config.voices.some(v=>v.id===id && (v.route || '')===route);
    if(policy.mode==='single' && !available(policy.voice))throw new Error('Choose an available shared NPC voice.');
    if(policy.mode==='preferred' && (!Array.isArray(policy.voices) || !policy.voices.length || policy.voices.some(id=>!available(id))))throw new Error('Select at least one available preferred NPC voice.');
  }
  if (!Array.isArray(config.npcs) || config.npcs.length > 500) throw new Error('Invalid NPC cast.');
  for (const npc of config.npcs) {
    if(policy?.mode!=='skip' && !config.voices.some(v=>(v.route || '')===(npc.route || config.defaultRoute || '')) && !(communityRoute(npc.route) && npc.voice===''))throw new Error(`Load the voice catalogue for ${npc.speaker}'s TTS connection.`);
    if(npc.gender !== undefined && !['auto','female','male','neutral'].includes(npc.gender))throw new Error('Invalid NPC voice gender preference.');
    const name = normalizeName(npc.speaker);
    if (!name || names.has(name) || (npc.voice !== '' && !available(npc))) throw new Error(`Invalid or conflicting NPC assignment: ${npc.speaker}`);
    if (typeof npc.style !== 'string' || npc.style.length > 600) throw new Error('Invalid NPC base style.');
    names.add(name);
  }
  for (const actor of [...config.fixed, ...config.npcs]) {
    if (actor.aliases !== undefined && (!Array.isArray(actor.aliases) || actor.aliases.length > 30 || actor.aliases.some(alias=>typeof alias!=='string' || !alias.trim() || alias.length>100))) throw new Error('Aliases must be a list of up to 30 names.');
    // Repeating the speaker's own name or another of its aliases is harmless.
    const own=new Set([normalizeName(actor.speaker)]);
    for (const alias of actor.aliases || []) {
      const key=normalizeName(alias);
      if(own.has(key))continue;
      if(names.has(key))throw new Error(`Conflicting character alias: ${alias}`);
      names.add(key);own.add(key);
    }
    for(const field of ['pronunciation','accent'])if(actor[field] !== undefined && (typeof actor[field]!=='string' || actor[field].length>300))throw new Error(`Invalid ${field} preference.`);
    if(actor.deliveryMode!==undefined && !['auto','base','off'].includes(actor.deliveryMode))throw new Error('Invalid character delivery mode.');
    if(actor.sayAs!==undefined && (typeof actor.sayAs!=='string' || actor.sayAs.length>120 || /[<>\[\]\r\n]/u.test(actor.sayAs)))throw new Error('Say name as must be plain pronunciation spelling, up to 120 characters.');
    if(actor.sayAsName!==undefined && (typeof actor.sayAsName!=='string' || actor.sayAsName.length>100 || /[<>\r\n]/u.test(actor.sayAsName)))throw new Error('Name spelling to pronounce must be plain text, up to 100 characters.');
    if(actor.excluded !== undefined && typeof actor.excluded!=='boolean')throw new Error('Invalid character exclusion.');
  }
  return config;
}

export function npcCastActor(actor,config){
  const policy=config.npcPolicy;
  if(policy?.mode==='single')return {...actor,route:policy.route || config.defaultRoute || '',voice:policy.voice,gender:'auto'};
  if(policy?.mode==='preferred')return {...actor,route:policy.route || config.defaultRoute || '',voice:(actor.route || config.defaultRoute || '')===(policy.route || config.defaultRoute || '') && policy.voices.includes(actor.voice)?actor.voice:''};
  return actor;
}

// An explicit collective speech tag applies to the quote, not its narration.
// Resolve plural pronouns from the nearby named people, never from the entire cast.
export function unisonSpeakers(transcript,unit,config) {
  if(unit.kind!=='dialogue')return null;
  const following=transcript.slice(unit.end).split(/[.!?\n"“”«»「」『』„]/)[0];
  const preceding=transcript.slice(Math.max(0,unit.start-400),unit.start).split(/["“”«»「」『』„]/).at(-1);
  const verbs=new RegExp(SPEECH_VERBS.source,'i');
  // The collective word must go with the speech verb ("said together", "Together, they said");
  // "she said, pulling herself together" or "hands together and said" is one speaker.
  const COLLECTIVE='(?:in (?:perfect |complete )?unison|together|simultaneously)';
  const sharedTag=text=>{
    const verb=verbs.exec(text);if(!verb)return false;
    const after=text.slice(verb.index+verb[0].length),before=text.slice(0,verb.index).split(/[.!?;\n]/).at(-1);
    return new RegExp(`^(?:\\s+\\p{L}+){0,2}?\\s+${COLLECTIVE}\\b`,'iu').test(after) || new RegExp(`^\\s*${COLLECTIVE}\\b`,'i').test(before);
  };
  const tag=[following,preceding.split(/[.!?\n]/).at(-1)].find(text=>text.length<=250 && sharedTag(text));
  if(!tag)return null;
  const cast=[...(config.fixed || []),...(config.npcs || [])].filter(actor=>normalizeName(actor.speaker)!=='narrator');
  const mentions=text=>cast.flatMap(actor=>[actor.speaker,...(actor.aliases || [])].flatMap(name=>name?[...text.matchAll(new RegExp(`(?<![\\p{L}\\p{N}_])${escapePattern(name)}(?![\\p{L}\\p{N}_])`,'giu'))].map(match=>({speaker:actor.speaker,start:match.index,end:match.index+match[0].length})):[])).sort((a,b)=>a.start-b.start || b.end-a.end).filter((match,index,list)=>!list.slice(0,index).some(previous=>previous.start<=match.start && previous.end>=match.end));
  const groupIn=text=>{
    const names=mentions(text),groups=[];let group=[];
    for(const name of names){
      const previous=group.at(-1),between=previous && text.slice(previous.end,name.start);
      if(previous && !/^(?:\s*,\s*(?:(?:and|&)\s*)?|\s+(?:and|&|with|alongside)\s+)$/i.test(between)){if(group.length>1)groups.push(group);group=[];}
      group.push(name);
    }
    if(group.length>1)groups.push(group);
    return groups.at(-1)?.map(name=>name.speaker);
  };
  const subject=tag.slice(0,verbs.exec(tag).index);
  const resolveGroup=group=>{const names=[...new Set(group)];return names.length>=2 && (!/\bboth\b/i.test(subject) || names.length===2)?names:[];};
  // A single person named in the verb's own clause speaks alone: in "While Anna and Ben
  // laughed together, Cara said", the pair belongs to another clause.
  // That is "no unison" (null), not an unnamed group ([]), which planners treat as an error.
  // A last clause opening with "and"/"&" ends a list ("Anna, Ben, and Cara"), not a clause.
  const ownClause=subject.split(/[,;:]/).at(-1);
  if(!/^\s*(?:(?:and|or)\b|&)/i.test(ownClause) && mentions(ownClause).length && !groupIn(ownClause))return null;
  const explicit=groupIn(subject);
  if(explicit)return resolveGroup(explicit);
  if(!/\b(?:they|both|all)\b/i.test(subject))return [];
  const clauses=preceding.split(/[.!?\n]/).filter(value=>value.trim());
  // Prefer the nearest named group. Recipients and observers do not join it.
  for(const clause of clauses.slice(-3).reverse()){
    const group=groupIn(clause);
    if(group)return resolveGroup(group);
  }
  const names=[...new Set(clauses.slice(-3).flatMap(clause=>{
    const named=mentions(clause);
    if(named.length!==1 || /\b(?:watch(?:ed|es)?|observ(?:e|es|ed)|listen(?:ed|s)?)\b/i.test(clause))return [];
    const first=named[0];
    return clause.slice(0,first.start).trim().replace(/^[,;]\s*/,'')?'':first.speaker;
  }).filter(Boolean))];
  return names.length>=2 && (!/\bboth\b/i.test(tag) || names.length===2)?names:[];
}

// A block with no words (a stray quote mark from `""Hello`, a lone dash) must never
// reach a speech model: given nothing to say, Gemini invents a sentence. Each such
// block joins the neighbour it touches, keeping the exact source text in between.
const hasWords=text=>/[\p{L}\p{N}]/u.test(stripAudioTags(text));
function foldWordlessSegments(segments,spans,transcript){
  for(let index=0;index<segments.length && segments.length>1;){
    if(hasWords(segments[index].text)){index++;continue;}
    const before=index>0,after=index<segments.length-1;
    const intoPrevious=before && (!after || spans[index].start===spans[index-1].end || spans[index+1].start!==spans[index].end);
    // The block's own text (an audio tag included) and its sound cues travel with it.
    const block=segments[index],target=intoPrevious?segments[index-1]:segments[index+1];
    if(intoPrevious){
      target.text+=transcript.slice(spans[index-1].end,spans[index].start)+block.text;
      spans[index-1].end=spans[index].end;
    }else{
      target.text=block.text+transcript.slice(spans[index].end,spans[index+1].start)+target.text;
      spans[index+1].start=spans[index].start;
    }
    for(const key of ['sfx','ambience','music'])if(block[key]?.length)target[key]=intoPrevious?[...(target[key] || []),...block[key]]:[...block[key],...(target[key] || [])];
    segments.splice(index,1);spans.splice(index,1);
  }
}
export function validatePlan(raw, transcript, config) {
  config=reconcileCastDuplicates(config);
  validateCastConfig(config);
  if (!raw || !Array.isArray(raw.segments) || !raw.segments.length) throw new Error('Expected at least one speech segment.');
  const cast = new Map([...config.fixed, ...config.npcs.map(actor=>npcCastActor(actor,config))].map(v => [normalizeName(v.speaker), {...v}]));
  const fixedNames=new Set(config.fixed.map(actor=>normalizeName(actor.speaker)));
  const aliases = new Map([...config.fixed, ...config.npcs].flatMap(actor=>(actor.aliases || []).map(alias=>[normalizeName(alias),normalizeName(actor.speaker)])));
  const available=(voice,route)=>config.voices.some(v=>v.id===voice && (v.route || '')===route);
  const checkAutomaticGender=(voice,gender,route)=>{
    const choice=config.voices.find(v=>v.id===voice && (v.route || '')===route);
    if(gender && gender!=='auto' && choice?.gender && choice.gender!==gender)throw new Error(`Automatic casting must select a ${gender} voice, but selected ${voice} (${choice.gender}).`);
  };
  let cursor = 0;
  const actorForSegment=segment=>{
    const key = aliases.get(normalizeName(segment.speaker)) || normalizeName(segment.speaker);
    if (!key || key.length > 100) throw new Error('Invalid speech speaker.');
    let actor = cast.get(key);
    if (!actor) {
      const policy=config.npcPolicy,route=policy?.route || config.defaultRoute || segment.route || '';
      // A silent NPC ("skip") is never synthesized, so a route with no catalogue voice for it
      // must not block the voiced cast; it keeps no voice until the user gives it one.
      const silent=policy?.mode==='skip' && !available(segment.voice,route);
      const voice=policy?.mode==='single'?policy.voice:silent?'':segment.voice;
      if (!silent && !available(voice,route)) throw new Error(`NPC ${segment.speaker} needs a voice from its selected TTS connection's catalogue.`);
      if (cast.size >= 550) throw new Error('Too many NPCs. Reset the NPC cast.');
      actor = npcCastActor({speaker:segment.speaker.trim(), voice, style:'',
        ...(route?{route}:{}),
        gender:['female','male','neutral'].includes(segment.gender)?segment.gender:'auto'},config);
      checkAutomaticGender(actor.voice,actor.gender,route);
      cast.set(key, actor);
    }
    if (!actor.voice) {
      const route=actor.route || config.defaultRoute || '';
      if (!fixedNames.has(key) && config.npcPolicy?.mode==='skip' && !available(segment.voice,route)) return actor;
      if (!available(segment.voice,route)) throw new Error(`Speaker ${actor.speaker} needs an LLM-selected voice from its TTS connection's catalogue.`);
      checkAutomaticGender(segment.voice,actor.gender,route);
      actor.voice=segment.voice;
    }
    if(!fixedNames.has(key) && config.npcPolicy?.mode==='preferred' && !config.npcPolicy.voices.includes(actor.voice))throw new Error(`NPC ${actor.speaker} must use one of the preferred voices.`);
    return actor;
  };
  const spans=[];
  const segments = raw.segments.map((segment, index) => {
    if (!segment || typeof segment.text !== 'string' || !segment.text.trim()) throw new Error(`Segment ${index+1} has no transcript.`);
    const text = segment.text.trim();
    while (/\s/.test(transcript[cursor] || '') && cursor < transcript.length) cursor++;
    const sourceStart=cursor;
    if (transcript.startsWith(text, cursor)) {
      cursor += text.length;
    } else {
      const clean = stripAudioTags(text);
      let cIdx = 0, tIdx = cursor;
      while (cIdx < clean.length && /\s/.test(clean[cIdx])) cIdx++;
      let matchOk = true;
      while (cIdx < clean.length) {
        if (/\s/.test(clean[cIdx])) {
          while (cIdx < clean.length && /\s/.test(clean[cIdx])) cIdx++;
          if (cIdx < clean.length) {
            while (tIdx < transcript.length && /\s/.test(transcript[tIdx])) tIdx++;
          }
        } else {
          if (tIdx >= transcript.length || transcript[tIdx] !== clean[cIdx]) {
            matchOk = false;
            break;
          }
          tIdx++;
          cIdx++;
        }
      }
      if (!matchOk) throw new Error(`Segment ${index+1} changes or skips the original text. Copy exact consecutive substrings.`);
      cursor = tIdx;
    }
    spans[index]={start:sourceStart,end:cursor};
    const narrated=(aliases.get(normalizeName(segment.speaker)) || normalizeName(segment.speaker))==='narrator';
    const detected=!narrated && /^["“«「『„][\s\S]*["”»」』“]$/.test(text)?unisonSpeakers(transcript,{kind:'dialogue',start:sourceStart,end:cursor},config):null;
    const supplied=segment.unison;
    if(supplied!==undefined && (!Array.isArray(supplied) || supplied.length<2 || supplied.length>5 || !/^["“«「『„][\s\S]*["”»」』“]$/.test(text)))throw new Error('Unison needs 2–5 speakers and one quoted dialogue turn.');
    // A collective tag without clear names keeps the planner's single speaker.
    const names=supplied?.map(member=>member?.speaker) || (detected?.length?detected:null);
    if(names && (names.length<2 || names.length>5))throw new Error('The unison tag needs 2–5 clearly identified cast members.');
    if(names && new Set(names.map(name=>aliases.get(normalizeName(name)) || normalizeName(name))).size!==names.length)throw new Error('Unison speakers must be distinct.');
    const inputs=names?names.map(name=>{
      const key=aliases.get(normalizeName(name)) || normalizeName(name);
      if(!cast.has(key) && !supplied)throw new Error('Unison members need a named cast assignment.');
      const member=supplied?.find(value=>(aliases.get(normalizeName(value.speaker)) || normalizeName(value.speaker))===key);
      return {...segment,...member,speaker:name,voice:member?.voice || (normalizeName(segment.speaker)===normalizeName(name)?segment.voice:undefined)};
    }):[segment];
    const actors=inputs.map(actorForSegment),actor=actors[0];
    // Assigned voices always win; blank fixed voices are cast once by the planner.
    const delivery = typeof segment.style === 'string' ? segment.style.trim() : '';
    if (delivery.length > 600) throw new Error('Turn styles must be at most 600 characters.');
    const sfx = segmentSoundCues(segment.sfx, text), ambience = segmentSoundCues(segment.ambience, text, 'ambience'), music = segmentSoundCues(segment.music, text, 'music');
    if(inputs.some(input=>typeof input.style!=='string' && input.style!=null || (input.style || '').length>600))throw new Error('Turn styles must be at most 600 characters.');
    const unison=names?actors.map((member,index)=>({speaker:member.speaker,voice:member.voice,route:member.route || config.defaultRoute || '',gender:member.gender || 'auto',style:config.useStyle===false?'':[member.style,inputs[index].style].filter(Boolean).join('. ')})):undefined;
    return {speaker:unison?unison.map(member=>member.speaker).join(' & '):actor.speaker, voice:actor.voice,...(unison?{unison}:{}),...((actor.route || config.defaultRoute)?{route:actor.route || config.defaultRoute}:{}), gender:actor.gender || 'auto', text,
      style: unison || config.useStyle === false ? '' : [actor.style, delivery].filter(Boolean).join('. '),
      ...(sfx ? {sfx} : {}), ...(ambience ? {ambience} : {}), ...(music ? {music} : {})};
  });
  if (transcript.slice(cursor).trim()) throw new Error('The plan omits the end of the original message.');
  foldWordlessSegments(segments,spans,transcript);
  return {segments, npcs:[...cast.values()].filter(v => !fixedNames.has(normalizeName(v.speaker)))};
}

// Persist attribution separately from synthesis choices so recasting is free.
export function attributionPlan(plan, config) {
  return {segments:plan.segments.map(segment=>{
    const actor=[...config.fixed,...config.npcs].find(a=>normalizeName(a.speaker)===normalizeName(segment.speaker));
    const prefix=actor?.style?`${actor.style}. `:'';
    return {speaker:segment.speaker,text:segment.text,...(segment.unison?{unison:segment.unison.map(member=>{const actor=[...config.fixed,...config.npcs].find(actor=>normalizeName(actor.speaker)===normalizeName(member.speaker));const prefix=actor?.style?`${actor.style}. `:'';return {speaker:member.speaker,style:prefix && member.style.startsWith(prefix)?member.style.slice(prefix.length):member.style===actor?.style?'':member.style};})}:{}),style:prefix && segment.style.startsWith(prefix)?segment.style.slice(prefix.length):segment.style===actor?.style?'':segment.style,...(segment.sfx?{sfx:segment.sfx}:{}),...(segment.ambience?{ambience:segment.ambience}:{}),...(segment.music?{music:segment.music}:{})};
  })};
}

export function restoreAttribution(saved, transcript, config) {
  const actors=[...config.fixed,...config.npcs];
  const selection=segment=>{
    const actor=actors.find(a=>normalizeName(a.speaker)===normalizeName(segment.speaker) || (a.aliases || []).some(alias=>normalizeName(alias)===normalizeName(segment.speaker)));
    const route=actor?.route || config.defaultRoute || '';
    const npc=!config.fixed.includes(actor);
    const policy=npc?config.npcPolicy:null;
    const selectedActor=npc?npcCastActor(actor || {route:policy?.route || route,voice:''},config):actor;
    const selectedRoute=selectedActor?.route || policy?.route || route;
    if(npc && policy?.mode==='skip')return {voice:selectedActor?.voice || '',route:selectedRoute};
    if(!selectedActor?.voice && !['single','preferred'].includes(policy?.mode))throw new Error(`Speaker ${segment.speaker} needs a real automatic voice choice. Plan this reply to choose its voice.`);
    const choices=config.voices.filter(v=>(v.route || '')===selectedRoute && (policy?.mode!=='preferred' || policy.voices.includes(v.id)));
    const voice=selectedActor?.voice || choices.find(v=>!selectedActor?.gender || selectedActor.gender==='auto' || v.gender===selectedActor.gender)?.id;
    return {voice,route:selectedRoute};
  };
  return validatePlan({segments:saved.segments.map(segment=>{
    const unison=segment.unison?.map(member=>({...member,...selection(member)}));
    const selected=unison?{voice:unison[0].voice,route:unison[0].route}:selection(segment);
    return {...segment,...selected,...(unison?{unison}:{})};
  })},transcript,config);
}

export function passageKey(segment, settings, connection, parameters={}) {
  const effectiveParameters={...connection?.default_parameters,...parameters};
  // This preference changes the transport, not the generated audio.
  delete effectiveParameters.use_streaming_endpoint;
  const canonical=value=>Array.isArray(value)?value.map(canonical):value && typeof value==='object'
    ? Object.fromEntries(Object.keys(value).sort().map(key=>[key,canonical(value[key])])):value;
  return JSON.stringify([2,segment.text,segment.voice,segment.route || settings.defaultRoute,
    segment.style || '',connection?.model,connection?.provider || '',
    connection?.api_url || connection?.base_url || '',
    // Formerly the direct Gemini voice fallback; kept so saved audio keys stay valid.
    false,canonical(effectiveParameters),
    ...(segment.turns?.length>1?[segment.turns.map(({speaker,voice,text,style})=>[speaker,voice,text,style || ''])]:[])]);
}

export const MAX_CHANNEL_VOLUME=3;

export function mixerVolume(master, speaker, channels) {
  const channel=Object.hasOwn(channels,speaker)?channels[speaker]:{}, solo=Object.values(channels).some(c=>c.solo);
  return Math.max(0,Math.min(1,Number(master ?? 1)))*Math.max(0,Math.min(MAX_CHANNEL_VOLUME,Number(channel.volume ?? 1)))*(channel.mute || (solo && !channel.solo)?0:1);
}

// Playback speed and the pause between spoken blocks. Stored values are clamped and snapped to these steps.
// Speed can be typed or stepped from 0.07 to 16 times, the browser maximum. The mixer slider shows the practical part, 0.25 to 4.
export const PLAYBACK_RATE_LIMITS={min:0.07,max:16,step:0.01,fallback:1};
export const VOICE_GAP_LIMITS={min:0,max:3000,step:50,fallback:0};
function snapToLimits(value,{min,max,step,fallback}){
  if(value===undefined || value===null || value==='' || typeof value==='boolean')return fallback;
  const number=Number(value);
  if(!Number.isFinite(number))return fallback;
  const clamped=Math.min(max,Math.max(min,number));
  return Number((min+Math.round((clamped-min)/step)*step).toFixed(2));
}
export const normalizePlaybackRate=value=>snapToLimits(value,PLAYBACK_RATE_LIMITS);
export const normalizeVoiceGap=value=>snapToLimits(value,VOICE_GAP_LIMITS);
// The user's top end for the speed sliders. Typed speeds still reach the full PLAYBACK_RATE_LIMITS range.
export const SPEED_SLIDER_MAX_LIMITS={min:1,max:16,step:0.25,fallback:4};
export const normalizeSpeedSliderMax=value=>snapToLimits(value,SPEED_SLIDER_MAX_LIMITS);
// A speaker's own speed lives beside its volume in the mixer state (channels[speaker].speed). It replaces the playback speed for that speaker. Null means no own speed: the speaker follows the playback speed.
export function speakerPlaybackRate(channels, speaker) {
  const channel=channels && Object.hasOwn(channels,speaker)?channels[speaker]:{};
  const value=channel?.speed;
  if(value===undefined || value===null || value==='' || typeof value==='boolean' || !Number.isFinite(Number(value)))return null;
  return normalizePlaybackRate(value);
}
// A speaker's own speed replaces the playback speed for that speaker. Without one, the playback speed applies.
export function effectivePlaybackRate(globalRate, channels, speaker) {
  return speakerPlaybackRate(channels,speaker) ?? normalizePlaybackRate(globalRate);
}
// Browsers play only inside their own range. A value outside it moves to the nearest end they accept.
export const BROWSER_PLAYBACK_RATE_LIMITS={min:0.0625,max:16};
export function browserPlaybackRate(rate) {
  const number=Number(rate);
  if(!Number.isFinite(number))return 1;
  return Math.min(BROWSER_PLAYBACK_RATE_LIMITS.max,Math.max(BROWSER_PLAYBACK_RATE_LIMITS.min,number));
}

// peakLimit caps the loudest sample after gain. Played speech passes
// softClipCurve, so it may use LIMITED_SPEECH_PEAK and reach the target
// despite brief peaks; only those peaks are rounded off.
export const LIMITED_SPEECH_PEAK=1.4;

// Waveshaper curve over inputs -range…range: unchanged up to 0.8, then rounded
// smoothly towards ±1 so peaks above full scale never hard-clip.
export function softClipCurve(range=2,points=4096) {
  const curve=new Float32Array(points),knee=0.8;
  for(let i=0;i<points;i++){
    const x=(i/(points-1)*2-1)*range,size=Math.abs(x);
    curve[i]=Math.sign(x)*(size<=knee?size:knee+(1-knee)*Math.tanh((size-knee)/(1-knee)));
  }
  return curve;
}
export function loudnessGain(channels, target=0.12, sampleRate=24000, peakLimit=0.95) {
  const length=Math.max(0,...channels.map(samples=>samples.length));
  const frameSize=Math.max(1,Math.round((Number.isFinite(sampleRate) && sampleRate>0?sampleRate:24000)*0.01));
  const frames=[];let peak=0,strongest=0;
  // Measure 10 ms frames, retaining every channel's peak even in an edge frame
  // excluded below. Provider padding should not make the same speech louder.
  for(let start=0;start<length;start+=frameSize){
    let squares=0,count=0;
    for(const samples of channels)for(let i=start,end=Math.min(start+frameSize,samples.length);i<end;i++){
      const sample=samples[i],absolute=Math.abs(sample);squares+=sample*sample;count++;
      if(absolute>peak)peak=absolute;
    }
    const rms=count?Math.sqrt(squares/count):0;
    frames.push({squares,count,rms});strongest=Math.max(strongest,rms);
  }
  if(strongest<=0.0001)return 1;
  // Ignore only quiet leading/trailing frames, below -80 dBFS or 40 dB below
  // the strongest frame. Internal pauses remain in the loudness measurement;
  // the audio and its timing are never trimmed.
  const threshold=Math.max(0.0001,strongest*0.01);
  let first=0,last=frames.length-1,squares=0,count=0;
  while(first<=last && frames[first].rms<threshold)first++;
  while(last>=first && frames[last].rms<threshold)last--;
  for(let i=first;i<=last;i++){squares+=frames[i].squares;count+=frames[i].count;}
  const rms=count?Math.sqrt(squares/count):0;
  // Very quiet Fish voices can need more than the old 4× ceiling; loud clips
  // also need enough attenuation to reach the same target. Keep silence gated
  // and retain the peak cap even when the target cannot be reached safely.
  return rms>0.0001?Math.max(0.05,Math.min(16,target/rms,peak?peakLimit/peak:16)):1;
}

// All decoded tracks use the browser AudioContext's sample rate. Align their
// first audible sample, overlap them, and leave headroom in the resulting WAV.
export function mixUnisonAudio(tracks,sampleRate,{normalize=true}={}) {
  if(!Array.isArray(tracks) || tracks.length<2 || tracks.length>5 || !Number.isInteger(sampleRate) || sampleRate<8000 || sampleRate>192000)throw new Error('Invalid unison audio.');
  const prepared=tracks.map(track=>{
    const channels=track.channels;
    if(!Array.isArray(channels) || !channels.length || channels.some(channel=>!(channel instanceof Float32Array) || channel.length!==channels[0].length))throw new Error('Invalid unison audio channels.');
    let start=0;
    while(start<Math.min(channels[0].length,sampleRate) && channels.every(channel=>Math.abs(channel[start])<0.005))start++;
    const level=track.level ?? 1;
    if(!Number.isFinite(level) || level<0 || level>MAX_CHANNEL_VOLUME)throw new Error('Invalid unison level.');
    return {channels,start,gain:level*(normalize?loudnessGain(channels,undefined,sampleRate):1)};
  });
  const length=Math.max(...prepared.map(track=>track.channels[0].length-track.start));
  if(!length || length>sampleRate*300)throw new Error('Invalid unison audio length.');
  const channelCount=Math.min(2,Math.max(...prepared.map(track=>track.channels.length)));
  const channels=Array.from({length:channelCount},()=>new Float32Array(length));let peak=0;
  for(let channel=0;channel<channelCount;channel++)for(let index=0;index<length;index++){
    const value=prepared.reduce((sum,track)=>sum+(track.channels[Math.min(channel,track.channels.length-1)][index+track.start] || 0)*track.gain,0);
    channels[channel][index]=value;peak=Math.max(peak,Math.abs(value));
  }
  const headroom=peak>0.95?0.95/peak:1,data=new Uint8Array(44+length*channelCount*2),view=new DataView(data.buffer);
  for(const [offset,text] of [[0,'RIFF'],[8,'WAVE'],[12,'fmt '],[36,'data']])[...text].forEach((char,index)=>view.setUint8(offset+index,char.charCodeAt(0)));
  view.setUint32(4,data.length-8,true);view.setUint32(16,16,true);view.setUint16(20,1,true);view.setUint16(22,channelCount,true);view.setUint32(24,sampleRate,true);view.setUint32(28,sampleRate*channelCount*2,true);view.setUint16(32,channelCount*2,true);view.setUint16(34,16,true);view.setUint32(40,data.length-44,true);
  for(let index=0;index<length;index++)for(let channel=0;channel<channelCount;channel++)view.setInt16(44+(index*channelCount+channel)*2,Math.round(channels[channel][index]*headroom*32767),true);
  return data;
}

// Look ahead by speech requests, without spending that budget on effects or
// speech already available before this playback began.
// Speech plays at roughly this many characters per second at normal speed.
export const SPOKEN_CHARS_PER_SECOND=15;
// Prefetch counts clips, but clips differ a lot in length: after several short
// lines, a long clip requested only one clip ahead cannot be ready in time.
// horizonSeconds also requests every clip needed within that much estimated
// playback, so long clips start generating while short ones play. The horizon
// starts where the clip at start ends: nothing measures again while one clip
// plays, so counting a minute-long clip would leave the lines after it
// unrequested until it ended, and the next one would be heard only after its
// synthesis.
export function speechLookaheadEnd(segments,start,prefetch,{excluded=()=>false,cached=()=>false,horizonSeconds=0}={}) {
  if(!(prefetch>0))return start;
  const seconds=segment=>segment && !segment.kind && !excluded(segment)?String(segment.text || '').length/SPOKEN_CHARS_PER_SECOND:0;
  let remaining=prefetch,end=start,ahead=0;
  for(let index=start+1;index<segments.length;index++){
    const segment=segments[index];
    if(!segment.kind && !excluded(segment) && !cached(segment,index)){
      if(remaining===0 && ahead>=horizonSeconds)break;
      if(remaining>0)remaining--;
    }
    ahead+=seconds(segment);
    end=index;
  }
  return end;
}

// Encode decoded speech in order. All tracks use the decoder's sample rate;
// mono is duplicated when another track is stereo. Encoded MP3/WAV bytes must
// never be concatenated directly, since each clip has its own container.
export function speechDownloadWav(tracks,sampleRate,gapMs=0) {
  if(!Array.isArray(tracks) || !tracks.length || !Number.isInteger(sampleRate) || sampleRate<8000 || sampleRate>192000 || !Number.isFinite(gapMs) || gapMs<0 || gapMs>10000)throw new Error('Invalid speech download.');
  for(const track of tracks)if(!Array.isArray(track.channels) || !track.channels.length || track.channels.length>2 || !track.channels[0].length || track.channels.some(channel=>!(channel instanceof Float32Array) || channel.length!==track.channels[0].length) || !Number.isFinite(track.gain ?? 1) || (track.gain ?? 1)<0)throw new Error('Invalid speech download channels.');
  const count=Math.max(...tracks.map(track=>track.channels.length)),gap=Math.round(sampleRate*gapMs/1000);
  const length=tracks.reduce((sum,track)=>sum+track.channels[0].length,0)+gap*(tracks.length-1),size=44+length*count*2;
  if(!Number.isSafeInteger(size) || size>128*1024*1024)throw new Error('This message is too long for a WAV download (128 MB limit).');
  const data=new Uint8Array(size),view=new DataView(data.buffer);
  for(const [offset,text] of [[0,'RIFF'],[8,'WAVE'],[12,'fmt '],[36,'data']])[...text].forEach((char,index)=>view.setUint8(offset+index,char.charCodeAt(0)));
  view.setUint32(4,size-8,true);view.setUint32(16,16,true);view.setUint16(20,1,true);view.setUint16(22,count,true);view.setUint32(24,sampleRate,true);view.setUint32(28,sampleRate*count*2,true);view.setUint16(32,count*2,true);view.setUint16(34,16,true);view.setUint32(40,size-44,true);
  let frame=0;
  for(const track of tracks){
    for(let i=0;i<track.channels[0].length;i++,frame++)for(let channel=0;channel<count;channel++){
      const value=track.channels[Math.min(channel,track.channels.length-1)][i]*(track.gain ?? 1);
      view.setInt16(44+(frame*count+channel)*2,Math.round(Math.max(-1,Math.min(1,Number.isFinite(value)?value:0))*32767),true);
    }
    frame+=gap;
  }
  return data;
}

export function castExport(config) {
  const clean=castImport({format:'choir-cast',version:1,fixed:config.fixed,casts:config.casts,connectionMode:config.connectionMode,singleVoices:config.singleVoices});
  return {format:'choir-cast',version:1,...clean};
}

export function castImport(raw) {
  if(raw?.format!=='choir-cast' || raw.version!==1 || !Array.isArray(raw.fixed) || !raw.casts || typeof raw.casts!=='object' || Array.isArray(raw.casts))throw new Error('Expected a Choir cast export (version 1).');
  const routing={};
  if(raw.connectionMode!==undefined){if(!['one','several'].includes(raw.connectionMode))throw new Error('Invalid cast connection mode.');routing.connectionMode=raw.connectionMode;}
  if(raw.singleVoices!==undefined){
    if(!raw.singleVoices || typeof raw.singleVoices!=='object' || Array.isArray(raw.singleVoices))throw new Error('Invalid single-provider voice choices.');
    routing.singleVoices=Object.fromEntries(Object.entries(raw.singleVoices).map(([route,choices])=>{
      if(!/^native:[\w.-]+$/.test(route) || !choices || typeof choices!=='object' || Array.isArray(choices) || Object.keys(choices).length>550)throw new Error('Invalid single-provider voice choices.');
      return [route,Object.fromEntries(Object.entries(choices).map(([speaker,voice])=>{
        if(!speaker.trim() || speaker.length>100 || typeof voice!=='string' || voice.length>1000)throw new Error('Invalid single-provider voice choice.');return [speaker,voice];
      }))];
    }));
  }
  const clean=actor=>{
    if(!actor || typeof actor.speaker!=='string' || typeof actor.voice!=='string' || typeof actor.style!=='string')throw new Error('Invalid imported cast row.');
    if(actor.sayAs!==undefined && (typeof actor.sayAs!=='string' || actor.sayAs.length>120 || /[<>\[\]\r\n]/u.test(actor.sayAs)))throw new Error('Invalid imported name pronunciation.');
    if(actor.sayAsName!==undefined && (typeof actor.sayAsName!=='string' || actor.sayAsName.length>100 || /[<>\r\n]/u.test(actor.sayAsName)))throw new Error('Invalid imported name pronunciation target.');
    return Object.fromEntries(['speaker','voice','style','route','gender','aliases','pronunciation','sayAs','sayAsName','accent','deliveryMode','excluded'].filter(key=>actor[key]!==undefined).map(key=>[key,structuredClone(actor[key])]));
  };
  return {...routing,fixed:raw.fixed.map(clean),casts:Object.fromEntries(Object.entries(raw.casts).map(([route,actors])=>{
    if(!Array.isArray(actors) || actors.length>500 || !/^native:[\w.-]+$/.test(route))throw new Error('Invalid imported cast provider.');
    return [route,actors.map(clean)];
  }))};
}

export function speechSourceUnits(transcript) {
  const units=[];let sourceCursor=0;
  const add=(text,kind)=>{if(text.trim()) {
    const start=transcript.indexOf(text.trim(),sourceCursor),end=start+text.trim().length;
    units.push({id:units.length,kind,text:text.trim(),start,end});sourceCursor=end;
  }};
  const narration=text=>{
    let cursor=0;
    for(const match of text.matchAll(/[.!?…]+(?=\s|$)|\n+/g)) {
      const end=match.index+match[0].length;add(text.slice(cursor,end),'narration');cursor=end;
    }
    add(text.slice(cursor),'narration');
  };
  let cursor=0;
  // A " after a digit is an inch mark (6'2", a 12" pipe) or closes an open quote
  // ("I am 20"); it never opens one. Inside an open quote, the reading chosen is the one
  // that leaves the rest of the paragraph most plausible: an opening quote followed by a
  // space or the end, a closing quote after a space, or a quote left open at the paragraph's
  // end each count against it; ties close. This keeps "The pipe is 12" wide," and
  // "a 12" PVC pipe," whole, and still closes "Room 2" before ("Come in," or 她说"…" with
  // no spaces at all. Feet-and-inches (6'2", 6' 2") are always marks.
  // A straight quote ends at its partner or, when a speech runs on to the next
  // paragraph without closing (the novel convention), at the paragraph's end; never across one.
  // A paragraph mixing straight and curly double quotes (a reply edited on a phone, or two
  // models) is read as all straight, so “Hello," and "Bye,” pair up instead of swallowing the
  // narration between them. One character for one: positions still match the original text.
  const scan=/"/.test(transcript) && /[“”]/.test(transcript)?transcript.split(/(\n[ \t]*\n)/).map(part=>/"/.test(part) && /[“”]/.test(part)?part.replace(/[“”]/g,'"'):part).join(''):transcript;
  const feet=at=>/\d['\u2019]\s?\d{1,2}$/.test(scan.slice(Math.max(0,at-7),at));
  const afterDigit=at=>/\d/.test(scan[at-1] || '');
  // Each paragraph is scored once, backwards and without recursion: closed[i] and opened[i]
  // are the fewest implausible marks from its i-th quote mark onward in either state.
  const scored=new Map();
  const paragraphScore=stop=>{
    if(scored.has(stop))return scored.get(stop);
    let start=0;
    for(let i=stop-1;i>0 && !start;i--)if(scan[i]==='\n'){let j=i-1;while(j>=0 && /[ \t]/.test(scan[j]))j--;if(j>=0 && scan[j]==='\n')start=i+1;}
    const marks=[];for(let index=scan.indexOf('"',start);index>=0 && index<stop;index=scan.indexOf('"',index+1))marks.push(index);
    const closed=new Array(marks.length+1),opened=new Array(marks.length+1),blank=index=>index>=stop || /\s/.test(scan[index]);
    closed[marks.length]=0;opened[marks.length]=1;
    for(let i=marks.length-1;i>=0;i--){
      const mark=marks[i];
      if(afterDigit(mark)){closed[i]=closed[i+1];opened[i]=Math.min(opened[i+1],feet(mark)?Infinity:closed[i+1]);}
      else{closed[i]=(blank(mark+1)?1:0)+opened[i+1];opened[i]=(/\s/.test(scan[mark-1] || '')?1:0)+closed[i+1];}
    }
    const score={position:new Map(marks.map((mark,i)=>[mark,i])),closed,opened};scored.set(stop,score);return score;
  };
  const closesQuote=at=>{
    const blankLine=/\n[ \t]*\n/g;blankLine.lastIndex=at+1;
    const stop=blankLine.exec(scan)?.index ?? scan.length;
    const {position,closed,opened}=paragraphScore(stop),next=position.get(at)+1;
    return closed[next]<=opened[next];
  };
  let open=false,closedAt=-2;
  const masked=scan.replace(/\n[ \t]*\n|"/g,(mark,at)=>{
    if(mark!=='"'){open=false;return mark;}
    // A doubled opening mark (""Hello," she said) opens once: the extra one is ignored.
    if(!open && scan[at+1]==='"' && /[^\s"]/u.test(scan[at+2] || '') && (at===0 || /\s/.test(scan[at-1])))return '';
    // A doubled closing mark ("Hello,"" she said) closes once.
    if(!open && closedAt===at-1 && !/[\p{L}\p{N}]/u.test(scan[at+1] || ''))return '';
    if(afterDigit(at) && (!open || feet(at) || !closesQuote(at)))return '';
    open=!open;if(!open)closedAt=at;return mark;
  });
  // Other languages' paired marks: French/Russian «…», Japanese/Chinese 「…」 and 『…』, German/Polish „…“ or „…”.
  // Each closes at its own partner and never across a blank line.
  for(const match of masked.matchAll(/"[^"\n]*(?:\n(?![ \t]*\n)[^"\n]*)*(?:"|(?=\n[ \t]*\n)|$)|“(?:[^”\n]|\n(?![ \t]*\n))*(?:”|(?=\n[ \t]*\n)|$)|»(?:[^«\n]|\n(?![ \t]*\n))*«|«(?:[^»\n]|\n(?![ \t]*\n))*»|「(?:[^」\n]|\n(?![ \t]*\n))*」|『(?:[^』\n]|\n(?![ \t]*\n))*』|„(?:[^“”\n]|\n(?![ \t]*\n))*[“”]/g)) {
    narration(transcript.slice(cursor,match.index));add(transcript.slice(match.index,match.index+match[0].length),'dialogue');cursor=match.index+match[0].length;
  }
  narration(transcript.slice(cursor));return units;
}

export function resolvePlanReferences(raw, transcript, config) {
  if(!raw || !Array.isArray(raw.segments))return raw;
  if(!raw.segments.some(segment=>Array.isArray(segment?.unit_ids)))throw new Error('Return unit_ids for the supplied sourceUnits, without copying transcript text.');
  const units=speechSourceUnits(transcript),segments=[];
  let cursor=0;
  for(const [index,segment] of raw.segments.entries()) {
    if(!Array.isArray(segment?.unit_ids) || !segment.unit_ids.length)throw new Error(`Segment ${index+1} needs consecutive unit_ids.`);
    for(const id of segment.unit_ids) {
      if(!Number.isInteger(id) || id!==cursor || !units[id])throw new Error(`Segment ${index+1} skips or reorders source unit ${cursor}. Return every unit ID exactly once in order.`);
      const unit=units[cursor++];
      const speaker=unit.kind==='narration'?'Narrator':segment.speaker;
      const narrator=config.fixed.find(actor=>normalizeName(actor.speaker)==='narrator');
      segments.push({...segment,unison:unit.kind==='narration'?undefined:segment.unison,unit_ids:undefined,speaker,text:unit.text,__start:unit.start,__end:unit.end,
        voice:unit.kind==='narration' && narrator?.voice?narrator.voice:segment.voice});
    }
  }
  if(cursor!==units.length)throw new Error(`The plan omits source units starting at ${cursor}. Include all ${units.length} source units.`);
  // Coalesce only adjacent source pieces assigned to the same voice and delivery.
  const merged=[];
  for(const segment of segments) {
    const last=merged.at(-1);
    if(last && !last.unison && !segment.unison && !unisonSpeakers(transcript,{kind:/^["“«「『„]/.test(segment.text)?'dialogue':'narration',start:segment.__start,end:segment.__end},config) && last.speaker===segment.speaker && last.voice===segment.voice && last.style===segment.style && last.gender===segment.gender) {
      last.__end=segment.__end;last.text=transcript.slice(last.__start,last.__end);
    } else merged.push(segment);
  }
  return {segments:merged.map(({__start,__end,unit_ids,...segment})=>segment),
    ...(Array.isArray(raw.newNPCs)?{newNPCs:raw.newNPCs}:{})};
}

export const MAX_SPEECH_CHARS = 10000;
export const GEMINI_SPEECH_BYTES = 6000;

export function speechProviderFamily(provider='',model='') {
  const name=String(provider).toLowerCase();
  if(name==='openrouter_tts'){
    if(/^fish-audio\//i.test(model))return 'fish_audio';
    if(/^google\/gemini-.*tts/i.test(model))return 'gemini';
    if(/^openai\//i.test(model))return 'openai_tts';
  }
  if(name.includes('fish'))return 'fish_audio';
  if(['google_tts','google_vertex_tts','google','aistudio','vertex','google-ai-studio','vertex-ai','gemini'].includes(name) || name.includes('vertex') || name.includes('aistudio'))return 'gemini';
  return name;
}

// Gemini models that take a two-voice request (speech_config.multi_speaker_voice_config with
// per-turn speech_metadata). Google allows at most two prebuilt voices per request.
export const GEMINI_DIALOGUE_MODEL=/^(?:models\/)?gemini-3\.8-flash(?:-lite)?-tts$/;
export const GEMINI_DIALOGUE_SPEAKERS=2;
export const geminiDialogueModel=model=>GEMINI_DIALOGUE_MODEL.test(String(model || '').trim());
// The generateContent body for a grouped Gemini clip, sent straight to Google with the user's own
// key when the Lumiverse relay only speaks with one voice. Same shape as the relay patch in patches/.
export function geminiDialogueBody(turns,{model='',temperature,languageCode=''}={}) {
  if(!geminiDialogueModel(model))throw new Error(`Two-voice Gemini calls need Gemini 3.8 Flash TTS or Flash-Lite TTS, not ${model || 'no model'}.`);
  if(!Array.isArray(turns) || !turns.length || turns.length>200)throw new Error('A two-voice Gemini call needs 1 to 200 turns.');
  const voices=new Map();
  for(const turn of turns){
    if(!turn || typeof turn.speaker!=='string' || !turn.speaker.trim() || typeof turn.text!=='string' || !turn.text.trim() || turn.style!=null && typeof turn.style!=='string')throw new Error('Each turn needs a speaker and text.');
    if(!GEMINI_VOICES.some(voice=>voice.id===turn.voice))throw new Error(`${turn.voice || 'This voice'} is not a prebuilt Gemini voice, so it cannot share a call.`);
    if(voices.has(turn.speaker) && voices.get(turn.speaker)!==turn.voice)throw new Error(`${turn.speaker} has two voices in one call.`);
    voices.set(turn.speaker,turn.voice);
  }
  if(voices.size>GEMINI_DIALOGUE_SPEAKERS)throw new Error('Gemini combines at most two voices per call.');
  if(turns.reduce((total,turn)=>total+new TextEncoder().encode(turn.text+(turn.style || '')).length,0)>6000)throw new Error('This clip is too long for one Gemini call (6000 bytes).');
  const names=[...voices.keys()],alias=speaker=>`Speaker${names.indexOf(speaker)}`;
  const speech={};
  if(voices.size>1)speech.multi_speaker_voice_config={speaker_voice_configs:names.map(name=>({speaker:alias(name),voice_config:{prebuilt_voice_config:{voice_name:voices.get(name)}}}))};
  else speech.voice_config={prebuilt_voice_config:{voice_name:voices.get(names[0])}};
  if(typeof languageCode==='string' && languageCode.trim())speech.language_code=languageCode.trim();
  const generationConfig={responseModalities:['AUDIO'],speech_config:speech};
  if(typeof temperature==='number' && Number.isFinite(temperature))generationConfig.temperature=temperature;
  return {contents:[{role:'user',parts:turns.map(turn=>{
    const metadata={...(voices.size>1?{speaker:alias(turn.speaker)}:{}),...(turn.style?{style:turn.style}:{})};
    return {text:turn.text,...(Object.keys(metadata).length?{speech_metadata:metadata}:{})};
  })}],generationConfig};
}
// The generateContent address for a Google TTS connection: its own base URL (a proxy, say) or
// Google's API, trimmed the way Lumiverse trims it. The key goes in ?key= as Lumiverse sends it.
export function geminiDialogueUrl(apiUrl,model) {
  let base=String(apiUrl || '').trim() || 'https://generativelanguage.googleapis.com';
  base=base.replace(/\/+$/,'').replace(/\/v1beta\/models(?:\/.*)?$/,'').replace(/\/v1beta$/,'');
  let url;try{url=new URL(base);}catch{throw new Error('The Google TTS connection has an invalid address.');}
  if(url.protocol!=='https:' || url.username || url.password)throw new Error('Two-voice Gemini calls need an https address without a user name or password.');
  const id=String(model || '').trim().replace(/^models\//,'');
  if(!geminiDialogueModel(id))throw new Error(`Two-voice Gemini calls need Gemini 3.8 Flash TTS or Flash-Lite TTS, not ${id || 'no model'}.`);
  return `${base}/v1beta/models/${encodeURIComponent(id)}:generateContent`;
}
// Gemini answers with raw 16-bit mono PCM (audio/L16;rate=24000); browsers need a WAV header.
export function pcmWav(pcm,sampleRate=24000) {
  const bytes=pcm instanceof Uint8Array?pcm:new Uint8Array(pcm),data=new Uint8Array(44+bytes.length),view=new DataView(data.buffer);
  for(const [offset,text] of [[0,'RIFF'],[8,'WAVE'],[12,'fmt '],[36,'data']])[...text].forEach((char,index)=>view.setUint8(offset+index,char.charCodeAt(0)));
  view.setUint32(4,36+bytes.length,true);view.setUint32(16,16,true);view.setUint16(20,1,true);view.setUint16(22,1,true);
  view.setUint32(24,sampleRate,true);view.setUint32(28,sampleRate*2,true);view.setUint16(32,2,true);view.setUint16(34,16,true);view.setUint32(40,bytes.length,true);
  data.set(bytes,44);return data;
}

export function speechRequestLimits(provider = '', model = '') {
  const name=speechProviderFamily(provider,model);
  if(name.includes('openai'))return {maxChars:4096};
  if(name.includes('fish'))return {maxChars:MAX_SPEECH_CHARS};
  if(name.includes('eleven'))return {maxChars:String(model).startsWith('eleven_v3')?5000:MAX_SPEECH_CHARS};
  if(['gemini','google','aistudio','vertex'].some(part=>name.includes(part)))return {maxChars:MAX_SPEECH_CHARS,maxBytes:GEMINI_SPEECH_BYTES};
  return {maxChars:2000};
}

export function splitSegment(segment, maxChars = 350, maxBytes = Infinity, {transform=text=>text,atomic=[]}={}) {
  if (!Number.isInteger(maxChars) || maxChars < 80 || maxChars > MAX_SPEECH_CHARS) throw new Error('Chunk size must be 80–10000 characters.');
  if(maxBytes!==Infinity && (!Number.isInteger(maxBytes) || maxBytes<80))throw new Error('Speech byte budget must be at least 80.');
  const bytes=text=>maxBytes===Infinity?0:new TextEncoder().encode(text).length;
  const fits=text=>{const speech=transform(text);return speech.length<=maxChars && bytes(speech)<=maxBytes;};
  const names=wholeNamePattern(atomic);
  const out = [];
  let text = segment.text;
  while (!fits(text)) {
    let limit=Math.min(text.length,maxChars);
    if(transform(text)===text){
      // Most passages need no respelling. Preserve the fast byte-budget search.
      if(bytes(text.slice(0,limit))>maxBytes){
        let low=0,high=limit;
        while(low<high){const mid=Math.ceil((low+high)/2);if(bytes(text.slice(0,mid))<=maxBytes)low=mid;else high=mid-1;}
        limit=low;
      }
    }else while(limit>0 && !fits(text.slice(0,limit)))limit--;
    if(!limit)throw new Error('A pronunciation is too long for this speech request. Shorten its Say name as spelling.');
    const head = text.slice(0, limit);
    const sentence = [...head.matchAll(/[.!?…]["'”’]?\s+/g)].at(-1);
    let end = sentence && sentence.index > limit/3 ? sentence.index + sentence[0].length : head.lastIndexOf(' ');
    if (end < limit/3) end = limit;
    // Keep a mapped name intact even when its original spelling spans words.
    if(names)for(const match of text.matchAll(names))if(match.index<end && match.index+match[0].length>end){
      end=match.index || match[0].length;
      if(!fits(text.slice(0,end)))throw new Error('A name pronunciation exceeds the speech request limit. Shorten its Say name as spelling or raise Max characters per request.');
      break;
    }
    // Multi-word event tags must reach TTS intact, even at a chunk boundary.
    for(const match of text.matchAll(/<[^>]+>/g))if(vocalEvent(match[0]) && match.index<end && match.index+match[0].length>end){
      end=match.index || match[0].length;
      break;
    }
    // Do not split a UTF-16 surrogate pair.
    if (/[\uD800-\uDBFF]/.test(text[end-1]) && /[\uDC00-\uDFFF]/.test(text[end])) end--;
    out.push({...segment, text:text.slice(0,end).trim()});
    text = text.slice(end).trimStart();
  }
  if (text.trim()) out.push({...segment,text:text.trim()});
  return out;
}

// Speech plays several times slower than providers generate it, so the first
// clips start short and grow: playback begins within seconds and each next clip
// is ready before the one before it ends. Later clips use the normal limits.
export const STARTUP_CLIP_CHARS=[300,700,1400];
// A reply this short is sent whole: one call is cheaper, keeps a multi-speaker
// passage together, and waiting for it is short anyway.
const SHORT_REPLY_CHARS={plain:1200,sfx:900};
const startupSizes=(segments,sfx)=>segments.filter(segment=>!segment.kind).reduce((sum,segment)=>sum+segment.text.length,0)>(sfx?SHORT_REPLY_CHARS.sfx:SHORT_REPLY_CHARS.plain)?STARTUP_CLIP_CHARS:[];

// Cut the opening clips down to the startup sizes at sentence boundaries. Only
// single-voice text is cut here; grouped batches apply the sizes as they form.
function startupClips(batches,limitsForSegment,defaultRoute) {
  // Ungrouped playback batches one passage at a time, so its size alone cannot
  // tell an opening from the middle of a reply. Its plan position can: the first
  // two passages start short, later ones are never cut for startup. That keeps
  // cache keys independent of where playback begins.
  const passages=new Set(batches.filter(batch=>!batch.kind).map(batch=>batch.passageIndex)),single=passages.size===1?[...passages][0]:undefined;
  const sizes=Number.isInteger(single)?(single<2?STARTUP_CLIP_CHARS:[]):startupSizes(batches,false);
  const out=[],queue=[...batches];let index=0;
  while(queue.length){
    const batch=queue.shift(),cap=sizes[index];
    if(batch.kind){out.push(batch);continue;}
    index++;
    if(!cap || batch.unison || batch.turns || batch.text.length<=cap){out.push(batch);continue;}
    const limits=limitsForSegment(batch,batch.route || defaultRoute);
    const [head]=splitSegment(batch,cap,limits.maxBytes ?? Infinity,{transform:limits.speechText,atomic:limits.atomicWords});
    const rest=batch.text.slice(batch.text.indexOf(head.text)+head.text.length).trimStart();
    out.push(head);if(rest)queue.unshift({...batch,text:rest});
  }
  return out;
}

export function speechBatches(segments,maxChars,defaultRoute,limitsForSegment=()=>({}),{startup=true}={}) {
  const batches=[];
  for(const source of segments) {
    const limits=limitsForSegment(source,source.route || defaultRoute);
    const charLimit=Math.min(maxChars,limits.maxChars || maxChars),byteLimit=limits.maxBytes ?? Infinity;
    for(const segment of splitSegment(source,charLimit,byteLimit,{transform:limits.speechText,atomic:limits.atomicWords})) {
    const route=segment.route || defaultRoute,previous=batches.at(-1);
    const joined=previous?previous.text+'\n'+segment.text:'';
    const spokenJoined=limits.speechText?limits.speechText(joined):joined;
    const fits=previous && spokenJoined.length<=charLimit && (byteLimit===Infinity || new TextEncoder().encode(spokenJoined).length<=byteLimit);
    if(segment.unison){batches.push({...segment,route});continue;}
    if(previous && !previous.unison && !previous.kind && !segment.kind && previous.route===route && previous.voice===segment.voice && previous.speaker===segment.speaker && previous.style===segment.style && fits)previous.text+='\n'+segment.text;
    else batches.push({...segment,route});
    }
  }
  return startup?startupClips(batches,limitsForSegment,defaultRoute):batches;
}

// A short opening clip starts playback while later, bounded clips are prefetched.
// The caller supplies provider capabilities and delivery/mixer compatibility.
export function groupedSpeechBatches(segments,maxChars,defaultRoute,limitsForSegment,{sfx=false,startup=true}={}) {
  const batches=[],queue=segments.map(segment=>({...segment}));
  let current=null,spoken=0,currentLimits;
  const sizes=startup?startupSizes(segments,sfx):[];
  const flush=()=>{if(current){batches.push(current);if(!current.kind)spoken++;current=null;}};
  const turnsFor=batch=>batch.turns || [{...batch}];
  while(queue.length){
    const source=queue.shift(),route=source.route || defaultRoute;
    if(source.kind){flush();batches.push({...source,route});continue;}
    if(source.unison){
      flush();const limits=limitsForSegment(source,route);
      const pieces=splitSegment({...source,route},Math.min(maxChars,limits.maxChars || maxChars),limits.maxBytes ?? Infinity,{transform:limits.speechText,atomic:limits.atomicWords});
      batches.push(...pieces);spoken+=pieces.length;continue;
    }
    const limits=limitsForSegment(source,route);
    // A short reply stays whole; a longer one opens with the startup sizes.
    // Later requests remain bounded by the provider and user limit.
    const opening=sizes[spoken] ?? (sizes.length || !startup?undefined:sfx?SHORT_REPLY_CHARS.sfx:SHORT_REPLY_CHARS.plain);
    const cap=Math.min(maxChars,limits.maxChars || maxChars,opening ?? (sfx?900:2400),sfx?900:Infinity);
    const turns=current?turnsFor(current):[],names=new Map(turns.map(turn=>[turn.speaker,turn.voice]));
    const compatible=current && current.route===route && currentLimits.group===limits.group &&
      (!names.has(source.speaker) || names.get(source.speaker)===source.voice) &&
      (limits.maxSpeakers>0 ? new Set([...names.keys(),source.speaker]).size<=limits.maxSpeakers : current.speaker===source.speaker && current.voice===source.voice && current.style===source.style) &&
      turns.length<200;
    if(current && !compatible){flush();queue.unshift(source);continue;}
    const measure=items=>limits.measure?limits.measure(items):{chars:items.map(turn=>turn.text).join('\n').length,bytes:new TextEncoder().encode(items.map(turn=>turn.text+(turn.style || '')).join('\n')).length};
    const candidate=[...turns,source],size=measure(candidate);
    if(current && (size.chars>cap || size.bytes>(limits.maxBytes ?? Infinity))){flush();queue.unshift(source);continue;}
    if(size.chars>cap || size.bytes>(limits.maxBytes ?? Infinity)){
      const overhead=measure([{...source,text:''}]);
      const pieces=splitSegment(source,Math.max(80,cap-overhead.chars),limits.maxBytes?limits.maxBytes-overhead.bytes:Infinity,{transform:limits.speechText,atomic:limits.atomicWords});
      if(pieces.length<2)throw new Error('Delivery instructions leave too little room for grouped speech.');
      queue.unshift(...pieces);continue;
    }
    if(current){
      current.turns=candidate;current.text=candidate.map(turn=>turn.text).join('\n');
      current.speaker=[...new Set(candidate.map(turn=>turn.speaker))].join(' / ');
    }else{current={...source,route};currentLimits=limits;}
  }
  flush();
  // A single voice needs no dialogue payload, even when several passages joined.
  return batches.map(batch=>batch.turns && new Set(batch.turns.map(turn=>turn.speaker)).size===1
    && batch.turns.every(turn=>turn.style===batch.turns[0].style)?{...batch,dialogue:false}:batch.turns?{...batch,dialogue:true}:batch);
}

export function audioBytes(base64, mimeType) {
  const data = Uint8Array.from(atob(base64), c => c.charCodeAt(0));
  const isWav = data.length >= 12 && String.fromCharCode(...data.slice(0,4)) === 'RIFF' && String.fromCharCode(...data.slice(8,12)) === 'WAVE';
  if (isWav || !/audio\/(?:l16|pcm)/i.test(mimeType)) return {data,mimeType:isWav ? 'audio/wav' : mimeType};
  const rate = Number(/rate=(\d+)/i.exec(mimeType)?.[1] || 24000);
  if (rate < 8000 || rate > 192000 || data.length % 2) throw new Error('Invalid PCM audio.');
  const output = new Uint8Array(44+data.length);
  const view = new DataView(output.buffer);
  for (const [offset,value] of [[0,'RIFF'],[8,'WAVE'],[12,'fmt '],[36,'data']]) {
    [...value].forEach((char,i) => view.setUint8(offset+i,char.charCodeAt(0)));
  }
  view.setUint32(4,36+data.length,true); view.setUint32(16,16,true);
  view.setUint16(20,1,true); view.setUint16(22,1,true); view.setUint32(24,rate,true);
  view.setUint32(28,rate*2,true); view.setUint16(32,2,true); view.setUint16(34,16,true);
  view.setUint32(40,data.length,true); output.set(data,44);
  return {data:output,mimeType:'audio/wav'};
}

// Words from the Fish Audio community library's tag vocabulary that describe how a voice sounds.
export const FISH_VOICE_TAGS='deep, low, high, soft, gentle, warm, calm, bright, clear, crisp, smooth, raspy, husky, breathy, energetic, cheerful, playful, confident, authoritative, serious, dramatic, mysterious, dark, intimate, expressive, narration, storytelling, character-voice, anime';

// Shared by LLM casting and both Decision transports. Acting follows intent,
// rather than the literal sentiment of a quote stripped of its story context.
export const DELIVERY_CONTEXT_RULES = `Delivery guidance:
- Read the whole passage, including narration before AND after the quote, and identify this speaker's intent before choosing a tone. Nearby speech tags, actions and emotional reactions belong to the performance; another character's feelings do not.
- Profanity, insults, commands, rhetorical disbelief, bold text and capitals are not by themselves evidence of anger or shouting. Distinguish delighted disbelief, affectionate teasing and playful mock outrage from genuine hostility.
- A delighted reaction or amused grin can make harsh words playful; a cruel, threatening or bitter grin need not be happy. Use the surrounding scene rather than a single keyword. Preserve genuine anger when the scene supports it.
- Choose emotion AND acting intensity together for each line in this same planning step. Ordinary dialogue is restrained and conversational: a small smile suggests slightly amused, not ecstatic. Use clear emotion for an explicit reaction and intense acting only when the passage supports that degree. A character's expressive personality alone does not make every line intense.
- Emotion and volume are separate: a soft or breathed-out line can be delighted, and an emphatic command can be playful. Profanity, punctuation and bold text do not raise acting intensity. Do not add laughter, sobbing, growling or shouting unless the scene calls for it.
- Write one short positive direction, usually 2-10 words: one primary emotion with its degree, optionally one pacing or volume cue. Examples: slightly amused, conversational; clearly delighted, softly spoken; intensely angry, controlled. Avoid stacking competing moods or adding a dramatic flourish to every turn. When intent is unclear or unmarked, use Natural, conversational delivery rather than an empty style or an invented emotion.`;

// cast-r1e, the winner of the castbench casting benchmark: one compact request casts the whole reply.
// Keep the measured speaker-attribution baseline verbatim. Delivery guidance,
// unassigned voices and community casting are appended in castingPrompt.
const CASTING_SYSTEM = `You are an audiobook casting director. For every quoted line (marked D<id>) in the reply, decide who says it aloud.
Rules:
- Use attribution tags, actions next to the quote, turn-taking, and point of view. In first-person narration, 'I' is the narrating character (see aliases).
- Use the exact cast name for cast members (never an alias).
- A speaker not in the cast is a new NPC: use their story name if given, otherwise a stable description (e.g. 'the black-haired twin', 'Gate guard'), never placeholders like NPC_1. Keep different unnamed people as different identities and reuse the same identity for the same person.
- Write NOT_SPOKEN for quoted text nobody says aloud in the scene: written text, signs, messages, titles, thoughts, quoted terms, remembered or hypothetical words, and lines suggested for someone to say.
- If the reply is not an in-scene story moment (analysis, summary, notes, out-of-character commentary, options, instructions), its quotes are citations: NOT_SPOKEN.
- style: a short delivery instruction including emotion and acting intensity, optionally pacing or volume; never words to speak. Use Natural, conversational delivery for unmarked dialogue.
Output format, plain text only, one line per D id in order, nothing else:
D<id>|speaker|style
Then one line per new NPC you used: NPC|name|female/male/neutral|young, middle-aged or old; 1 to 4 words describing the voice (e.g. warm, gruff, bright, calm).`;

// Names compare without case, punctuation or a leading article.
const castKey = value => String(value || '').toLowerCase().replace(/[^\p{L}\p{N}_]+/gu, ' ').trim().replace(/^(?:the|a|an) /, '');
const npcRoute = config => config.npcPolicy?.route || config.defaultRoute || '';
// Speakers searched in the Fish community library get no catalogue voice.
function routeVoices(config, route, npc) {
  const policy=npc?config.npcPolicy:null,voices=config.voices.filter(voice=>(voice.route || '')===route);
  if(policy?.mode==='preferred')return voices.filter(voice=>policy.voices.includes(voice.id));
  return config.communityRoutes?.[route]==='community' && (!policy || policy.mode==='llm')?[]:voices;
}

export function castingPrompt(units, config, context) {
  const actors=[...config.fixed,...config.npcs],cast=[],mark=castMark(config);
  for(const actor of actors) {
    if(normalizeName(actor.speaker)==='narrator')continue;
    const aliases=(actor.aliases || []).filter(Boolean);
    const profile=(config.characterProfiles || []).find(item=>item.speaker===actor.speaker);
    const role=profile?.role || (config.npcs.includes(actor)?'npc':'');
    const about=Array.from(String(profile?.description || '').replace(/\s+/g,' ')).slice(0,220).join('');
    cast.push(`- ${castField(actor.speaker,mark)}${aliases.length?` (aliases: ${aliases.map(alias=>castField(alias,mark)).join(', ')})`:''}${role?` [${role}]`:''}${about?`: ${about}`:''}`);
  }
  // NPC rows are only asked for voiceless people this reply can involve: rows for absent ones
  // are paid output that nothing uses. A distinctive word counts ("Gate guard" → "the guard").
  const seen=`${context || ''}\n${(units || []).map(unit=>unit.text).join('\n')}`.normalize('NFKC').toLowerCase();
  const nameWords=name=>String(name || '').normalize('NFKC').toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(word=>word.length>2 && !['the','and','one','two'].includes(word));
  const mentioned=actor=>[actor.speaker,...(actor.aliases || [])].some(name=>nameWords(name).some(word=>new RegExp(`(?<![\\p{L}\\p{N}])${escapePattern(word)}`,'u').test(seen)));
  // Leads are always asked: they often speak unnamed ("Hello." from the card's character).
  const unvoiced=actors.filter(actor=>!(config.npcs.includes(actor)?npcCastActor(actor,config):actor).voice && (config.fixed.includes(actor) || mentioned(actor))).map(actor=>castField(actor.speaker,mark));
  const system=CASTING_SYSTEM+`\n${DELIVERY_CONTEXT_RULES}`+(unvoiced.length?`\nThese cast members have no voice yet; add an NPC line for each of them too: ${unvoiced.join(', ')}.`:'')
    +(config.communityRoutes && Object.keys(config.communityRoutes).length?`\nChoose the NPC voice words from: ${FISH_VOICE_TAGS}. Then add one line: LANG|ISO 639-1 code of the story's language.`:'');
  const lines=units.map(unit=>unit.kind==='dialogue'?`D${unit.id}: ${unit.text}`:`   ${unit.text}`);
  return [{role:'system',content:system},
    {role:'user',content:`Cast:\n${cast.join('\n')}${actors.some(actor=>[actor.speaker,...(actor.aliases || [])].some(name=>String(name ?? '').includes('|')))?`\n(${mark} is part of a name; copy it exactly, never as |.)`:''}\n\nEarlier chat (context only):\n${context}\n\nReply to cast (indented lines are narration):\n${lines.join('\n')}`}];
}

// The words the planner describes a voice with, and the words catalogues use for the same sound
// (Gemini says Gravelly, Mature, Youthful; Fish tags say raspy, husky, deep).
const VOICE_WORD_FAMILIES=[
  ['young','youthful','youth','teen','teenage','childlike','boyish','girlish','juvenile'],
  ['old','elderly','aged','older','senior','mature','grizzled','weathered'],
  ['middle-aged','mature','adult'],
  ['gruff','gravelly','raspy','rough','husky','hoarse','harsh','grizzled','grainy'],
  ['deep','low','bass','baritone','resonant','booming'],
  ['warm','friendly','kind','caring','welcoming','gentle'],
  ['soft','gentle','quiet','breathy','tender','delicate','hushed','whispery'],
  ['calm','even','steady','measured','composed','smooth','easy-going','relaxed','soothing'],
  ['bright','cheerful','upbeat','bubbly','lively','sunny','perky'],
  ['energetic','excitable','lively','upbeat','enthusiastic','peppy','animated'],
  ['firm','stern','authoritative','commanding','confident','assertive','forward','strong','serious'],
  ['clear','crisp','articulate','informative','knowledgeable','precise'],
  ['casual','easy-going','breezy','laid-back','relaxed'],
  ['smooth','silky','velvety','sultry','suave'],
  ['cold','icy','aloof','detached','flat'],
  ['playful','cheeky','mischievous','teasing','sassy','witty'],
  ['dark','sinister','menacing','ominous','gloomy']
];
const VOICE_WISH_SKIP=new Set(['female','male','neutral','voice','voiced','and','the','with','but','for','very','quite','slightly','bit','tone','sounding','speaking']);
const wholeWordIn=(word,text)=>new RegExp(`(?<![\\p{L}\\p{N}])${escapePattern(word)}(?![\\p{L}\\p{N}])`,'iu').test(text);
// Voices whose name, description or tags best match the planner's description come first; ties
// keep catalogue order. A word the voice names counts 2, a related word 1, so "old; gruff" finds
// Mature and Gravelly. Whole words only: "old" is not "bold", "low" is not "yellow".
// Gender words are left out (the candidates already match it).
function rankVoices(voices,wish){
  const words=[...new Set((String(wish || '').toLowerCase().match(/[a-z][a-z-]{2,}/g) || []).filter(word=>!VOICE_WISH_SKIP.has(word)))];
  const related=new Map(words.map(word=>[word,VOICE_WORD_FAMILIES.filter(family=>family.includes(word)).flat().filter(other=>other!==word)]));
  const score=voice=>{const text=[voice.id,voice.name,voice.description,...(voice.tags || [])].join(' ');return words.reduce((total,word)=>total+(wholeWordIn(word,text)?2:related.get(word).some(other=>wholeWordIn(other,text))?1:0),0);};
  return voices.map((voice,index)=>({voice,index,score:score(voice)})).sort((a,b)=>b.score-a.score || a.index-b.index).map(({voice})=>voice);
}

// Names may contain | (e.g. "Alice | Captain"), the row separator; prompts and rows write it as ¦
// and parsed names turn it back, so such a name stays one field and keeps its assigned voice.
// When a cast name already contains \u00a6, another mark no name uses stands in for |, so two
// distinct actors ("Alice | Captain", "Alice \u00a6 Captain") never reach the planner as one name.
const PIPE_MARKS=['\u00a6','\u2502','\u2223','\u01c0'];
export const pipeMark=names=>PIPE_MARKS.find(mark=>!names.some(name=>String(name ?? '').includes(mark))) || PIPE_MARKS[0];
const castMark=config=>pipeMark([...(config.fixed || []),...(config.npcs || [])].flatMap(actor=>[actor.speaker,...(actor.aliases || [])]));
export const castField=(name,mark='\u00a6')=>String(name ?? '').replace(/\|/g,mark);
const fromCastField=(value,mark='\u00a6')=>String(value ?? '').split(mark).join('|');
// Rows: `D<id>|speaker|style`, `NPC|name|gender|voice` and `LANG|code`; anything else is ignored.
export function parseCastRows(text,mark) {
  const speakers=new Map(),styles=new Map(),npcs=new Map();let language='';
  for(const line of String(text || '').split(/\r\n|[\n\r\v\f\x1c-\x1e\x85\u2028\u2029]/)) {
    const parts=line.trim().replace(/^[-* ]+|[-* ]+$/g,'').split('|').map(part=>part.trim().replace(/^[*`]+|[*`]+$/g,''));
    if(parts.length>=2 && /^D?\d+$/.test(parts[0])){const id=Number(parts[0].replace(/^D/,''));speakers.set(id,fromCastField(parts[1],mark));styles.set(id,parts[2] ?? '');}
    else if(parts.length>=3 && parts[0].toUpperCase()==='NPC'){const name=fromCastField(parts[1],mark);npcs.set(normalizeName(name),{name,gender:parts[2].toLowerCase(),voice:parts[3] ?? ''});}
    else if(parts.length>=2 && parts[0].toUpperCase()==='LANG')language=parts[1];
  }
  return {speakers,styles,npcs,language};
}

const FISH_TAGS=new Set(FISH_VOICE_TAGS.split(', '));
const emptyCast=()=>({speakers:new Map(),styles:new Map(),npcs:new Map(),language:''});

// llm(messages) resolves to the answer text; empty text means the provider blocked or refused the request.
// Resolves to a plan with unit_ids for resolvePlanReferences, or null when no casting came back.
// "…," Hannah whispered. / "…," whispered Hannah. / Hannah said, "…": a name and a speech verb
// right beside the quote. Only a cast member's name counts (pronouns and unknown names say
// nothing), and two tags naming different people cancel out. "Hannah had said" is no tag.
const TAG_NAME='([\\p{Lu}][\\p{L}\\p{M}\'’-]*(?:\\s+[\\p{Lu}][\\p{L}\\p{M}\'’-]*){0,2})';
const REPLY_VERB=/^(?:answer|answers|answered|reply|replies|replied|retort|retorts|retorted)$/i;
const INTERRUPT_VERB=/^(?:interrupt|interrupts|interrupted|interject|interjects|interjected)$/i;
export function taggedSpeaker(transcript,unit,resolve){
  if(unit?.kind!=='dialogue')return null;
  const verbs=SPEECH_VERBS.source,after=transcript.slice(unit.end,unit.end+80).split('\n')[0],before=transcript.slice(Math.max(0,unit.start-80),unit.start).split('\n').at(-1);
  // A quote ending in a full stop ends its sentence: in '"Wait." Alice said, "Go."' the tag
  // that follows introduces the next quote. Only ",", "!", "?", "…" or a dash lead into a tag.
  const ending=unit.text.replace(/["”“»«」』]+$/,'').trimEnd().slice(-1),leadsIntoTag=/[,!?…—–-]/.test(ending);
  // After a question or exclamation, "Hannah answered" is the other person's reply; after a
  // broken-off line, "Hannah interrupted" cuts in; "Weston said nothing" says nothing at all.
  const usable=(verb,rest='')=>!/^\s+(?:nothing|not\b|no\b|little\b)/i.test(rest) && !(/[!?]/.test(ending) && REPLY_VERB.test(verb)) && !(/[…—–-]/.test(ending) && INTERRUPT_VERB.test(verb));
  const names=[];
  if(leadsIntoTag){
    const named=new RegExp(`^[\\s,]*${TAG_NAME}\\s+(${verbs})(.{0,12})`,'u').exec(after);
    if(named && usable(named[2],named[3]))names.push(named[1]);
    const inverted=new RegExp(`^[\\s,]*(${verbs})\\s+${TAG_NAME}(?![\\p{L}'’])`,'u').exec(after);
    if(inverted && usable(inverted[1]))names.push(inverted[2]);
  }
  // Before the quote only its own clause counts: in "Hannah asked and he said," or "Hannah yelled
  // until Weston said," the speaker is in the last clause, and "what Hannah said:" quotes her.
  const clause=before.split(/[.!?;]|\b(?:and|but|or|until|while|when|so|then|because|after|before|whereas)\b/i).at(-1);
  const leading=new RegExp(`^\\s*(?:[^,"“”«»]*,\\s*)?${TAG_NAME}\\s+(${verbs})[^.!?"“”«»,:]{0,25}[,:]\\s*$`,'u').exec(clause);
  if(leading && !/\b(?:what|that|whatever|how)\s*$/i.test(clause.slice(0,clause.indexOf(leading[1]))))names.push(leading[1]);
  // A capitalized sentence opener ("Then Hannah said") is tried without its first words too.
  const actors=names.map(name=>{const words=name.split(/\s+/);for(let from=0;from<words.length;from++){const part=words.slice(from).join(' ');if(part!=='I'){const actor=resolve(part);if(actor)return actor;}}return null;});
  const found=[...new Set(actors.filter(Boolean))];
  return found.length===1 && actors.every(Boolean)?found[0]:null;
}

export async function castReply(transcript, config, context, llm) {
  config=reconcileCastDuplicates(config);
  const units=speechSourceUnits(transcript),dialogue=units.filter(unit=>unit.kind==='dialogue').map(unit=>unit.id);
  const actors=[...config.fixed,...config.npcs];
  const tail=(text,count)=>Array.from(text).slice(-count).join('');
  const ask=async(messages,ids)=>{
    const found=emptyCast();
    for(let attempt=0;attempt<2;attempt++) {
      const text=await llm(messages);
      // A blocked repair keeps the rows already accepted (the reply's own note included).
      if(!String(text || '').trim())return attempt?{...found,blocked:true}:null;
      const rows=parseCastRows(text,castMark(config));
      for(const [id,speaker] of rows.speakers)if(ids.includes(id) && !found.speakers.has(id)){found.speakers.set(id,speaker);found.styles.set(id,rows.styles.get(id));}
      for(const [key,npc] of rows.npcs)if(!found.npcs.has(key))found.npcs.set(key,npc);
      found.language||=rows.language;
      const missing=ids.filter(id=>!found.speakers.has(id));
      if(!missing.length)break;
      messages=[...messages,{role:'assistant',content:text},{role:'user',content:`You missed these ids: ${missing.map(id=>`D${id}`).join(', ')}. Return only their lines (and NPC lines for any new speaker) in the same format.`}];
    }
    return found;
  };
  let cast=dialogue.length?await ask(castingPrompt(units,config,tail(context || '',3000)),dialogue):emptyCast();
  if(!cast || cast.blocked) {
    // Providers that block a whole reply usually accept it in parts, sent in parallel without the earlier chat.
    // Only quotes still missing are asked again; accepted rows are never replaced.
    const accepted=cast || emptyCast();
    const chunks=[];let current=[],size=0;
    for(const unit of units) {
      if(current.length && size+unit.text.length>1200){chunks.push(current);current=[];size=0;}
      current.push(unit);size+=unit.text.length;
    }
    chunks.push(current);
    const parts=await Promise.all(chunks.map((chunk,index)=>{
      const ids=chunk.filter(unit=>unit.kind==='dialogue' && !accepted.speakers.has(unit.id)).map(unit=>unit.id),before=index?tail(chunks[index-1].map(unit=>unit.text).join(' '),600):'';
      return ids.length?ask(castingPrompt(chunk,config,before?`Earlier in this reply: ${before}`:''),ids):null;
    }));
    cast=accepted;delete cast.blocked;
    for(const part of parts.filter(Boolean)) {
      for(const [id,speaker] of part.speakers)if(!cast.speakers.has(id)){cast.speakers.set(id,speaker);cast.styles.set(id,part.styles.get(id));}
      for(const [key,npc] of part.npcs)if(!cast.npcs.has(key))cast.npcs.set(key,npc);
      cast.language||=part.language;
    }
  }
  if(dialogue.length && !cast.speakers.size)return null;
  const narrator=config.fixed.find(actor=>normalizeName(actor.speaker)==='narrator'),newNames=new Map(),speakers=new Map();
  const resolveActor=castIdentityResolver(actors,[...cast.speakers.values(),...[...cast.npcs.values()].map(actor=>actor.name)]);
  let guessed=0;
  dialogue.forEach((id,index)=>{
    const answered=cast.speakers.get(id) ?? dialogue.slice(0,index).map(previous=>cast.speakers.get(previous)).filter(name=>name!==undefined).at(-1) ?? 'NOT_SPOKEN';
    const notSpoken=['not spoken','nobody','narrator',''].includes(normalizeName(answered).replace(/_/g,' '));
    // A tag beside the quote ("…," Hannah whispered) names its speaker, even when the planner
    // answered someone else (seen live: two runs out of three on the same reply). A quote the
    // planner calls not spoken (a citation, remembered words) and a group line stay as answered.
    const tagged=notSpoken || unisonSpeakers(transcript,units[id],config)?.length>=2?null:taggedSpeaker(transcript,units[id],resolveActor);
    if(!cast.speakers.has(id) && !tagged)guessed++;
    const actor=tagged || resolveActor(answered);
    if(actor)speakers.set(id,actor);
    else if(notSpoken)speakers.set(id,narrator);
    else {
      const existing=castIdentityResolver([...newNames.values()].map(speaker=>({speaker})),[...cast.speakers.values()])(answered);
      const key=castKey(answered);if(!newNames.has(key))newNames.set(key,existing?.speaker || answered);speakers.set(id,newNames.get(key));
    }
  });
  // Assigned voices stay; a missing or unsuitable voice is the first unused catalogue voice of the wanted gender.
  const used=new Set(actors.map(actor=>actor.voice).filter(Boolean)),choices=new Map();
  const choose=speaker=>{
    const actor=typeof speaker==='string'?null:speaker,name=actor?actor.speaker:speaker,key=normalizeName(name);
    if(choices.has(key))return choices.get(key);
    const npc=!config.fixed.includes(actor),selected=actor && npc?npcCastActor(actor,config):actor;
    const rows=[...cast.npcs.values()],fuzzyRows=rows.filter(row=>castKey(row.name)===castKey(name));
    const row=rows.find(row=>normalizeName(row.name)===key) || rows.find(row=>resolveActor(row.name)===actor && actor) || (fuzzyRows.length===1?fuzzyRows[0]:undefined) || {};
    const gender=[selected?.gender,row.gender].find(value=>['female','male','neutral'].includes(value)) || 'auto';
    // A new NPC under a shared voice takes it at once; there is nothing to rank or pick.
    const shared=npc && config.npcPolicy?.mode==='single'?config.npcPolicy.voice:'';
    let choice={speaker:name,voice:selected?.voice || shared || '',gender};
    if(!choice.voice) {
      const route=actor?selected.route || config.defaultRoute || '':npcRoute(config),pool=routeVoices(config,route,npc);
      const fits=voice=>gender==='auto' || !voice.gender || voice.gender===gender,free=pool.filter(voice=>!used.has(voice.id));
      const community=Boolean(config.communityRoutes?.[route] && (!npc || !config.npcPolicy || config.npcPolicy.mode==='llm'));
      // The planner describes the voice (gender, age, tone) rather than picking from a list it never sees:
      // free voices of that gender are ranked by the description, and when several fit, the backend
      // may let a Decision choose among them (voicePick). An id the planner still writes is honoured.
      const listed=pool.find(voice=>voice.id===row.voice && fits(voice));
      const exact=free.filter(voice=>gender!=='auto' && voice.gender===gender),loose=free.filter(fits);
      const ranked=rankVoices(exact.length?exact:loose.length?loose:pool.filter(fits),row.voice);
      choice.voice=(listed || ranked[0] || (!community && (free[0] || pool[0])))?.id || '';
      if(choice.voice){
        used.add(choice.voice);
        // Silent NPCs ("skip") and actors set to No voice still get a valid voice, but never
        // one worth a Decision until they are heard.
        const unheard=npc && config.npcPolicy?.mode==='skip' || actor?.excluded || normalizeName(name)==='narrator' && config.muteNarrator;
        if(!listed && ranked.length>1 && !unheard)choice.voicePick={wish:String(row.voice || ''),candidates:ranked.slice(0,8).map(voice=>voice.id)};
      }
      // Silent NPCs never pay for a community search.
      else if(config.communityRoutes?.[route] && !(npc && config.npcPolicy?.mode==='skip')) {
        const words=String(row.voice || '').toLowerCase().match(/[a-z-]+/g) || [];
        choice.voiceSearch={gender,age:words.find(word=>['young','middle-aged','old'].includes(word)) || '',tags:words.filter(word=>FISH_TAGS.has(word)).slice(0,4)};
      }
    }
    choices.set(key,choice);return choice;
  };
  const segments=units.map(unit=>{
    if(unit.kind==='narration')return {...choose(narrator),style:'',unit_ids:[unit.id]};
    // A quote answered as not spoken (Narrator) is a citation; its collective tag is not re-read as unison.
    const members=speakers.get(unit.id)===narrator?null:unisonSpeakers(transcript,unit,config);
    return {...choose(speakers.get(unit.id)),style:cast.styles.get(unit.id) || 'natural, matching the scene',unit_ids:[unit.id],
      ...(members?.length>=2?{unison:members.map(member=>{const {gender,...voice}=choose(actors.find(actor=>actor.speaker===member));return voice;})}:{})};
  });
  // Lines the planner never answered take the previous speaker; the count lets the user check them.
  return {segments,...(cast.language?{language:cast.language}:{}),...(guessed?{guessed}:{})};
}

// Non-story check: the frozen skip-bench winner prompt. Measured as is; keep it verbatim.
const SKIP_CHECK_SYSTEM = `You clean AI roleplay replies for an audiobook that reads only the STORY.
Label every numbered line of the reply: K = story, S = not story (skip).
S: model reasoning/planning, checklists, word counts, writing rules, recaps/summaries, setting checks, final reviews,
trackers/status panels/HUD (date/time/location stamps, stats, attire lists, relationship meters, threads),
character profile/sheet entries, choice menus offered to the user, OOC/author notes, commentary addressed to the user,
credits, settings, banners, image placeholders/markup codes, game logs, counters, hidden spoiler sections,
and the headers/labels of such blocks. A meta block stays S even if it quotes dialogue.
K: narration, dialogue, thoughts, sound effects, and in-world text that characters see, write, send or read in the scene
(letters, texts, chat/stream comments, forms, signs, songs). Prose containing a colon is still K.
When unsure, use K: cutting story is much worse than reading a meta line.

Example 1 lines:
0: Mira pushed the door open. Rain dripped from her coat.
1: "You're late," Tom said.
2: [Status] Day 3 | 21:40 | Harbor Inn
3: Mira — Mood: tired | Trust: 40%
4: What will you do?
5: - Ask about the letter
Example 1 answer: 
0 K
1 K
2 S
3 S
4 S
5 S
Example 2 lines:
0: Okay, I need to show her fear first, then the reveal. Keep it under 400 words.
1: The note on the table read: MEET ME AT THE PIER.
2: Kai: are u coming or not
3: She typed back with shaking fingers.
Example 2 answer: 
0 S
1 K
2 K
3 K

Answer with one row per line, nothing else: the line number, a space, then K or S. Example:
0 K
1 S`;

// The lines the check labels: the transcript's non-empty lines, trimmed.
export function transcriptLines(transcript) {
  return String(transcript || '').split('\n').map(line=>line.trim()).filter(Boolean);
}

// width shortens every line; a retry with line heads gets past some providers' content blocks.
export function skipCheckPrompt(lines, width=160) {
  const numbered=lines.map((line,index)=>`${index}: ${Array.from(line).slice(0,width).join('')}`).join('\n');
  return [{role:'system',content:SKIP_CHECK_SYSTEM},
    {role:'user',content:`Reply to label (${lines.length} lines):\n${numbered}\n\nReturn exactly ${lines.length} labels.`}];
}

// Rows are `index K|S`; missing rows stay story. Null when the answer has no rows at all.
export function parseSkipRows(text, count) {
  const labels=Array(count).fill('K');let rows=0;
  for(const [,index,label] of String(text || '').matchAll(/^\D{0,3}(\d+)\s*[:=\-]?\s*\W{0,2}([KSks])\b/gm)) {
    if(Number(index)<count){labels[Number(index)]=label.toUpperCase();rows++;}
  }
  return rows?labels.join(''):null;
}

// Whole-line template or inlay markup is never story, whatever the labels say.
export function skippedLines(lines, labels) {
  return lines.flatMap((line,index)=>/^\s*(INLAY\[)?\{\{[^{}]*\}\}\]?\s*$/.test(line) || labels?.[index]==='S'?[index]:[]);
}

export function withoutLines(transcript, skip) {
  if(!skip?.length)return transcript;
  const skipped=new Set(skip);let index=0;
  return String(transcript).split('\n').filter(line=>!line.trim() || !skipped.has(index++))
    .join('\n').replace(/\n\s*\n/g,'\n\n').trim();
}

// "Find with LLM" under Custom skip rules. The Planner sees what the current rules still leave in
// the latest replies: the tagged blocks outside skipped ones, each with a sample of its text, and
// the lines that do not read like story. It answers with rules; the user picks which to add.
const PLAIN_TAGS=new Set(['a','b','i','u','s','em','strong','small','big','span','p','div','br','hr','img','font','sup','sub','code','pre','q','blockquote','ul','ol','li','center','mark','del','ins','h1','h2','h3','h4','h5','h6']);
const EMPTY_TAGS=new Set(['area','base','br','col','embed','hr','img','input','link','meta','param','source','track','wbr']);
const tagAttribute=(tag,name)=>{const found=new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`,'i').exec(tag);return (found?.[1] ?? found?.[2] ?? '').trim();};
export function skipRuleSurvey(replies, ignoredTags='', names=[]) {
  const ignored=new Set(ignoredTagNames(ignoredTags)),tags=new Map(),lines=new Map();
  for(const reply of replies.map(value=>String(value || ''))){
    const text=withoutChoirNotes(reply.replace(/\r\n?/g,'\n').replace(BLANK_SPACES,' '),' ').replace(/<!--[\s\S]*?(?:-->|$)/g,' ');
    const skipped=speechMarkupRanges(text,ignoredTags),inside=at=>skipped.some(([start,end])=>at>=start && at<end);
    const open=[];
    for(const match of text.matchAll(/<\/?([a-z][\w:-]*)\b(?:"[^"]*"|'[^']*'|[^'">])*>/gi)){
      const name=match[1].toLowerCase();
      if(!match[0].startsWith('</')){
        // A plain tag counts only with a class or id: <div class="status-panel"> is the rule .status-panel.
        const className=tagAttribute(match[0],'class').split(/\s+/)[0],idName=tagAttribute(match[0],'id');
        const key=!PLAIN_TAGS.has(name)?name:/^[\w:-]+$/.test(className)?'.'+className.toLowerCase():/^[\w:-]+$/.test(idName)?'#'+idName.toLowerCase():'';
        if(!EMPTY_TAGS.has(name) && !/\/\s*>$/.test(match[0]))open.push({name,key,at:match.index,from:match.index+match[0].length});
        continue;
      }
      const index=open.findLastIndex(entry=>entry.name===name);if(index<0)continue;
      const entry=open[index];open.length=index;
      if(!entry.key || ignored.has(entry.key) || inside(entry.at))continue;
      const sample=text.slice(entry.from,match.index).replace(/<[^>]*>/g,' ').replace(/\s+/g,' ').trim();
      const depth=open.filter(parent=>parent.key).length,seen=tags.get(entry.key) || {name:entry.key,count:0,sample:'',depth,order:tags.size};
      seen.count++;if(!seen.sample && sample)seen.sample=Array.from(sample).slice(0,120).join('');
      seen.depth=Math.min(seen.depth,depth);tags.set(entry.key,seen);
    }
    for(const line of transcriptLines(transcriptFromMessage(reply,ignoredTags)))if(!storyLikeLine(line,names)){
      const key=Array.from(line).slice(0,120).join('');lines.set(key,(lines.get(key) || 0)+1);
    }
  }
  // Outer blocks first: one rule for a panel beats one for each of its parts.
  return {tags:[...tags.values()].sort((a,b)=>a.depth-b.depth || a.order-b.order).slice(0,40).map(({name,count,sample})=>({name,count,sample})),lines:[...lines.keys()].slice(0,60)};
}

const SKIP_RULE_SYSTEM = `You set up an audiobook reader for AI roleplay replies. It reads only the STORY: narration, dialogue, and the thoughts, texts or letters of characters inside the scene. Everything else should be skipped: trackers, status panels, HUDs, stat blocks, scene headers, menus and choice lists for the user, check-ins, monitors, planning or continuity notes, notes to the reader.

You get the tags found in recent replies, each with how often it appeared and a sample of its text, and the lines the reader still reads that may not be story.
You may also get the tags the roleplay model's instructions (its preset, card and lorebook) mention, with excerpts around them. They say what a tag is for: a tag the instructions ask the model to write as a tracker, panel, menu or note is not story even when no reply shows it yet. Most tags in instructions only organize the instructions and never reach a reply: leave those out. Tags for speech styling or narration are story.
Answer one rule per line, nothing else:
TAG|tag name|why it is not story
TEXT|marker|why it is not story
A TAG rule skips every block in that tag, or with that .class or #id. Name a tag only when its sample, or what the instructions say about it, shows it is not story; tags that wrap dialogue or narration, such as speech styling, are story.
A TEXT rule skips every line containing the marker. Use a fixed label that only non-story lines contain, such as "Active Pressures:" or "[POV]": at least 3 characters, no commas.
Prefer one TAG rule over many TEXT rules for lines inside the same block. Answer NONE when everything left is story.`;

export function skipRulePrompt(survey, preset=null) {
  const tags=(survey?.tags || []).map(tag=>`${/^[.#]/.test(tag.name)?tag.name:`<${tag.name}>`} ×${tag.count}: ${tag.sample || '(no text)'}`).join('\n') || 'none';
  const lines=(survey?.lines || []).join('\n') || 'none';
  // Tags the instructions mention (presetDigestFor), with the text around them.
  const mentioned=(preset?.names || []).map(name=>/^[.#]/.test(name)?name:`<${name.replace(/:\*$/,':…')}>`).join(', ');
  const instructions=mentioned?`\n\nTags the instructions mention: ${mentioned}\n\nInstruction excerpts (… marks a cut):\n${(preset.segments || []).join('\n…\n')}`:'';
  return [{role:'system',content:SKIP_RULE_SYSTEM},{role:'user',content:`Tags in recent replies:\n${tags}\n\nLines:\n${lines}${instructions}`}];
}

// Rows the Planner answered. Custom skip rules split on spaces and commas, so a TEXT marker
// loses its spaces (text matching ignores them anyway) and one with a comma is dropped.
export function parseSkipRules(text) {
  const rules=new Map();
  for(const line of String(text || '').split('\n')){
    const [kind='',value='',...why]=line.trim().replace(/^[-*•\d.)\s]+(?=TAG|TEXT)/i,'').split('|').map(part=>part.trim());
    let rule='';
    if(/^TAG$/i.test(kind)){const name=value.replace(/^<\/?|\/?>$/g,'').toLowerCase();if(/^(?:[a-z][\w:-]*|[.#][\w:-]+)$/.test(name))rule=name;}
    else if(/^TEXT$/i.test(kind)){const marker=value.replace(/^["“'‘`]+|["”'’`]+$/g,'').replace(/\s+/g,'');if([...marker].length>=3 && !/[,;]/.test(marker))rule=marker;}
    if(rule && !rules.has(rule.toLowerCase()) && rules.size<30)rules.set(rule.toLowerCase(),{kind:kind.toUpperCase(),rule,reason:why.join(' | ').slice(0,160)});
  }
  return [...rules.values()];
}

// What adding one rule removes from the replies, and which of those lines read like story.
export function skipRuleEffect(replies, ignoredTags, rule, names=[]) {
  const removed=[],story=[],withRule=[String(ignoredTags || '').trim(),rule].filter(Boolean).join(', ');
  for(const reply of replies){
    const left=new Map();
    for(const line of transcriptLines(transcriptFromMessage(reply,withRule)))left.set(line,(left.get(line) || 0)+1);
    for(const line of transcriptLines(transcriptFromMessage(reply,ignoredTags))){
      if(left.get(line)){left.set(line,left.get(line)-1);continue;}
      removed.push(line);if(storyLikeLine(line,names))story.push(line);
    }
  }
  return {removed,story};
}

// Find with LLM also reads the instructions the replies are written from: the system messages of
// the prompt (preset, card, lorebook) as Choir's interceptor sees them. Each tag they mention keeps
// the text around its first mention, so the Planner learns what a tag is for before any reply
// shows it. Speech styling tags (<steel:steady>) count once per name, as steel:*. The excerpts
// share one budget: instructions that name many tags get shorter ones. The key names the set of
// tags, so the same preset gives the same key on every reply, whatever its macros print.
const DIGEST_CHARS=24000,DIGEST_TAGS=200;
const messageText=content=>typeof content==='string'?content:Array.isArray(content)?content.map(part=>typeof part?.text==='string'?part.text:'').join('\n'):'';
export function presetSkipDigest(messages) {
  const text=(Array.isArray(messages)?messages:[]).filter(message=>message?.role==='system').map(message=>messageText(message.content)).join('\n\n').replace(/\r\n?/g,'\n').replace(BLANK_SPACES,' ');
  const first=new Map();
  for(const match of text.matchAll(/<([a-z][\w-]*)(:[\w-]+)?(?=[\s/>])(?:"[^"]*"|'[^']*'|[^'">])*>/gi)){
    const name=match[1].toLowerCase();if(EMPTY_TAGS.has(name))continue;
    // A plain tag counts only with a class or id, as in the replies survey.
    const className=tagAttribute(match[0],'class').split(/\s+/)[0],idName=tagAttribute(match[0],'id');
    const key=match[2]?name+':*':!PLAIN_TAGS.has(name)?name:/^[\w:-]+$/.test(className)?'.'+className.toLowerCase():/^[\w:-]+$/.test(idName)?'#'+idName.toLowerCase():'';
    if(key && !first.has(key)){first.set(key,match.index);if(first.size>=DIGEST_TAGS)break;}
  }
  if(!first.size)return null;
  const each=Math.max(120,Math.min(400,Math.floor(DIGEST_CHARS/first.size))),merged=[];
  const spans=[...first].map(([name,at])=>({from:Math.max(0,at-Math.floor(each*.35)),to:Math.min(text.length,at+Math.ceil(each*.65)),names:[name]})).sort((a,b)=>a.from-b.from);
  for(const span of spans){const last=merged.at(-1);if(last && span.from<=last.to){last.to=Math.max(last.to,span.to);last.names.push(...span.names);}else merged.push(span);}
  const names=[...first.keys()];let hash=0x811c9dc5;
  for(const char of [...names].sort().join('\n')){hash^=char.codePointAt(0);hash=Math.imul(hash,0x01000193)>>>0;}
  return {key:hash.toString(36),names,segments:merged.map(span=>({text:text.slice(span.from,span.to).replace(/\s+/g,' ').trim(),names:span.names}))};
}
// The digest as the Planner gets it: without the tags the user's rules already skip, and without
// excerpts left with no tag.
export function presetDigestFor(digest, ignoredTags='') {
  const ignored=new Set(ignoredTagNames(ignoredTags));
  const names=(Array.isArray(digest?.names)?digest.names:[]).filter(name=>typeof name==='string' && !ignored.has(name)),kept=new Set(names);
  return {names,segments:(Array.isArray(digest?.segments)?digest.segments:[]).filter(segment=>Array.isArray(segment?.names) && segment.names.some(name=>kept.has(name))).map(segment=>String(segment.text || ''))};
}

export function resolvePlannerMode(config = {}) {
  if (['llm', 'jev', 'heuristic'].includes(config.plannerMode)) return config.plannerMode;
  if (config.useJev) return 'jev';
  return config.useFastClassifier ? 'heuristic' : 'llm';
}

export function fastClassifyPlan(transcript, config, failure) {
  if(failure){delete failure.reason;delete failure.message;delete failure.unitId;}
  const units=typeof transcript==='string'?speechSourceUnits(transcript):[];
  const stop=(reason,message,unit)=>{
    if(failure){
      failure.reason=reason;
      const excerpt=unit?.text.replace(/\s+/g,' ').trim();
      const dialogue=unit?` Dialogue ${units.filter(item=>item.kind==='dialogue').findIndex(item=>item.id===unit.id)+1}: ${excerpt.length>140?excerpt.slice(0,137)+'…':excerpt}`:'';
      if(unit)failure.unitId=unit.id;
      failure.message=`${message}${dialogue} No LLM request was made.`;
    }
    return null;
  };
  if (!units.length) return stop('empty-transcript','Heuristic found no speech to plan.');

  const narrator = config.fixed?.find(a => normalizeName(a.speaker) === 'narrator') || {
    speaker: 'Narrator',
    voice: config.voices?.[0]?.id || '',
    route: config.defaultRoute || '',
    style: '',
    gender: 'auto'
  };
  if (!narrator.voice) return stop('missing-voice',`Heuristic needs a voice for ${narrator.speaker}. Choose a voice in Cast or click Apply default for this chat; “Let LLM choose” requires Standard LLM.`);

  const dialogueUnits = units.filter(u => u.kind === 'dialogue');

  // Case 1: Pure narration (no quotes in transcript)
  if (dialogueUnits.length === 0) {
    const raw = {
      segments: [
        {
          speaker: narrator.speaker || 'Narrator',
          voice: narrator.voice,
          route: narrator.route || config.defaultRoute || '',
          style: '',
          gender: narrator.gender || 'auto',
          unit_ids: units.map(u => u.id)
        }
      ],
      npcs: config.npcs || []
    };
    try {
      return validatePlan(resolvePlanReferences(raw, transcript, config), transcript, config);
    } catch(error) {
      return stop('invalid-plan',`Heuristic could not validate this plan: ${error.message}`);
    }
  }

  // Find candidate characters (excluding narrator)
  const allCast = [...(config.fixed || []), ...(config.npcs || [])];
  const candidates = allCast.filter(a => normalizeName(a.speaker) !== 'narrator');
  if (!candidates.length) return stop('no-characters','Heuristic found quoted dialogue but no character in the cast. Add the speaker to Cast or choose Jev or LLM.',dialogueUnits[0]);

  // Emotion/style detector
  const detectStyle = (textSnippet) => {
    if (/whisper|murmur|mutter/i.test(textSnippet)) return 'whispering';
    if (/shout|yell|scream/i.test(textSnippet)) return 'shouting';
    if (/laugh|chuckle|giggle|smil/i.test(textSnippet)) return 'cheerful';
    if (/sigh/i.test(textSnippet)) return 'sigh';
    if (/gasp/i.test(textSnippet)) return 'gasp';
    if (/cry|sob/i.test(textSnippet)) return 'crying';
    if (/growl|snap|angry/i.test(textSnippet)) return 'angry';
    return '';
  };

  const getImmediateTag = (u) => {
    const afterRaw = transcript.slice(u.end);
    const afterBoundary = afterRaw.search(/[.!?\n"“”«»「」『』„]|$/);
    // A clause leading into the next quote belongs to that next turn.
    const afterTag = /["“«「『„]/.test(afterRaw[afterBoundary] || '') ? '' : afterRaw.slice(0, Math.min(afterBoundary + 1, 50));

    const beforeRaw = transcript.slice(0, u.start);
    const prevPunc = Math.max(...['.', '!', '?', '"', '“', '”', '«', '»', '「', '」', '『', '』', '„', '\n'].map(mark=>beforeRaw.lastIndexOf(mark)));
    const beforeTag = beforeRaw.slice(prevPunc === -1 ? 0 : prevPunc + 1);

    return { beforeTag, afterTag };
  };

  const findSpeakerInTag = (tagText) => {
    const matches=candidates.filter(cand=>[cand.speaker,...(cand.aliases || [])].some(name=>{
        if(!name.trim())return false;
        return new RegExp('(?<![\\p{L}\\p{N}_])' + escapePattern(name.trim()) + '(?![\\p{L}\\p{N}_])', 'iu').test(tagText);
    }));
    return {actor:matches.length===1?matches[0]:null,ambiguous:matches.length>1,matches};
  };

  const preferredActor = config.speaker ? (
    candidates.find(c => [c.speaker,...(c.aliases || [])].some(name=>normalizeName(name)===normalizeName(config.speaker))) ||
    (Object.values(config.casts || {}).flat()).find(c => [c.speaker,...(c.aliases || [])].some(name=>normalizeName(name)===normalizeName(config.speaker)))
  ) : null;

  // Case 2: 1-on-1 character dialogue
  const isOneOnOne = candidates.length === 1 && candidates[0].voice;
  // Lumiverse replaces the persona placeholder with its real name. Preserve its
  // role explicitly rather than requiring the speaker to remain named "User".
  const persona=config.personaSpeaker
    ? candidates.find(actor=>normalizeName(actor.speaker)===normalizeName(config.personaSpeaker))
    : candidates.find(actor=>['user','persona','you'].includes(normalizeName(actor.speaker)));
  const singleCharacter = isOneOnOne ? candidates[0] : candidates.length===2 && persona
    ? candidates.find(actor=>actor!==persona && actor.voice) : null;

  const unitAssignments = [];

  for (const u of units) {
    if (u.kind === 'narration') {
      unitAssignments.push({
        speaker: narrator.speaker || 'Narrator',
        voice: narrator.voice,
        route: narrator.route || config.defaultRoute || '',
        style: '',
        gender: narrator.gender || 'auto',
        unit_ids: [u.id]
      });
      continue;
    }

    const collective=unisonSpeakers(transcript,u,config);
    if(collective){
      if(collective.length<2)return stop('ambiguous-unison','Heuristic needs the names of the people speaking in unison.',u);
      const members=collective.map(name=>candidates.find(actor=>actor.speaker===name));
      if(members.some(actor=>!actor?.voice))return stop('missing-voice','Assign a voice to every person speaking in unison.',u);
      unitAssignments.push({speaker:members[0].speaker,voice:members[0].voice,unit_ids:[u.id],unison:members.map(actor=>({...actor,style:''}))});continue;
    }
    const { beforeTag, afterTag } = getImmediateTag(u);
    const after=findSpeakerInTag(afterTag),before=findSpeakerInTag(beforeTag);
    if(after.ambiguous || before.ambiguous){
      const names=[...new Set([...after.matches,...before.matches].map(actor=>actor.speaker))];
      return stop('multiple-speakers',`Heuristic found several cast names near this quote: ${names.join(', ')}. Add a clear speaker tag or choose Jev or LLM.`,u);
    }
    if(after.actor && before.actor && after.actor!==before.actor)return stop('conflicting-tags',`Heuristic found conflicting speaker tags: ${before.actor.speaker} before this quote and ${after.actor.speaker} after it. Clarify the speaker or choose Jev or LLM.`,u);
    let assigned = after.actor || before.actor;
    if (!assigned && preferredActor && preferredActor.voice) {
      assigned = preferredActor;
    }
    if (!assigned && singleCharacter) {
      assigned = singleCharacter;
    }

    if (!assigned) return stop('unattributed-dialogue',`Heuristic could not identify the speaker for this quote.${candidates.length===2 && !persona?' For a one-character chat, select its persona in Lumiverse.':''} Add a clear speaker tag or choose Jev or LLM.`,u);
    if (!assigned.voice) return stop('missing-voice',`Heuristic identified ${assigned.speaker}, but that speaker has no assigned voice. Choose a voice for ${assigned.speaker}; “Let LLM choose” requires Standard LLM.`,u);
    const style = detectStyle(afterTag) || detectStyle(beforeTag);

    unitAssignments.push({
      speaker: assigned.speaker,
      voice: assigned.voice,
      route: assigned.route || config.defaultRoute || '',
      style,
      gender: assigned.gender || 'auto',
      unit_ids: [u.id]
    });
  }

  const raw = {
    segments: unitAssignments,
    npcs: config.npcs || []
  };

  try {
    return validatePlan(resolvePlanReferences(raw, transcript, config), transcript, config);
  } catch(error) {
    return stop('invalid-plan',`Heuristic could not validate this plan: ${error.message}`);
  }
}

// Stories and LLM replies mix typographic and ASCII quotes; one-for-one replacement keeps offsets valid.
const plainQuotes = text => text.replace(/[\u2018\u2019]/g, "'").replace(/[\u201C\u201D]/g, '"');

export function cueOffset(text, trigger) {
  if (!trigger) return 0;
  text = plainQuotes(text); trigger = plainQuotes(trigger);
  const exact = text.indexOf(trigger);
  return exact >= 0 ? exact : text.toLowerCase().indexOf(trigger.toLowerCase());
}

// Effects anchored at the same break would otherwise play back to back with
// no speech between them. Keep the first and drop any other closer than a few
// words; effects separated by a clause of speech all play.
export const SFX_MIN_SPACING=12;
export function spaceSoundEffects(points,{start=0,last=-Infinity}={}) {
  const kept=[];
  for(const point of points){
    if(point.part.kind==='sfx'){
      const at=start+point.at;
      if(at-last<SFX_MIN_SPACING)continue;
      last=at;
    }
    kept.push(point);
  }
  return {kept,last};
}

// An action-word anchor must not cut its subject off from the verb. Keep an
// explicitly anchored conjunction clause, otherwise back up to punctuation.
export function sfxCueOffset(text, trigger) {
  let target=Math.max(0,cueOffset(text,trigger));
  if(!target)return 0;
  const quotations=[...text.matchAll(/"[^"]*(?:"|$)|“[^”]*(?:”|$)|«[^»]*(?:»|$)|»[^«]*(?:«|$)|「[^」]*(?:」|$)|『[^』]*(?:』|$)|„[^“”]*(?:[“”]|$)/g)];
  const utterance=quotations.find(quote=>target>=quote.index && target<quote.index+quote[0].length);
  if(utterance)target=utterance.index;
  if(/^(?:and|but|or|then|as|when|while|before|after|once|until|unless|because|although|though|since)\s+\S+/i.test(text.slice(target)) && !/[\p{L}\p{N}]/u.test(text[target-1]))return target;
  let boundary=0;
  for(const match of text.matchAll(/(?:[.!?…。！？,;:，；：—–]+["'”’\)\]]*\s+|\n[ \t]*\n+)/g)){
    const next=match.index+match[0].length;
    if(next>target)break;
    if(quotations.some(quote=>match.index>quote.index && next<quote.index+quote[0].length))continue;
    // A title, initial or decimal is part of its phrase, not a sentence break.
    if(match[0].startsWith('.') && /\b(?:mr|mrs|ms|dr|prof|sr|jr|st|vs|etc|e\.g|i\.e|[a-z])\.$/i.test(text.slice(0,match.index+1)))continue;
    if(/^[.,]/.test(match[0]) && /\d/.test(text[match.index-1] || '') && /\d/.test(text[next] || ''))continue;
    boundary=next;
  }
  return boundary;
}

// Read-along compares only letters, digits and marks, so rendered markdown, quote styles and
// entities line up with the plain transcript. Case folding keeps UTF-16 offsets one-for-one.
const READABLE = /[\p{L}\p{N}\p{M}]/u;
const fold = ch => {const lower = ch.toLowerCase(); return lower.length === ch.length ? lower : ch;};

export function readableText(text) {
  let out = '';
  for (const ch of String(text || '').replace(/<[^>]+>/g,tag=>vocalEvent(tag)?'':tag)) if (READABLE.test(ch)) out += fold(ch);
  return out;
}

// texts are the message's DOM text nodes in order; at[i] points stream unit i back to [node, offset].
export function readAlongIndex(texts) {
  let stream = ''; const at = [];
  texts.forEach((text, node) => {
    let offset = 0;
    for (const ch of text) {
      if (READABLE.test(ch)) { stream += fold(ch); for (let k = 0; k < ch.length; k++) at.push([node, offset + k]); }
      offset += ch.length;
    }
  });
  return {stream, at};
}

// Passages are found in reading order, so a repeated phrase resolves to its next occurrence.
export function locatePassages(stream, passages) {
  let cursor = 0;
  return passages.map(text => {
    const key = readableText(text), start = key ? stream.indexOf(key, cursor) : -1;
    if (start < 0) return null;
    cursor = start + key.length;
    return [start, cursor];
  });
}

// Providers return no word timings: spread playback time over the characters, give
// punctuation the length of its pause, and round up to the end of the current word.
export function spokenLength(text, progress) {
  const pause = i => /[.!?…]/.test(text[i]) ? (/[.!?…]/.test(text[i + 1]) ? 1 : 6) : /[,;:]/.test(text[i]) ? 3 : /[—–\n]/.test(text[i]) ? 4 : 1;
  const weights = Array.from({length: text.length}, (_, i) => pause(i));
  let remaining = Math.min(1, Math.max(0, progress)) * weights.reduce((sum, weight) => sum + weight, 0), end = 0;
  while (end < text.length - 1 && remaining >= weights[end]) remaining -= weights[end++];
  while (end < text.length && !/\s/.test(text[end])) end++;
  return end;
}

// Kevin MacLeod's incompetech catalog: genre ids from genre.json and the feels used by more than a few tracks.
export const MUSIC_GENRES = {2:'African',3:'Blues',4:'Classical',5:'Contemporary',6:'Disco',7:'Electronica',8:'Funk',9:'Holiday',10:'Horror',11:'Jazz',12:'Latin',13:'Modern',14:'Musical',15:'Polka',16:'Pop',18:'Reggae',19:'Rock',20:'Silent Film Score',21:'Ska',22:'Soundtrack',23:'Stings',24:'Unclassifiable',25:'World',26:'Urban'};
export const MUSIC_FEELS = ['Action','Aggressive','Bouncy','Bright','Calming','Dark','Driving','Epic','Eerie','Grooving','Humorous','Intense','Mysterious','Mystical','Relaxed','Somber','Suspenseful','Unnerving','Uplifting'];

const musicTerms = (list, allowed, max) => {
  const words = (Array.isArray(list) ? list : []).filter(item => typeof item === 'string').map(item => item.trim().replace(/\s+/g, ' ')).filter(Boolean);
  return [...new Set(allowed ? words.map(word => allowed.find(name => name.toLowerCase() === word.toLowerCase())).filter(Boolean) : words)].slice(0, max);
};

// Ambience and music entries may also be {stop:true}, which ends the current bed.
// Gestures and looks make no sound a listener could recognize ("hands in pockets",
// "nod", "glance"); a model sometimes still asks for them.
const SILENT_SOUND=/\b(?:hands?\s+(?:in(?:to)?\s+)?(?:\w+\s+)?pockets?|nods?|nodding|shrugs?|shrugging|smiles?|smiling|grins?|grinning|smirks?|glances?|glancing|stares?|staring|gazes?|gazing|looks?|looking|winks?|blinks?|frowns?|pouts?|thinks?|thinking|eye\s*rolls?|rolls?\s+(?:her|his|their)?\s*eyes)\b/i;
// Breaths, sighs, laughs and other voice sounds are the voice actors' to perform: an effect of
// "sharp intake of breath" would play the sound twice. Words also used for things (an engine hum,
// a floor groan, crowd chatter, a bird's cry) are left out, so those effects still play.
const VOCAL_SOUND=/\b(?:breath(?:e|es|ing|s)?|inhales?|inhaling|exhales?|exhaling|gasp(?:s|ing)?|sigh(?:s|ing)?|laugh(?:s|ing|ter)?|giggl(?:e|es|ing)|chuckl(?:e|es|ing)|snicker(?:s|ing)?|scream(?:s|ing)?|shout(?:s|ing)?|yell(?:s|ing)?|sob(?:s|bing)?|whimper(?:s|ing)?|whisper(?:s|ing)?|cough(?:s|ing)?|sneez(?:e|es|ing)|yawn(?:s|ing)?|speech|voices?|talking)\b/i;
// The same words name animal and object sounds ("dog whimper", "kettle screaming", "engine
// coughing", "audience laughter"); with such a source named, the effect stays.
const NON_VOICE_SOURCE=/\b(?:dogs?|pupp(?:y|ies)|wol(?:f|ves)|cats?|kittens?|horses?|birds?|hawks?|eagles?|crows?|owls?|seagulls?|gulls?|parrots?|ravens?|bears?|lions?|tigers?|dragons?|monsters?|creatures?|beasts?|zombies?|ghosts?|cows?|pigs?|sheep|goats?|chickens?|roosters?|monkeys?|apes?|babies|baby|crowds?|audiences?|people|children|kids|kettles?|engines?|cars?|trucks?|motors?|brakes?|tires?|machines?|radios?|tv|television|wind|storm|steam|pipes?|metal|wood|floors?|doors?|hinges?|trains?|whistles?|sirens?|bellows)\b/i;
export const skippedEffectQuery=query=>{const text=String(query || '');return SILENT_SOUND.test(text) || VOCAL_SOUND.test(text) && !NON_VOICE_SOURCE.test(text);};

function segmentSoundCues(value, text, kind='sfx') {
  const cues = (Array.isArray(value) ? value : value ? [value] : []).flatMap(cue => {
    const stop = kind !== 'sfx' && cue?.stop === true;
    let sound = {stop};
    if (!stop && kind === 'music') {
      sound = {feels:musicTerms(cue?.feels, MUSIC_FEELS, 3), genres:musicTerms(cue?.genres, Object.values(MUSIC_GENRES), 2), keywords:musicTerms(cue?.keywords, null, 5)};
      if (!sound.feels.length && !sound.genres.length && !sound.keywords.length) return [];
    } else if (!stop) {
      const query = typeof cue?.query === 'string' ? cue.query.trim().replace(/\s+/g, ' ') : '';
      if (!query || kind === 'sfx' && skippedEffectQuery(query)) return [];
      sound = {query};
    }
    const trigger = typeof cue.trigger === 'string' ? cue.trigger.trim() : '';
    const found = trigger && cueOffset(text, trigger) >= 0;
    // An effect without its words would play at the start of the segment, away
    // from its moment; beds and music may still start there.
    if (kind === 'sfx' && !found) return [];
    return [{...sound, trigger: found ? trigger : ''}];
  });
  return cues.length ? cues : null;
}

const secondsOf = length => String(length || '').split(':').reduce((total, part) => total * 60 + (Number(part) || 0), 0);

// Pieces are raw catalog entries; the best fits for the wanted feels, genres and keywords come first.
// Music downloads are capped at 25 MB; at Incompetech's 320 kbps that is about 10 minutes,
// so hour-long pieces (~120 MB) are never picked only to fail. Unlisted lengths stay eligible.
export const MUSIC_MAX_SECONDS = 600;
// An MP3 starts with an ID3v2 tag or an MPEG audio frame. Incompetech labels its files
// application/octet-stream, so the bytes are checked instead of the label.
export function musicMp3Header(bytes){
  if(bytes.length>=10 && bytes[0]===0x49 && bytes[1]===0x44 && bytes[2]===0x33 && bytes[3]>=2 && bytes[3]<=4 && bytes[4]!==0xff && !bytes.slice(6,10).some(byte=>byte&0x80))return true;
  return bytes.length>=4 && bytes[0]===0xff && (bytes[1]&0xe0)===0xe0 && (bytes[1]&0x18)!==0x08 && (bytes[1]&0x06)===0x02 && (bytes[2]&0xf0)!==0xf0 && (bytes[2]&0x0c)!==0x0c;
}
// Music is a quiet bed under speech and it loops, so a sting, a piece under a minute (it would
// restart at once) or a track with a singing voice comes only after every suitable piece, unless
// the request asks for one. Keywords match whole words, singular or plural ("lute" is not "flute"),
// in the title, description, instruments and the catalog's own feel tags ("Medieval", "Ren Faire").
const SUNG_MUSIC = /\b(?:voices?|vocals?|vocalist|singers?|singing)\b/i;
const SUNG_REQUEST = /^(?:voices?|vocals?|vocalist|singers?|singing|songs?|choirs?|chants?|chanting)$/;
const musicKeyword = word => {
  const forms = [...new Set([word, word.length > 4 && !/(?:ss|us|is)$/.test(word) ? word.replace(/s$/, '') : word])].filter(Boolean).map(escapePattern);
  return new RegExp(`(?<![\\p{L}\\p{N}])(?:${forms.join('|')})(?:s|es)?(?![\\p{L}\\p{N}])`, 'iu');
};
export function rankMusic(pieces, {feels=[], genres=[], keywords=[]}={}, n=10) {
  const wantFeels = feels.map(feel => feel.toLowerCase()), wantGenres = genres.map(genre => genre.toLowerCase()), words = keywords.map(word => word.toLowerCase().trim()).filter(Boolean);
  const patterns = words.map(musicKeyword), sungWanted = words.some(word => SUNG_REQUEST.test(word)), stingWanted = wantGenres.includes('stings');
  return (Array.isArray(pieces) ? pieces : []).filter(piece => piece?.filename && piece.title && secondsOf(piece.length) <= MUSIC_MAX_SECONDS).map(piece => {
    const seconds = secondsOf(piece.length), pieceFeels = String(piece.feel || '').split(',').map(feel => feel.trim().toLowerCase());
    const text = [piece.title, piece.description, piece.instruments, piece.feel].join(' ');
    const score = 3 * wantFeels.filter(feel => pieceFeels.includes(feel)).length
      + (wantGenres.includes(String(MUSIC_GENRES[piece.genre] || '').toLowerCase()) ? 2 : 0)
      + patterns.filter(pattern => pattern.test(text)).length
      + (seconds >= 90 ? 0.5 : 0);
    const bed = (stingWanted || MUSIC_GENRES[piece.genre] !== 'Stings' && !(piece.length && seconds < 60)) && (sungWanted || !SUNG_MUSIC.test(String(piece.instruments || '')));
    return {piece, score, bed};
  }).sort((a, b) => b.bed - a.bed || b.score - a.score).slice(0, n).map(({piece}) => piece);
}

const AMBIENCE_LIMIT = 3, MUSIC_LIMIT = 3;

// Freesound requires every search word to match, so a query without results is retried
// shorter. It never shrinks to one generic word ("hand pull cloth rustle" → "hand" plays
// any clap or slap), or to a pair hanging on a particle ("pick up", "walking away"): no
// sound is better than a random one. Sound files are named source then sound ("cloth
// rustle", "door slam"), so shorter searches keep the trailing words first.
const QUERY_PARTICLES=new Set(['a','an','the','of','on','in','at','to','into','onto','up','down','out','off','away','back','over','with','by','from','for','and']);
// Sound files are often named in the singular: "drone rotors" found nothing where "drone rotor" may.
const singularWord=word=>word.length<4 || /(?:ss|us|is)$/i.test(word)?word:word.replace(/ies$/i,'y').replace(/(sh|ch|x|z|ss)es$/i,'$1').replace(/([^s])s$/i,'$1');
export function soundQueryFallbacks(query){
  const words=String(query || '').trim().split(/\s+/).filter(Boolean);
  if(!words.length)return [];
  const singular=words.map(singularWord).join(' ');
  if(words.length<3)return [...new Set([words.join(' '),singular])];
  const candidates=[words.join(' '),singular];
  // Small words such as "on" and "in" rarely appear in sound names or tags, so "heels on wood" can find nothing; "heels wood" is tried next.
  const bare=words.filter(word=>!QUERY_PARTICLES.has(word.toLowerCase()));
  if(bare.length>=2 && bare.length<words.length)candidates.push(bare.join(' '));
  for(let size=words.length-1;size>=2;size--)
    for(const part of [words.slice(-size),words.slice(0,size)])
      if(!QUERY_PARTICLES.has(part[0].toLowerCase()) && !QUERY_PARTICLES.has(part.at(-1).toLowerCase()))candidates.push(part.join(' '));
  return [...new Set(candidates)];
}

export function soundCueLimit(segments) {
  const characters = segments.reduce((total, segment) => total + String(segment.text || '').length, 0);
  return Math.min(12, Math.max(2, Math.ceil(characters / 400)));
}

// sounds:false asks for music alone: the reply wrote its own effects and ambience, or there is
// no Freesound key to play them. The parts that change with each text come last, so the
// instructions before them stay one prefix a provider can cache.
export function soundCuePrompt(segments, {music=false, currentMusic=null, sounds=true}={}) {
  const playing = music && currentMusic ? [currentMusic.title && `"${currentMusic.title}"`, currentMusic.feels?.length && `(${currentMusic.feels.join(', ')})`].filter(Boolean).join(' ') : '';
  const musicShape = '{"segment":0,"trigger":"exact words","feels":["Mysterious"],"genres":["Soundtrack"],"keywords":["harp","forest"]}';
  const now = [sounds && `Return at most ${soundCueLimit(segments)} cues for this text.`, playing && `Music ${playing} is already playing from the previous text and carries on: return a music entry only when this text clearly changes the mood or setting, otherwise return no music entries. Check later parts of this text too; the opening may match the current music even when the ending needs a replacement.`].filter(Boolean).join(' ');
  if (!sounds) return [
    {role:'system',content:`You choose the background music for an audiobook. Return ONLY JSON {"cues":[],"ambience":[],"music":[${musicShape}]}.
segment is the index of the numbered segment where the music starts. trigger copies 2 to 6 consecutive words exactly as written in that segment, in the original language, from the start of the sentence or clause where the mood begins; the music starts right before those words.
${MUSIC_RULES}
Return {"cues":[],"ambience":[],"music":[]} when nothing fits.${now ? `\n${now}` : ''}`},
    {role:'user',content:JSON.stringify({segments:segments.map((segment, index) => ({index, speaker:segment.speaker, text:segment.text}))})}
  ];
  return [
    {role:'system',content:`You are the Foley editor for an audiobook. Choose short sound effects and looping background ambience that make the scene audible. Return ONLY JSON {"cues":[{"segment":0,"trigger":"exact words","query":"freesound search"}],"ambience":[{"segment":0,"trigger":"exact words","query":"freesound search"},{"segment":3,"trigger":"exact words","stop":true}]${music?`,"music":[${musicShape}]`:''}}.
Choose only concrete physical sounds that happen in the scene as it is told: objects, movement, impacts, doors, footsteps, weather, fire, water, animals, vehicles, machines, weapons, crowds. Skip sounds that are remembered, imagined, hypothetical, negated or metaphorical. Skip voices and vocal sounds such as speech, laughter, sighs, gasps, screams and singing, because the voice actors perform those. Skip music. Skip quiet gestures, postures and looks that a listener would not hear, such as hands in pockets, nodding, shrugging, smiling, glancing or settling into a seat: choose a sound only when a sound file of it would be clearly recognizable.
segment is the index of the numbered segment where the sound happens. trigger copies 2 to 6 consecutive words exactly as written in that segment, in the original language, from the start of the sentence or clause where the sound happens; the effect plays right before those words. query is an English Freesound search of 1 to 3 words naming the sound source and action the way sound files are named, such as "door slam", "bottle clink", "egg crack" or "sword clash", whatever language the story uses. Use the plain words sound libraries use, such as "couch creak" rather than "couch scramble". Never add places or scene details: every search word must match.
For sound effects, keep each spoken phrase intact. Anchor at a sentence start, after clause punctuation (comma, semicolon, colon or dash), or at a conjunction that begins a complete action group, such as "and slid" or "as the glass shattered". Include the subject with its action; never insert an effect between a name/pronoun and its verb, inside a noun phrase, or inside a quoted utterance. For "Once she took the bite, Kellin set the plate back on the walnut edge and slid his hand beneath the hoodie", use "Kellin set the plate" or "and slid his hand", never "set the plate" after Kellin. If the action has no nearby clean break, use the start of its sentence.
Return cues in story order, at most one per sentence. Prefer fewer, clearly audible moments.
ambience entries follow the same segment, trigger and query rules but start a quiet looping background bed for a sustained environment the scene clearly stays in, such as "rain", "tavern crowd", "forest birds", "wind" or "fire crackle". A bed is never music, a radio, a band or singing: music has its own track. A bed starts right before its trigger words and lasts until the next ambience entry or the end of the text; an entry with "stop":true instead of a query ends it when the scene moves somewhere quiet. Return at most ${AMBIENCE_LIMIT} ambience entries in story order, none for brief sounds.${music?`
${MUSIC_RULES}`:''}
Return {"cues":[],"ambience":[]${music?',"music":[]':''}} when nothing fits.${now ? `\n${now}` : ''}`},
    {role:'user',content:JSON.stringify({segments:segments.map((segment, index) => ({index, speaker:segment.speaker, text:segment.text}))})}
  ];
}
const MUSIC_RULES = `music entries follow the same segment and trigger rules but start instrumental background music that sits quietly under the narration and suits the mood and setting. Music plays at the same time as any ambience bed, so its feels must agree with that bed and the scene: no cheerful music over a storm, a funeral or a fight. feels lists 1 to 3 of: ${MUSIC_FEELS.join(', ')}. genres lists 1 or 2 of: ${Object.values(MUSIC_GENRES).join(', ')}. keywords lists 2 to 5 English words naming fitting instruments, mood or setting, such as "piano", "romantic", "lute", "tavern" or "space". Music lasts until the next music entry or the end of the text; an entry with "stop":true instead ends it. Read the entire text as a mood timeline before choosing cues. Return at most ${MUSIC_LIMIT} music entries in story order: one for the opening mood when needed, then one at each clear sustained mood change, including changes within the SAME segment or message. Do not let the opening mood decide the soundtrack for the whole message. For example, if a frightening encounter gives way to a tender romantic scene, start with Eerie/Suspenseful music, then use Calming/Relaxed music with romantic piano or strings at the exact words where tenderness begins. Use different feels and keywords for distinct moods. Keep one track through minor emotional beats and brief dialogue; use stop:true when silence fits better.`;

export function parseSoundCues(content, segments) {
  const text = String(content || '').replace(/<(think|analysis|reasoning)\b[^>]*>[\s\S]*?<\/\1\s*>/gi,'').trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  if(!text)throw new Error('the sound effect response returned no text');
  let parsed,hasJson=false;
  try { parsed = JSON.parse(text);hasJson=true; } catch {}
  if(!Array.isArray(parsed?.cues)){
    // Extract complete objects independently; braces in prose or JSON strings
    // must not join separate examples and the final answer into invalid JSON.
    for(let start=text.indexOf('{');start>=0;start=text.indexOf('{',start+1)){
      let depth=0,quoted=false,escaped=false;
      for(let end=start;end<text.length;end++){
        const char=text[end];
        if(quoted){if(escaped)escaped=false;else if(char==='\\')escaped=true;else if(char==='"')quoted=false;}
        else if(char==='"')quoted=true;
        else if(char==='{')depth++;
        else if(char==='}' && --depth===0){
          try{const candidate=JSON.parse(text.slice(start,end+1));if(Array.isArray(candidate?.cues))parsed=candidate;}catch{}
          break;
        }
      }
    }
  }
  if (!Array.isArray(parsed?.cues)) throw new Error(hasJson?'the sound effect response has no cues list':'the sound effect response was not valid JSON');
  const valid = (entries, kind) => (Array.isArray(entries) ? entries : []).flatMap(entry => {
    if (!Number.isInteger(entry?.segment) || !segments[entry.segment]) return [];
    const cue = segmentSoundCues(entry, segments[entry.segment].text, kind);
    return cue ? [{segment:entry.segment, ...cue[0]}] : [];
  });
  return {cues:valid(parsed.cues).slice(0, soundCueLimit(segments)), ambience:valid(parsed.ambience, 'ambience').slice(0, AMBIENCE_LIMIT), music:valid(parsed.music, 'music').slice(0, MUSIC_LIMIT)};
}

// Sounds are chosen while the speakers are still being cast, on the reply's own pieces: each
// quote alone, and narration in runs, as the plan joins it. moveSoundCues then gives each cue to
// the plan segment that holds its words.
export function soundSourceSegments(transcript) {
  const segments = [];
  for (const unit of speechSourceUnits(transcript)) {
    const last = segments.at(-1);
    if (last && unit.kind === 'narration' && last.kind === 'narration') { last.end = unit.end; last.text = transcript.slice(last.start, last.end); }
    else segments.push({kind:unit.kind, speaker:unit.kind === 'narration' ? 'Narrator' : 'Character', text:unit.text, start:unit.start, end:unit.end});
  }
  return segments;
}
// from: soundSourceSegments(transcript); to: the plan's segments, consecutive pieces of the same transcript.
export function moveSoundCues({cues=[], ambience=[], music=[]}={}, from, to, transcript) {
  const spans = [];let cursor = 0;
  for (const segment of to) {
    const text = String(segment.text || '').trim(), at = transcript.indexOf(text, cursor);
    spans.push(at < 0 ? null : {end:at + text.length});
    if (at >= 0) cursor = at + text.length;
  }
  // The same words twice in one piece mean their next occurrence for each later cue.
  const seen = new Map();
  const place = entries => entries.flatMap(entry => {
    const source = from[entry.segment];
    if (!source) return [];
    const key = JSON.stringify([entry.segment, String(entry.trigger || '').toLowerCase()]), after = seen.get(key) ?? -1;
    let offset = Math.max(0, cueOffset(source.text, entry.trigger));
    if (entry.trigger && after >= 0) { const next = cueOffset(source.text.slice(after + 1), entry.trigger); if (next >= 0) offset = after + 1 + next; }
    if (entry.trigger) seen.set(key, offset);
    const at = source.start + offset;
    let index = spans.findIndex(span => span && at < span.end);
    const text = index >= 0 ? String(to[index].text || '') : '';
    if (index >= 0 && entry.trigger && cueOffset(text, entry.trigger) < 0) {
      // Words that run across two plan segments start the cue at their first words.
      const start = spans[index].end - text.length, local = at - start;
      const words = local >= 0 && local < text.length ? text.slice(local).trim().split(/\s+/).slice(0, 4).join(' ') : '';
      if (words && cueOffset(text, words) >= 0) return [{...entry, trigger:words, segment:index}];
    }
    // A plan segment without the cue's words gives way to the nearest one that has them.
    if (index < 0 || entry.trigger && cueOffset(text, entry.trigger) < 0) {
      const holding = to.flatMap((segment, i) => !entry.trigger || cueOffset(String(segment.text || ''), entry.trigger) >= 0 ? [i] : []);
      if (!holding.length) return [];
      index = holding.reduce((best, i) => Math.abs(i - index) < Math.abs(best - index) ? i : best);
    }
    return [{...entry, segment:index}];
  });
  return {cues:place(cues), ambience:place(ambience), music:place(music)};
}

export function applySoundCues(segments, {cues=[], ambience=[], music=[]}={}) {
  const own = (entries, index) => entries.filter(entry => entry.segment === index).map(({segment, ...entry}) => entry);
  return segments.map((segment, index) => {
    const sounds = Object.entries({sfx:own(cues, index), ambience:own(ambience, index), music:own(music, index)}).filter(([, entries]) => entries.length);
    return sounds.length ? {...segment, ...Object.fromEntries(sounds)} : segment;
  });
}


// Planning inside the reply ("Plan inside the reply"). The roleplay model that
// writes a reply also appends one hidden HTML comment with Choir's casting,
// so a valid block needs no planner or sound-choice call:
// <!--choir
// Q1|Speaker|delivery       one row per quoted line, in order
// NPC|Name|gender|tone      a speaker not in the cast
// SFX|search words|exact words from the reply
// AMB|search words|exact words from the reply
// -->
// A block ends at the first --> that does not close a comment copied into one of its rows:
// models copy marker lines such as "<!-- HTML_START -->" into SKIP rows. A reply still
// streaming may hold an unclosed block, which runs to the end.
const INJECT_OPEN=/<!--[\s⠀ㅤᅟᅠﾠ]*choir\b/gi;
function choirNotes(text) {
  const notes=[];INJECT_OPEN.lastIndex=0;let open;
  while((open=INJECT_OPEN.exec(text))){
    const from=INJECT_OPEN.lastIndex;let at=from,close;
    for(;;){
      close=text.indexOf('-->',at);const inner=text.indexOf('<!--',at);
      if(close<0 || inner<0 || inner>close)break;
      // A comment opened and closed on one row belongs to that row; one left open is plain text.
      const rowEnd=text.indexOf('\n',inner);
      at=rowEnd<0 || close<rowEnd?close+3:inner+4;
    }
    const end=close<0?text.length:close+3;
    notes.push({start:open.index,end,body:text.slice(from,close<0?text.length:close),closed:close>=0});
    INJECT_OPEN.lastIndex=end;
  }
  return notes;
}
function withoutChoirNotes(text,gap) {
  let kept='',from=0;
  for(const note of choirNotes(text)){kept+=text.slice(from,note.start)+gap;from=note.end;}
  return kept+text.slice(from);
}

export function readInjectedPlan(content) {
  const body=choirNotes(String(content || '')).filter(note=>note.closed).at(-1)?.body;
  if(body===undefined)return null;
  const quotes=new Map(),npcs=[],sfx=[],ambience=[],skip=[];let language='';
  for(const line of body.replace(BLANK_SPACES,' ').split(/\r?\n/)){
    const parts=line.trim().replace(/^[-* ]+/,'').split('|').map(part=>part.trim());
    const tag=(parts[0] || '').toUpperCase();
    // Models sometimes fold a new speaker into its quote: Q9|NPC|Name|gender|age|tone.
    if(/^Q\d+$/.test(tag) && parts[1]?.toUpperCase()==='NPC' && parts[2]){
      quotes.set(Number(tag.slice(1)),{speaker:parts[2],style:parts.length>4?parts.at(-1):''});
      npcs.push([parts[2],parts[3] || '',parts.slice(4).join(', ')]);
    }
    else if(/^Q\d+$/.test(tag) && parts[1])quotes.set(Number(tag.slice(1)),{speaker:parts[1],style:parts[2] || '',opening:parts[3] || ''});
    else if(tag==='NPC' && parts[1] && parts[2])npcs.push(parts.slice(1,4));
    else if((tag==='SFX' || tag==='AMB') && parts[1] && parts[2])(tag==='SFX'?sfx:ambience).push({query:parts[1],trigger:parts[2].replace(/^["“'‘]+|["”'’]+$/g,'')});
    // A tracker line's first words often hold its own | separators: keep the whole row.
    else if(tag==='SKIP' && parts[1])skip.push(line.trim().replace(/^[-* ]+/,'').replace(/^SKIP\s*\|/i,'').trim().replace(/^["“'‘]+|["”'’]+$/g,''));
    else if(tag==='LANG' && /^[a-z]{2}$/i.test(parts[1] || ''))language=parts[1].toLowerCase();
  }
  return quotes.size || sfx.length || ambience.length || skip.length || language?{quotes,npcs,sfx,ambience,skip,language}:null;
}

export function stripInjectedPlan(content) {
  return withoutChoirNotes(String(content || ''),'').trimEnd();
}

// The block names quotes by order; Choir's planner rows name dialogue units.
// Only quotes the block covers become rows, so the planner can be asked for
// the rest instead of guessing them.
// Models count quotes differently from Choir ("A," he said. "B." is one quote
// to many models, two to Choir), so rows are matched by the quote's opening
// words, never by position alone: a single miscount would shift every later
// speaker. Without opening words, rows are used only when the counts agree.
const plainWords=text=>String(text || '').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}\s]/gu,' ').trim().split(/\s+/).filter(Boolean);
const SPEECH_VERBS=/\b(?:say|says|said|reply|replies|replied|ask|asks|asked|answer|answers|answered|shout|shouts|shouted|whisper|whispers|whispered|call|calls|called|cry|cries|cried|add|adds|added|continue|continues|continued|interrupt|interrupts|interrupted|retort|retorts|retorted|snap|snaps|snapped|murmur|murmurs|murmured|yell|yells|yelled|scream|screams|screamed|interject|interjects|interjected|speak|speaks|spoke|exclaim|exclaims|exclaimed|mutter|mutters|muttered|breathe|breathes|breathed|hiss|hisses|hissed|growl|growls|growled|bark|barks|barked|declare|declares|declared|chant|chants|chanted|sing|sings|sang)\b/gi;
export function injectedCastRows(transcript, plan) {
  const dialogue=speechSourceUnits(transcript).filter(unit=>unit.kind==='dialogue'),assigned=new Map();
  const opens=(unit,opening)=>{const quote=plainWords(unit.text),start=plainWords(opening);return start.length>0 && start.every((word,index)=>quote[index]===word);};
  const numbered=[...plan.quotes.entries()].sort((a,b)=>a[0]-b[0]),ordered=numbered.map(([,quote])=>quote);
  if(ordered.some(quote=>quote.opening)){
    const placed=[];let from=0;
    for(const [number,quote] of numbered.filter(([,quote])=>quote.opening)){
      // Two quotes opening alike ("Yes, I do." twice) are told apart only by the row's number;
      // when it names neither, the row is left for the planner rather than given to the first.
      const matches=dialogue.flatMap((unit,index)=>index>=from && opens(unit,quote.opening)?[index]:[]);
      const at=matches.length===1?matches[0]:matches.includes(number-1)?number-1:-1;
      if(at>=0){placed.push([at,quote]);from=at+1;}
    }
    placed.forEach(([at,quote],index)=>{
      assigned.set(at,quote);
      // Later pieces of the same counted quote keep its speaker only when the
      // speech was cut mid-sentence ("Wes," she said. "Meet someone.") by one
      // short tag. A finished line, or a second sentence between the pieces
      // ("Mira said. Eve replied,"), may belong to someone else: the planner is asked.
      const next=placed[index+1]?.[0] ?? dialogue.length;
      for(let piece=at+1;piece<next;piece++){
        const between=transcript.slice(dialogue[piece-1].end,dialogue[piece].start);
        const interrupted=/[,，、\u2014\u2013-][\s]*["\u201d»」』\u201c]$/.test(dialogue[piece-1].text.trimEnd());
        const clauses=between.replace(/\b(?:Mr|Mrs|Ms|Mx|Dr|St|Prof|Sr|Jr|Capt|Lt|Sgt|Col|Gen|Rev|Mt)\./g,title=>title.slice(0,-1))
          .split(/[.;:!?\u2026]+/).filter(part=>/\p{L}/u.test(part));
        // A handoff ("Alice said, but Bob cut in:") is one clause yet two speakers: a contrast,
        // a second speech verb or a colon leading into the next quote stops the carry.
        const handoff=/\b(?:but|yet|while|until|before|when|whereupon|then)\b|:\s*$/i.test(between) || (between.match(SPEECH_VERBS) || []).length>1;
        const oneTag=clauses.length<=1 && !handoff;
        if(!interrupted || !oneTag || between.length>120 || /\n[ \t]*\n/.test(between))break;
        assigned.set(piece,quote);
      }
    });
  }else if(ordered.length===dialogue.length)ordered.forEach((quote,index)=>assigned.set(index,quote));
  const rows=[...assigned].sort((a,b)=>a[0]-b[0]).map(([index,quote])=>`D${dialogue[index].id}|${castField(quote.speaker)}|${quote.style}`);
  for(const [name,...rest] of plan.npcs)rows.push(['NPC',castField(name),...rest].join('|'));
  // The story's language picks Fish community voices when no planner call reports it.
  if(plan.language)rows.push(`LANG|${plan.language}`);
  return {rows:rows.join('\n'),covered:assigned.size===dialogue.length};
}

// Sound rows name exact words; the sound pipeline wants the segment holding them.
export function injectedSoundCues(segments, plan) {
  // A trigger written twice ("The door opened." early and late) means its later occurrence:
  // each repeat continues after the segment the previous one used.
  const place=entries=>{
    const used=new Map();
    return entries.flatMap(entry=>{
      const key=String(entry.trigger || '').toLowerCase().replace(/\s+/g,' ').trim(),from=(used.get(key) ?? -1)+1;
      // An exact match comes first, and for an effect a narration line before a quote that
      // holds the same words: in '"Shut the door," Hannah said. Weston shut the door.' the
      // slam belongs to Weston's action.
      const holding=segments.flatMap((item,index)=>index>=from && cueOffset(String(item.text || ''),entry.trigger)>=0?[index]:[]);
      const exact=holding.filter(index=>String(segments[index].text || '').includes(entry.trigger));
      const narrated=(entries===plan.sfx?exact.filter(index=>!/^\s*["“«「『„]/.test(String(segments[index].text || ''))):[]);
      const segment=narrated[0] ?? exact[0] ?? holding[0] ?? -1;
      if(segment<0 || entries===plan.sfx && skippedEffectQuery(entry.query))return [];
      used.set(key,segment);
      return [{segment,trigger:entry.trigger,query:entry.query}];
    });
  };
  return {cues:place(plan.sfx),ambience:place(plan.ambience)};
}

// A roleplay model sometimes lists story paragraphs as SKIP rows: in a live test the reply's
// opening paragraph and two paragraphs with dialogue were dropped. As in the non-story check,
// cutting story is worse than reading a meta line, so a line with dialogue, a full sentence of
// six words or more, or any line of 80 characters or more is story unless it starts like markup,
// a list or a label ("Status:", "Author note:") or holds a tracker's | separators.
// A label ("Thoughts:", "Location:", "Recap:") or a stat ("45/100") marks a meta line even with
// quotes in it; a label that is a cast member's name ("Mira: \"Hi.\"") is script-style dialogue.
const META_LINE_START=/^\s*(?:[\[\(\{<#|•·=~]|[-*]\s|\d+[.)]\s)/;
export function storyLikeLine(line,names=[]){
  const text=String(line || '').trim(),dialogue=/["“”«»「」『』„]/.test(text);
  // "She whispered: \"Come.\"" or "She had one rule: never look back." are narration, not labels.
  const label=/^(?!(?:he|she|they|i|we|you|it|his|her|their|my|our|the|a|an|then|and|but|so)\b)([^:"“”«»]{1,30}):/i.exec(text.replace(/^[*_~\s]+/,''))?.[1];
  const castLabel=label && Array.isArray(names) && names.some(name=>normalizeName(name)===normalizeName(label));
  if(META_LINE_START.test(text) || text.includes('|') || /\d+\s*\/\s*\d+/.test(text) || label && !castLabel)return false;
  const words=text.split(/\s+/).filter(word=>/\p{L}/u.test(word)).length;
  // Roleplay actions in *asterisks* end after the emphasis marks.
  return dialogue || text.length>=80 || words>=6 && /[.!?…]["”’)\]]?$/.test(text.replace(/[*_~]+$/,''));
}

// SKIP rows name the first words of lines that are not story (trackers, stat
// lists, headers); they replace the non-story check for this reply.
export function injectedSkipLines(lines, plan, names=[]) {
  // A model counts "Mira — Mood:" or "Day 3 | 21:40" as four words; without the dash or bar
  // they are three, so the row's own spacing decides whether it names a whole line or its start.
  const starts=(plan?.skip || []).map(row=>({words:plainWords(row),tokens:String(row).trim().split(/\s+/).length})).filter(start=>start.words.length);
  // Rows copy a line's first 4 words, so a shorter row names a whole short line:
  // "SKIP|Anna" (a stat-block name) must not drop "Anna walked into the tavern."
  return lines.flatMap((line,index)=>{const own=plainWords(line);return !storyLikeLine(line,names) && starts.some(({words,tokens})=>words.every((word,at)=>own[at]===word) && (tokens>=4 || own.length===words.length))?[index]:[];});
}

// Sent with every roleplay generation, so it asks only for rows Choir will use: SKIP when
// non-story lines are skipped, LANG when a Fish community voice may be chosen by language.
export function injectionPrompt({cast=[], sfx=false, ambience=false, skip=true, language=true, skipTags=[]}={}) {
  const mark=pipeMark(cast);
  // Blocks the reader's own skip rules remove need no SKIP rows: a tracker can hold a hundred lines.
  const skipped=(Array.isArray(skipTags)?skipTags:[]).filter(tag=>typeof tag==='string' && /^[a-z][\w:-]*$/.test(tag)).slice(0,40);
  const sounds=[
    sfx?'SFX|1 to 3 English search words naming the sound|2 to 6 exact consecutive words from your reply where it happens (at most 4, only clearly audible sounds that happen now: doors, steps, impacts, weather; never voices, music or silent gestures such as hands in pockets or a nod)':'',
    ambience?'AMB|1 to 3 English search words for a sustained background, never music or singing|2 to 6 exact words where the scene settles there (at most 2)':''
  ].filter(Boolean);
  return [
    '[Choir audio casting: write your reply exactly as usual, then append this hidden block as the very last thing, with nothing after it. Never mention it in the story, and never write <!-- or --> inside it.]',
    '<!--choir',
    'Q1|Speaker|delivery|first words',
    'NPC|Name|gender|age and tone',
    ...(skip?['SKIP|first words']:[]),
    ...(language?['LANG|language code']:[]),
    ...sounds,
    '-->',
    'One Q row per quoted passage of dialogue in your reply, in order (Q1 is the first "…" quote); first words are the first 3 words inside its quotation marks, copied exactly. Speaker is the exact name of who says it aloud; use NOT_SPOKEN for quoted words nobody says aloud (terms, signs, written text, remembered speech). Cast: '+(cast.length?cast.map(name=>castField(name,mark)).join(', '):'none listed')+'.'+(cast.some(name=>String(name).includes('|'))?` (${mark} is part of a name; copy it exactly, never as |.)`:''),
    ...(skip?['For each line of plain text in your reply that is not story to be read aloud (status or tracker lines, stat lists, headers, menus, notes to the reader), add SKIP|its first 4 words, copied exactly. Narration and dialogue are never SKIP. Copy words, never markup: a line that is only HTML or XML tags, a comment, code or JSON needs no SKIP row, since Choir removes markup itself.'+(skipped.length?' Choir already skips everything inside '+skipped.map(tag=>'<'+tag+'>').join(', ')+': write no SKIP rows for lines there.':'')+' Write no SKIP rows when every line is story.']:[]),
    'For each speaker not in the cast, add one separate NPC row: NPC|Name|female, male or neutral|young, middle-aged or old and 1 to 3 tone words. Their Q rows use just the name.',
    ...(language?['LANG is the ISO 639-1 code of the language your reply is written in (en, fr, ja…).']:[]),
    'delivery is 2 to 6 words of tone for that line, restrained unless the scene clearly calls for more, e.g. "warm, slightly amused" or "quiet, tense".'
  ].join('\n');
}
