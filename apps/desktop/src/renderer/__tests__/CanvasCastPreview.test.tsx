import '@testing-library/jest-dom/vitest';
import {fireEvent,render,screen,cleanup} from '@testing-library/react';
import {afterEach,expect,it,vi} from 'vitest';
import {createEmptyVideoProject,formatShotTable,characterParams,type StudioNode,type VideoProject} from '@jarvis/runtime/videoStudio/browser';
import {CastCanvasPage} from '../videoStudio/canvas/CastCanvasPage';
import {CanvasCastPreview} from '../videoStudio/canvas/CanvasCastPreview';
import {canvasCast} from '../videoStudio/canvas/canvasCast';
import {StudioNodeContent} from '../videoStudio/canvas/StudioNodePresentation';

afterEach(cleanup);
function fixture(){
  const project=createEmptyVideoProject({id:'project',initialRevisionId:'r',createdAt:'2026-12-21T00:00:00Z',title:'原片',prompt:'片段'});
  const board:StudioNode={id:'board',title:'分镜',capabilityId:'storyboard.plan',capabilityVersion:'1',position:{x:0,y:0},inputs:{},params:{
    prompt:formatShotTable({shared:'【角色：阿梨】短发，浅色外套。\n【场景资产C】海岸\n【机甲资产B】蓝色装甲。',
      rows:['阿梨推门','阿梨挥手','机甲飞起'].map(description=>({description,framing:'中景',motion:'推',duration:2,analysis:'动作',source:''}))})
  },outputAssetIds:[],status:'draft',approval:'required'};
  project.graph.nodes.push(board);
  return {project,board};
}
function clip(p:VideoProject,board:StudioNode,id:string,sequence:number){
  p.assetIndex[id]={id,kind:'video',name:id,uri:'/api/jarvis/studio-media/project/'+id+'/clip.mp4',createdAt:p.createdAt,provenance:{source:'generated',nodeId:id,parentAssetIds:[]}};
  const node:StudioNode={...board,id,capabilityId:'video.generate',params:{timedShot:{boardId:board.id,sequence,part:1,role:'video',start:0,duration:2,request:2,order:sequence,total:3,basis:'a'.repeat(64)}},status:'succeeded',outputAssetIds:[id]};
  p.graph.nodes.push(node);
  return node;
}
it('uses saved stills from the correct shot without mounting a video or modifying the board',()=>{
  const {project,board}=fixture();
  const clips=['v1','v2','v3'].map((id,i)=>clip(project,board,id,i+1));
  clips[2].status='stale';
  clip(project,{...board,id:'other'},'unrelated',1);
  for(const [i,id] of ['v1','v2'].entries()){
    const frame=id+'-tail';
    clips[i+1].params.tailFrameId=frame;
    project.assetIndex[frame]={id:frame,kind:'image',name:frame,uri:'/'+frame+'.jpg',createdAt:project.createdAt,
      provenance:{source:'derived',nodeId:id,parentAssetIds:[id]}};
  }
  const before=structuredClone(project);
  const locate=vi.fn(),close=vi.fn();
  render(<CanvasCastPreview project={project} close={close} locate={locate}/>);
  expect(screen.getAllByRole('article')).toHaveLength(2);
  expect(screen.getByText('暂无角色图片')).toBeVisible();
  expect(document.querySelector('video')).toBeNull();
  const first=screen.getByAltText('阿梨 大图预览').getAttribute('src');
  expect(first).toBe('/v2-tail.jpg');
  fireEvent.click(screen.getByRole('button',{name:'阿梨 下一张'}));
  expect(screen.getByAltText('阿梨 大图预览').getAttribute('src')).toBe('/v1-tail.jpg');
  fireEvent.click(screen.getByRole('button',{name:'定位阿梨'}));
  expect(locate).toHaveBeenCalledWith('board');
  fireEvent.click(screen.getByRole('button',{name:'关闭角色预览'}));
  expect(close).toHaveBeenCalledOnce();
  expect(project).toEqual(before);
});
it('renders a verified local still when a legacy character has no stored image',async()=>{
  const {project,board}=fixture();
  clip(project,board,'third',3);
  const checksum='1'.repeat(64),uri='/api/jarvis/studio-image/project/shot_tails/'+checksum+'.jpg';
  const getTail=vi.fn().mockResolvedValue({id:'shot3',kind:'image',uri,checksum,provenance:{source:'derived',nodeId:'third',
    parentAssetIds:['third'],params:{selection:'decoded_last_frame',decodedFrameCount:3,frameIndex:2,sampledAtSeconds:.1,sourceChecksum:'2'.repeat(64)}}});
  render(<CanvasCastPreview project={project} getTail={getTail} locate={vi.fn()} close={vi.fn()}/>);
  expect(await screen.findByAltText('机甲 B 大图预览')).toHaveAttribute('src',uri);
  expect(getTail).toHaveBeenCalledWith({projectId:'project',nodeId:'third',assetId:'third',refresh:false});
  expect(document.querySelector('video')).toBeNull();
});
it('prefers a connected current portrait and lets the canvas node open the full image',()=>{
  const {project,board}=fixture();
  const role:StudioNode={...board,id:'actor',capabilityId:'character.design',params:characterParams('board',{name:'阿梨',visual:'红衣',description:'信使',source:'阿梨',shots:[1]})};
  const portrait:StudioNode={...board,id:'portrait',capabilityId:'image.generate',params:{portraitOf:'actor'},status:'succeeded',outputAssetIds:['still']};
  project.graph.nodes.push(role,portrait);
  project.graph.edges.push({id:'link',sourceNodeId:role.id,sourcePortId:'card',targetNodeId:portrait.id,targetPortId:'prompt'});
  project.assetIndex.still={id:'still',kind:'image',name:'定妆',uri:'file:///tmp/.jarvis-video-studio-preview/outputs/project/demo/still.png',createdAt:project.createdAt,provenance:{source:'generated',parentAssetIds:[]}};
  const cards=canvasCast(project);
  expect(cards).toHaveLength(1);
  expect(cards[0].portrait?.id).toBe('still');
  render(<StudioNodeContent node={role} firstFrame={cards[0].portrait}/>);
  expect(screen.getByRole('button',{name:'放大查看 阿梨 定妆图'}).querySelector('img')).toHaveAttribute('src','/api/jarvis/studio-image/project/demo/still.png');
  portrait.status='stale';
  expect(canvasCast(project)[0].portrait).toBeUndefined();
});

it('loads only the active project for a shared preview and does not hydrate an editor',async()=>{
  const {project}=fixture();
  const loadProjectCatalog=vi.fn().mockResolvedValue({activeProjectId:project.id,projects:[{id:'other'}]});
  const getStoredProject=vi.fn().mockResolvedValue({project});
  const bridge={loadProjectCatalog,getStoredProject,loadProjectLibrary:vi.fn(),saveStoredProject:vi.fn(),submitNode:vi.fn()};
  const resize=vi.fn(function(){return {observe:vi.fn(),disconnect:vi.fn(),unobserve:vi.fn()};});
  vi.stubGlobal('ResizeObserver',resize);
  try{
    render(<CastCanvasPage bridge={bridge}/>);
    await screen.findByLabelText('画布角色预览');
    expect(getStoredProject).toHaveBeenCalledWith(project.id);
    fireEvent.click(screen.getByRole('button',{name:'关闭角色预览'}));
    expect(screen.queryByLabelText('画布角色预览')).toBeNull();
    fireEvent.click(screen.getByRole('button',{name:'角色预览'}));
    expect(screen.getByLabelText('画布角色预览')).toBeVisible();
    expect(bridge.loadProjectLibrary).not.toHaveBeenCalled();
    expect(bridge.saveStoredProject).not.toHaveBeenCalled();
    expect(bridge.submitNode).not.toHaveBeenCalled();
  }finally{cleanup();vi.unstubAllGlobals();}
});
