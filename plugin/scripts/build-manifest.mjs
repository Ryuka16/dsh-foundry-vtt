import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const walk=(dir)=>fs.readdirSync(dir,{withFileTypes:true}).flatMap(e=>e.isDirectory()?walk(path.join(dir,e.name)):[path.join(dir,e.name)]);
const digest=file=>createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const list=prefix=>Object.fromEntries(walk(path.join(root,prefix)).filter(f=>!f.endsWith('build-info.json')).map(f=>[path.relative(root,f).replaceAll('\\','/'),digest(f)]));
const file=path.join(root,'lib/build-info.json');
if(process.argv.includes('--check')){
 const old=JSON.parse(fs.readFileSync(file,'utf8')),current={...list('src'),...list('lib')};
 const differences=[...new Set([...Object.keys(old.files),...Object.keys(current)])].filter(k=>old.files[k]!==current[k]);
 if(old.version!==JSON.parse(fs.readFileSync(path.join(root,'package.json'),'utf8')).version)differences.push('package.version');
 if(differences.length)throw Error('BUILD_DRIFT: '+differences.join(', '));
 console.log('Content hashes match source and lib ('+Object.keys(current).length+' files)');
}else{
 const files={...list('src'),...list('lib')};
 const manifest={format:1,version:JSON.parse(fs.readFileSync(path.join(root,'package.json'),'utf8')).version,builtAt:new Date().toISOString(),sourceDigest:createHash('sha256').update(JSON.stringify(list('src'))).digest('hex'),files};
 fs.writeFileSync(file,JSON.stringify(manifest,null,2)+'\n');console.log('Build manifest generated for '+manifest.version);
}
