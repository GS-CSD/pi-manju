import {expect,it} from 'vitest';
import {alignSelection,parseBookmarks} from '../videoStudio/canvas/canvasViews';

it('orders mixed sizes by coordinates and avoids overlap with an equal gap',()=>{
 const input=[{id:'c',position:{x:200,y:360},measured:{width:100}},{id:'a',position:{x:0,y:100},measured:{width:400}},{id:'b',position:{x:100,y:0},measured:{width:200}}];
 const row=alignSelection(input,'row');
 expect(row.map(n=>n.id)).toEqual(['a','b','c']);
 expect(row.map(n=>n.position)).toEqual([{x:0,y:0},{x:436,y:0},{x:672,y:0}]);
 expect(alignSelection(input,'column').map(n=>n.position)).toEqual([{x:0,y:0},{x:0,y:326},{x:0,y:652}]);
 expect(input[0].position).toEqual({x:200,y:360});
});
it('limits views per project and ignores broken coordinates or extra fields',()=>{
 const view={x:-100,y:20,zoom:.65};
 const raw=JSON.stringify([{...view,name:'irrelevant'},null,{...view,zoom:0},{...view,x:'bad'},view,view,view]);
 expect(parseBookmarks(raw)).toEqual([view,view,view]);
 expect(parseBookmarks('[')).toEqual([]);
});
