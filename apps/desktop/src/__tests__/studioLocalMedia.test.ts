// @vitest-environment node
import { describe, expect, it } from "vitest";
import { createServer } from "node:http";
import { mkdtemp, mkdir, rm, symlink, writeFile } from "node:fs/promises";
import path from "node:path"; import os from "node:os";
import { serveStudioLocalMedia } from "../media/studioLocalMedia";
describe("local MP4 preview boundary", () => {
  it("serves MP4 with ranges/HEAD, rejecting traversal, symlinks and cross-site reads", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "jarvis-media-range-")), root = path.join(dir, "outputs"); await mkdir(path.join(root, "p", "j"), { recursive: true }); const bytes = Buffer.from("0000ftyp0123456789"); await writeFile(path.join(root, "p", "j", "reference.mp4"), bytes); await writeFile(path.join(dir, "private.mp4"), bytes); await symlink(path.join(dir, "private.mp4"), path.join(root, "p", "j", "outside.mp4"));
    const server = createServer((request, response) => { void serveStudioLocalMedia(request, response, root); }); await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve)); const address = server.address() as { port: number }, base = `http://127.0.0.1:${address.port}`;
    try {
      const url = base + "/api/jarvis/studio-media/p/j/reference.mp4";
      await writeFile(path.join(root,'p','j','scene.blend'),Buffer.from('BLENDER-test'));
      await writeFile(path.join(root,'p','j','start.png'),Buffer.from('actual-render-fixture'));
      await writeFile(path.join(root,'p','j','source.py'),'private script');
      await symlink(path.join(root,'p','j'),path.join(root,'p','linked-job'));
      await symlink(path.join(root,'p'),path.join(root,'linked-project'));
      const native=await fetch(base+'/api/jarvis/studio-media/p/j/scene.blend');
      expect(native.status).toBe(200);expect(native.headers.get('content-type')).toBe('application/x-blender');expect(native.headers.get('content-disposition')).toContain('attachment');
      expect(await native.text()).toBe('BLENDER-test');
      const frame=await fetch(base+'/api/jarvis/studio-media/p/j/start.png');expect(frame.status).toBe(200);expect(frame.headers.get('content-type')).toBe('image/png');await frame.arrayBuffer();
      expect((await fetch(base+'/api/jarvis/studio-media/p/j/source.py')).status).toBe(400);
      expect((await fetch(base+'/api/jarvis/studio-media/p/linked-job/start.png')).status).toBe(404);
      expect((await fetch(base+'/api/jarvis/studio-media/linked-project/j/start.png')).status).toBe(404);
      const range = await fetch(url, { headers: { Range: "bytes=2-5" } }); expect(range.status).toBe(206); expect(range.headers.get("content-type")).toBe("video/mp4"); expect(Buffer.from(await range.arrayBuffer())).toEqual(bytes.subarray(2, 6));
      expect((await fetch(url, { method: "HEAD" })).headers.get("content-length")).toBe(String(bytes.length)); expect((await fetch(url, { headers: { Range: "bytes=999-" } })).status).toBe(416);
      expect((await fetch(url, { headers: { Origin: "https://evil.example" } })).status).toBe(403); expect((await fetch(base + "/api/jarvis/studio-media/p/j/outside.mp4")).status).toBe(404); expect((await fetch(base + "/api/jarvis/studio-media/p/j/%2e%2e.mp4")).status).toBe(400);
    } finally { await new Promise<void>(resolve => server.close(() => resolve())); await rm(dir, { recursive: true, force: true }); }
  });
});

it('stores only same-origin, matching playback files and serves them after reload with byte ranges',async()=>{
  const {storeBrowserPlayback}=await import('../media/playbackStore');
  const {createHash}=await import('node:crypto');
  const dir=await mkdtemp(path.join(os.tmpdir(),'playback-'));
  let host='';
  const server=createServer((req,res)=>{void (req.method==='POST'?storeBrowserPlayback(req,res,dir,host):serveStudioLocalMedia(req,res,dir));});
  await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
  host='127.0.0.1:'+(server.address() as {port:number}).port;
  const base='http://'+host;
  try{
    for(const [format,mime,signature] of [['mp4','video/mp4','0000ftypisom'],['wav','audio/wav','RIFF0000WAVE']]){
      const body=Buffer.from(signature+'0'.repeat(100));
      const url=base+'/api/jarvis/studio-media/demo/playback/'+createHash('sha256').update(body).digest('hex')+'.'+format;
      const headers={'content-type':mime,origin:base,'x-jarvis-studio':'1'};
      expect((await fetch(url,{method:'POST',headers:{...headers,origin:'https://wrong.example'},body})).status).toBe(403);
      expect((await fetch(url,{method:'POST',headers,body:Buffer.concat([body,body])})).status).toBe(400);
      expect((await fetch(url,{method:'POST',headers,body})).status).toBe(204);
      const part=await fetch(url,{headers:{Range:'bytes=4-11'}});
      expect(part.status).toBe(206);expect(part.headers.get('content-type')).toBe(mime);
      expect(await part.text()).toBe(signature.slice(4));
    }
  }finally{server.close();await rm(dir,{force:true,recursive:true});}
});
