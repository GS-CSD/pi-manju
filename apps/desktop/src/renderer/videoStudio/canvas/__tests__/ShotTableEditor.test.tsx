import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { formatShotTable, parseShotTable, type StudioNode } from '@jarvis/runtime/videoStudio/browser';
import { ShotTableEditor } from '../ShotTableEditor';
import { StudioNodeContent } from '../StudioNodePresentation';

afterEach(cleanup);
const row = { duration: 2.125, description: '雨夜', motion: '推进', source: '第一幕' };
const markdown = formatShotTable({ shared: '冷色', rows: [row] });
const change = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

it('keeps plain prompts until a structured field is committed and retimes the following shots live', () => {
  const onChange = vi.fn();
  render(<ShotTableEditor value={'近景\n全景'} disabled={false} onChange={onChange} />);
  expect(screen.getByRole('table', { name: '分镜表' })).toBeVisible();
  change('镜头 1', '雨夜');
  fireEvent.blur(screen.getByLabelText('镜头 1'));
  expect(onChange).toHaveBeenLastCalledWith('雨夜\n全景');
  change('镜头 1 时长秒', '2.125');
  expect(screen.getByText('2.125 – 7.125')).toBeVisible();
  expect(onChange).toHaveBeenCalledTimes(1);
  fireEvent.blur(screen.getByLabelText('镜头 1 时长秒'));
  change('共享设定', '冷色');
  fireEvent.blur(screen.getByLabelText('共享设定'));
  expect(screen.getAllByRole('columnheader').map(cell => cell.textContent)).toEqual(['编号','时长','景别','运镜','镜头描述','镜头分析']);
  for (const [field,value] of [['景别','中景'],['运镜','推进'],['镜头分析','聚焦人物反应']]) {
    change(`镜头 1 ${field}`,value);
    fireEvent.blur(screen.getByLabelText(`镜头 1 ${field}`));
  }
  fireEvent.click(screen.getByLabelText('下移镜头 1'));
  const table = parseShotTable(onChange.mock.lastCall![0]);
  expect(table?.shared).toBe('冷色');
  expect(table?.rows[1]).toEqual({...row,source:'',framing:'中景',analysis:'聚焦人物反应'});
  expect(screen.getByText('5 – 7.125')).toBeVisible();
});

it('retains an invalid duration locally until corrected and preserves blank structured rows', () => {
  const onChange = vi.fn();
  render(<ShotTableEditor value={markdown} disabled={false} onChange={onChange} />);
  change('镜头 1 时长秒', '121');
  fireEvent.blur(screen.getByLabelText('镜头 1 时长秒'));
  expect(screen.getByRole('alert')).toHaveTextContent('时长');
  expect(onChange).not.toHaveBeenCalled();
  change('镜头 1 时长秒', '3');
  fireEvent.blur(screen.getByLabelText('镜头 1 时长秒'));
  fireEvent.click(screen.getByRole('button', { name: '添加镜头' }));
  const table = parseShotTable(onChange.mock.lastCall![0]);
  expect(table?.rows[0].duration).toBe(3);
  expect(table?.rows[1].description).toBe('');
});

it('exposes malformed Markdown intact for repair and accepts a full replacement', () => {
  const onChange = vi.fn();
  const broken = markdown + '\n| 缺列 |';
  render(<ShotTableEditor value={broken} disabled={false} onChange={onChange} />);
  expect(screen.getByLabelText('分镜原文')).toHaveValue(broken);
  expect(screen.getByRole('alert')).toBeVisible();
  change('分镜原文', markdown);
  fireEvent.blur(screen.getByLabelText('分镜原文'));
  fireEvent.click(screen.getByRole('button', { name: '返回表格' }));
  expect(onChange).toHaveBeenCalledTimes(1);
  expect(onChange).toHaveBeenCalledWith(markdown);
  expect(screen.getByLabelText('镜头 1')).toHaveValue('雨夜');
});

it('imports pasted Markdown on a blank board and focuses a new shot for keyboard input', () => {
  const onChange = vi.fn();
  render(<ShotTableEditor value="" disabled={false} onChange={onChange} />);
  fireEvent.paste(screen.getByLabelText('共享设定'), { clipboardData: { getData: () => markdown } });
  expect(onChange).toHaveBeenCalledWith(markdown);
  expect(screen.getByLabelText('镜头 1')).toHaveValue('雨夜');
  fireEvent.click(screen.getByRole('button', { name: '添加镜头' }));
  expect(screen.getByLabelText('镜头 2')).toHaveFocus();
});

it('does not lock the footer of a read-only result', () => {
  const click = vi.fn();
  render(<ShotTableEditor value={markdown} readOnly disabled onChange={vi.fn()} footer={<button onClick={click}>采用</button>} />);
  expect(screen.getByText('雨夜')).toBeVisible();
  expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: '采用' }));
  expect(click).toHaveBeenCalledTimes(1);
});

it('counts only shots, never headers or shared settings, in the canvas thumbnail', () => {
  const node: StudioNode = { id: 'board', capabilityId: 'storyboard.plan', capabilityVersion: '1', title: '分镜表', position: { x: 0, y: 0 }, inputs: {}, params: { prompt: markdown }, status: 'draft', approval: 'required', outputAssetIds: [] };
  render(<StudioNodeContent node={node} />);
  expect(screen.getByText('1 个镜头')).toBeVisible();
  expect(screen.getByText('雨夜').closest('td')).toHaveAttribute('data-field','description');
  expect(screen.getByText('待生图').closest('td')).not.toHaveTextContent('雨夜');
  expect(screen.queryByRole('img')).toBeNull();
  expect(screen.getByLabelText('分镜卡片')).not.toHaveTextContent('镜号');
});

it('keeps images separate from descriptions during edits and expansion', () => {
  const onChange=vi.fn();
  render(<ShotTableEditor value={markdown} disabled={false} onChange={onChange}
    renderImage={()=><img alt="首帧" src="frame.png"/>}/>);
  expect(screen.getAllByRole('columnheader').map(cell=>cell.textContent)).toEqual(['编号','时长','景别','运镜','镜头描述','画面','镜头分析']);
  const input=screen.getByLabelText('镜头 1');
  expect(input.closest('td')).toHaveAttribute('data-field','description');
  expect(screen.getByRole('img').closest('td')).toHaveAttribute('data-field','visual');
  expect(screen.getByRole('img').closest('td')?.querySelector('textarea')).toBeNull();
  fireEvent.click(screen.getByRole('button',{name:'展开镜头 1'}));
  expect(input).toHaveValue('雨夜');
  fireEvent.change(input,{target:{value:'雨夜的车站'}});
  expect(screen.getByLabelText('镜头 1')).toBe(input);
  fireEvent.blur(input);
  expect(parseShotTable(onChange.mock.calls[0][0])?.rows[0]).toMatchObject({...row,description:'雨夜的车站'});
  fireEvent.click(screen.getByRole('button',{name:'收起镜头 1'}));
  expect(screen.getByLabelText('镜头 1')).toHaveValue('雨夜的车站');
  expect(onChange).toHaveBeenCalledTimes(1);
});

it('keeps read-only output actions mounted when reviewing long text',()=>{
  const onChange=vi.fn(),submit=vi.fn();
  render(<ShotTableEditor readOnly value={markdown} disabled={false} onChange={onChange}
    footer={<aside className="shot-plan"><button type="button" onClick={submit}>输出</button></aside>}/>);
  const action=screen.getByRole('button',{name:'输出'});
  fireEvent.click(screen.getByRole('button',{name:'展开镜头 1'}));
  expect(screen.getByText('雨夜')).toBeVisible();
  expect(screen.queryByRole('textbox')).toBeNull();
  fireEvent.click(screen.getByRole('button',{name:'共享设定'}));
  expect(screen.getByRole('button',{name:'共享设定'})).toHaveAttribute('aria-expanded','true');
  fireEvent.click(screen.getByRole('button',{name:'输出设置'}));
  expect(screen.getByRole('button',{name:'输出'})).toBe(action);
  expect(onChange).not.toHaveBeenCalled();
  expect(submit).not.toHaveBeenCalled();
});

it('accepts a timed natural-language paste on a blank sheet without turning headings into shots',()=>{
  const onChange=vi.fn(), text='【镜头设计】\n0—2秒｜雪山\n缓慢推近\n2—4.2秒｜日出\n镜头上摇\n【音效】\n风声';
  render(<ShotTableEditor value="" disabled={false} onChange={onChange}/>);
  fireEvent.paste(screen.getByLabelText('共享设定'),{clipboardData:{getData:()=>text}});
  expect(screen.getByLabelText('镜头 2 时长秒')).toHaveValue(2.2);
  expect(screen.queryByLabelText('镜头 3')).toBeNull();
  expect(onChange).toHaveBeenCalledOnce();
});

it('moves an explicit camera cue from the edited description and saves dialogue independently',()=>{
  const onChange=vi.fn();
  render(<ShotTableEditor value={formatShotTable({shared:'',rows:[{...row,motion:''}]})} disabled={false} onChange={onChange}/>);
  change('镜头 1','雨中阿梨抬头，镜头缓慢推近。');
  fireEvent.blur(screen.getByLabelText('镜头 1'));
  expect(screen.getByLabelText('镜头 1')).toHaveValue('雨中阿梨抬头');
  expect(screen.getByLabelText('镜头 1 运镜')).toHaveValue('镜头缓慢推近');
  fireEvent.click(screen.getByRole('button',{name:'展开镜头 1'}));
  change('镜头 1 动作与对白','阿梨说：“快走！”');
  fireEvent.blur(screen.getByLabelText('镜头 1 动作与对白'));
  expect(parseShotTable(onChange.mock.calls.at(-1)![0])!.rows[0]).toMatchObject({
    description:'雨中阿梨抬头',motion:'镜头缓慢推近',action:'阿梨说：“快走！”'
  });
});
