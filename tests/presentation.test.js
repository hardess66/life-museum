const test = require('node:test'), assert = require('node:assert/strict');
const { createRepository } = require('../miniprogram/services/repository');
const { latestDraft, previewEvents } = require('../miniprogram/utils/presentation');
test('首页续写只展示有内容的草稿，不把自动创建的空聊天或子录音当作一段新故事', () => {
  let data; const repo=createRepository({getStorageSync:()=>data||'',setStorageSync:(k,v)=>{data=v;}});repo.savePerson({name:'虚构人物'});
  const empty=repo.createGuidedRecord();assert.equal(latestDraft(repo.read()),null);
  const audio=repo.createRecord('voice',empty.id);repo.attachAudio(audio.id,'/source.mp3',2000);assert.equal(latestDraft(repo.read()),null);
  repo.saveGuidedDraft(empty.id,'记得那年的夏天');assert.equal(latestDraft(repo.read()).id,empty.id);assert.equal(latestDraft(repo.read()).title,'记得那年的夏天');
});
test('首页卡片限制预览长度，完整原文和依据不进入卡片，也不被改写', () => {
  const original={id:'story',title:'那年的夏天',summary:'原文'.repeat(200),timeLabel:'1998年',type:'日常',evidenceQuote:'private-original'};
  const card=previewEvents([original])[0];assert.equal(card.summary.length,180);assert.equal(card.evidenceQuote,undefined);assert.equal(original.summary.length,400);
});
