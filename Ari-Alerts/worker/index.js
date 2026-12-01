const shops=[
 {name:'Ariana Grande Official Store (US)',origin:'https://shop.arianagrande.com',path:'/products.json?limit=250',currency:'USD'},
 {name:'Ariana Grande Official Store (Canada)',origin:'https://shopca.arianagrande.com',path:'/collections/vinyl/products.json?limit=100',currency:'CAD'},
 {name:'Republic Records',origin:'https://www.republicrecords.com',path:'/collections/ariana-grande/products.json?limit=100',currency:'USD'},
 {name:'r.e.m. beauty',origin:'https://rembeauty.com',path:'/products.json?limit=250',currency:'USD'}
];
async function readShop(shop){
 const response=await fetch(shop.origin+shop.path,{signal:AbortSignal.timeout(8000)});
 if(!response.ok)throw new Error('Store unavailable');
 const {products}=await response.json();
 if(!Array.isArray(products))throw new Error('Invalid catalog');
 return products.flatMap(product=>product.variants.map(variant=>({
  title:product.title,variant:variant.title,price:Number(variant.price),
  available:typeof variant.available==='boolean'?variant.available:null,
  url:shop.origin+'/products/'+encodeURIComponent(product.handle)+'?variant='+encodeURIComponent(variant.id),
  store:shop.name,currency:shop.currency,
  image:(product.images??[]).find(image=>image.variant_ids?.includes(variant.id))?.src??product.images?.[0]?.src??null
 })));
}
async function lookupProduct(value){
 const url=new URL(value);
 const shop=[...shops,{origin:'https://shopde.arianagrande.com',currency:'EUR',name:'Ariana Grande Official Store (Germany)'}].find(entry=>new URL(entry.origin).hostname.replace(/^www[.]/,'')===url.hostname.replace(/^www[.]/,''));
 const handle=url.pathname.match(/\/products\/([a-z0-9-]+)\/?$/i)?.[1];
 if(!shop||!handle||url.protocol!=='https:')return null;
 const locale=url.hostname==='shopde.arianagrande.com'?'/en':'';
 const response=await fetch(shop.origin+locale+'/products/'+handle+'.js',{signal:AbortSignal.timeout(7000),redirect:'error'});
 if(!response.ok)return null;
 const product=await response.json();
 const id=url.searchParams.get('variant');
 const variant=id?product.variants.find(entry=>String(entry.id)===id):product.variants.length===1?product.variants[0]:null;
 if(!variant)return null;
 const source=variant.featured_image?.src??product.featured_image;
 const image=typeof source==='string'&&source.startsWith('//')?'https:'+source:source;
 return {
  price:Number.isFinite(variant.price)?variant.price/100:null,
  status:variant.available===true?'In stock':variant.available===false?'Sold out':'Unknown',
  title:product.title,variant:variant.title,store:shop.name,available:variant.available,url:shop.origin+'/products/'+handle+'?variant='+variant.id,
  currency:shop.currency,image:typeof image==='string'&&image.startsWith('https://')?image:null
 };
}
async function collection(request,env){
 const user=request.headers.get('oai-authenticated-user-id');
 const reply=(body,status=200)=>Response.json(body,{status,headers:{'Cache-Control':'no-store'}});
 if(!user)return reply({error:'Sign in required'},401);
 if(request.method==='POST'){
  if(request.headers.get('Origin')!==new URL(request.url).origin)return reply({error:'Invalid origin'},403);
  let updates;
  try{updates=await request.json();}catch{return reply({error:'Invalid changes'},400);}
  if(!Array.isArray(updates)||updates.length>50||updates.some(change=>!change||typeof change.id!=='string'||change.id.length>128||
    (change.item!==null&&(change.item?.id!==change.id||typeof change.item.name!=='string'||!Array.isArray(change.item.checks)||!change.item.checks.length)))){
   return reply({error:'Invalid changes'},400);
  }
  if(updates.length)await env.DB.batch(updates.map(change=>{
   const conflict=change.imported?'DO NOTHING':'DO UPDATE SET payload=excluded.payload';
   return env.DB.prepare('INSERT INTO collection_items(user_id,item_id,payload) VALUES(?,?,?) ON CONFLICT(user_id,item_id) '+conflict)
    .bind(user,change.id,change.item===null?null:JSON.stringify(change.item));
  }));
 }else if(request.method!=='GET')return reply({error:'Method not allowed'},405);
 const {results}=await env.DB.prepare('SELECT payload FROM collection_items WHERE user_id=? AND payload IS NOT NULL ORDER BY rowid DESC').bind(user).all();
 return reply({items:results.map(row=>JSON.parse(row.payload))});
}
const discogsMasters=new Set(['593431','723794','1001638','1408887','1657166','1831958','3418216','4301262']);
async function discogs(path){
 const response=await fetch('https://api.discogs.com'+path,{
  headers:{'User-Agent':'AriAlerts/1.0'},signal:AbortSignal.timeout(6500)
 });
 if(!response.ok)throw new Error('Discogs unavailable');
 return response.json();
}
const europeanLivePressing={
 id:19103635,format:'LP, Album, Record Store Day, Limited Edition',country:'Europe',year:'2021',
 catno:'00602435220321',observed:Date.parse('2026-11-27T07:03:00Z'),stats:{"num_for_sale": 11, "lowest_price": {"value": 595.36, "currency": "USD"}, "blocked_from_sale": false}
};
const usLivePressing={
 id:19115746,format:'LP, Album, Record Store Day, Limited Edition',country:'US',year:'2021',
 observed:Date.parse('2026-11-27T07:08:37Z'),stats:{"num_for_sale": 9, "lowest_price": {"value": 550.0, "currency": "USD"}, "blocked_from_sale": false}
};
const livePressingFallbacks=[europeanLivePressing,usLivePressing];
async function discogsPrices(url){
 const master=url.searchParams.get('master');
 const page=Number(url.searchParams.get('page')??1);
 if(!discogsMasters.has(master)||!Number.isInteger(page)||page<1||page>100)return Response.json({}, {status:400});
 try{
  const data=await discogs('/masters/'+master+'/versions?format=Vinyl&per_page=6&page='+page);
  const versions=await Promise.all(data.versions.map(async version=>{
   let stats=null;
   try{stats=await discogs('/marketplace/stats/'+version.id+'?curr_abbr=USD');}catch{}
   const fallback=livePressingFallbacks.find(pressing=>pressing.id===version.id);
   if(!stats&&fallback)return {...version,...fallback};
   return {id:version.id,format:version.format,country:version.country,year:version.released,catno:version.catno,stats};
  }));
  return Response.json({versions,pages:data.pagination.pages},{headers:{'Cache-Control':'private, max-age=120'}});
 }catch{
  if(master==='1657166'&&page===1)return Response.json({versions:livePressingFallbacks,pages:1});
  return Response.json({}, {status:502});
 }
}
const imageStores=new Set([
 ...shops.map(shop=>new URL(shop.origin).hostname),
 'funko.com','www.funko.com','target.com','www.target.com','walmart.com','www.walmart.com',
 'urbanoutfitters.com','www.urbanoutfitters.com','booksamillion.com','www.booksamillion.com',
 'barnesandnoble.com','www.barnesandnoble.com','ulta.com','www.ulta.com','sephora.com','www.sephora.com',
 'www.discogs.com','discogs.com','www.ebay.com','ebay.com'
]);
async function productImage(value){
 const url=new URL(value);
 if(url.protocol!=='https:'||url.port||url.username||url.password||!imageStores.has(url.hostname))return null;
 const response=await fetch(url,{redirect:'manual',signal:AbortSignal.timeout(5000)});
 if(!response.ok||!response.headers.get('Content-Type')?.includes('text/html'))return null;
 let image;
 await new HTMLRewriter().on('meta[property="og:image"],meta[name="twitter:image"]',{
  element(meta){
   const source=meta.getAttribute('content');
   if(source&&(!image||meta.getAttribute('property')==='og:image')){
    try{const resolved=new URL(source,url);if(resolved.protocol==='https:')image=resolved.href;}catch{}
   }
  }
 }).transform(response).text();
 return image??null;
}
async function merchCatalog(kind){
 const sources={
  merch:{origin:shops[0].origin,path:'/collections/merch/products.json',snapshot:merchSnapshot},
  beauty:{origin:'https://rembeauty.com',path:'/products.json',snapshot:remSnapshot},
  fragrances:{origin:'https://arianagrandefragrances.com',path:'/collections/all/products.json',snapshot:fragranceSnapshot}
 };
 const {origin,path,snapshot}=sources[kind];
 const items=[];
 try{
  for(let page=1;;page++){
   const response=await fetch(origin+path+'?limit=250&page='+page,{signal:AbortSignal.timeout(8000)});
   if(!response.ok)throw new Error('Catalog unavailable');
   const {products}=await response.json();
   if(!Array.isArray(products))throw new Error('Invalid catalog');
   for(const product of products){
    const variants=product.variants.filter(variant=>kind!=='merch'||variant.available===true).map(variant=>({
     title:variant.title,price:Number(variant.price),available:variant.available,
     url:origin+'/products/'+encodeURIComponent(product.handle)+'?variant='+encodeURIComponent(variant.id),
     image:product.images.find(image=>image.variant_ids?.includes(variant.id))?.src??product.images[0]?.src
    }));
    if(variants.length)items.push({title:product.title,variants});
   }
   if(products.length<250)break;
  }
  return Response.json({items},{headers:{'Cache-Control':'private, max-age=120'}});
 }catch{return Response.json(snapshot,{headers:{'Cache-Control':'no-store'}});}
}
const trackingStores={
 'ebay.com':'eBay','discogs.com':'Discogs','mercari.com':'Mercari','vinted.com':'Vinted',
 'poshmark.com':'Poshmark','funko.com':'Funko','boxlunch.com':'BoxLunch','republicrecords.com':'Republic Records','urbanoutfitters.com':'Urban Outfitters',
 'booksamillion.com':'Books-A-Million','barnesandnoble.com':'Barnes & Noble','walmart.com':'Walmart',
 'shop.arianagrande.com':'Ariana Grande Official Store (US)'
};
async function trackedQuote(value){
 const url=new URL(value),store=trackingStores[url.hostname.replace(/^www[.]/,'')];
 if(!store||url.protocol!=='https:'||url.username||url.password||url.port)return null;
 if(store==='Discogs'){
  const id=url.pathname.match(/^\/(?:sell\/release|release)\/(\d+)(?:[-/]|$)/)?.[1];
  if(!id)return null;
  const stats=await discogs('/marketplace/stats/'+id+'?curr_abbr=USD');
  const low=stats.lowest_price;
  return low&&stats.num_for_sale>0?{price:low.value,currency:low.currency,store,url:url.href}:null;
 }
 const product=await lookupProduct(value).catch(()=>null);
 if(product?.available&&Number.isFinite(product.price))return {...product,store,url:url.href};
 const response=await fetch(url,{redirect:'manual',signal:AbortSignal.timeout(6500)});
 if(!response.ok||!response.headers.get('Content-Type')?.includes('text/html'))return null;
 const blocks=[];
 let block='';
 await new HTMLRewriter().on('script[type="application/ld+json"]',{text(text){
  block+=text.text;
  if(text.lastInTextNode){blocks.push(block);block='';}
 }}).transform(response).text();
 const nodes=blocks.flatMap(raw=>{try{return [JSON.parse(raw)].flat().flatMap(node=>node?.['@graph']??[node]);}catch{return [];}});
 const products=nodes.filter(node=>[node?.['@type']].flat().includes('Product'));
 if(products.length!==1)return null;
 const offers=[products[0].offers].flat().filter(offer=>offer?.['@type']==='Offer'&&/\/(InStock|LimitedAvailability)$/.test(offer.availability??'')&&/^[A-Z]{3}$/.test(offer.priceCurrency??'')&&offer.price!=null&&Number.isFinite(Number(offer.price))&&Number(offer.price)>=0);
 if(offers.length!==1)return null;
 const offer=offers[0];
 return {price:Number(offer.price),currency:offer.priceCurrency,store,url:url.href};
}
async function refreshStarredPrices(env,user){
 const rows=await env.DB.prepare("SELECT item_id,payload FROM collection_items WHERE user_id=? AND payload IS NOT NULL AND json_extract(payload,'$.starred')=1 AND coalesce(json_extract(payload,'$.owned'),0)=0").bind(user).all();
 const feeds=await Promise.allSettled(shops.map(readShop));
 const listings=feeds.flatMap(feed=>feed.status==='fulfilled'?feed.value:[]);
 const normalize=value=>String(value??'').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g,' ').trim();
 const time=Date.now();
 let updated=0;
 for(const row of rows.results){
  const item=JSON.parse(row.payload);
  const name=normalize(exactPressings[item.name]||item.linked?.name||item.name);
  const quotes=listings.filter(quote=>quote.available===true&&(normalize(quote.title)===name||normalize(quote.title+' '+quote.variant)===name));
  if(item.url){
   const saved=await trackedQuote(item.url).catch(()=>null);
   if(saved)quotes.push(saved);
  }
  const lowest=new Map();
  for(const quote of quotes){
   if(!Number.isFinite(quote.price))continue;
   if(!lowest.has(quote.currency)||lowest.get(quote.currency).price>quote.price)lowest.set(quote.currency,quote);
  }
  const history=item.priceTrack??[];
  const points=[...lowest.values()].filter(quote=>!history.some(point=>point.currency===quote.currency&&
   new Date(point.time).toLocaleDateString('en-US',{timeZone:'America/New_York'})===new Date(time).toLocaleDateString('en-US',{timeZone:'America/New_York'})))
   .map(({price,currency,url,store})=>({time,price,currency,url,store}));
  if(!points.length)continue;
  item.priceTrack=[...history,...points].slice(-400);
  const write=await env.DB.prepare('UPDATE collection_items SET payload=? WHERE user_id=? AND item_id=? AND payload=?').bind(JSON.stringify(item),user,row.item_id,row.payload).run();
  updated+=write.meta.changes??0;
 }
 return {tracked:rows.results.length,updated,checkedAt:new Date(time).toISOString()};
}
async function scheduleTools(request,env){
 const {id,method,params}=await request.json();
 const reply=result=>Response.json({jsonrpc:'2.0',id,result});
 if(method==='server/discover')return reply({supportedVersions:['2026-07-28'],capabilities:{tools:{}}});
 if(method==='tools/list')return reply({tools:[{name:'refresh_starred_prices',description:'Check current prices and record daily lowest verified asks for signed-in Ari Alerts starred wishlist items.',inputSchema:{type:'object',properties:{},additionalProperties:false}}]});
 if(method==='tools/call'&&params?.name==='refresh_starred_prices'){
  const user=request.headers.get('oai-authenticated-user-id');
  if(!user)return reply({isError:true,content:[{type:'text',text:'Sign-in required.'}]});
  try{return reply({content:[{type:'text',text:JSON.stringify(await refreshStarredPrices(env,user))}]});}
  catch{return reply({isError:true,content:[{type:'text',text:'Price refresh failed.'}]});}
 }
 return Response.json({jsonrpc:'2.0',id,error:{code:-32601,message:'Method not found'}});
}
async function saleEdition(){
 const sources=[
  ['Merch','https://shop.arianagrande.com','/collections/merch/products.json'],
  ['Music','https://www.republicrecords.com','/collections/ariana-grande/products.json'],
  ['R.E.M. Beauty','https://rembeauty.com','/products.json'],
  ['Fragrances','https://arianagrandefragrances.com','/collections/all/products.json']
 ];
 const sections=await Promise.all(sources.map(async ([category,origin,path])=>{
  try{
   const response=await fetch(origin+path+'?limit=250',{signal:AbortSignal.timeout(8000)});
   if(!response.ok)throw Error('Feed unavailable');
   const {products}=await response.json();
   const offers=products.flatMap(product=>product.variants.filter(variant=>
    variant.available===true&&Number(variant.price)>0&&Number(variant.compare_at_price)>Number(variant.price)
   ).map(variant=>({
    name:product.title+(variant.title==='Default Title'?'':' · '+variant.title),
    price:Number(variant.price),regular:Number(variant.compare_at_price),
    url:origin+'/products/'+encodeURIComponent(product.handle)+'?variant='+encodeURIComponent(variant.id)
   }))).sort((a,b)=>(b.regular-b.price)/b.regular-(a.regular-a.price)/a.regular);
   return {category,offers:offers.slice(0,8)};
  }catch{return {category,unavailable:true,offers:[]};}
 }));
 sections.push({category:'Collectibles',unsupported:true,offers:[]});
 return Response.json({checkedAt:new Date().toISOString(),sections},{headers:{'Cache-Control':'no-store'}});
}
export default {
 async fetch(request,env){
  const path=new URL(request.url).pathname;
  if(path==='/api/merch')return merchCatalog('merch');
  if(path==='/api/beauty')return merchCatalog('beauty');
  if(path==='/api/fragrances')return merchCatalog('fragrances');
  if(path==='/api/discogs')return discogsPrices(new URL(request.url));
  if(path==='/api/tracked-quote'){
   try{return Response.json({quote:await trackedQuote(new URL(request.url).searchParams.get('url'))});}
   catch{return Response.json({quote:null});}
  }
  if(path==='/mcp'&&request.method==='POST')return scheduleTools(request,env);
  if(path==='/api/sale-edit')return saleEdition();
  if(path==='/api/collection')return collection(request,env);
  if(path==='/api/product'){
   const value=new URL(request.url).searchParams.get('url');
   try{
    const product=await lookupProduct(value).catch(()=>null);
    const image=request.url.includes('&image=1')&&!product?.image?await productImage(value).catch(()=>null):null;
    return Response.json({product,image},{headers:{'Cache-Control':'no-store'}});
   }
   catch{return Response.json({product:null},{headers:{'Cache-Control':'no-store'}});}
  }
  if(path==='/api/listings'){
   const results=await Promise.allSettled(shops.map(readShop));
   return Response.json({
    listings:results.flatMap(result=>result.status==='fulfilled'?result.value:[]),
    unavailable:shops.filter((_,index)=>results[index].status==='rejected').map(shop=>shop.name),
    checkedAt:new Date().toISOString()
   },{headers:{'Cache-Control':'no-store'}});
  }
  const asset=assets[path==='/'?'/index.html':path];
  if(!asset)return new Response('Not found',{status:404});
  return new Response(Uint8Array.from(atob(asset.data),char=>char.charCodeAt(0)),{headers:{'Content-Type':asset.type}});
 }
};
