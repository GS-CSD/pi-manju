import {afterEach,it,expect,vi} from 'vitest';
import {webcrypto,createHash} from 'node:crypto';
import {reloadVerifiedPreview} from '../videoStudio/canvas/confirmedImageEdits';
const checksum=createHash('sha256').update('red').digest('hex');
afterEach(()=>{vi.unstubAllGlobals();});
function setup(body:string){vi.stubGlobal('crypto',webcrypto);vi.stubGlobal('URL',{createObjectURL:vi.fn(()=> 'blob:verified'),revokeObjectURL:vi.fn()});vi.stubGlobal('fetch',vi.fn(async()=>new Response(body)));return {assetId:'red',uri:'local',sourceVersion:'v',checksum,previewUri:'/local'};}
it('refuses a valid response whose raw bytes differ from host fingerprint',async()=>{const file=setup('gold');await expect(reloadVerifiedPreview(file)).rejects.toThrow(/指纹/);expect(URL.createObjectURL).not.toHaveBeenCalled();});
it('publishes only the exact bytes verified against host fingerprint',async()=>{const file=setup('red');expect(await reloadVerifiedPreview(file)).toBe('blob:verified');expect(URL.createObjectURL).toHaveBeenCalledOnce();});
it('cannot accept missing host checksum',async()=>{const file=setup('red');file.checksum='';await expect(reloadVerifiedPreview(file)).rejects.toThrow();});
it('network failure never publishes content',async()=>{const file=setup('red');vi.stubGlobal('fetch',vi.fn(async()=>{throw Error('offline')}));await expect(reloadVerifiedPreview(file)).rejects.toThrow('offline');expect(URL.createObjectURL).not.toHaveBeenCalled();});
