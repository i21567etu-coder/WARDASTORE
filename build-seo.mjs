// يولّد: sitemap.xml + صفحات منتجات ثابتة /p/<id>/ بمحتوى كامل وJSON-LD + robots.txt
// الاستخدام:  SITE_URL=https://yourdomain.com node build-seo.mjs   (Node 18+)
import {mkdir,writeFile,readFile} from 'node:fs/promises';
const SITE=(process.env.SITE_URL||'').replace(/\/$/,'');if(!SITE){console.error('حدد SITE_URL');process.exit(1)}
const API='https://ybjqdffuvevsazkqolvf.supabase.co/rest/v1',KEY='sb_publishable_WEY2UMhHhVtS_be-2eNJ9w_NFBLywUY';
const H={apikey:KEY,Authorization:'Bearer '+KEY};
const [ps,st]=await Promise.all([fetch(API+'/products?select=*&order=created_at.desc',{headers:H}).then(r=>r.json()),
  fetch(API+'/store_settings?id=eq.1&select=*',{headers:H}).then(r=>r.json())]);
const S=st[0]||{store_name:'Warda Store'};const e=s=>String(s??'').replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const pr=p=>Math.round(p.price-p.price*(p.discount_percentage||0)/100);
let idx=(await readFile('index.html','utf8')).replaceAll('__SITE_URL__',SITE);await writeFile('index.html',idx);
for(const p of ps){const url=`${SITE}/p/${p.short_id}/`,imgs=(p.media_gallery||[]).map(m=>m.url);
 const ld={'@context':'https://schema.org','@graph':[{'@type':'Product',name:p.name,description:p.description||p.name,image:imgs,sku:p.short_id,category:p.category,brand:{'@type':'Brand',name:S.store_name},offers:{'@type':'Offer',url,priceCurrency:'MRU',price:pr(p),availability:p.quantity>0?'https://schema.org/InStock':'https://schema.org/OutOfStock',itemCondition:'https://schema.org/NewCondition'}},
  {'@type':'BreadcrumbList',itemListElement:[{'@type':'ListItem',position:1,name:'الرئيسية',item:SITE+'/'},{'@type':'ListItem',position:2,name:p.category||'المنتجات',item:SITE+'/?q='+encodeURIComponent(p.category||'')},{'@type':'ListItem',position:3,name:p.name,item:url}]}]};
 const desc=e((p.description||p.name).replace(/\s+/g,' ').slice(0,155));
 const html=`<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${e(p.name)} | ${e(S.store_name)}</title><meta name="description" content="${desc} — ${pr(p)} MRU"><link rel="canonical" href="${url}"><meta property="og:type" content="product"><meta property="og:title" content="${e(p.name)}"><meta property="og:description" content="${desc}"><meta property="og:image" content="${e(p.media_url)}"><meta property="og:url" content="${url}"><meta name="twitter:card" content="summary_large_image"><script type="application/ld+json">${JSON.stringify(ld)}</script><style>body{font-family:system-ui,sans-serif;max-width:720px;margin:auto;padding:16px;line-height:1.7}img{max-width:100%;border-radius:14px}a.b{display:inline-block;background:#8e2857;color:#fff;padding:10px 22px;border-radius:10px;text-decoration:none;font-weight:700}</style></head><body><nav><a href="${SITE}/">${e(S.store_name)}</a> › ${e(p.category||'المنتجات')}</nav><h1>${e(p.name)}</h1><img src="${e(p.media_url)}" alt="${e(p.name)}" width="600" height="600"><p><b>${pr(p).toLocaleString('en')} MRU</b></p><p>${e(p.description||'')}</p><p><a class="b" href="${SITE}/?p=${p.id}">اشترِ الآن من ${e(S.store_name)}</a></p></body></html>`;
 await mkdir(`p/${p.short_id}`,{recursive:true});await writeFile(`p/${p.short_id}/index.html`,html)}
const u=[`<url><loc>${SITE}/</loc><changefreq>daily</changefreq><priority>1.0</priority></url>`,...ps.map(p=>`<url><loc>${SITE}/p/${p.short_id}/</loc><lastmod>${(p.created_at||'').slice(0,10)}</lastmod><priority>0.8</priority></url>`)];
await writeFile('sitemap.xml',`<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${u.join('')}</urlset>`);
await writeFile('robots.txt',`User-agent: *\nAllow: /\nDisallow: /?p=\nSitemap: ${SITE}/sitemap.xml\n`);
console.log('تم: ',ps.length,'منتج');
