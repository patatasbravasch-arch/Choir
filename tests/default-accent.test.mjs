import {test} from 'node:test';
import assert from 'node:assert/strict';
import {voiceDelivery} from '../src/delivery.js';
import {passageKey} from '../src/core.js';

const defaults={segment:{speaker:'Mira',text:'Welcome home.',style:''},actor:{},family:'gemini',connection:{provider:'google_tts',model:'gemini-3.8-flash-tts'},supported:{speech_style:{}},defaultAccent:'General American English'};

test('default accent travels on every Gemini passage without changing the spoken text',()=>{
  for(const speaker of ['Narrator','Mira','New NPC']){
    for(const text of ['Welcome home.','The next sentence.']){
      const actor={speaker},segment={speaker,text,style:''};
      const result=voiceDelivery({...defaults,actor,segment,narrator:speaker==='Narrator',useStyle:false});
      assert.equal(result.text,text);
      assert.equal(result.parameters.speech_style,'Accent: General American English');
      assert.deepEqual(actor,{speaker});
    }
  }
});

test('default accent uses Fish S2 tags once and clears relay directions',()=>{
  const result=voiceDelivery({...defaults,family:'fish_audio',connection:{provider:'fish_audio',model:'s2.1-pro-free'},supported:{voice_direction:{}}});
  assert.equal(result.text,'[Accent: General American English] Welcome home.');
  assert.deepEqual(result.parameters,{voice_direction:''});
});

test('explicit character accents override the default accent for both providers',()=>{
  for(const family of ['gemini','fish_audio']){
    const result=voiceDelivery({...defaults,family,actor:{accent:'Scottish English'}});
    assert.match(result.style,/Accent: Scottish English/);
    assert.doesNotMatch(JSON.stringify(result),/American/);
  }
});

test('existing accent and dialect directions are not contradicted by the default accent',()=>{
  for(const [actor,segment] of [
    [{style:'A light Scottish accent'},defaults.segment],
    [{pronunciation:'Use the Dublin dialect'},defaults.segment],
    [{},{...defaults.segment,style:'A light Scottish accent'}]
  ]){
    const result=voiceDelivery({...defaults,actor,segment});
    assert.doesNotMatch(JSON.stringify(result),/American/);
    assert.match(result.parameters.speech_style,/Scottish accent|Dublin dialect/);
  }
});

test('native accent parameters are used when supported; an unsupported fallback does not block speech',()=>{
  const supported={speech_style:{},accent:{enum:['General American English']}};
  assert.equal(voiceDelivery({...defaults,supported}).parameters.accent,'General American English');
  const fallback=voiceDelivery({...defaults,supported:{...supported,accent:{enum:['Irish']}}});
  assert.equal(fallback.parameters.accent,undefined);
  assert.equal(fallback.parameters.speech_style,'Accent: General American English');
  assert.throws(()=>voiceDelivery({...defaults,actor:{accent:'Scottish'},supported}),/not supported/);
});

test('the default accent is opt-in and Fish S1 keeps its recorded accent',()=>{
  assert.equal(voiceDelivery({...defaults,defaultAccent:''}).parameters.speech_style,'');
  const s1=voiceDelivery({...defaults,family:'fish_audio',connection:{model:'s1'}});
  assert.equal(s1.text,defaults.segment.text);
});

test('Ignore style preserves the default accent and identical request cache keys',()=>{
  const connection={provider:'openai_tts',model:'gpt-4o-mini-tts',default_parameters:{instructions:'Shout every word'}},keys=[];
  for(const style of ['Warm','Firm']){
    const segment={...defaults.segment,voice:'alloy',route:'native:a',style};
    const result=voiceDelivery({...defaults,segment,family:'openai',connection,supported:{instructions:{}},styleParam:'none'});
    assert.equal(result.style,'');
    assert.equal(result.parameters.instructions,'Accent: General American English');
    assert.doesNotMatch(JSON.stringify(result),/Warm|Firm|Shout/);
    keys.push(passageKey({...segment,style:result.style},{defaultRoute:'native:a'},connection,result.parameters));
  }
  assert.equal(keys[0],keys[1]);
});

test('Ignore style clears inherited acting when the fallback uses a native accent parameter',()=>{
  const connection={provider:'accent_tts',model:'fixture',default_parameters:{instructions:'Shout every word'}};
  const result=voiceDelivery({...defaults,family:'other',connection,supported:{instructions:{},accent:{enum:['General American English']}},styleParam:'none'});
  assert.deepEqual(result.parameters,{accent:'General American English',instructions:''});
  assert.equal(result.style,'');
});
