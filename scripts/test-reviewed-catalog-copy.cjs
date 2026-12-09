const assert=require('node:assert/strict'),h=require('./lib/rentalTestHarness.cjs'),fs=require('node:fs'),ts=require('typescript');
process.env.ADMIN_TOKEN='catalog-copy-fixture-admin';
const {deriveSpecs,deriveItemType,categoryFor,COMPLEMENTS}=h.load('convex/lib/taxonomy.ts');
for(const title of [
 'Anker Nebula 4K Laser Projector | Portable Battery Powered Smart Cinema',
 'Anker Nebula 4K Laser Projector + Projection Screen | Portable Battery Powered',
 'Anker Nebula 4K Laser Projector + Projection Screen + 2× JBL PartyBox Speakers |',
 'NEBULA Projector, Tripod Screen and 2× JBL PartyBox',
 'NEBULA battery-powered projector',
 'ViewSonic Projector · Enquiry Only',
]){assert.equal(deriveItemType(title),'projector',title);assert.equal(categoryFor(title),'Projectors',title);assert.equal(deriveSpecs(title,'projector').batteryType,null,'Projector power must not be inferred from wording');}
for(const [title,type] of [
 ['Projector stand for NEBULA','accessory'],['Tripod for NEBULA projector','tripod'],
 ['Replacement battery for NEBULA projector','battery'],['Projector lens for Epson','lens'],
 ['NEBULA projector remote control','accessory'],['Anker NEBULA projector carry case','accessory'],
 ['JBL PartyBox speaker with projector','speaker'],['Anker power station for NEBULA projector','battery'],
])assert.equal(deriveItemType(title),type,title);
for(const [title,type] of [
 ['DJI mic 2 audio microphone recorder wireless receiver transmitter system + 2x','wireless-mic'],
 ['DJI Mic wireless recorder with two transmitters','wireless-mic'],
 ['Zoom H5 field recorder + DJI mic wireless kit','recorder'],
 ['DJI Mic 2 charging case','accessory'],
])assert.equal(deriveItemType(title),type,title);
assert.deepEqual(COMPLEMENTS.projector,['speaker'],'Do not infer a compatible power bank or camera battery');
for(const [title,includesLens] of [
 ['Blackmagic PYXIS 6K Basic Camera Kit',false],
 ['Blackmagic PYXIS 6K Advanced V-Mount Camera Kit',false],
 ['Blackmagic PYXIS 6K with Canon EF Zoom Pair',true],
 ['Blackmagic PYXIS 6K Documentary Kit with Canon Zooms',true],
 ['Blackmagic PYXIS 6K with 25mm, 50mm and 75mm Cine Primes',true],
 ['Blackmagic PYXIS 6K Production Kit with Cine Lens Set',true],
 ['Blackmagic Pyxis 6K Cinema Camera Basic Set | Modular 6K RAW ProRes Body + PL/EF',false],
 ['Blackmagic PYXIS 6K EF/PL adapter kit',false],
 ['Blackmagic PYXIS 6K PL / EF adapter kit',false],
]){
 const specs=deriveSpecs(title,'camera-body');
 assert.equal(specs.mount,null,'Kit lenses/adapters must not establish the physical camera mount: '+title);
 assert.equal(specs.batteryType,'BP-U');assert.equal(specs.coverage,'ff');
 assert.equal(specs.includesLens,includesLens);assert.equal(specs.hasAutofocus,null);
}
for(const [variant,mount] of [['EF','EF'],['PL','PL'],['L-Mount','L']])assert.equal(deriveSpecs('Blackmagic PYXIS 6K '+variant,'camera-body').mount,mount);
assert.equal(deriveSpecs('Canon EF zoom lens for Blackmagic PYXIS 6K','lens').mount,'EF','Camera rule must not replace a lens mount');
const copy=h.load('convex/rentalContents.ts'),catalog=h.load('convex/catalog.ts'),{catalogCopyFingerprint}=h.load('shared/catalogCopy.ts');
const {listingRentalImages}=h.load('convex/lib/catalogImages.ts');
const originalTitle='Fixture camera kit | Search tags: studiofixturealias';
const listing=h.put('listings',{slug:'copy-fixture',title:originalTitle,hyggloProductId:100,category:'Cameras',components:[{inventoryUnitId:'inventory_units-fixture',qty:1}],active:true,pricing:{daily:50},depositAmount:1000,sourceImages:['https://fixture.invalid/image.jpg'],knowledge:{summary:'Old summary'}});
h.put('inventory_units',{_id:'inventory_units-fixture',rmv2ItemId:'fixture-camera',sku:'mi-fixture-camera',name:'Fixture camera',quantityOwned:1,replacementCost:1000,active:true});
const original={price:structuredClone(listing.pricing),deposit:listing.depositAmount,components:structuredClone(listing.components),images:structuredClone(listing.sourceImages)},contents={included:['1x Camera','2x Batteries'],optional:['Tripod on request'],excluded:['Standard USB charging lead'],notes:['Collect at the agreed time.'],status:'documented',sources:[{account:'diogo',productId:200,url:'https://hygglo.com/uk/i/fixture-camera-kit',checkedAt:Date.now(),excerpt:'In this kit:\n- 1x Camera\n- 2x Batteries\nTripod on request. Standard USB charging lead is not included.'}]};
const reviewedCopy={title:'Reviewed fixture camera kit',expectedFingerprint:catalogCopyFingerprint(listing),description:'A camera hire kit with the two listed batteries. Choose your dates to check live stock.',knowledge:{summary:'Camera kit with two batteries.',features:['Camera body','Two batteries'],limits:[],bestFor:['Video production'],tips:[],pairsWith:[]},review:{sourceAccount:'diogo',sourceProductId:200,identityReview:'Matched the exact camera kit and battery quantity against the seller offer.',firstFactReview:'Read the complete seller description and retained only explicit inclusions.',secondFactReview:'Reviewed again for different kits, duplicate accessories and charging exclusions.'}};
const args={token:process.env.ADMIN_TOKEN,requestId:'reviewed-catalog-copy-fixture-01',items:[{productId:100,listingTitle:listing.title,contents,reviewedCopy}]},ctx={db:h.db};
(async()=>{
 const imageInput={items:[{slug:listing.slug,r2Images:['https://assets.example/verified-camera.jpg']}]};
 await assert.rejects(catalog.applyR2Images.handler(ctx,{...imageInput,token:'foreign'}),/unauthorized/);
 assert.equal(listing.r2Images,undefined,'An unauthorized image caller cannot change the catalogue');
 await catalog.applyR2Images.handler(ctx,{...imageInput,token:process.env.ADMIN_TOKEN});
 assert.deepEqual(listing.r2Images,imageInput.items[0].r2Images);
 const sourcePictures=structuredClone(listing.sourceImages);
 assert((await catalog.getListingBySlug.handler(ctx,{slug:listing.slug})).gallery.includes(sourcePictures[0]),'Normal galleries retain their source photos');
 await catalog.applyR2Images.handler(ctx,{token:process.env.ADMIN_TOKEN,items:[{...imageInput.items[0],replaceGallery:true}]});
 assert.deepEqual((await catalog.getListingBySlug.handler(ctx,{slug:listing.slug})).gallery,imageInput.items[0].r2Images,'Reviewed pictures exclude incorrect legacy variants from public output');
 assert.deepEqual(listingRentalImages(listing),imageInput.items[0].r2Images,'Rental cards use the exact reviewed real-product photos shown in the public gallery');
 assert.deepEqual(listing.sourceImages,sourcePictures,'Original pictures are retained privately');

 await assert.rejects(catalog.applyR2Images.handler(ctx,{token:process.env.ADMIN_TOKEN,items:Array.from({length:101},()=>imageInput.items[0])}),/batch limit/);
 await assert.rejects(copy.apply.handler(ctx,{...args,token:'foreign'}),/Unauthorized/);
 await assert.rejects(copy.apply.handler(ctx,{...args,requestId:undefined}),/stable publishing/);
 await assert.rejects(copy.apply.handler(ctx,{...args,items:[{...args.items[0],reviewedCopy:{...reviewedCopy,review:{...reviewedCopy.review,secondFactReview:''}}}]}),/Both fact reviews/);
 const changed=structuredClone(args);changed.items[0].reviewedCopy.expectedFingerprint='stale';await assert.rejects(copy.apply.handler(ctx,changed),/kit identity changed/);
 const wrong=structuredClone(args);wrong.items[0].reviewedCopy.review.sourceProductId=300;await assert.rejects(copy.apply.handler(ctx,wrong),/attached seller evidence/);
 assert.equal(listing.description,undefined);assert.equal((h.tables.get('catalog_copy_batches')??[]).length,0);
 assert.equal((await copy.apply.handler(ctx,args)).updated,1);assert.equal((await copy.apply.handler(ctx,args)).replayed,true);assert.equal(h.tables.get('catalog_copy_batches').length,1);
 await assert.rejects(copy.apply.handler(ctx,{token:process.env.ADMIN_TOKEN,items:[{productId:100,listingTitle:listing.title,contents}]}),/unreviewed contents import/);
 await assert.rejects(h.load('convex/sync.ts').applyKnowledge.handler(ctx,{token:process.env.ADMIN_TOKEN,items:[{id:listing._id,knowledge:{summary:'Unreviewed title-only claims'}}]}),/source-backed review/);
 const retry=structuredClone(args);retry.items[0].reviewedCopy.description+=' Changed.';await assert.rejects(copy.apply.handler(ctx,retry),/different particulars/);
 assert.deepEqual(listing.pricing,original.price);assert.equal(listing.depositAmount,original.deposit);assert.deepEqual(listing.components,original.components);assert.deepEqual(listing.sourceImages,original.images);
 const view=await catalog.getListingBySlug.handler(ctx,{slug:listing.slug});assert.equal(view.title,reviewedCopy.title);assert.equal(listing.copyReview.sourceTitle,originalTitle);assert.equal(view.description,reviewedCopy.description);assert.deepEqual(view.rentalContents.included,contents.included);
 const aliasMatches = () => catalog.listListings.handler(ctx, { search: 'studiofixturealias', category: 'Cameras' });
 const [aliasCard]=await aliasMatches();
 assert.equal(aliasCard._id,listing._id,'A source search tag remains searchable immediately after applying reviewed copy');
 assert.equal(aliasCard.title,reviewedCopy.title);
 assert(!JSON.stringify(aliasCard).includes('studiofixturealias'),'The alias remains private to search matching');
 const code=ts.transpileModule(fs.readFileSync('src/components/booking/RentalContentsList.tsx','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText,m={exports:{}};new Function('require','module','exports',code)(name=>name.endsWith('shared/rentalContents')?require('../shared/rentalContents'):require(name),m,m.exports);
 const html=require('react-dom/server').renderToStaticMarkup(require('react').createElement(m.exports.RentalContentsList,{listing:view}));for(const text of ['What’s included','1x Camera','2x Batteries','Optional','Tripod on request','Not included','Standard USB charging lead'])assert(html.includes(text),text);
 const safe=require('react-dom/server').renderToStaticMarkup(require('react').createElement(m.exports.RentalContentsList,{listing:{rentalContents:{...contents,included:['<script>alert(1)</script>']}}}));assert(!safe.includes('<script>'));
 const unknown=require('react-dom/server').renderToStaticMarkup(require('react').createElement(m.exports.RentalContentsList,{listing:{category:'Cameras'}}));assert(unknown.includes('confirm the supplied accessories'));assert(!unknown.includes('2x Batteries'));
 const sync=h.load('convex/sync.ts'),source={copySourceFingerprint:'v1:'+'a'.repeat(64),hyggloProductId:100,slug:listing.slug,title:originalTitle,category:'Cameras',itemType:'camera-body',sizeScore:1,weightKg:1,sourceImages:original.images,pricing:original.price,depositAmount:1000,minimumRentalDays:1,unavailableDates:[],stockMappingStatus:'complete',stockComponents:[{masterItemId:'fixture-camera',name:'Fixture camera',qty:1,quantityOwned:1,replacementCost:1000,active:true}]};
 await sync.applyCatalog.handler(ctx,{items:[source]});
 assert.equal(listing.title,reviewedCopy.title,'unchanged source cannot restore an unreviewed title');assert.equal(listing.description,reviewedCopy.description);assert.deepEqual(listing.rentalContents.included,contents.included);assert.equal(listing.pricing.daily,45,'reviewed-copy sync applies the current 10% reduction to the renter-visible price');
 const repaired={...source,stockComponents:[...source.stockComponents,{masterItemId:'reviewed-supplied-card',name:'Supplied card',qty:1,quantityOwned:3,replacementCost:30,active:true}]};
 await sync.applyCatalog.handler(ctx,{items:[repaired]});assert.equal(listing.title,reviewedCopy.title);assert.equal(listing.description,reviewedCopy.description,'A stock-mapping repair with unchanged seller title/description must preserve reviewed copy');assert.equal(listing.pricing.daily,45,'repeated reviewed-copy sync preserves the reduced rate without compounding');assert.equal(listing.components.length,2,'Corrected stock still reaches real availability');assert.deepEqual(listing.reviewedImageUrls,imageInput.items[0].r2Images,'Verified stock repairs preserve reviewed pictures');
 const savedReview = structuredClone(listing.copyReview);
 listing.copyReview = { ...reviewedCopy.review, reviewedAt: savedReview.reviewedAt, sourceFingerprint: source.copySourceFingerprint };
 assert.deepEqual(await aliasMatches(),[],'An older review without the original title cannot guess its aliases');
 await sync.applyCatalog.handler(ctx,{items:[repaired]});
 assert.equal(listing.copyReview.sourceTitle, originalTitle,'The identical reviewed source digest allows the original title to be restored from authenticated sync');
 assert.equal((await aliasMatches())[0].title, reviewedCopy.title,'Restoring a legacy alias keeps the reviewed public title');
 await sync.applyCatalog.handler(ctx,{items:[{...repaired,copySourceFingerprint:'v1:'+'b'.repeat(64)}]});assert.equal(listing.copyReview,undefined);assert.equal(listing.description,undefined);assert.equal(listing.rentalContents,undefined,'A genuine seller contents change under the same title invalidates old facts');assert.deepEqual(listing.reviewedImageUrls,[]);assert.deepEqual((await catalog.getListingBySlug.handler(ctx,{slug:listing.slug})).gallery,[],'Changed offers cannot fall back to old reviewed or legacy pictures');
 listing.copyReview={...reviewedCopy.review,reviewedAt:1,sourceTitle:source.title};listing.title=reviewedCopy.title;listing.description=reviewedCopy.description;listing.rentalContents=contents;
 await sync.applyCatalog.handler(ctx,{items:[{...source,title:'Source changed camera configuration'}]});
 assert.equal(listing.title,'Source changed camera configuration');assert.equal(listing.copyReview,undefined);assert.equal(listing.description,undefined);assert.equal(listing.rentalContents,undefined);
 assert.deepEqual(await aliasMatches(),[],'An updated seller offer cannot inherit an old search alias');
 const projector=h.put('listings',{slug:'projector-fixture',hyggloProductId:101,title:'NEBULA Projector Fixture',itemType:'battery',category:'Power',isPackage:false,sizeScore:2,weightKg:1.5,pricing:{daily:30},depositAmount:100,components:[],stockMappingStatus:'not_owned',specs:{includesLens:false},active:true});
 await sync.applyCatalog.handler(ctx,{items:[{...source,hyggloProductId:101,slug:projector.slug,title:projector.title,itemType:'projector',category:'Projectors',sizeScore:4,weightKg:8,pricing:projector.pricing,depositAmount:100,stockComponents:[],stockMappingStatus:'not_owned'}]});
 assert.equal(projector.itemType,'projector');assert.equal(projector.category,'Projectors');assert.equal(projector.sizeScore,2);assert.equal(projector.weightKg,1.5);assert.equal(projector.pricing.daily,27,'the £30 existing visible projector rate gets the 10% reduction and whole-pound ceiling');assert.deepEqual(projector.components,[]);assert.equal(projector.stockMappingStatus,'not_owned');
 await verifyTitleOnlyPublication(ctx,sync,source);
 console.log('PASS reviewed-copy publishing → RMv2 sync → public listing/UI: revised policy prices survive sync without compounding; stock, original photos and rentals stay intact. Synthetic data only.');
})().catch(e=>{console.error(e);process.exitCode=1});

async function verifyTitleOnlyPublication(ctx,sync,template) {
 const { createHash } = require('node:crypto');
 const sources = [
  [201, 'Nanlite FC500B FC 500B Bi Color LED Video Light | Stand Studio Light Monitor', 'Nanlite FC500B Bi-Colour LED Light Kit', 'Lighting', 'studio light monitor', 'The Nanlite FC500B is the light being offered.'],
  [202, '2x Nanlite 500B + 300 Bi Color LED Video Light | Stands Studio Light Monitor', 'Nanlite Three-Light Kit with 2× 500 Bi-Colour Lights and Forza 300', 'Lighting', 'studio light monitor', 'Two Nanlite 500 bi-colour lights and one Forza 300.'],
  [203, 'Sony 24-70mm f2.8 GM Zoom Lens | E Mount Mirrorless Lens Aputure Nanlite Camera', 'Sony FE 24–70mm f/2.8 GM Zoom Lens', 'Lenses', 'aputure nanlite camera', 'The lens is the original Sony FE 24–70mm f/2.8 GM.'],
  [204, 'Atomos Ninja V NinjaV 5 Ninja5 4K Monitor Recorder 1TB SSD Video Camera', 'Atomos Ninja V 5-inch 4K Monitor Recorder with 1TB SSD', 'Monitors', 'ninjav 5 ninja5', 'The monitor is an Atomos Ninja V, supplied with a 1TB SSD.'],
 ];
 const items = sources.map(([productId, name, , category, , description]) => ({
  ...template, hyggloProductId:productId, slug:`reviewed-title-fixture-${productId}`, title:name, category, itemType:deriveItemType(name),
  copySourceFingerprint:`v1:${createHash('sha256').update(JSON.stringify([1,'dbcinema',productId,name,description])).digest('hex')}`,
  ...(productId===202?{marketingOnly:true,marketingOnlyMode:'manual',marketingOnlyUpdatedAt:100,stockMappingStatus:'not_owned',stockComponents:[]} : {}),
 }));
 await sync.applyCatalog.handler(ctx,{items,fingerprint:'fixture-title-source-first'});
 const rows = items.map(item=>h.tables.get('listings').find(row=>row.hyggloProductId===item.hyggloProductId));
 const facts = {included:[],optional:[],excluded:[],notes:['Packing list still under review.'],status:'unknown',sources:[]};
 rows[0].rentalContents = facts;
 rows[0].description = 'Existing catalogue description.';
 const identity = row => ({id:row._id,slug:row.slug,category:row.category,itemType:row.itemType,components:row.components,pricing:row.pricing,minimumRentalDays:row.minimumRentalDays,marketingOnly:row.marketingOnly,stockMappingStatus:row.stockMappingStatus,contents:row.rentalContents,description:row.description,knowledge:row.knowledge,images:row.sourceImages});
 const before = rows.map(row=>structuredClone(identity(row)));
 const productIds = sources.map(([id])=>id);
 await assert.rejects(copy.titleReviewTargets.handler(ctx,{token:'foreign',productIds}),/unauthorized/i);
 const targets = await copy.titleReviewTargets.handler(ctx,{token:process.env.ADMIN_TOKEN,productIds});
 assert.deepEqual(targets.map(target=>target.sourceFingerprint),items.map(item=>item.copySourceFingerprint));
 assert(!JSON.stringify(targets).includes('Existing catalogue description.'),'The publishing snapshot is opaque');
 const updates = sources.map(([productId,name,title,,,description],i)=>({
  productId,title,expectedFingerprint:targets[i].expectedFingerprint,
  source:{productId,title:name,description,url:`https://hygglo.com/uk/i/fixture-title-${productId}`,checkedAt:Date.now()},
  identityReview:'Checked the exact product on the same seller record.',
  firstFactReview:'Confirmed each name and model against the seller wording.',
  secondFactReview:'Excluded unrelated search terms and unconfirmed accessories.',
 }));
 const publish = {token:process.env.ADMIN_TOKEN,requestId:'reviewed-title-fixture-request',items:updates};
 await assert.rejects(copy.applyTitles.handler(ctx,{...publish,token:'foreign'}),/unauthorized/i);
 const wrongSource = structuredClone(publish);wrongSource.items[3].source.description += ' changed';
 await assert.rejects(copy.applyTitles.handler(ctx,wrongSource),/current seller record/);
 assert.deepEqual(rows.map(row=>row.title),sources.map(([,name])=>name),'Stale evidence anywhere in a batch leaves all four titles untouched');
 assert.equal((await copy.applyTitles.handler(ctx,publish)).updated,4);
 assert.equal((await copy.applyTitles.handler(ctx,publish)).replayed,true);
 await assert.rejects(copy.applyTitles.handler(ctx,{...publish,requestId:'reviewed-title-stale-snapshot'}),/kit identity changed/);
 const changedReplay = structuredClone(publish);changedReplay.items[2].title += ' Kit';
 await assert.rejects(copy.applyTitles.handler(ctx,changedReplay),/different particulars/);
 assert.deepEqual(rows.map(identity),before);
 assert.deepEqual(rows.map(row=>row.copyReview.sourceTitle),sources.map(([,name])=>name));
 for(let i=0;i<rows.length;i++){
  const [,,title,category,legacyTerm]=sources[i];
  const current=await catalog.getListingBySlug.handler(ctx,{slug:rows[i].slug});
  const cards=await catalog.listListings.handler(ctx,{search:legacyTerm,category});
  assert.equal(current.title,title);
  assert.equal(cards.find(card=>card._id===rows[i]._id)?.title,title,'Original search wording locates the concise public title');
  assert(!JSON.stringify(current).includes(rows[i].copyReview.sourceTitle),'Original title is private to search matching');
 }
 await sync.applyCatalog.handler(ctx,{items,fingerprint:'fixture-title-source-replayed'});
 assert.deepEqual(rows.map(row=>row.title),sources.map(([,,title])=>title));
 assert.deepEqual(rows.map(identity),before,'An unchanged authenticated sync preserves both renamed offers and operational data');

 const monitor = rows[3];
 const sourceReview = updates[3].source;
 const documented = { ...facts, included:['Atomos Ninja V','1TB SSD'],status:'documented',sources:[{
  account:'dbcinema',productId:monitor.hyggloProductId,url:sourceReview.url,checkedAt:sourceReview.checkedAt,excerpt:sourceReview.description,
 }] };
 await copy.apply.handler(ctx,{token:publish.token,requestId:'reviewed-title-plus-copy-fixture',items:[{
  productId:monitor.hyggloProductId,listingTitle:monitor.title,contents:documented,
  reviewedCopy:{...reviewedCopy,title:undefined,expectedFingerprint:catalogCopyFingerprint(monitor),review:{...reviewedCopy.review,sourceAccount:'dbcinema',sourceProductId:monitor.hyggloProductId}},
 }]});
 assert.equal(monitor.copyReview.titleOnly,undefined);
 const oldBody = structuredClone(identity(monitor));
 const [monitorTarget] = await copy.titleReviewTargets.handler(ctx,{token:publish.token,productIds:[monitor.hyggloProductId]});
 await copy.applyTitles.handler(ctx,{token:publish.token,requestId:'reviewed-title-only-with-copy-fixture',items:[{
  ...updates[3],title:'Atomos Ninja V 4K Monitor Recorder with 1TB SSD',expectedFingerprint:monitorTarget.expectedFingerprint,
 }]});
 assert.deepEqual(identity(monitor),oldBody,'Retitling a fully reviewed listing keeps its reviewed body and inventory');
 assert.equal(monitor.copyReview.titleOnly,undefined,'An independent title review cannot replace the full copy review');
 const changed = items.map((item,i)=>i===0?{...item,title:'Nanlite FC300B LED Light',copySourceFingerprint:`v1:${'b'.repeat(64)}`}:item);
 await sync.applyCatalog.handler(ctx,{items:changed,fingerprint:'fixture-title-source-changed'});
 assert.equal(rows[0].copyReview,undefined);
 assert.equal(rows[0].title,changed[0].title);
 assert.equal(rows[0].description,before[0].description,'A title-only review never claims ownership of an independent description');
}
