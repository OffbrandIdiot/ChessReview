import {Chess} from './chess.js';
import {playUci} from './learning/content.js';

export const IMPROVEMENT_KEY = 'improvement:v1';
const LIMIT = 300;
const TRACKED = new Set(['blunder', 'mistake', 'miss']);

function hash(value) {
  let result = 2166136261;
  for (const char of String(value)) result = Math.imul(result ^ char.charCodeAt(0), 16777619);
  return (result >>> 0).toString(36);
}
function phaseAt(ply) {
  const move = Math.ceil(ply / 2);
  return move <= 10 ? 'Opening' : move <= 30 ? 'Middlegame' : 'Endgame';
}
function cleanLine(root, fen) {
  const raw = String(root?.pv || root?.lines?.find(line => line.multipv === 1)?.pv || '').trim().split(/\s+/).filter(Boolean);
  const first = root?.bestmove || raw[0];
  if (!first) return [];
  const line = raw[0] === first ? raw : [first, ...raw.filter((move, index) => index > 0)];
  const chess = new Chess(fen), result = [];
  for (const move of line.slice(0, 12)) {
    try { playUci(chess, move); result.push(move); }
    catch { break; }
    if (chess.isCheckmate() || chess.isDraw()) break;
  }
  return result;
}
function normalize(value) {
  if (!value || value.schema !== 1) return {schema:1, puzzles:[], games:[], gameIds:[], totalGames:0, updatedAt:0};
  return {
    schema:1,
    puzzles:Array.isArray(value.puzzles) ? value.puzzles.filter(p => p && typeof p.id === 'string' && typeof p.fen === 'string' && Array.isArray(p.solution)).slice(0,LIMIT) : [],
    games:Array.isArray(value.games) ? value.games.slice(0,100) : [],
    gameIds:Array.isArray(value.gameIds) ? value.gameIds.filter(id=>typeof id==='string') : (Array.isArray(value.games)?value.games.map(g=>g.id).filter(id=>typeof id==='string'):[]),
    totalGames:Number.isSafeInteger(value.totalGames)&&value.totalGames>=0?value.totalGames:(Array.isArray(value.games)?value.games.length:0),
    updatedAt:Number.isFinite(value.updatedAt) ? value.updatedAt : 0
  };
}
export function buildImprovementPuzzles({gameId, positions, bests, classifications, side, rating, opening, url, date, result} = {}) {
  if (!Array.isArray(positions) || !Array.isArray(bests) || !Array.isArray(classifications) || !gameId) return [];
  const puzzles = [];
  for (let ply = 1; ply < positions.length; ply++) {
    if (positions[ply]?.color !== side || !TRACKED.has(classifications[ply])) continue;
    const before = positions[ply - 1]?.fen, root = bests[ply - 1];
    if (!before || !root?.bestmove || !root.score) continue;
    const solution = cleanLine(root, before);
    if (!solution.length || solution[0] !== root.bestmove) continue;
    const id = 'review-' + hash(gameId + ':' + ply);
    const fullmove = Number(before.split(' ')[5]) || Math.ceil(ply / 2);
    const loss = Number.isFinite(root.playedScore?.cp) && Number.isFinite(root.score.cp)
      ? Math.max(0, Math.round(Math.abs(root.score.cp - root.playedScore.cp))) : null;
    let playedSan='',bestSan='';
    try{
      const played=positions[ply],uci=(played.from||'')+(played.to||'')+(played.promotion||'');
      if(uci.length>=4)playedSan=playUci(new Chess(before),uci).san;
      bestSan=playUci(new Chess(before),solution[0]).san;
    }catch{}
    puzzles.push({
      id, fen:before, solution, bestLine:[...solution], rating:Number.isFinite(rating) ? Math.max(400,Math.min(3000,Math.round(rating/50)*50)) : 1200,
      themes:[], personal:true, category:classifications[ply], bestScore:{...root.score}, solverColor:side,
      context:{gameId:hash(gameId),ply,move:fullmove,phase:phaseAt(ply),opening:opening||'',url:url||'',date:date||'',result:result||'',playedSan,bestSan,lossCp:loss,createdAt:Date.now()}
    });
  }
  return puzzles;
}
export function summarizeImprovement(value) {
  const data=normalize(value), categories={}, phases={};
  for (const puzzle of data.puzzles) {
    categories[puzzle.category]=(categories[puzzle.category]||0)+1;
    const phase=puzzle.context?.phase||'Unknown';
    phases[phase]=(phases[phase]||0)+1;
  }
  return {...data, totalMistakes:data.puzzles.length, gamesAnalyzed:Math.max(data.totalGames||0,data.gameIds.length,data.games.length), categories, phases};
}
export async function getImprovementProfile(storage) {
  const stored=await storage.get(IMPROVEMENT_KEY);
  return summarizeImprovement(stored[IMPROVEMENT_KEY]);
}
let writeQueue=Promise.resolve();
export async function saveImprovementReview(review, storage) {
  const puzzles=buildImprovementPuzzles(review);
  const commit=async()=>{
    const stored=await storage.get(IMPROVEMENT_KEY),data=normalize(stored[IMPROVEMENT_KEY]);
    const gameKey=hash(review.gameId),ids=new Set(puzzles.map(p=>p.id));
    data.puzzles=[...puzzles,...data.puzzles.filter(p=>p.context?.gameId!==gameKey&&!ids.has(p.id))].slice(0,LIMIT);
    if(!data.gameIds.includes(gameKey)){data.gameIds.push(gameKey);data.totalGames++;}
    data.games=[{id:gameKey,at:Date.now(),opening:review.opening||'',result:review.result||'',mistakes:puzzles.length},...data.games.filter(g=>g.id!==gameKey)].slice(0,100);
    data.updatedAt=Date.now();
    await storage.set({[IMPROVEMENT_KEY]:data});
    return summarizeImprovement(data);
  };
  const job=()=>globalThis.navigator?.locks?.request
    ? globalThis.navigator.locks.request('chess-review-improvement',commit) : commit();
  const pending=writeQueue.then(job,job);
  writeQueue=pending.catch(()=>{});
  return pending;
}
