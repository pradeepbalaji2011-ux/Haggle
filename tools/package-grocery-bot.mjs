import { mkdir,copyFile,mkdtemp,writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join,resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
const out=await mkdtemp(join(tmpdir(),'haggle-bot-'));
for(const folder of ['server','tools'])await mkdir(join(out,folder));
for(const path of ['tools/grocery-bot.mjs','tools/grocery-browser.mjs','server/grocery-validation.js','tools/verify-grocery-bot.mjs'])
  await copyFile(path,join(out,path));
await copyFile('tools/grocery-bot.md',join(out,'README.md'));
const {scripts}=JSON.parse((await import('node:fs')).readFileSync('package.json','utf8'));
await writeFile(join(out,'package.json'),JSON.stringify({name:'haggle-grocery-bot',private:true,type:'module',
  scripts:Object.fromEntries(Object.entries(scripts).filter(([k])=>k.startsWith('grocery:'))),
  dependencies:{playwright:'^1.51.0'}},null,2));
execFileSync('zip',['-q','-r',resolve('public/downloads/haggle-grocery-bot.zip'),'README.md','package.json','tools','server'],{cwd:out});
