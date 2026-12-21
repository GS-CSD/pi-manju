// Adapted from Cindy 59ac4ce6, Copyright 2026 XD Inc., Apache-2.0.
// Resolve Studio media adapter IDs before looking up Cindy's catalog marks.
import { Cable } from 'lucide-react';
import { PROVIDER_LOGO_PATHS, PROVIDER_LOGO_KIND_BY_ID, OPENAI_MARK_PATH, ANTHROPIC_MARK_PATH } from './providerBranding';

const brands: Record<string,string> = {
  'openai-access':'openai','openai-gpt':'openai','chatgpt-subscription':'openai','deepseek-text':'deepseek',
  'minimax-image':'minimax','minimax-text':'minimax','minimax-h3':'minimax','minimax-tts':'minimax',
  seedance:'volcengine',seedream:'volcengine',jimeng:'volcengine','jimeng-image':'volcengine','jimeng-video':'volcengine',
  'wan27-i2v':'alibaba','wan27-t2v':'alibaba','ollama-local':'ollama'
};

export function ProviderLogoMark({id,size=15}:{id?:string;size?:number}) {
  const key=(id ?? '').replace(/^cindy-/,'');
  const kind=brands[key] ?? PROVIDER_LOGO_KIND_BY_ID[key] ?? key;
  if(kind==='liblibai'||kind==='libtv-cli')return <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden>
    <rect x="1" y="1" width="22" height="22" rx="6" fill="#b5a5ff"/>
    <path d="M7 6v12h10M12 6v7h5" stroke="#23193d" strokeWidth="2.5" fill="none" strokeLinejoin="round"/>
  </svg>;
  if (kind==='vidu') return <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden>
    <path d="M2 5h5l5 11 5-11h5l-8 15h-4Z" fill="currentColor"/>
  </svg>;
  if (kind==='kling') return <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden>
    <rect x="1" y="1" width="22" height="22" rx="6" fill="currentColor"/>
    <path fill="none" stroke="#172126" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" d="M8 6v12m9-12-8 7m3-3 5 8"/>
  </svg>;
  const path=kind==='openai'?OPENAI_MARK_PATH:kind==='anthropic'?ANTHROPIC_MARK_PATH:
    Object.hasOwn(PROVIDER_LOGO_PATHS,kind)?PROVIDER_LOGO_PATHS[kind as keyof typeof PROVIDER_LOGO_PATHS]:undefined;
  return path ? <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden><path fill="currentColor" d={path}/></svg> : <Cable size={size} aria-hidden/>;
}
