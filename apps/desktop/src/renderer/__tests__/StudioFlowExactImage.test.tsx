import '@testing-library/jest-dom/vitest';
import {render,screen,fireEvent,cleanup} from '@testing-library/react';
import {afterEach,it,expect,vi} from 'vitest';
import {createEmptyVideoProject,createVideoStudioCapabilityRegistry,type StudioNode} from '@jarvis/runtime/videoStudio/browser';
vi.mock('@xyflow/react',()=>({Handle:({children}:any)=><div>{children}</div>,Position:{Left:'left',Right:'right'},MarkerType:{ArrowClosed:'closed'},useStore:()=>undefined}));
import {flowNodes,nodeTypes} from '../videoStudio/canvas/StudioFlow';
afterEach(cleanup);
it('legacy frame-to-video action consumes the same exact selected candidate as the image drag source',()=>{
 const p=createEmptyVideoProject({id:'p',title:'雨夜',prompt:'雨夜',createdAt:'2026-12-28T00:00:00Z',initialRevisionId:'r'});
 for(const id of ['gold','red'])p.assetIndex[id]={id,name:id,kind:'image',uri:`/api/jarvis/studio-image/p/shots/${id}.png`,createdAt:p.createdAt,provenance:{source:'upload',parentAssetIds:[]}};
 const n:StudioNode={id:'versions',title:'候选',capabilityId:'image.generate',capabilityVersion:'1',params:{prompt:'x'},inputs:{},position:{x:0,y:0},approval:'required',status:'succeeded',outputAssetIds:['gold','red']};p.graph.nodes=[n];
 const draft=vi.fn();const [f]=flowNodes(p,createVideoStudioCapabilityRegistry(),{selectedId:'versions',deleteLocked:false,onDelete:vi.fn(),chainLocked:false,onPromptChange:vi.fn(),onOpen:vi.fn(),onInput:vi.fn(),onContinue:vi.fn(),onFrameDraft:draft});
 const Card=nodeTypes.studio;render(<Card {...({id:f.id,data:f.data,selected:true,isConnectable:true} as any)}/>);
 fireEvent.click(screen.getByRole('button',{name:'选择图片版本 2：候选'}));
 fireEvent.click(screen.getByRole('button',{name:'首帧转视频：候选'}));expect(draft).toHaveBeenLastCalledWith('versions','red');
 fireEvent.click(screen.getByRole('button',{name:'选择图片版本 1：候选'}));fireEvent.click(screen.getByRole('button',{name:'首帧转视频：候选'}));expect(draft).toHaveBeenLastCalledWith('versions','gold');
});
