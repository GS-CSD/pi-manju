import { useLayoutEffect, useRef, useState } from 'react';
import type { ProjectHistory } from '../canvas/ProjectHistoryBar';

// Only immutable draft values enter this history. No project patches or effect callbacks.
export function useSceneHistory<T>(draft:T, restore:(value:T)=>void, scope:string, source:unknown, locked:boolean) {
  const current = useRef(draft);
  useLayoutEffect(() => { current.current = draft; });
  const [past,setPast] = useState<T[]>([]);
  const [future,setFuture] = useState<T[]>([]);
  function reset() {
    setPast([]);
    setFuture([]);
  }
  useLayoutEffect(reset, [scope,source]);

  function remember() {
    if (locked) return;
    // TransformControls may have been bound before the last render.
    const before = current.current;
    setPast(entries => [...entries.slice(-29),before]);
    setFuture([]);
  }
  const history:ProjectHistory = {
    undo: !locked && past.length ? '场景' : undefined,
    redo: !locked && future.length ? '场景' : undefined,
    travel(redo) {
      const target = (redo ? future : past).at(-1);
      if (locked || target === undefined) return;
      (redo ? setPast : setFuture)(entries => [...entries,draft]);
      (redo ? setFuture : setPast)(entries => entries.slice(0,-1));
      restore(target);
    }
  };
  return {history,remember,reset};
}
