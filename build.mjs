import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

const source = fileURLToPath(new URL('.',import.meta.url));
const output = resolve(process.argv[2] || join(source,'dist'));
const files = {
  'index.html':'text/html',
  'styles.css':'text/css',
  'app.js':'text/javascript',
  'investigation.js':'text/javascript',
  'capital-risk.js':'text/javascript',
  'cascade.mjs':'text/javascript',
  'evidence/orca-sol-usdc.json':'application/json',
  'evidence/orca-sol-usdc-audit.json':'application/json',
  'evidence/orca-liquidity.json':'application/json',
  'evidence/kamino-risk.json':'application/json',
  'Manrope-LICENSE.txt':'text/plain'
};
const assets = Object.fromEntries(await Promise.all(Object.entries(files).map(async ([name,type]) => [
  '/' + name,{type:type + '; charset=utf-8',body:await readFile(join(source,name),'utf8')}
])));
for (const [name,type] of Object.entries({'manrope.woff2':'font/woff2','launch-poster.jpg':'image/jpeg','launch.mp4':'video/mp4'})) {
  assets['/' + name] = {type,binary:true,body:(await readFile(join(source,name))).toString('base64')};
}
const worker = await readFile(join(source,'worker.mjs'),'utf8');
await mkdir(join(output,'server'),{recursive:true});
await writeFile(join(output,'server','index.js'),worker.replace('/* SITE_ASSETS */ null', () => JSON.stringify(assets)));
