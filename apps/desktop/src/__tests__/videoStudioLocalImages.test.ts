import {createHash} from "node:crypto";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { it, expect } from "vitest";
import { inlineGeneratedImage, readGeneratedImageBytes } from "../media/videoStudioLocalImages";
it("encodes only project-owned PNG outputs and rejects outside files", async () => {
  const root = await mkdtemp(path.join(tmpdir(), "studio-first-frame-"));
  try {
    await mkdir(path.join(root, "project"));
    const file = path.join(root, "project", "image.png");
    await writeFile(file, Buffer.from("89504e470d0a1a0a", "hex"));
    expect(await inlineGeneratedImage(pathToFileURL(file).href, root, "project")).toMatch(/^data:image\/png;base64,/);
    const large = path.join(root, "project", "large.png"), largeBytes = Buffer.alloc(9 * 1024 * 1024); Buffer.from("89504e470d0a1a0a", "hex").copy(largeBytes);
    await writeFile(large, largeBytes);
    const encoded = await inlineGeneratedImage(pathToFileURL(large).href, root, "project");
    expect(encoded.startsWith("data:image/png;base64,")).toBe(true);
    expect(encoded.length).toBe("data:image/png;base64,".length + largeBytes.toString("base64").length);
    const jpeg = path.join(root, "project", "ending_frame.jpg");
    await writeFile(jpeg, Buffer.from("ffd8ffd9", "hex"));
    expect(await inlineGeneratedImage(pathToFileURL(jpeg).href, root, "project")).toBe("data:image/jpeg;base64,/9j/2Q==");
    const outside = path.join(root, "outside.png");
    await writeFile(outside, "private");
    await expect(inlineGeneratedImage(pathToFileURL(outside).href, root, "project")).rejects.toThrow();
    await writeFile(file, "not a PNG");
    await expect(inlineGeneratedImage(pathToFileURL(file).href, root, "project")).rejects.toThrow();
  } finally { await rm(root, { recursive: true, force: true }); }
});

it('stages exact tail bytes without base64 and rejects wrong project, size or content',async()=>{
  const root=await mkdtemp(path.join(tmpdir(),'studio-frame-bytes-'));
  try {
    const bytes=Buffer.from([255,216,255,217]);
    const hash=createHash('sha256').update(bytes).digest('hex');
    const uri='/api/jarvis/studio-image/p/shot_tails/'+hash+'.jpg';
    const dir=path.join(root,'p','shot_tails');
    await mkdir(dir,{recursive:true});
    await writeFile(path.join(dir,hash+'.jpg'),bytes);
    expect(await readGeneratedImageBytes(uri,root,'p',10,hash)).toEqual(bytes);
    await expect(readGeneratedImageBytes(uri,root,'other',10,hash)).rejects.toThrow();
    await expect(readGeneratedImageBytes(uri,root,'p',3)).rejects.toThrow();
    await writeFile(path.join(dir,hash+'.jpg'),Buffer.from([255,216,255,220]));
    await expect(readGeneratedImageBytes(uri,root,'p',10)).rejects.toThrow('内容已变化');
  }finally{await rm(root,{recursive:true,force:true});}
});
