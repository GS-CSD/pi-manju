import {it,expect,vi} from 'vitest';
import {render,fireEvent} from '@testing-library/react';
import {ProjectHistoryBar,historyKey} from '../videoStudio/canvas/ProjectHistoryBar';

it('routes history only inside an opted in workspace and preserves text editing',()=>{
  const travel=vi.fn(), history={undo:'分镜',redo:'角色',travel};
  const {container}=render(<div onKeyDown={e=>historyKey(e,history)}>
    <input/><textarea/><select/><div contentEditable/><div role="textbox"/>
    <ProjectHistoryBar history={history}/>
  </div>);
  for(const el of container.querySelectorAll('input,textarea,select,[contenteditable],[role="textbox"]')){
    expect(fireEvent.keyDown(el,{key:'z',ctrlKey:true})).toBe(true);
  }
  const button=container.querySelector('button')!;
  for(const opt of [{isComposing:true},{repeat:true},{altKey:true}])fireEvent.keyDown(button,{key:'z',ctrlKey:true,...opt});
  expect(travel).not.toHaveBeenCalled();
  fireEvent.keyDown(button,{key:'z',metaKey:true});
  fireEvent.keyDown(button,{key:'Z',ctrlKey:true,shiftKey:true});
  fireEvent.keyDown(button,{key:'y',ctrlKey:true});
  expect(travel.mock.calls).toEqual([[false],[true],[true]]);
});
