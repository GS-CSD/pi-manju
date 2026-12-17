// Only used after an explicit local-account inspection or by an already linked route.
// Codex owns credential renewal. Never transfer a refresh token or write to its store.
import {open} from 'node:fs/promises';
import {constants} from 'node:fs';
import {createHash} from 'node:crypto';
import path from 'node:path';

async function snapshot(directory, allowExpired = false) {
  const file=await open(path.join(directory,'auth.json'),constants.O_RDONLY | (constants.O_NONBLOCK ?? 0));
  try {
    const stat=await file.stat();
    if(!stat.isFile() || stat.size<1 || stat.size>256*1024)throw Error();
    const raw=Buffer.alloc(stat.size);
    try {
      const {bytesRead}=await file.read(raw,0,raw.length,0);
      if(bytesRead!==raw.length)throw Error();
      const data=JSON.parse(raw.toString('utf8'));
      if(data.auth_mode!=='chatgpt' || typeof data.tokens?.access_token!=='string')throw Error();
      const access=data.tokens.access_token;
      const parts=access.split('.');
      if(parts.length!==3)throw Error();
      const payload=JSON.parse(Buffer.from(parts[1],'base64url').toString('utf8'));
      const claims=payload['https://api.openai.com/auth'];
      const accountId=claims?.chatgpt_account_id;
      const user=claims?.chatgpt_user_id || payload.sub;
      if(typeof accountId!=='string'||!accountId||data.tokens.account_id!==accountId||typeof user!=='string'||!user)throw Error();
      const expires=payload.exp*1000;
      if(!Number.isSafeInteger(expires)||(!allowExpired && expires<=Date.now()+5*60_000))throw Error();
      return {identity:createHash('sha256').update(JSON.stringify([accountId,user])).digest('hex'),accountId,expires,access};
    } finally {raw.fill(0);}
  } finally {await file.close();}
}
export async function localLoginIdentity(directory, {allowExpired = false} = {}) {
  // Expiry may be ignored only to bind an owned account before Codex renews it.
  // This function returns a hash, never the expired credential.
  try {return (await snapshot(directory, allowExpired)).identity;}
  catch {throw Error('无法核实本机文件型 ChatGPT 授权，请在 Codex 更新登录或使用 Studio 独立授权。');}
}
export function localLoginCredentials(directory,expected) {
  async function read(id) {
    if(id!=='openai-codex')return undefined;
    try {
      const s=await snapshot(directory);
      if(s.identity===expected)return {type:'oauth',access:s.access,expires:s.expires,accountId:s.accountId,refresh:''};
    } catch {}
    throw Error('本机账号已切换或授权已失效。');
  }
  return {
    read,
    async list(){await read('openai-codex');return [{providerId:'openai-codex',type:'oauth'}];},
    async modify(){throw Error('请通过本机 Codex 更新授权。');},
    async delete(){throw Error('不能通过 Studio 删除本机 Codex 授权。');}
  };
}
