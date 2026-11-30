import test from 'node:test';
import assert from 'node:assert/strict';
import {JSDOM} from 'jsdom';
import {Chess} from '../lib/chess.js';
import {LearningWorkspace} from '../lib/learning/workspace.js';

const puzzle=()=>({id:'personal-example',fen:new Chess().fen(),solution:['e2e4','e7e5'],rating:1200,themes:[],personal:true,bestScore:{cp:30},solverColor:'w',category:'blunder',context:{gameId:'g1',move:1,phase:'Opening'}});
async function setup(t,engineResult,personalPuzzle=puzzle()) {
  const dom=new JSDOM('<div id="root"><div class="app"></div></div>',{url:'https://extension.test'});
  const data={};
  t.mock.method(globalThis,'fetch',async()=>({ok:true,json:async()=>({schema:1,puzzles:[{id:'static',fen:new Chess().fen(),solution:['e2e4'],rating:800,themes:[]}]})}));
  const storage={async get(key){return {[key]:structuredClone(data[key])};},async set(values){Object.assign(data,structuredClone(values));}};
  const w=new LearningWorkspace({document:dom.window.document,storage,settings:()=>({engineDepth:14,moveAnim:false,uiAnim:false}),makePiece:(piece,color)=>{
    const img=dom.window.document.createElement('img');img.dataset.piece=color+piece.toUpperCase();return img;
  }});
  t.mock.method(w,'waitForPuzzleReply',async()=>true);
  if(engineResult)w.createAnalysisEngine=async()=>({analyse:async(...args)=>engineResult(...args),terminate(){},stop(){},cancelPending(){}});
  await w.open();
  w.personalPuzzles=[personalPuzzle];
  await w.startPuzzleSelection(w.personalPuzzles);
  t.after(async()=>{await w.close();dom.window.close();});
  return {w,data,dom};
}

test('personal puzzles accept a different first move when Stockfish verifies equivalent play',async t=>{
  let calls=0;
  const {w}=await setup(t,async(fen,depth,multipv,history)=>{
    calls++;assert.equal(depth,14);assert.deepEqual(history,{initialFen:new Chess().fen(),moves:['d2d4']});
    return {score:{cp:-5},bestmove:'d7d5',pv:'d7d5 c2c4'};
  });
  const p=w.personalPuzzles[0];
  await w.submitPuzzle('d2d4');
  assert.equal(calls,1);
  assert.deepEqual(p.solution,['d2d4','d7d5','c2c4']);
  assert.equal(w.puzzleMoves[0],'d2d4');
  assert.equal(w.activity.step,2);
  assert.equal(w.feedback.status,'info');
});

test('an objectively inferior alternative is rejected normally',async t=>{
  const {w}=await setup(t,async()=>({score:{cp:100},bestmove:'d7d5',pv:'d7d5 c2c4'}));
  await w.submitPuzzle('a2a3');
  assert.equal(w.activity.mistakes,1);
  assert.equal(w.feedback.status,'incorrect');
});

test('an unavailable engine leaves an alternative ungraded instead of counting it wrong',async t=>{
  const {w}=await setup(t,null);
  await w.submitPuzzle('d2d4');
  assert.equal(w.activity.mistakes,0);
  assert.equal(w.feedback.status,'inconclusive');
  assert.match(w.feedback.feedback,/not been counted wrong/i);
});

test('personal practice schedules mistakes soon and clean solves farther apart',async t=>{
  const {w}=await setup(t,async()=>({score:{cp:100},bestmove:'e7e5',pv:'e7e5'}));
  const p=w.personalPuzzles[0];
  await w.submitPuzzle('a2a3');
  let record=w.store.value.puzzles[p.id];
  assert.equal(record.streak,0);
  assert.ok(record.dueAt>Date.now()&&record.dueAt<Date.now()+7*60*60*1000);
  await w.startPuzzleSelection([p]);
  await w.submitPuzzle('e2e4');
  record=w.store.value.puzzles[p.id];
  assert.equal(record.streak,1);
  assert.ok(record.dueAt>Date.now()+23*60*60*1000);
});

test('equivalent alternatives are checked again on later player turns',async t=>{
  const personal={...puzzle(),solution:['e2e4','e7e5','g1f3','b8c6'],bestLine:['e2e4','e7e5','g1f3','b8c6']};
  const calls=[];
  const {w}=await setup(t,async(fen,depth,multipv,history)=>{
    calls.push(history.moves);
    return history.moves.length===2
      ? {score:{cp:20},bestmove:'g1f3',pv:'g1f3 b8c6'}
      : {score:{cp:-10},bestmove:'d7d5',pv:'d7d5 c2c4'};
  },personal);
  await w.submitPuzzle('e2e4');
  assert.equal(w.activity.step,2);
  await w.submitPuzzle('d2d4');
  assert.deepEqual(calls,[['e2e4','e7e5'],['e2e4','e7e5','d2d4']]);
  assert.deepEqual(personal.solution,['e2e4','e7e5','d2d4','d7d5','c2c4']);
  assert.equal(w.activity.step,4);
  assert.equal(w.activity.mistakes,0);
});

test('the My progress destination shows cross-game patterns and due personal positions',async t=>{
  const {w,data}=await setup(t,null);
  const p={...puzzle(),context:{gameId:'g1',move:12,phase:'Middlegame',opening:'Italian Game',playedSan:'Qh4',bestSan:'Nf3',createdAt:Date.now()}};
  data['improvement:v1']={schema:1,puzzles:[p],games:[{id:'g1'}],gameIds:['g1'],totalGames:1,updatedAt:Date.now()};
  await w.navigate('my-training');
  assert.equal(w.root.querySelector('[data-focus="my-training"]').getAttribute('aria-current'),'page');
  assert.match(w.root.textContent,/Your improvement profile/);
  assert.match(w.root.textContent,/1 games reviewed/);
  assert.match(w.root.textContent,/1 due for review/);
  assert.match(w.root.textContent,/Played Qh4 · Engine preferred Nf3/);
  assert.ok(w.root.querySelector('[data-focus="practice-due"]'));
});
