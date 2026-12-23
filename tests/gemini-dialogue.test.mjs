import {test} from 'node:test';
import assert from 'node:assert/strict';
import {geminiDialogueBody,geminiDialogueUrl,geminiDialogueModel,pcmWav,backendRequestKind} from '../src/core.js';

const turns=[{speaker:'Narrator',voice:'Charon',text:'The gate opened.',style:'Calm'},{speaker:'Alice',voice:'Kore',text:'Hello.',style:'Warm'},{speaker:'Narrator',voice:'Charon',text:'She smiled.',style:''}];

test('a two-voice Gemini body maps each speaker to one prebuilt voice and keeps each line\'s style',()=>{
  const body=geminiDialogueBody(turns,{model:'gemini-3.8-flash-tts',temperature:0.7,languageCode:'fr-FR'});
  assert.deepEqual(body.generationConfig.responseModalities,['AUDIO']);
  assert.equal(body.generationConfig.temperature,0.7);
  assert.equal(body.generationConfig.speech_config.language_code,'fr-FR');
  assert.equal(body.generationConfig.speech_config.voice_config,undefined);
  assert.deepEqual(body.generationConfig.speech_config.multi_speaker_voice_config.speaker_voice_configs,[
    {speaker:'Speaker0',voice_config:{prebuilt_voice_config:{voice_name:'Charon'}}},
    {speaker:'Speaker1',voice_config:{prebuilt_voice_config:{voice_name:'Kore'}}}]);
  assert.deepEqual(body.contents[0].parts,[
    {text:'The gate opened.',speech_metadata:{speaker:'Speaker0',style:'Calm'}},
    {text:'Hello.',speech_metadata:{speaker:'Speaker1',style:'Warm'}},
    {text:'She smiled.',speech_metadata:{speaker:'Speaker0'}}]);
});

test('one voice in a grouped clip is sent as a plain single-voice request',()=>{
  const body=geminiDialogueBody([turns[0],{...turns[0],text:'Then a whisper.',style:'Whispering'}],{model:'gemini-3.8-flash-lite-tts'});
  assert.equal(body.generationConfig.speech_config.voice_config.prebuilt_voice_config.voice_name,'Charon');
  assert.equal(body.generationConfig.speech_config.multi_speaker_voice_config,undefined);
  assert.deepEqual(body.contents[0].parts.map(part=>part.speech_metadata),[{style:'Calm'},{style:'Whispering'}]);
});

test('a two-voice Gemini body refuses what Google would reject',()=>{
  assert.throws(()=>geminiDialogueBody([...turns,{speaker:'Bob',voice:'Puck',text:'Hi.'}],{model:'gemini-3.8-flash-tts'}),/at most two/);
  assert.throws(()=>geminiDialogueBody([turns[0],{...turns[1],voice:'voice_custom'}],{model:'gemini-3.8-flash-tts'}),/not a prebuilt Gemini voice/);
  assert.throws(()=>geminiDialogueBody([turns[0],{...turns[0],voice:'Kore'}],{model:'gemini-3.8-flash-tts'}),/two voices/);
  assert.throws(()=>geminiDialogueBody(turns,{model:'gemini-2.5-flash-preview-tts'}),/Gemini 3.8/);
  assert.throws(()=>geminiDialogueBody([{...turns[0],text:'a'.repeat(6001)}],{model:'gemini-3.8-flash-tts'}),/too long/);
  assert.throws(()=>geminiDialogueBody([],{model:'gemini-3.8-flash-tts'}),/1 to 200/);
});

test('the address follows the connection: Google by default, or the connection\'s own base URL',()=>{
  assert.equal(geminiDialogueUrl('','gemini-3.8-flash-tts'),'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash-tts:generateContent');
  assert.equal(geminiDialogueUrl('https://proxy.example/google/','models/gemini-3.8-flash-tts'),'https://proxy.example/google/v1beta/models/gemini-3.8-flash-tts:generateContent');
  assert.equal(geminiDialogueUrl('https://proxy.example/google/v1beta/models','gemini-3.8-flash-lite-tts'),'https://proxy.example/google/v1beta/models/gemini-3.8-flash-lite-tts:generateContent');
  assert.equal(geminiDialogueUrl('https://proxy.example/v1beta','gemini-3.8-flash-tts'),'https://proxy.example/v1beta/models/gemini-3.8-flash-tts:generateContent');
  assert.throws(()=>geminiDialogueUrl('http://proxy.example','gemini-3.8-flash-tts'),/https/);
  assert.throws(()=>geminiDialogueUrl('https://user:pass@proxy.example','gemini-3.8-flash-tts'),/https/);
  assert.throws(()=>geminiDialogueUrl('','gemini-3.1-flash-tts-preview'),/Gemini 3.8/);
  assert.equal(geminiDialogueModel('gemini-3.8-flash-tts'),true);assert.equal(geminiDialogueModel('gemini-3.8-pro'),false);
});

test('Gemini PCM becomes a playable 16-bit mono WAV',()=>{
  const wav=pcmWav(new Uint8Array([1,0,2,0]),24000),view=new DataView(wav.buffer);
  assert.equal(String.fromCharCode(...wav.slice(0,4)),'RIFF');assert.equal(String.fromCharCode(...wav.slice(8,12)),'WAVE');
  assert.equal(view.getUint16(22,true),1);assert.equal(view.getUint32(24,true),24000);assert.equal(view.getUint16(34,true),16);
  assert.equal(view.getUint32(40,true),4);assert.deepEqual([...wav.slice(44)],[1,0,2,0]);
  assert.equal(backendRequestKind('geminiDialogue'),'Gemini speech');
});
