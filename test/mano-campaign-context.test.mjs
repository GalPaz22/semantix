import test from 'node:test';
import assert from 'node:assert/strict';
import { campaignMessage, originalMessage, pageProducts } from '../lib/mano-campaign-context.mjs';
import { priorCampaign, campaignLinks } from '../lib/mano-chat.mjs';

const link = 'https://www.manovino.co.il/JURASAV';
const first = 'תחשוב על קידום של כל היינות ' + link;
const product = '<a href="/shop/wines/france/domaine-frederic-lambert-aureus-vin-orange">אוראוס פרדריק למבר יין כתום 129</a>';
const html = '<nav><a href="/shop/wines/france/menu">תפריט</a></nav>' + product.repeat(2);
const load = async () => new Response(html, {headers:{'content-type':'text/html'}});
test('campaign and follow-up use actual bottles, preserving the displayed message', async () => {
  assert.deepEqual(pageProducts(html), ['אוראוס פרדריק למבר יין כתום']);
  const next = 'תחשוב על דרך לקדם אותם בחיפוש לקוחות';
  const context = priorCampaign(next,[{request:first},{request:next,status:'failed'}]);
  assert.deepEqual(context,[link]);
  for (const message of [first,next]) {
    const result = await campaignMessage(message,context.join(' '),load);
    assert.match(result,/אוראוס/);
    assert.equal(originalMessage(result),message);
  }
  assert.deepEqual(priorCampaign('מה חיפשו השבוע?', [{request:first}]),[]);
});
test('only fixed store landing pages, no redirects or tracking tokens', async () => {
  assert.deepEqual(campaignLinks(link+'?token=secret'),[link]);
  assert.deepEqual(campaignLinks('https://manovino.co.il.evil.org/test https://manovino.co.il@evil.org/test https://manovino.co.il/api/delete'),[]);
  let called;
  const result = await campaignMessage(first,'',async (url,opts)=>{called=[url,opts.redirect];throw Error()});
  assert.deepEqual(called,[link,'error']);
  assert.match(result,/לא חולצו/);
});
test('large pages stay in the Studio limit', async () => {
  const many = Array.from({length:100},(_,i)=>product.replace('aureus','aureus'+i)).join('');
  const result = await campaignMessage(first,'',()=>new Response(many,{headers:{'content-type':'text/html'}}));
  assert.ok(result.length<=2000);
  assert.match(result,/חלקית/);
});
test('campaign retry narrows to one group without requesting more drafts', async () => {
  const result = await campaignMessage(first,'',load,true);
  assert.match(result,/קבוצת מוצרים אחת/);
  assert.match(result,/אל תיצור טיוטות/);
  assert.equal(originalMessage(result),first);
});
