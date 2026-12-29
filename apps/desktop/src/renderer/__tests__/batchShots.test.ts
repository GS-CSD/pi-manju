import {it,expect} from 'vitest';
import {formatShotTable,parseShotTable,type StudioNode} from '@jarvis/runtime/videoStudio/browser';
import {batchTable} from '../videoStudio/canvas/BatchShots';
const table={shared:'dawn',rows:['a','b','c'].map(description=>({duration:3,description,motion:'fixed',framing:'wide',source:''}))};
const board:StudioNode={id:'b',capabilityId:'storyboard.plan',capabilityVersion:'1',title:'board',position:{x:0,y:0},inputs:{},
  params:{prompt:formatShotTable(table),shotScriptId:'s'},status:'draft',approval:'required',outputAssetIds:[]};

it('preserves row order, unselected shots and shared text',()=>{
 const op=batchTable(board,[0,2],'pan','close','4.5');
 const next=parseShotTable(op.params.prompt)!;
 expect(next.shared).toBe('dawn');
 expect(next.rows.map(r=>r.duration)).toEqual([4.5,3,4.5]);
 expect(next.rows[1]).toEqual(parseShotTable(String(board.params.prompt))!.rows[1]);
 expect(next.rows[2]).toMatchObject({motion:'pan',framing:'close',description:'c'});
});
it('rejects invalid timing, deleted rows and bound boards',()=>{
 for(const duration of ['0','-5','2.0001','121','nan'])expect(()=>batchTable(board,[1],'','',duration)).toThrow();
 expect(()=>batchTable(board,[4],'pan','','')).toThrow();
 expect(()=>batchTable({...board,outputAssetIds:['result']},[0],'pan','','')).toThrow();
});
