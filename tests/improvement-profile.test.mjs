import test from 'node:test';
import assert from 'node:assert/strict';
import {Chess} from '../lib/chess.js';
import {buildImprovementPuzzles,saveImprovementReview,getImprovementProfile,IMPROVEMENT_KEY} from '../lib/improvement-profile.js';

function fixture() {
  const chess=new Chess(),positions=[{fen:chess.fen()}];
  for(const san of ['e4','e5','Nf3','Nc6']){const move=chess.move(san);positions.push({fen:chess.fen(),color:move.color});}
  const bests=Array(positions.length).fill(null),classifications=Array(positions.length).fill(null);
  bests[0]={bestmove:'d2d4',pv:'d2d4 d7d5',score:{cp:32},playedScore:{cp:-80}};
  classifications[1]='blunder';
  bests[2]={bestmove:'g1f3',pv:'g1f3 b8c6',score:{cp:18}};
  classifications[3]='mistake';
  return {gameId:'game-123',positions,bests,classifications,side:'w',rating:1378,opening:'Italian Game',url:'https://www.chess.com/game/live/123',date:'2026.11.30',result:'win'};
}
function storageMock() {
  const data={};
  return {data,async get(key){return {[key]:structuredClone(data[key])};},async set(values){Object.assign(data,structuredClone(values));}};
}

test('extracts only the reviewed player’s blunders, mistakes and missed tactics',()=>{
  const input=fixture(),puzzles=buildImprovementPuzzles(input);
  assert.equal(puzzles.length,2);
  assert.deepEqual(puzzles.map(p=>p.category),['blunder','mistake']);
  assert.equal(puzzles[0].fen,input.positions[0].fen);
  assert.deepEqual(puzzles[0].solution,['d2d4','d7d5']);
  assert.deepEqual(puzzles[0].bestLine,['d2d4','d7d5']);
  assert.equal(puzzles[0].personal,true);
  assert.equal(puzzles[0].solverColor,'w');
  assert.equal(puzzles[0].context.phase,'Opening');
  assert.equal(puzzles[0].context.opening,'Italian Game');
  assert.equal(puzzles[0].context.playedSan,'e4');
  assert.equal(puzzles[0].context.bestSan,'d4');
  assert.equal(puzzles[0].context.lossCp,112);
  assert.equal(puzzles[0].rating,1400);
});

test('ignores other-side moves, unsupported grades and incomplete engine lines',()=>{
  const input=fixture();
  input.side='b';
  assert.equal(buildImprovementPuzzles(input).length,0);
  input.side='w';input.bests[0]=null;
  assert.equal(buildImprovementPuzzles(input).length,1);
  input.classifications[1]='good';input.classifications[3]='good';
  assert.equal(buildImprovementPuzzles(input).length,0);
});

test('saves a deduplicated local profile and aggregates recurring patterns',async()=>{
  const storage=storageMock(),input=fixture();
  let profile=await saveImprovementReview(input,storage);
  assert.equal(profile.totalMistakes,2);
  assert.equal(profile.gamesAnalyzed,1);
  assert.deepEqual(profile.categories,{blunder:1,mistake:1});
  assert.equal(storage.data[IMPROVEMENT_KEY].puzzles.length,2);
  await saveImprovementReview(input,storage);
  profile=await getImprovementProfile(storage);
  assert.equal(profile.puzzles.length,2);
  assert.equal(profile.games.length,1);
  assert.equal(profile.totalMistakes,2);
  input.classifications.fill(null);
  profile=await saveImprovementReview(input,storage);
  assert.equal(profile.gamesAnalyzed,1,'clean analyzed games still count');
  assert.equal(profile.totalMistakes,0);
  assert.equal(profile.puzzles.length,0,'stale positions disappear when the game is reviewed cleanly');
});
