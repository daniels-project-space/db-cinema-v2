const assert=require('node:assert/strict'),fs=require('node:fs'),ts=require('typescript');
const h=require('./lib/rentalTestHarness.cjs');
const discovery=h.load('convex/catalog.ts').discovery;
const { default: loadConfig } = require('next/dist/server/config');
const { PHASE_PRODUCTION_BUILD } = require('next/constants');
(async()=>{
 const nextConfig=await loadConfig(PHASE_PRODUCTION_BUILD,process.cwd(),false);
 const redirects=await nextConfig.redirects();
 assert.deepEqual(redirects.find(redirect=>redirect.source==='/how-it-works%5C'),{source:'/how-it-works%5C',destination:'/how-it-works',permanent:true},'A malformed backslash URL must redirect before Next.js tries to resolve it as a route');
 let reads=0;
 const source=[{_id:'owned',active:true,slug:'owned-kit',title:'Owned kit',category:'Cameras',components:[{inventoryUnitId:'unit',qty:1}],stockMappingStatus:'complete',_creationTime:100,copyReview:{reviewedAt:200},r2Images:['https://images.example/owned.jpg']},{_id:'marketing',active:true,slug:'marketing',title:'Marketing only',category:'Cameras',marketingOnly:true,_creationTime:100},{_id:'hidden',active:true,suppressed:true,slug:'hidden',title:'Hidden',category:'Cameras',_creationTime:100},{_id:'unbookable',active:true,slug:'unbookable',title:'Unbookable',category:'Cameras',components:[],stockMappingStatus:'complete',_creationTime:100}];
 const db={query(table){assert.equal(table,'listings');reads++;return {withIndex(name,select){assert.equal(name,'by_active');select({eq(k,v){assert.equal(k,'active');assert.equal(v,true)}});return {async paginate(opts){assert.equal(opts.numItems,200);return {page:source,isDone:false,continueCursor:'next-page'}}}}}}};
 source.push({...source[0],_id:'unresolved',slug:'unresolved',stockMappingStatus:'incomplete'});
 const result=await discovery.handler({db},{paginationOpts:{numItems:200,cursor:null}});
 assert.deepEqual(result,{page:[{slug:'owned-kit',title:'Owned kit',category:'Cameras',image:'https://images.example/owned.jpg',lastModified:200}],isDone:false,continueCursor:'next-page'});
 await assert.rejects(()=>discovery.handler({db},{paginationOpts:{numItems:201,cursor:null}}),/limit/);assert.equal(reads,1);
 for(const row of source)h.put('listings',row);
 assert.equal((await h.load('convex/catalog.ts').getListingBySlug.handler({db:h.db},{slug:'owned-kit'})).bookable,true);
 assert.equal((await h.load('convex/catalog.ts').getListingBySlug.handler({db:h.db},{slug:'unresolved'})).bookable,false);
 const offers=h.load('convex/catalog.ts').discoveryOffers;
 const live=h.put('listings',{active:true,slug:'fx3-live',title:'Sony FX3 Body',category:'Cameras',itemType:'camera-body',specs:{mount:'E'},pricing:{daily:50},quietDeal:10,components:[{inventoryUnitId:'fx3-unit',qty:1}],stockMappingStatus:'complete',rentalContents:{included:['FX3 body','Battery'],optional:['XLR handle'],excluded:[],notes:[],status:'documented',sources:[{account:'private-fixture',productId:1,url:'https://fixture.invalid',checkedAt:1}]}});
 h.put('listings',{active:true,slug:'fx3-marketing',title:'Sony FX3 Marketing',category:'Cameras',pricing:{daily:20},marketingOnly:true});
 h.put('listings',{active:true,slug:'fx3-unmapped',title:'Sony FX3 Unmapped',category:'Cameras',pricing:{daily:30},stockMappingStatus:'incomplete'});
 assert.deepEqual(await offers.handler({db:h.db},{slugs:['unbookable']}),[],'Public price comparisons exclude records labelled complete that carry no physical units');
 assert.deepEqual(await offers.handler({db:h.db},{slugs:['fx3-live','fx3-marketing','fx3-unmapped']}),[{slug:'fx3-live',title:live.title,category:'Cameras',image:null,daily:50,minimumRentalDays:1,included:['FX3 body','Battery'],needsConfirmation:false,optionalAvailable:true,lensMount:'E'}],'Legacy Quiet Deal data never reduces or leaks into public offers');
 const publicCard=(await h.load('convex/catalog.ts').getListingBySlug.handler({db:h.db},{slug:'fx3-live'}));
 assert.equal(publicCard.pricing.daily,50);assert(!Object.hasOwn(publicCard,'quietDeal'),'Public cards no longer expose the retired discount mechanic');
 await h.db.patch(live._id,{inventoryFacts:{version:1,owned:true,reviewRequired:true,contents:['Owner-confirmed FX3'],optionalContents:[]}});
 const [partial]=await offers.handler({db:h.db},{slugs:['fx3-live']});assert.deepEqual(partial.included,['Owner-confirmed FX3']);assert.equal(partial.needsConfirmation,true);assert.equal(partial.lensMount,null,'Unreviewed kit metadata must not be presented as a verified mount');assert(!JSON.stringify(partial).includes('private-fixture'),'Seller source metadata stays out of discovery offers');
 await h.db.patch(live._id,{marketingOnly:true});assert.deepEqual(await offers.handler({db:h.db},{slugs:['fx3-live']}),[],'A marketing-only change removes an offer immediately');
 await assert.rejects(()=>offers.handler({db:h.db},{slugs:Array.from({length:25},(_,i)=>`slug-${i}`)}),/Invalid/);
 const selectSlugs=h.load('src/lib/discoveryOfferSelection.ts').discoveryOfferSlugs;
 assert.equal(selectSlugs(Array.from({length:10000},(_,index)=>({slug:`large-${index}`}))).length,24,'Catalogue growth cannot increase per-page offer reads');
 assert.deepEqual(selectSlugs([{slug:'same'},{slug:'same'},{slug:'other'}]),['same','other']);
 const cameraPage=fs.readFileSync('src/components/LiveHirePrices.tsx','utf8'),cameraDesign=fs.readFileSync('src/components/CameraHirePage.tsx','utf8');
 assert(cameraPage.includes('api.catalog.discoveryOffers')&&cameraPage.includes('discoveryOfferSlugs(rows)')&&cameraDesign.includes('.slice(0, 6)')&&cameraDesign.includes('/gear?cat=Cameras'),'The public offer read and featured selection are both bounded, and the page links to the full camera catalogue');
 const cameraRows=Array.from({length:10000},(_,index)=>({slug:`camera-${String(index).padStart(5,'0')}`,title:`Camera ${index}`,category:'Cameras',active:true,stockMappingStatus:'complete',components:index===2?[]:[{inventoryUnitId:`unit-${index}`,qty:1}],...(index===1?{marketingOnly:true}:{})}));
 const limits=[];const cameraDb={query(table){assert.equal(table,'listings');return{withIndex(name,select){if(name==='by_active_itemType'){const filter={eq(){return this;}};select(filter);return {take:async limit=>{assert.equal(limit,65);return[]}};}assert.equal(name,'by_category_slug');let after='';const index={eq(key,value){assert.equal(key,'category');assert.equal(value,'Cameras');return index},gt(key,value){assert.equal(key,'slug');after=value;return index}};select(index);return{async take(limit){limits.push(limit);return cameraRows.filter(row=>row.slug>after).slice(0,limit)}}}}}};
 const directory=h.load('convex/catalog.ts').discoveryCameraPage;
 const first=await directory.handler({db:cameraDb},{});assert.equal(first.page.length,46);assert.equal(first.nextAfter,'camera-00047');assert(!first.page.some(row=>row.slug==='camera-00001'||row.slug==='camera-00002'),'The hire directory matches the bookability requirements of the rest of public discovery');
 const second=await directory.handler({db:cameraDb},{after:first.nextAfter});assert.equal(second.page[0].slug,'camera-00048');assert.equal(second.nextAfter,'camera-00095');assert.deepEqual(limits,[49,49],'Each directory page reads at most 49 indexed rows regardless of catalogue size');
 const stale=await directory.handler({db:cameraDb},{after:'camera-00047-deleted'});assert.equal(stale.page[0].slug,'camera-00048','A deleted anchor remains a safe lexical continuation');
 for (let index=96;index<146;index++) cameraRows[index].active=false;
 const hiddenRange=await directory.handler({db:cameraDb},{after:'camera-00095'});
 assert.equal(hiddenRange.page[0]?.slug,'camera-00146','A stretch of archived listings does not create an empty camera directory page');
 assert(hiddenRange.nextAfter, 'The directory still offers an indexed continuation after skipping archived listings');
 for (let index=200;index<350;index++) cameraRows[index].suppressed=true;
 const countBefore=limits.length;
 const longHiddenRange=await directory.handler({db:cameraDb},{after:'camera-00199'});
 assert.deepEqual(longHiddenRange,{page:[],nextAfter:'camera-00343'},'A long hidden range returns a forward-only continuation');
 assert.deepEqual(limits.slice(countBefore),[49,49,49],'Outlier catalogues stay within a fixed indexed read budget');
 assert.equal((await directory.handler({db:cameraDb},{after:longHiddenRange.nextAfter})).page[0].slug,'camera-00350');
 await assert.rejects(()=>directory.handler({db:cameraDb},{after:'invalid/position'}),/Invalid/);
 const categories=h.load('src/lib/hireCategories.ts').HIRE_CATEGORIES;
 assert.equal(categories.length,6);assert.equal(new Set(categories.map(c=>c.slug)).size,6);
 const departments=['Cameras','Lenses','Lighting','Audio','Sound & DJ','Drones','Grip','Stabilizers','Monitors','Power','Accessories','Packages','Projectors'].map(name=>({name}));
 const gearSearchIntent=h.load('src/lib/gearSearchIntent.ts').gearSearchIntent;
 const remusIntent=gearSearchIntent('Blazar Remus',departments);
 assert.deepEqual(remusIntent,{categories:['Lenses'],search:'blazar remus',categoryOnly:false});
 assert.deepEqual(gearSearchIntent('Remus lenses',departments),{categories:['Lenses'],search:'remus',categoryOnly:false});
 assert.deepEqual(gearSearchIntent('Sony FX3',departments).categories,['Cameras']);
 for(const [query,term] of [['Sony zoom lenses','zoom'],['Sony primes','prime']]){
   assert.deepEqual(gearSearchIntent(query,departments),{categories:['Lenses'],search:`sony ${term}`,categoryOnly:false},`${query} retains the lens type instead of returning every Sony lens`);
 }
 const remusTitles=['Blazar Remus 100mm T2.8 1.5× Anamorphic Lens','Blazar Remus 65mm T2 1.5× Anamorphic Lens','Blazar Remus 45mm T2 1.5× PL Anamorphic Lens','Blazar Remus 45mm, 65mm and 100mm Anamorphic Lens Set','BLAZAR Remus 33mm T1.8 · 1.5× Anamorphic Prime','Blazar Remus 1.5× Anamorphic Four-Lens Set · PL','Blackmagic Cinema Camera 6K Full Frame · BLAZAR Remus Anamorphic Kit'];
 const searchRows=remusTitles.map((title,index)=>({_id:`remus-${index}`,active:true,slug:`remus-${index}`,title,category:index===6?'Cameras':'Lenses',itemType:index===6?'camera-body':'lens',pricing:{daily:30},r2Images:['https://images.example/remus.jpg'],components:[],demandScore:100-index}));
 const searchDb={query(table){assert.equal(table,'listings');return{withIndex(name,build){assert.equal(name,'by_active_itemType');const filter={eq(){return this;}};build(filter);return{take:async limit=>{assert.equal(limit,65);return[];}};},withSearchIndex(name, build) {
   const fields = { search_title: 'title', search_source_title: 'copyReview.sourceTitle' };
   assert(Object.hasOwn(fields, name), 'Search must use a supported index');
   const filter = { text: '', values: {}, search(field, text) { assert.equal(field, fields[name]); this.text = text; return this; }, eq(field, value) { this.values[field] = value; return this; } };
   build(filter);
   return {
     async *[Symbol.asyncIterator]() {
       const terms = filter.text.toLowerCase().split(/\s+/);
       for (const row of searchRows) {
         const text = (name === 'search_title' ? row.title : row.copyReview?.sourceTitle ?? '').toLowerCase();
         if (row.active === filter.values.active && (!filter.values.category || row.category === filter.values.category) && terms.some(term => text.includes(term))) yield row;
       }
     },
   };
 }};}};
 const searchHomeGear=h.load('convex/catalog.ts').searchHomeGear;
 for(const [id,title] of [['lens-zoom','Sony 24-70mm Zoom Lens'],['lens-prime','Sony 35mm Prime Lens']]){
   const row={_id:id,slug:id,title,category:'Lenses',itemType:'lens',active:true,pricing:{daily:30},components:[]};
   searchRows.push(row);h.put('listings',row);
 }
 for(const [query,id] of [['Sony zoom lenses','lens-zoom'],['Sony primes','lens-prime']]){
   const intent=gearSearchIntent(query,departments);
   const homepage=await searchHomeGear.handler({db:searchDb},{search:intent.search,category:intent.categories[0]});
   assert.deepEqual(homepage.listings.map(item=>item._id),[id],`${query} only shows matching subtype on the homepage`);
   const catalogue=await h.load('convex/catalog.ts').listListings.handler({db:h.db},{search:intent.search,category:intent.categories[0]});
   assert.deepEqual(catalogue.map(item=>item._id),[id],`${query} only shows matching subtype in the catalogue`);
 }
 const marketingTitles=[
   {title:'Sony FX3 Camera | Search tags: nocturnealpha',slug:'marketing-title-fx3'},
   {title:'Canon R5 C Camera | Keywords: nocturnebeta',slug:'marketing-title-r5c'},
   {title:'Sony FX6 Camera — Tags: nocturnegamma',slug:'marketing-title-fx6'},
 ];
 for(const [index,row] of marketingTitles.entries()){
   const saved={...row,_id:`marketing-title-${index}`,active:true,category:'Cameras',itemType:'camera-body',marketingOnly:true,marketingOnlySource:'admin',pricing:{daily:40},components:[],stockMappingStatus:'not_owned'};
   searchRows.push(saved);h.put('listings',saved);
   const keyword=['nocturnealpha','nocturnebeta','nocturnegamma'][index];
   const found=await searchHomeGear.handler({db:searchDb},{search:keyword,category:'Cameras'});
   assert.equal(found.listings.length,1,`canonical indexed tag ${keyword} finds the marketing item`);
   assert.equal(found.listings[0].slug,row.slug);assert.equal(found.listings[0].marketingOnly,true);assert.equal(found.listings[0].bookable,false);
   assert(!found.listings[0].title.toLowerCase().includes(keyword),'search-only tag is hidden in the public result');
   const detail=await h.load('convex/catalog.ts').getListingBySlug.handler({db:h.db},{slug:row.slug});
   assert.equal(detail.title,found.listings[0].title,'search cards and listing details use the same display name');
   assert.equal(detail.marketingOnly,true);assert.equal(detail.bookable,false);
   assert.equal(saved.title,row.title,'search source and slug are not mutated');
 }
 const ownedWithTag = {
   _id: 'owned-fx3-with-tag', slug: 'owned-fx3-with-tag', active: true,
   title: 'Sony FX3 Camera | Search tags: Sony FX6 alternatefixture', category: 'Cameras',
   itemType: 'camera-body', pricing: {daily: 40}, stockMappingStatus: 'complete',
   components: [{inventoryUnitId: 'fx3-camera', qty: 1}],
 };
 searchRows.push(ownedWithTag);
 h.put('listings', ownedWithTag);
 const tagSearch = await searchHomeGear.handler({db:searchDb},{search:'alternatefixture',category:'Cameras'});
 assert.deepEqual(tagSearch.listings.map(({title, bookable, marketingOnly}) => ({title, bookable, marketingOnly})), [
   {title: 'Sony FX3 Camera', bookable: true, marketingOnly: false},
 ], 'Search tags stay discoverable without classifying an owned camera as marketing');
 const ownedDetail = await h.load('convex/catalog.ts').getListingBySlug.handler({db:h.db},{slug:ownedWithTag.slug});
 assert.equal(ownedDetail.bookable, true, 'An exact listing lookup keeps the owned camera bookable');
 const marketingInventory = h.load('convex/lib/marketingInventory.ts');
 assert.equal(marketingInventory.isMarketingOnly({...ownedWithTag, marketingOnly: true, marketingOnlySource: 'admin'}), true);
 assert.equal(marketingInventory.isMarketingOnly({...ownedWithTag, title: 'Sony FX6 Camera | Tags: Sony FX3'}), true);
 const aliasRows = [
   { _id: 'reviewed-alias', title: 'Reviewed Lens Kit', copyReview: { sourceTitle: 'Original kit | Search tags: twilightfixture' }, demandScore: 100 },
   { _id: 'direct-match', title: 'Twilightfixture lens', copyReview: { sourceTitle: 'Twilightfixture lens older spelling' }, demandScore: 0 },
   { _id: 'cross-category-alias', title: 'Reviewed Camera Kit', copyReview: { sourceTitle: 'twilightfixture' }, category: 'Cameras' },
   { _id: 'suppressed-alias', title: 'Private Lens Kit', copyReview: { sourceTitle: 'twilightfixture' }, suppressed: true },
   { _id: 'inactive-alias', title: 'Retired Lens Kit', copyReview: { sourceTitle: 'twilightfixture' }, active: false },
 ].map(row => ({ active: true, category: 'Lenses', slug: row._id, itemType: 'lens', pricing: {daily: 30}, components: [], ...row }));
 for (const row of aliasRows) { searchRows.push(row); h.put('listings', row); }
 const reviewedHome = await searchHomeGear.handler({ db: searchDb }, { search: 'twilightfixture', category: 'Lenses' });
 assert.deepEqual(reviewedHome.listings.map(row => row._id), ['direct-match', 'reviewed-alias'], 'Current titles rank first, with alias hits deduplicated and filtered by category and visibility');
 assert.equal(reviewedHome.listings[1].title, 'Reviewed Lens Kit');
 assert(!JSON.stringify(reviewedHome.listings[1]).includes('twilightfixture'), 'The original search text is not emitted in the card');
 const reviewedCatalogue = await h.load('convex/catalog.ts').listListings.handler({ db: h.db }, { search: 'twilightfixture', category: 'Lenses' });
 assert.deepEqual(reviewedCatalogue.map(row => row._id), ['direct-match', 'reviewed-alias'], 'Catalogue ranking also prefers the visible title to a seller alias');
 const mixedSearch = await searchHomeGear.handler({ db: searchDb }, { search: 'reviewed twilightfixture', category: 'Lenses' });
 assert.deepEqual(mixedSearch.listings.map(row => row._id), ['reviewed-alias'], 'The customer can search using a word from each title without requiring both on one index');
 for(const query of ['Blazar Remus','Remus lenses']){
   const intent=gearSearchIntent(query,departments);
   const result=await searchHomeGear.handler({db:searchDb},{search:intent.search,category:intent.categories[0]});
   assert.equal(result.category,'Lenses');
   assert.equal(result.listings.length,6,`${query} should surface every standalone Remus lens and set`);
   assert(result.listings.some(item=>item.title.includes('45mm T2')));
   assert(result.listings.some(item=>item.title.includes('65mm T2')));
   assert(result.listings.every(item=>item.category==='Lenses'));
 }
 for(let index=0;index<35;index++)searchRows.push({_id:`hidden-search-${index}`,slug:`hidden-search-${index}`,title:`Uniquefixture Lens ${index}`,category:'Lenses',active:true,suppressed:true,pricing:{daily:10}});
 searchRows.push({_id:'visible-search',slug:'visible-search',title:'Uniquefixture Lens owned',category:'Lenses',active:true,marketingOnly:false,marketingOnlySource:'admin',pricing:{daily:10}});
 const sparse=await searchHomeGear.handler({db:searchDb},{search:'Uniquefixture',category:'Lenses'});
 assert.deepEqual(sparse.listings.map(item=>item._id),['visible-search'],'Hidden matches do not displace later eligible search results');
 for(let index=0;index<101;index++)searchRows.push({_id:`limited-search-${index}`,slug:`limited-search-${index}`,title:`Saturatedfixture Lens ${index}`,category:'Lenses',active:true,suppressed:true,pricing:{daily:10}});
 searchRows.push({_id:'limited-owned',slug:'limited-owned',title:'Saturatedfixture Lens owned',category:'Lenses',active:true,marketingOnly:false,marketingOnlySource:'admin',pricing:{daily:10}});
 await assert.rejects(searchHomeGear.handler({db:searchDb},{search:'Saturatedfixture',category:'Lenses'}),/Refine your search/,'A bounded hidden-only prefix must not falsely report that no eligible gear exists');
 const red=h.put('listings',{title:'RED Komodo Cinema Camera',slug:'red-komodo',category:'Cameras',itemType:'camera-body',active:true,marketingOnly:true,marketingOnlySource:'admin',components:[{inventoryUnitId:'red-komodo-unit',qty:1}],stockMappingStatus:'complete',r2Images:['https://images.example/red-komodo-camera.jpg'],pricing:{daily:100}});
 const redHidden=h.put('listings',{...red,_id:'red-hidden',slug:'red-hidden',suppressed:true});
 const redInactive=h.put('listings',{...red,_id:'red-inactive',slug:'red-inactive',active:false});
 searchRows.push(red,redHidden,redInactive);
 const redIntent=gearSearchIntent('RED cameras',departments);
 assert.deepEqual(gearSearchIntent('RED camera sets',departments),{categories:['Cameras'],search:'red set',categoryOnly:false},'Plural set searches retain the equipment and kit intent');
 const redResults=await searchHomeGear.handler({db:searchDb},{search:redIntent.search,category:redIntent.categories[0]});
 assert.deepEqual(redResults.listings.map(item=>item._id),[red._id],'Active marketing cameras appear in homepage search, while inactive and suppressed items remain private');
 assert.equal(redResults.listings[0].bookable,false);
 searchRows.push({...red,_id:'red-set',slug:'red-set',title:'RED Komodo Camera Set'});
 searchRows.push({...red,_id:'red-sets',slug:'red-sets',title:'RED Cinema Camera Sets'});
 const redSetIntent=gearSearchIntent('RED camera sets',departments);
 const redSets=await searchHomeGear.handler({db:searchDb},{search:redSetIntent.search,category:redSetIntent.categories[0]});
 assert.deepEqual(new Set(redSets.listings.map(item=>item._id)),new Set(['red-set','red-sets']),'Set enquiries discover singular and plural titles without exposing hidden stock');
 assert(redSets.listings.every(item=>item.bookable===false));
 assert.equal(redResults.listings[0].heroImage,red.r2Images[0],'Homepage search preserves the actual listing photo on a marketing-only item');
 assert.deepEqual(redResults.listings[0].imageSources,red.r2Images,'Homepage search retains the listing photo fallback sequence');
 const redCatalogueResults=await h.load('convex/catalog.ts').listListings.handler({db:h.db},{category:redIntent.categories[0],search:redIntent.search});
 assert.deepEqual(redCatalogueResults.map(item=>item._id),[red._id],'The catalogue title search also surfaces the active marketing-only RED camera and excludes suppressed/inactive matches');
 assert.equal(redCatalogueResults[0].bookable,false,'Catalog discovery never makes a marketing-only listing bookable');
 const homeSearchSource=fs.readFileSync('src/components/HomeGearSearch.tsx','utf8');
 assert(homeSearchSource.includes('const title = publicMarketingListingTitle(l.title)')&&homeSearchSource.includes('Choose rental dates for ${title}')&&homeSearchSource.includes('QuickBook key={selected._id}')&&homeSearchSource.includes('Browse alternatives')&&homeSearchSource.includes('formatRate(l.pricing.daily)')&&!homeSearchSource.includes('Not available to rent'),'Homepage search presents discoverable marketing listings with clean titles, regular pricing and a date-selection action before basket availability is checked');
 const confusingConfirmationCopy=/\brequest\s+to\s+confirm\b|\bconfirmation\s+request\b|\brequest\s+confirmation\b/i;
 assert(!confusingConfirmationCopy.test(homeSearchSource),'Homepage discovery cards do not label listings as requiring confirmation');
 const gearCardSource=fs.readFileSync('src/components/GearCard.tsx','utf8');
 assert(gearCardSource.includes('!displayOnly && (listing.marketingOnly || listing.bookable !== false) ? "Choose dates" : "View details"')&&!gearCardSource.includes('Not available to rent')&&!gearCardSource.includes('Marketing only'),'Catalogue cards present marketing listings as ordinary gear without exposing internal stock classification');
 assert(!confusingConfirmationCopy.test(gearCardSource),'Gear cards do not show a confusing request-to-confirm badge');
 const bookingPanelSource=fs.readFileSync('src/components/booking/BookingPanel.tsx','utf8');
 assert(bookingPanelSource.includes('listing.marketingOnly || listing.bookable !== false')&&bookingPanelSource.includes('added = await cart.addAsync('),'Marketing listings can be added to the renter basket for demand capture');
 assert(bookingPanelSource.includes('if (listing.marketingOnly) void recordUnavailableDemand(track,'),'Adding a marketing listing records a deduplicated unavailable-demand event');
 assert(bookingPanelSource.includes('listing.marketingOnly ? "Add to kit" : needsRequestReview ? "Add request to kit"'),'Marketing listings use the normal add-to-kit action before their unavailable state is shown in the basket');
 const cartTimesSource=fs.readFileSync('src/components/cart/CartItemTimes.tsx','utf8');
 assert(cartTimesSource.includes('This item can’t be included in this booking.')&&cartTimesSource.includes('Choose an available alternative below or remove this item.')&&!cartTimesSource.includes('marketing only')&&!cartTimesSource.includes('register interest'),'The basket explains a blocked listing and the next step without exposing internal marketing classification');
 const drawerSource=fs.readFileSync('src/components/cart/CartDrawer.tsx','utf8'),cartPageSource=fs.readFileSync('src/app/cart/page.tsx','utf8');
 assert(drawerSource.includes('Can’t be included in this booking')&&cartPageSource.includes('Can’t be included in this booking'),'The basket and full kit page explain the same truthful booking restriction');
 assert(cartPageSource.includes('replacementTarget && <> · <a href={`#${replacementTarget}`}')&&cartPageSource.includes('See alternatives</a>'),'The full kit links to alternatives only when the replacement section is available');
 assert(!/CancellationProtectionSummary|Cancellation protection\s*<strong/.test(homeSearchSource),'The landing-page gear search does not repeat the cancellation protection notice');
 const verificationProgressSource=fs.readFileSync('src/components/rentals/VerificationProgress.tsx','utf8');
 assert(!verificationProgressSource.includes('VerificationReuseClaim'),'Renter rental progress does not ask for a separate verification badge confirmation');
 const redDetail=await h.load('convex/catalog.ts').getListingBySlug.handler({db:h.db},{slug:red.slug});
 assert.equal(redDetail.marketingOnly,true);assert.equal(redDetail.bookable,false,'Viewing a marketing listing does not make it bookable');assert.equal(redDetail.heroImage,red.r2Images[0]);
 assert.equal(await h.load('convex/catalog.ts').getListingBySlug.handler({db:h.db},{slug:'red-hidden'}),null,'Suppressed listings cannot be opened through a guessed product URL');
 assert.equal(await h.load('convex/catalog.ts').getListingBySlug.handler({db:h.db},{slug:'red-inactive'}),null,'Inactive listings cannot be opened through a guessed product URL');
 const redSlugs=await h.load('convex/catalog.ts').allSlugs.handler({db:h.db},{});
 assert(!redSlugs.some(item=>['red-hidden','red-inactive'].includes(item.slug)),'Suppressed and inactive RED items never appear in the public listing index');
 assert((await h.load('convex/catalog.ts').listListings.handler({db:h.db},{search:'RED'})).some(item=>item._id===red._id),'Marketing listings also appear in catalogue search');
 assert(fs.readFileSync('src/components/HomeGearSearch.tsx','utf8').includes('index < 8'),'home search should retain the eight-card carousel limit');
 const home=fs.readFileSync('src/app/page.tsx','utf8'),closing=fs.readFileSync('src/components/HomeClosingAperture.module.css','utf8'),closingComponent=fs.readFileSync('src/components/HomeClosingAperture.tsx','utf8');const filmFundIndex=home.indexOf('<FilmFundInvite />'),hyggloIndex=home.indexOf('<HyggloProfileTile '),closingIndex=home.indexOf('<HomeClosingAperture />');assert(!home.includes('<HowItWorksSteps />')&&!home.includes('aria-label="Find and book rental gear"')&&filmFundIndex>=0&&hyggloIndex>filmFundIndex&&closingIndex>hyggloIndex&&closingComponent.includes('aria-labelledby="home-closing-title"'),'The homepage omits the How it works band and duplicate search, and the Film Fund sits at the bottom before the Hygglo profile link and the booking CTA');assert.match(closing,/prefers-reduced-motion/,'Closing lights respect reduced-motion preference');
 const guides=h.load('src/lib/guides.ts').GUIDES;for(const c of categories)assert(guides.some(g=>g.slug===c.guide));
 const productJsonLd=h.load('shared/rentalProductJsonLd.ts').rentalProductJsonLd;
 const productGraph=productJsonLd({slug:'sony-ultimate-lens-set',title:'Sony ultimate lens set G Master 16-35, 24-70, 70-200mm',category:'Lenses',bookable:true,pricing:{daily:50},gallery:['https://images.example/owned.jpg']},'https://dbcinemarentals.com');
 const product=productGraph['@graph'][0];assert.equal(product.offers.availability,'https://schema.org/LimitedAvailability','A finite, date-dependent rental offer reports limited availability rather than implying universal availability');assert.equal(product.offers.price,50);assert.equal(product.offers.priceSpecification.unitCode,'DAY');assert.equal(product.description,'Professional lenses for hire in London. Pick your dates and the longer you rent, the better the per-day rate. Delivered across London or collect central.','JSON-LD description must match the fallback description visible on the gear page');
 assert.deepEqual(product.brand,{'@type':'Brand',name:'Sony'});assert.equal(product.sku,'sony-ultimate-lens-set','The stable merchant listing slug is provided as the SKU');
 for(const unsupported of ['gtin','mpn','aggregateRating','review'])assert(!Object.hasOwn(product,unsupported),`${unsupported} is omitted without authoritative product-level data`);
 for(const unsupported of ['hasMerchantReturnPolicy','shippingDetails','validFrom'])assert(!Object.hasOwn(product.offers,unsupported),`${unsupported} is omitted because rental cancellation, local postcode-priced delivery, and rental-rate dates do not establish this offer data`);
 const unbranded=productJsonLd({slug:'unbranded-kit',title:'Cinema kit',category:'Cameras',bookable:true,pricing:{daily:50}},'https://dbcinemarentals.com')['@graph'][0];assert(!Object.hasOwn(unbranded,'brand'),'Brand is only emitted when an unambiguous known brand leads the listing title');
 for(const unsupported of ['hasMerchantReturnPolicy','shippingDetails'])assert(!Object.hasOwn(product.offers,unsupported),`${unsupported} is omitted because rental cancellation and local delivery are not a fixed merchant return or shipping promise`);
 const nonbookable=productJsonLd({slug:'unbookable',title:'Unbookable',category:'Cameras',bookable:false,pricing:{daily:50}},'https://dbcinemarentals.com')['@graph'][0];assert(!Object.hasOwn(nonbookable,'offers'),'A non-bookable listing has no product offer');
 const missingRate=productJsonLd({slug:'no-rate',title:'No rate',category:'Cameras',bookable:true,pricing:{}},'https://dbcinemarentals.com')['@graph'][0];assert(!Object.hasOwn(missingRate,'offers'),'An offer is omitted without a valid positive daily rate');
 const detail=fs.readFileSync('src/app/gear/[slug]/page.tsx','utf8');assert(detail.includes('rentalProductJsonLd(l, BASE)'));assert(detail.includes('robots: { index: false, follow: false }'),'A product metadata lookup failure cannot leave a generic fallback page indexable');assert(detail.includes('initialListing={l}'));assert(detail.includes('notFound()'));
 const gearLayout=fs.readFileSync('src/app/gear/layout.tsx','utf8'),gearCatalogue=fs.readFileSync('src/app/gear/page.tsx','utf8');assert(!gearLayout.includes('canonical'),'Catalogue canonical metadata must not leak onto missing /gear/[slug] pages');assert(gearCatalogue.includes('alternates: { canonical: "/gear" }'),'The catalogue page owns its /gear canonical directly');
 let metadataListing={slug:'owned-kit',title:'Owned kit',bookable:true,pricing:{daily:50},heroImage:'https://images.example/owned.jpg'};
 const gearSource=fs.readFileSync('src/app/gear/[slug]/page.tsx','utf8'),gearCode=ts.transpileModule(gearSource,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText,gearModule={exports:{}};
 const gearImports={'next/navigation':{notFound(){}},'@/lib/discovery':{publicListing:async()=>metadataListing},'./GearDetailClient':{default(){return null}},'@/lib/site':{SITE_URL:'https://dbcinemarentals.com'},'@/../shared/rentalProductJsonLd':{rentalProductJsonLd(){return {}}},'@/lib/pageMetadata':{DEFAULT_OG_IMAGE:{url:'/db-cinema-cover.png'}},'@/lib/seoTitles':h.load('src/lib/seoTitles.ts'),'react/jsx-runtime':{jsx(){},jsxs(){},Fragment:Symbol('Fragment')}};
 new Function('require','module','exports',gearCode)(name=>gearImports[name]??require(name),gearModule,gearModule.exports);
 const gearPage=gearModule.exports,previousSiteLive=process.env.NEXT_PUBLIC_SITE_LIVE;
 process.env.NEXT_PUBLIC_SITE_LIVE='false';const previewMetadata=await gearPage.generateMetadata({params:Promise.resolve({slug:'owned-kit'})});assert.deepEqual(previewMetadata.robots,{index:false,follow:false},'A live/bookable listing cannot override the global preview noindex gate');
 process.env.NEXT_PUBLIC_SITE_LIVE='true';const liveMetadata=await gearPage.generateMetadata({params:Promise.resolve({slug:'owned-kit'})});assert.deepEqual(liveMetadata.robots,{index:true,follow:true});assert.equal(liveMetadata.alternates.canonical,'/gear/owned-kit');
 metadataListing={slug:'marketing',title:'Marketing',bookable:false,pricing:{daily:50}};const unbookableMetadata=await gearPage.generateMetadata({params:Promise.resolve({slug:'marketing'})});assert.deepEqual(unbookableMetadata.robots,{index:false,follow:true},'Marketing-only listings are noindex even after launch');
 if(previousSiteLive===undefined)delete process.env.NEXT_PUBLIC_SITE_LIVE;else process.env.NEXT_PUBLIC_SITE_LIVE=previousSiteLive;
 const root=fs.readFileSync('src/app/layout.tsx','utf8');assert(!root.includes('alternates: { canonical: "/" }'));
 for(const route of ['admin/layout.tsx','checkout/layout.tsx','account/layout.tsx','cart/layout.tsx','plan/layout.tsx','verify/layout.tsx','kit/layout.tsx','cancellation-choice/layout.tsx'])assert.match(fs.readFileSync(`src/app/${route}`,'utf8'),/index\s*:\s*false/ ,`${route} must be noindex`);
 const liveSetting=process.env.NEXT_PUBLIC_SITE_LIVE;process.env.NEXT_PUBLIC_SITE_LIVE='true';h.setMock('@/lib/site',{SITE_URL:'https://dbcinemarentals.com'});const robots=h.load('src/app/robots.ts').default();process.env.NEXT_PUBLIC_SITE_LIVE=liveSetting;
 const disallowed=robots.rules[0].disallow;assert(!disallowed.includes('/admin')&&!disallowed.includes('/checkout')&&!disallowed.includes('/account'),'Public HTML routes can expose their noindex metadata to crawlers');assert(disallowed.includes('/api/'), 'API paths remain excluded');assert(disallowed.includes('/cf-shell/'), 'Client shells stay out of the crawl index');
 h.setMock('@/lib/guides',{GUIDES:[]});h.setMock('@/lib/site',{SITE_URL:'https://dbcinemarentals.com'});h.setMock('@/lib/hireCategories',{HIRE_CATEGORIES:[]});h.setMock('@/lib/discovery',{discoveryListings:async()=>[{slug:'owned-kit',category:'Cameras',lastModified:200,image:null}]});h.setMock('@/lib/sitemapXml',{sitemapXmlUrl:value=>value});
 const sitemapModule=h.load('src/app/sitemap.ts');process.env.NEXT_PUBLIC_SITE_LIVE='false';assert.deepEqual(await sitemapModule.default(),[],'Preview deployments do not publish sitemap discovery URLs');process.env.NEXT_PUBLIC_SITE_LIVE='true';const sitemap=await sitemapModule.default();assert(sitemap.some(row=>row.url==='https://dbcinemarentals.com/gear/owned-kit'));assert(!sitemap.some(row=>/\/(admin|checkout|account|verify|cart|plan)(\/|$)/.test(row.url)),'The sitemap contains public routes only');if(previousSiteLive===undefined)delete process.env.NEXT_PUBLIC_SITE_LIVE;else process.env.NEXT_PUBLIC_SITE_LIVE=previousSiteLive;
 const {sitemapXmlUrl}=h.load('src/lib/sitemapXml.ts');
 const image='https://hygglo.imgix.net/kit.jpeg?cs=strip&fm=pjpg&q=70';
 const {resolveRouteData}=require('next/dist/build/webpack/loaders/metadata/resolve-route-data');
 const xml=resolveRouteData([{url:'https://dbcinemarentals.com/gear/owned-kit',images:[sitemapXmlUrl(image)]}],'sitemap');
 assert(xml.includes('<image:loc>https://hygglo.imgix.net/kit.jpeg?cs=strip&amp;fm=pjpg&amp;q=70</image:loc>'));
 assert(!/&(?!(?:amp|lt|gt|quot|apos);)/.test(xml),'Every ampersand in sitemap XML must be escaped');
 assert.equal(sitemapXmlUrl('<>"\'&'),'&lt;&gt;&quot;&apos;&amp;');
 assert(fs.readFileSync('src/app/sitemap.ts','utf8').includes('images:[sitemapXmlUrl(r.image)]'));
 const cinemaRows = [
   {hyggloProductId:947433,slug:'sony-venice-6k-full-frame-digital-cinema-camera-full-frame-c-947433',title:'Sony Venice 6K Full Frame Digital Cinema Camera',category:'Cameras',itemType:'camera-body'},
   {hyggloProductId:1029181,slug:'atlas-orion-40mm-65mm-100mm-2x-anamorphic-cine-cinema-prime--1029181',title:'Atlas Orion 40mm 65mm 100mm 2x Anamorphic Cine Cinema Prime Lens Set PL Camera',category:'Cameras',itemType:'camera-body'},
   {hyggloProductId:1029213,slug:'red-komodo-x-6k-blazar-remus-anamorphic-v-mount-digital-cine-1029213',title:'RED Komodo X 6K with Blazar Remus Anamorphic Lenses',category:'Cameras',itemType:'camera-body'},
 ];
 const spotlightRead = h.load('convex/catalog.ts').cinemaSpotlight;
 const cinemaIds = cinemaRows.map(row=>h.put('listings',{...row,active:true,marketingOnly:true,r2Images:[`https://images.example/${row.slug}.jpg`]})._id);
 h.put('listings',{...cinemaRows[1],hyggloProductId:9000,slug:'wrong-orion-identity',active:true,marketingOnly:false,demandScore:1000,r2Images:['https://images.example/wrong.jpg']});
 const indexedReads = [];
 const spotlightDB = {query(table){assert.equal(table,'listings');return{withIndex(index, select){
   assert.equal(index,'by_hyggloProductId');
   return h.db.query(table).withIndex(index, query=>select({eq(field,value){indexedReads.push([field,value]);return query.eq(field,value);}}));
 }}}};
 const featuredCinema = await spotlightRead.handler({db:spotlightDB},{});
 assert.deepEqual(indexedReads,[['hyggloProductId',947433],['hyggloProductId',1029181],['hyggloProductId',1029213]],'The cinema page reads only its reviewed identities');
 assert.deepEqual(featuredCinema.map(row=>[row.slug,row.label,row.bookable]),[
   [cinemaRows[0].slug,'Cinema camera',false],
   [cinemaRows[1].slug,'Anamorphic lenses',false],
   [cinemaRows[2].slug,'Cinema camera',false],
 ],'The curated group resolves the legacy Orion identity without treating it as a camera or a live hire offer');
 assert.deepEqual(featuredCinema.map(row=>row.photo),cinemaRows.map(row=>`https://images.example/${row.slug}.jpg`));
 const duplicateCinemaId=h.put('listings',{...cinemaRows[0],active:true,slug:'duplicate-spotlight-product',r2Images:['https://images.example/duplicate.jpg']})._id;
 assert(!(await spotlightRead.handler({db:h.db},{})).some(row=>row.name==='Sony VENICE 6K'),'An ambiguous seller-product identity is never guessed');
 await h.db.delete(duplicateCinemaId);
 await h.db.patch(cinemaIds[0],{suppressed:true});
 await h.db.patch(cinemaIds[1],{active:false});
 await h.db.patch(cinemaIds[2],{reviewedImageUrls:[]});
 assert.deepEqual(await spotlightRead.handler({db:h.db},{}),[],'Suppressed, inactive and withdrawn images stay outside the collection');
 console.log('PASS public discovery and Remus search: bounded public pages, verified cinema collection, valid department links, and exact Remus lenses ahead of unrelated camera bundles.');
})().catch(e=>{console.error(e);process.exitCode=1});
