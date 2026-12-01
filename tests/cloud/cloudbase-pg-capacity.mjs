import assert from 'node:assert/strict';
const quote=v=>`'${String(v).replaceAll("'","''")}'`;
export function capacityId(prefix,kind,n){const base=`${prefix}_${kind}_${String(n).padStart(6,'0')}_`;return base+'x'.repeat(128-base.length);}
export function capacitySeedSql({prefix,merchantId}) {
  if(!/^cd1_[a-f0-9]{18}$/.test(prefix)||!/^[a-f0-9-]{36}$/.test(merchantId))throw Error('Invalid capacity ownership');
  const id=(kind,n)=>`${quote(prefix+'_'+kind+'_')}||pg_catalog.lpad((${n})::text,6,'0')||'_'||pg_catalog.repeat('x',${128-(prefix+'_'+kind+'_').length-7})`;
  const media=n=>id('m',n), item=(kind,n)=>id(kind,n),category=capacityId(prefix,'c',1);
  const module=(section,start,count)=>`pg_catalog.jsonb_build_object('enabled',true,'title',${quote(section)},'items',
    (SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id',${item(section,'i')},'title',pg_catalog.repeat('项',100),'description',pg_catalog.repeat('述',1000),
      'mediaIds',(SELECT pg_catalog.jsonb_agg(${media(`${start}+(i-1)*${count}+j`)} ORDER BY j) FROM pg_catalog.generate_series(1,${count}) j)) ORDER BY i) FROM pg_catalog.generate_series(1,30) i))`;
  // Every selected product is valid. Every referenced media ID is distinct;
  // actual bytes are exercised separately by the representative private test.
  return `DO $capacity$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM card_app.merchants WHERE id=${quote(merchantId)} AND name LIKE ${quote(prefix+'%')}) THEN RAISE EXCEPTION 'CAPACITY_OWNERSHIP_MISMATCH'; END IF;
 INSERT INTO card_app.merchant_media(id,merchant_id,kind,content_type,bytes,objects)
 SELECT ${media('n')},${quote(merchantId)},'image','image/png',67,pg_catalog.jsonb_build_object('main',pg_catalog.jsonb_build_object(
 'bucket','card-business-private','objectKey','business/v1/merchant/'||${quote(merchantId)}||'/'||(${media('n')})||'/main','contentType','image/png','bytes',67,'sha256',pg_catalog.repeat('a',64)))
 FROM pg_catalog.generate_series(1,181520) n;
 INSERT INTO card_app.catalog_terms(merchant_id,kind,id,name) VALUES(${quote(merchantId)},'category',${quote(category)},pg_catalog.repeat('类',40));
 INSERT INTO card_app.catalog_terms(merchant_id,kind,id,name)
 SELECT ${quote(merchantId)},'tag',${id('t','n')},pg_catalog.left(pg_catalog.translate(pg_catalog.md5(${quote(prefix)}||n::text)||pg_catalog.md5(n::text||'tag'),'0123456789abcdef','一二三四五六七八九甲乙丙丁戊己庚'),40) FROM pg_catalog.generate_series(1,30) n;
 INSERT INTO card_app.catalog_products(id,merchant_id,name,sku,description,category_id,media_ids,tag_ids,created_at)
 SELECT ${id('p','n')},${quote(merchantId)},pg_catalog.left(pg_catalog.repeat(pg_catalog.translate(pg_catalog.md5(n::text),'0123456789abcdef','一二三四五六七八九甲乙丙丁戊己庚'),4),100),
 pg_catalog.left(pg_catalog.repeat(pg_catalog.md5(n::text||'sku'),3),80),
 (SELECT pg_catalog.left(pg_catalog.string_agg(pg_catalog.translate(pg_catalog.md5(${quote(prefix)}||n::text||':'||j::text),'0123456789abcdef','一二三四五六七八九甲乙丙丁戊己庚'),'' ORDER BY j),1000) FROM pg_catalog.generate_series(1,32) j),
 ${quote(category)},(SELECT pg_catalog.jsonb_agg(${media('1520+(n-1)*9+j')} ORDER BY j) FROM pg_catalog.generate_series(1,9) j),
 (SELECT pg_catalog.jsonb_agg(${id('t','j')} ORDER BY j) FROM pg_catalog.generate_series(1,30) j),
 '2026-11-29T00:00:00Z'::timestamptz + n*interval '1 millisecond' FROM pg_catalog.generate_series(1,20000) n;
 UPDATE card_app.merchants SET profile=pg_catalog.jsonb_build_object('name',pg_catalog.repeat('名',100),'englishName',pg_catalog.repeat('A',100),
 'slogan',pg_catalog.repeat('标',160),'description',pg_catalog.repeat('述',1000),
 'intro',pg_catalog.jsonb_build_object('enabled',true,'title','简介','mediaIds',(SELECT pg_catalog.jsonb_agg(${media('n')} ORDER BY n) FROM pg_catalog.generate_series(1,20) n)),
 'services',${module('services',20,9)},'series',${module('series',290,20)},'cases',${module('cases',890,20)},'qualifications',${module('qualifications',1490,1)}),
 data_version=data_version+1 WHERE id=${quote(merchantId)};
END $capacity$;\n`;
}
export async function verifyCapacity({services,owner,store,merchantId,manifest,report,persist,onPublished,existingTemplateId=null,duringCommit}) {
  const categoryId=capacityId(manifest.prefix,'c',1),productIds=Array.from({length:20000},(_,i)=>capacityId(manifest.prefix,'p',i+1));
  const sections={intro:{selected:true}};
  for(const key of ['services','series','cases','qualifications'])sections[key]={itemIds:Array.from({length:30},(_,i)=>capacityId(manifest.prefix,key,i+1)),limit:null};
  const start=performance.now();
  const timings={};
  report.capacity={products:20000,publicAssets:181520,validSelectedProducts:20000,descriptionUtf16:1000,tagsPerProduct:30,mediaPerProduct:9,timings};
  const timed=async(name,fn)=>{report.capacityProgress=name;await persist?.();const began=performance.now();try{return await fn();}finally{timings[name]=performance.now()-began;await persist?.();}};
  try {
  const template=await timed('saveTemplate',()=>owner(()=>store.saveTemplate(merchantId,existingTemplateId,{name:'最大有效组合',sections,categories:[{categoryId,productIds,limit:null}]})));
  assert.equal(template.categories[0].productIds.length,20000);assert.equal(template.productCount,20000);
  const refreshed=await timed('refreshTemplate',()=>owner(()=>store.refreshTemplate(merchantId,template.id)));assert.equal(refreshed.productCount,20000);
  const detailed=await timed('getTemplate',()=>owner(()=>store.getTemplate(merchantId,template.id)));assert.deepEqual(detailed,refreshed);
  const listed=await timed('listTemplates',()=>owner(()=>store.listTemplates(merchantId)));assert.equal(listed.items.find(v=>v.id===template.id).productCount,20000);
  const preview=await timed('preview',()=>owner(()=>store.previewCard(merchantId,{name:'最大有效组合',sections,categories:[{categoryId,productIds,limit:null}]})));
  assert.equal(preview.productCount,20000);assert.equal(preview.assets.length,181520);
  const selected=await timed('selectedProducts',()=>owner(()=>store.listSelectedProducts(merchantId,categoryId,productIds)));assert.equal(selected.length,20000);
  assert.ok(selected.every(p=>p.description.length===1000&&p.mediaIds.length===9&&p.tagIds.length===30));
  const handle=await timed('prepare',()=>owner(()=>services.publicationControls.prepare(merchantId,template.id,'publish')));
  const commit=()=>owner(()=>services.publicationControls.runWithPublicationOperation(handle,()=>store.publishCard(merchantId,template.id)));
  const published=await timed('commit',()=>duringCommit?duringCommit(commit):commit());
  const card=await timed('publicRead',()=>services.runRequest({kind:'public'},()=>store.readPublishedCard(published.card)));
  assert.equal(card.productCount,20000);assert.equal(card.products.length,20000);assert.equal(card.assets.length,181520);
  assert.equal(new Set(card.assets.map(v=>v.id)).size,181520);assert.ok(card.products.every(v=>v.tagNames.length===30&&v.mediaIds.length===9));
  for(const [name,ms]of Object.entries(timings))assert.ok(ms<55000,`${name} exceeded the terminal request budget`);
  if(onPublished)await onPublished({templateId:template.id,published,card,timings});
  Object.assign(report.capacity,{templateId:template.id,revision:published.revision});
  return report.capacity;
  } finally {
    Object.assign(report.capacity,{elapsedMs:performance.now()-start,endNodeRssBytes:process.memoryUsage().rss,
      processLifetimeMaxNodeRssBytes:process.resourceUsage().maxRSS*1024,
      memoryMeasurement:'Node client process only; lifetime maximum is not a PostgreSQL server or capacity-only peak'});
    await persist?.();
  }
}
