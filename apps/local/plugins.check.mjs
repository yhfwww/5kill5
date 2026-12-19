import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
import {join} from 'node:path';
import {readFileSync} from 'node:fs';
import {fixture} from './test-fixture.mjs';
import {unzip,unpack} from './server/plugin-archive.mjs';

process.env.FIVEKILL5_OFFLINE='1';
const fx=await fixture(),{chromium}=createRequire(import.meta.url)('playwright');
const browser=await chromium.launch({channel:'chrome',headless:true});
try{
  const root='dsh/profiles/web/',name='demo-plugin';
  fx.file(root+'package.json',JSON.stringify({dependencies:{[name]:'1.0.0'},dsh:{profile:{bundles:[name]}}}));
  fx.file(root+'node_modules/'+name+'/package.json',JSON.stringify({name,version:'1.0.0',dsh:{bundle:{patch:'patch.yml'}}}));
  fx.file(root+'node_modules/'+name+'/patch.yml','[]');
  await fx.manage('agents',{kind:'dsh',path:join(fx.root,'dsh')});
  await fx.manage('agents',{kind:'codex',path:join(fx.root,'codex')});
  const p=await browser.newPage({viewport:{width:1366,height:900}});
  const errors=[];
  p.on('pageerror',err=>errors.push(err.message));
  p.setDefaultTimeout(5000);
  const click=op=>p.locator('[data-action="'+op+'"]:visible').first().click();
  const submit=()=>p.locator('#modal button.primary').click();
  const has=str=>p.getByText(str,{exact:false}).first().waitFor();
  async function download(loc){
    const event=p.waitForEvent('download');
    await loc.click();
    return readFileSync(await (await event).path());
  }
  await p.goto(fx.app.url);
  await p.locator('[name=admin]').fill(fx.app.admin);
  await p.locator('[data-op=login] button').click();
  await click('tools');await click('lib-tool:plugins');await click('plug-enable');
  await has('未备份');await click('plug-plan:0');await submit();await has('已备份');
  const data=await download(p.getByText('导出 ZIP',{exact:true}).first());
  const pack=unzip(data,true);
  assert.equal(unpack(pack.get('rebuilt.tgz')).get('patch.yml').toString(),'[]');
  await click('plug-import');
  await p.locator('input[type=file]').setInputFiles({name:'test.zip',mimeType:'application/zip',buffer:data});
  await submit();await has('已校验并导入备份');
  await click('plug-skill');
  const skill=unzip(await download(p.locator('[data-action=plug-download]')));
  assert(skill.has('5kill5-dsh-plugin/SKILL.md'));
  await click('plug-grant');await submit();await has('FIVEKILL5_PLUGIN_TOKEN');await click('close');
  await click('plug-skill');await click('plug-revoke');await submit();await has('已撤销插件凭据');
  await p.setViewportSize({width:390,height:844});await has('已备份');
  assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await p.locator('[data-switch=agent]').selectOption({index:1});
  await has('全局规则');assert.equal(await p.locator('[data-action="lib-tool:plugins"]').count(),0);
  assert.deepEqual(errors,[]);
  console.log('PASS • DSH Web UI, backup, ZIP import/export, Skill, authorization, mobile and tool isolation');
}finally{await browser.close();await fx.close()}
