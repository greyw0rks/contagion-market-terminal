import {copyFile,mkdir} from 'node:fs/promises';

const assets = ['index.html','app.js','investigation.js','capital-risk.js','cascade.mjs','styles.css','manrope.woff2','Manrope-LICENSE.txt','launch.mp4','launch-poster.jpg','evidence/orca-sol-usdc.json','evidence/orca-sol-usdc-audit.json','evidence/orca-liquidity.json','evidence/kamino-risk.json'];
const output = new URL('./public/',import.meta.url);
await mkdir(output,{recursive:true});
await mkdir(new URL('evidence/',output),{recursive:true});
await Promise.all(assets.map(file => copyFile(new URL(file,import.meta.url),new URL(file,output))));
