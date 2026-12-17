import {build} from 'vite';
import {mkdir,writeFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const result=await build({root,configFile:false,publicDir:false,logLevel:'error',build:{write:false,minify:true,
  lib:{entry:path.join(root,'scripts/three-sandbox-entry.mjs'),name:'THREE',formats:['iife']}}});
const chunk=(Array.isArray(result)?result[0]:result).output.find(item=>item.type==='chunk');
if(!chunk)throw Error('Three.js runtime build failed');
await mkdir(path.join(root,'public/runtime'),{recursive:true});
await writeFile(path.join(root,'public/runtime/three-sandbox.js'),chunk.code);
