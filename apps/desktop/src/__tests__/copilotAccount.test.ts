import {expect,it,vi} from 'vitest';
import {createMemorySecretStore} from '../videoStudioSecrets';
import {createCopilotAccount} from '../agent/pi/copilotAccount';

const json=(value:unknown)=>Response.json(value);
it('stores a confirmed device grant privately and routes only entitled models with the selected session token',async()=>{
  const vault=createMemorySecretStore();
  let polls=0;
  const req=vi.fn<typeof fetch>(async(url,init)=>{
    expect(init?.redirect).toBe('error');
    switch(String(url)){
      case 'https://github.com/login/device/code':return json({verification_uri:'https://github.com/login/device',user_code:'SHOW',device_code:'private',interval:1,expires_in:300});
      case 'https://github.com/login/oauth/access_token':return json(++polls===1?{error:'slow_down'}:{access_token:'github-grant'});
      case 'https://api.github.com/copilot_internal/v2/token':
        expect(new Headers(init?.headers).get('authorization')).toBe('Bearer github-grant');
        return json({token:'short-lived',expires_at:Date.now()/1000+600,endpoints:{api:'https://api.business.githubcopilot.com'}});
      case 'https://api.business.githubcopilot.com/models':
        expect(new Headers(init?.headers).get('authorization')).toBe('Bearer short-lived');
        return json({data:[{id:'a',model_picker_enabled:true,supported_endpoints:['/responses']},{id:'b',model_picker_enabled:true,supported_endpoints:['/v1/messages']},{id:'blocked',model_picker_enabled:true,policy:{state:'disabled'}}]});
      default:throw Error('unexpected request');
    }
  });
  const pauses:number[]=[];
  const account=createCopilotAccount(vault,req,async (ms)=>{pauses.push(Number(ms));});
  expect(await account.status()).toEqual({phase:'disconnected'});expect(req).not.toHaveBeenCalled();
  account.start();account.start();await vi.waitFor(async()=>expect(await account.status()).toEqual({phase:'connected'}));
  expect(pauses).toEqual([1000,6000]);
  const restored=createCopilotAccount(vault,req);
  const [catalog,selected]=await Promise.all([restored.connection(),restored.connection('studio-copilot')]);
  expect(catalog?.models).toEqual(['a','b']);expect(catalog?.routes?.map(r=>r.api)).toEqual(['openai-responses','anthropic-messages']);
  expect(catalog).not.toHaveProperty('apiKey');expect(selected?.apiKey).toBe('short-lived');expect(JSON.stringify(selected)).not.toContain('github-grant');
  await restored.disconnect();expect(await restored.connection()).toBeUndefined();expect(await account.status()).toEqual({phase:'disconnected'});
});
it('does not send a session token to an unofficial returned endpoint',async()=>{
  const vault=createMemorySecretStore();await vault.set('grant','github-copilot-device-grant');
  const req=vi.fn<typeof fetch>(async()=>json({token:'short-lived',expires_at:Date.now()/1000+600,endpoints:{api:'https://api.business.githubcopilot.com.example'}}));
  await expect(createCopilotAccount(vault,req).connection()).rejects.toThrow();
  expect(req).toHaveBeenCalledTimes(1);
});
