import {afterEach,expect,it,vi} from 'vitest';
import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import {LibTVPanel} from '../videoStudio/providers/LibTVPanel';
import type {LibTVInstallation} from '../../libtvInstallTypes';
afterEach(cleanup);
const missing={installed:false,loggedIn:false,images:0,videos:0};
const installed={...missing,installed:true,version:'1.0.2'};
it('offers an explicit install action, prevents repeated clicks and rechecks without logging in',async()=>{
  const account=vi.fn().mockResolvedValueOnce(missing).mockResolvedValue(installed);
  let stage:LibTVInstallation['stage']='idle';
  const install=vi.fn(async(action:string)=>{if(action==='start')stage='downloading';return {supported:true,stage,received:10,total:100};});
  const refresh=vi.fn();render(<LibTVPanel models={[]} account={account} install={install} refresh={refresh}/>);
  const button=await screen.findByRole('button',{name:'安装 LibTV CLI'});
  expect(install).not.toHaveBeenCalledWith('start');expect(screen.getByRole('button',{name:'浏览器登录'})).toBeDisabled();
  fireEvent.click(button);fireEvent.click(button);
  await screen.findByRole('button',{name:'正在安装…'});
  expect(install.mock.calls.filter(([action])=>action==='start')).toHaveLength(1);
  expect(screen.getByRole('button',{name:'重新检测'})).toBeDisabled();
  stage='succeeded';await screen.findByText('已安装 · 等待登录',{}, {timeout:2500});
  expect(account).toHaveBeenCalledWith('refresh');expect(account).not.toHaveBeenCalledWith('login');expect(refresh).toHaveBeenCalledOnce();
});
it('shows failure and allows a deliberate retry; manual recheck never installs',async()=>{
  const account=vi.fn().mockResolvedValue(missing);
  const install=vi.fn(async(action:string)=>({supported:true,stage:action==='start'?'failed':'idle',received:0,message:action==='start'?'下载失败':undefined} as LibTVInstallation));
  render(<LibTVPanel models={[]} account={account} install={install}/>);
  fireEvent.click(await screen.findByRole('button',{name:'安装 LibTV CLI'}));
  fireEvent.click(await screen.findByRole('button',{name:'重试安装'}));
  await waitFor(()=>expect(install.mock.calls.filter(([a])=>a==='start')).toHaveLength(2));
  fireEvent.click(screen.getByRole('button',{name:'重新检测'}));await waitFor(()=>expect(account).toHaveBeenCalledWith('refresh'));
  expect(account).not.toHaveBeenCalledWith('login');expect(screen.getByRole('link',{name:'官方安装入口'})).toHaveAttribute('href','https://www.libtv.com/plugin');
});
it('has honest fallback for unsupported or inaccessible hosts, and hides install when already installed',async()=>{
  const {unmount}=render(<LibTVPanel models={[]} account={vi.fn().mockResolvedValue(missing)} install={vi.fn().mockResolvedValue({supported:false,stage:'idle',received:0})}/>);
  await screen.findByText(/当前宿主或访问方式不支持一键安装/);expect(screen.queryByRole('button',{name:'安装 LibTV CLI'})).not.toBeInTheDocument();unmount();
  render(<LibTVPanel models={[]} account={vi.fn().mockResolvedValue(installed)} install={vi.fn().mockResolvedValue({supported:true,stage:'idle',received:0})}/>);
  await screen.findByText('已安装 · 等待登录');expect(screen.queryByRole('button',{name:'安装 LibTV CLI'})).not.toBeInTheDocument();
  expect(screen.getByRole('button',{name:'浏览器登录'})).toBeEnabled();
});
