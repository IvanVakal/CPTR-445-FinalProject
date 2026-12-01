'use strict';
// Ridgeline Outfitters storefront views (v1.2.0 redesign, CR-010).
// Self-contained: no external fonts or images, so the strict Content-Security-Policy (default-src 'self') still holds.

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = (cents) => `$${(cents / 100).toFixed(2)}`;
const label = (c) => String(c).charAt(0).toUpperCase() + String(c).slice(1);

const CSS = `
:root{--ink:#262626;--ink-2:#333;--bar:#1f1f1f;--red:#d9442a;--red-dark:#b8351f;--paper:#fff;--fog:#f3f3f1;--line:#e4e4e0;--muted:#7a7a74;
--head:"Arial Narrow","Helvetica Neue",Arial,sans-serif;--serif:Georgia,"Times New Roman",serif;--sans:"Helvetica Neue",Arial,sans-serif}
*{box-sizing:border-box}
body{margin:0;background:var(--paper);color:var(--ink);font:15px/1.55 var(--sans)}
a{color:inherit}
.wrap{max-width:1180px;margin:0 auto;padding:0 20px}
.up{font-family:var(--head);text-transform:uppercase;letter-spacing:.06em;font-weight:700}
/* top bar */
.top{background:var(--bar);color:#fff;position:sticky;top:0;z-index:20}
.top .wrap{display:flex;align-items:stretch;gap:0;min-height:52px;flex-wrap:wrap}
.logo{background:var(--red);display:flex;align-items:center;gap:10px;padding:0 16px;text-decoration:none;color:#fff}
.logo svg{width:26px;height:26px}
.logo span{font-family:var(--head);font-weight:700;letter-spacing:.08em;font-size:13px;text-transform:uppercase;line-height:1.1}
.nav{display:flex;align-items:center}
.nav a{display:block;padding:0 18px;line-height:52px;font:700 12px var(--head);letter-spacing:.1em;text-transform:uppercase;text-decoration:none;border-right:1px solid #333}
.nav a:hover,.nav a[aria-current]{background:#2c2c2c;color:#fff}
.search{margin-left:auto;display:flex;align-items:center;padding:0 14px}
.search input{background:#2e2e2e;border:1px solid #3a3a3a;color:#fff;padding:7px 10px;width:200px;font-size:12px}
.search button{background:#2e2e2e;border:1px solid #3a3a3a;border-left:0;color:#aaa;padding:6px 10px;cursor:pointer;display:grid;place-items:center}
.basket{display:flex;align-items:center;gap:10px;padding:0 16px;background:#2a2a2a;text-decoration:none}
.basket small{display:block;font:700 9px var(--head);letter-spacing:.12em;color:#aaa;text-transform:uppercase}
.basket b{font:15px var(--serif)}
.basket .count{background:var(--red);border-radius:50%;width:18px;height:18px;display:inline-grid;place-items:center;font:700 10px var(--sans)}
/* hero */
.hero{position:relative;color:#fff;overflow:hidden;background:#3b4652}
.hero svg.scene{position:absolute;inset:0;width:100%;height:100%}
.hero .wrap{position:relative;min-height:400px;display:flex;flex-direction:column;justify-content:center;padding-top:40px;padding-bottom:60px}
.hero h1{font:700 clamp(38px,6vw,68px)/1 var(--head);text-transform:uppercase;letter-spacing:.02em;margin:0;max-width:11ch;text-shadow:0 2px 18px #0006}
.hero .rule{width:44px;height:3px;background:var(--red);margin:22px 0 16px}
.hero p{font:16px var(--serif);margin:0;max-width:44ch;text-shadow:0 1px 8px #0008}
.hero .cta{margin-top:24px}
.scroll{position:absolute;left:50%;bottom:14px;transform:translateX(-50%);text-align:center;font:700 9px var(--head);letter-spacing:.15em;opacity:.85;text-decoration:none}
.scroll i{display:block;width:16px;height:24px;border:2px solid #fff;border-radius:9px;margin:0 auto 6px;position:relative}
.scroll i::after{content:"";position:absolute;left:5px;top:4px;width:2px;height:6px;background:#fff;border-radius:1px}
/* buttons */
.btn{display:inline-block;background:var(--red);color:#fff;border:0;padding:9px 16px;font:700 11px var(--head);letter-spacing:.12em;text-transform:uppercase;text-decoration:none;cursor:pointer}
.btn:hover{background:var(--red-dark)}
.btn.dark{background:#2a2a2a}.btn.dark:hover{background:#000}
/* section bar */
.bar{background:var(--fog);border-bottom:1px solid var(--line)}
.bar .wrap{display:flex;align-items:center;gap:18px;padding-top:22px;padding-bottom:22px;flex-wrap:wrap}
.bar h2{margin:0;font:700 19px var(--head);letter-spacing:.06em;text-transform:uppercase;border-left:3px solid var(--red);padding-left:14px}
.chips{margin-left:auto;display:flex;gap:14px;flex-wrap:wrap;font:700 10px var(--head);letter-spacing:.1em;text-transform:uppercase}
.chips a{text-decoration:none;color:var(--muted);display:flex;align-items:center;gap:6px}
.chips a::before{content:"";width:11px;height:11px;border:1px solid #bbb;background:#fff}
.chips a[aria-current]{color:var(--ink)}
.chips a[aria-current]::before{background:var(--red);border-color:var(--red)}
/* product grid */
.grid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));border-left:1px solid var(--line);margin:34px 0}
@media (max-width:900px){.grid{grid-template-columns:repeat(2,minmax(0,1fr))}.tile.more{grid-column:1/-1!important}}
.tile{border-right:1px solid var(--line);border-bottom:1px solid var(--line);padding:22px 18px 26px;text-align:center;position:relative;background:#fff;transition:box-shadow .15s}
.tile:hover{box-shadow:inset 0 0 0 3px #e9e9e6}
.tile img{width:100%;max-width:170px;aspect-ratio:1;object-fit:contain;display:block;margin:0 auto 14px}
.tile h3{margin:0 0 6px;font:700 12px var(--head);letter-spacing:.08em;text-transform:uppercase}
.tile h3 a{text-decoration:none}
.tile .cat{font:11px var(--serif);color:var(--muted);font-style:italic}
.price{font:18px var(--serif);color:var(--red);margin-top:6px}
.tile form{position:absolute;top:12px;right:12px;opacity:0;transition:opacity .15s}
.tile:hover form,.tile:focus-within form{opacity:1}
.tile form button{background:var(--red);border:0;color:#fff;width:28px;height:28px;cursor:pointer;display:grid;place-items:center}
.tile.more{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:10px}
.tile.more h3{font-size:22px}
.tile.more p{font:12px var(--serif);color:var(--muted);margin:0 0 8px;max-width:22ch}
.redline{width:30px;height:2px;background:var(--red)}
.empty{padding:40px;text-align:center;color:var(--muted);font-family:var(--serif)}
/* promos */
.promos{display:grid;grid-template-columns:1fr 1fr 2.1fr;gap:12px;margin:10px 0 44px}
@media (max-width:900px){.promos{grid-template-columns:1fr}}
.promo{position:relative;min-height:230px;color:#fff;text-decoration:none;display:flex;flex-direction:column;justify-content:flex-end;align-items:center;padding:22px;text-align:center;overflow:hidden}
.promo svg{position:absolute;inset:0;width:100%;height:100%}
.promo *:not(svg):not(svg *){position:relative}
.promo strong{font:700 26px var(--head);text-transform:uppercase;letter-spacing:.03em}
.promo small{font:700 10px var(--head);letter-spacing:.12em;text-transform:uppercase;opacity:.85;margin:2px 0 12px}
.deal{border:6px solid var(--fog);display:grid;grid-template-columns:1.2fr 1fr;align-items:center;gap:10px;padding:22px 26px}
@media (max-width:560px){.deal{grid-template-columns:1fr}}
.deal .eyebrow{font:700 10px var(--head);letter-spacing:.14em;color:var(--red);text-transform:uppercase}
.deal h3{font:700 22px var(--head);text-transform:uppercase;margin:4px 0 8px}
.deal p{font:12px var(--serif);color:#555;margin:0 0 12px}
.deal .price{font-size:20px;margin-bottom:14px}
.deal .actions{display:flex;gap:8px;flex-wrap:wrap}
.deal img{width:100%;max-width:210px;justify-self:center}
/* adventure band */
.band{position:relative;color:#fff;background:#2b3138;overflow:hidden;padding:50px 0 44px}
.band svg.scene{position:absolute;inset:0;width:100%;height:100%;opacity:.55}
.band .wrap{position:relative;text-align:center}
.band h2{font:700 clamp(26px,4vw,36px) var(--head);text-transform:uppercase;letter-spacing:.04em;margin:0 0 18px}
.tabs{display:flex;justify-content:center;gap:6px;flex-wrap:wrap;margin-bottom:26px}
.tabs a{font:700 11px var(--head);letter-spacing:.1em;text-transform:uppercase;text-decoration:none;padding:8px 12px;border:2px solid transparent}
.tabs a[aria-current],.tabs a:hover{border-color:var(--red)}
.fams{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:14px}
@media (max-width:760px){.fams{grid-template-columns:1fr}}
.fam{position:relative;background:#e9ece8;height:170px;display:block;overflow:hidden}
.fam img{position:absolute;right:8px;top:6px;height:160px;width:auto}
.fam span{position:absolute;left:14px;bottom:16px;background:#262626;color:#fff;font:700 10px var(--head);letter-spacing:.12em;text-transform:uppercase;padding:9px 14px}
/* info strip + footer */
.strip{background:#2a2a2a;color:#9a9a94;font:700 10px var(--head);letter-spacing:.14em;text-transform:uppercase}
.strip .wrap{display:flex;gap:28px;justify-content:space-between;flex-wrap:wrap;padding-top:18px;padding-bottom:18px}
.strip b{color:#fff}
footer.main{background:#333;color:#bdbdb7}
footer.main .wrap{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:24px;padding-top:40px;padding-bottom:40px}
@media (max-width:760px){footer.main .wrap{grid-template-columns:1fr 1fr}}
footer.main h4{color:#fff;font:700 12px var(--head);letter-spacing:.1em;text-transform:uppercase;margin:0 0 6px}
footer.main .redline{margin-bottom:14px}
footer.main ul{list-style:none;padding:0;margin:0;font:12px/2 var(--serif)}
footer.main a{text-decoration:none}footer.main a:hover{color:#fff}
.base{background:#262626;color:#8d8d87;font:700 9px var(--head);letter-spacing:.12em;text-transform:uppercase}
.base .wrap{display:flex;gap:24px;align-items:center;flex-wrap:wrap;padding-top:16px;padding-bottom:16px}
.base .wrap > :last-child{margin-left:auto}
/* inner pages */
.page{padding:36px 0 56px}
.crumbs{font:700 10px var(--head);letter-spacing:.12em;text-transform:uppercase;color:var(--muted);margin-bottom:20px}
.crumbs a{text-decoration:none}
.pdp{display:grid;grid-template-columns:1fr 1fr;gap:40px;align-items:start}
@media (max-width:760px){.pdp{grid-template-columns:1fr}}
.pdp .photo{background:var(--fog);padding:30px}
.pdp .photo img{width:100%;max-width:440px;display:block;margin:0 auto}
.pdp h1{font:700 34px/1.1 var(--head);text-transform:uppercase;margin:6px 0 10px}
.pdp .desc{font:15px/1.7 var(--serif);color:#444}
.stock{font:700 11px var(--head);letter-spacing:.1em;text-transform:uppercase;color:#3d7a4a}
.stock.out{color:var(--red)}
h1.title{font:700 30px var(--head);text-transform:uppercase;letter-spacing:.04em;margin:0 0 18px;border-left:3px solid var(--red);padding-left:14px}
.cart-table{width:100%;border-collapse:collapse;margin-bottom:26px;font-variant-numeric:tabular-nums}
.cart-table th{font:700 10px var(--head);letter-spacing:.12em;text-transform:uppercase;color:var(--muted);text-align:left;border-bottom:2px solid var(--ink);padding:8px}
.cart-table td{border-bottom:1px solid var(--line);padding:12px 8px;vertical-align:middle}
.cart-table img{width:56px;height:56px;object-fit:contain;background:var(--fog)}
.cart-table tfoot td{font:20px var(--serif);border:0}
.checkout{display:grid;grid-template-columns:1.2fr 1fr;gap:34px}
.suggest-wrap{position:relative;margin:6px 0 14px}.suggest-wrap input{width:100%;margin:0}
.suggest{position:absolute;left:0;right:0;top:100%;z-index:20;list-style:none;margin:2px 0 0;padding:4px 0;background:#fff;border:1px solid #cfcabd;box-shadow:0 8px 20px rgba(0,0,0,.12);max-height:240px;overflow:auto}
.suggest li{padding:8px 12px;cursor:pointer;font-size:14px;color:#222}.suggest li[aria-selected=true],.suggest li:hover{background:#efe9dc}
@media (max-width:760px){.checkout{grid-template-columns:1fr}}
.form{background:var(--fog);padding:24px}
.form label{display:block;font:700 10px var(--head);letter-spacing:.12em;text-transform:uppercase;margin-bottom:14px}
.form input,.form textarea{display:block;width:100%;margin-top:6px;padding:10px;border:1px solid #cfcfca;font:14px var(--sans);background:#fff}
.note{font:13px var(--serif);color:#666}
.notice{text-align:center;padding:70px 20px}
.notice h1{font:700 32px var(--head);text-transform:uppercase;margin:0 0 10px}
.notice p{font:15px var(--serif);color:#555}
:focus-visible{outline:2px solid var(--red);outline-offset:2px}
@media (prefers-reduced-motion:reduce){*{transition:none!important}}
@media (max-width:640px){.nav a{padding:0 10px}.search{order:5;width:100%;padding:8px 14px}.search input{flex:1;width:auto}}
`;

const LOGO = `<svg viewBox="0 0 32 32" aria-hidden="true"><path d="M3 25 L13 9 L18 17 L21 13 L29 25 Z" fill="#fff"/><path d="M13 9 L15.5 13 L13 12 L10.8 12.6 Z" fill="#d9442a" opacity=".6"/></svg>`;

// Layered ridge-line landscape drawn inline (no external images allowed by the CSP).
function scene(seed = 0) {
  const sky = seed ? ['#3a4650', '#59656d'] : ['#41505c', '#8693a0'];
  return `<svg class="scene" viewBox="0 0 1200 420" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
<defs><linearGradient id="sky${seed}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${sky[0]}"/><stop offset="1" stop-color="${sky[1]}"/></linearGradient>
<linearGradient id="mist${seed}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#cfd6dc" stop-opacity=".0"/><stop offset="1" stop-color="#cfd6dc" stop-opacity=".45"/></linearGradient></defs>
<rect width="1200" height="420" fill="url(#sky${seed})"/>
<path d="M0 250 L120 190 L210 230 L330 150 L450 220 L560 170 L690 235 L820 160 L950 215 L1080 175 L1200 220 L1200 420 L0 420 Z" fill="#6c7883"/>
<path d="M0 270 L90 250 L200 280 L300 240 L420 285 L540 250 L660 290 L790 255 L900 290 L1030 250 L1200 285 L1200 420 L0 420 Z" fill="url(#mist${seed})"/>
<path d="M0 300 L160 255 L260 290 L390 230 L520 300 L640 265 L760 310 L880 260 L1010 305 L1120 275 L1200 295 L1200 420 L0 420 Z" fill="#4d5862"/>
<path d="M0 330 L1200 318 L1200 345 L0 352 Z" fill="#9aa8b3" opacity=".55"/>
<path d="M0 360 L180 330 L320 365 L470 338 L620 372 L780 340 L940 375 L1090 345 L1200 360 L1200 420 L0 420 Z" fill="#3a332c"/>
<path d="M760 420 L860 360 L940 372 L1020 340 L1200 352 L1200 420 Z" fill="#2c2621"/></svg>`;
}

const PROMO_ART = {
  journal: `<svg viewBox="0 0 300 230" preserveAspectRatio="xMidYMid slice" aria-hidden="true"><rect width="300" height="230" fill="#4a5a3f"/><path d="M0 170 L70 110 L120 150 L190 90 L260 145 L300 120 L300 230 L0 230 Z" fill="#36432e"/><circle cx="230" cy="55" r="22" fill="#e8c27a" opacity=".8"/><path d="M0 200 L300 185 L300 230 L0 230Z" fill="#26301f"/></svg>`,
  storm: `<svg viewBox="0 0 300 230" preserveAspectRatio="xMidYMid slice" aria-hidden="true"><rect width="300" height="230" fill="#22262b"/>${Array.from({ length: 26 }, (_, i) => `<circle cx="${(i * 47) % 300}" cy="${(i * 83) % 230}" r="${2 + (i % 4)}" fill="#9fb4c8" opacity=".35"/>`).join('')}<path d="M95 40 h110 l-15 140 h-80z" fill="#3b6f9e" opacity=".9"/><path d="M150 40 v140" stroke="#cfe0f0" stroke-width="2" opacity=".6"/></svg>`,
};

function layout({ title, body, cartCount = 0, cartTotal = null, q = '', active = '', version, revision, categories = [] }) {
  const navCats = (categories.length ? categories : ['packs', 'shelter', 'footwear', 'apparel', 'accessories']);
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)} | Ridgeline Outfitters</title><style>${CSS}</style></head><body>
<header class="top"><div class="wrap">
<a class="logo" href="/" aria-label="Ridgeline Outfitters home">${LOGO}<span>Ridgeline<br>Outfitters</span></a>
<nav class="nav" aria-label="Main"><a href="/"${active === 'home' ? ' aria-current="page"' : ''}>Product catalogue</a><a href="/?category=${encodeURIComponent(navCats[0])}#products">Trail gear</a></nav>
<form class="search" action="/" method="get" role="search"><label for="q" class="up" style="position:absolute;left:-9999px">Search</label><input id="q" name="q" value="${esc(q)}" placeholder="Type to search" maxlength="60"><button aria-label="Search"><svg width="13" height="13" viewBox="0 0 16 16" aria-hidden="true"><circle cx="6.5" cy="6.5" r="5" fill="none" stroke="currentColor" stroke-width="2"/><path d="M10.5 10.5 L15 15" stroke="currentColor" stroke-width="2"/></svg></button></form>
<a class="basket" href="/cart"><span class="count">${cartCount}</span><span><small>Shopping basket</small><b>${cartTotal == null ? (cartCount ? 'View cart' : '$0.00') : money(cartTotal)}</b></span></a>
</div></header>
${body}
<div class="strip"><div class="wrap"><span><b>Free shipping</b> on orders over $75</span><span><b>30-day</b> returns</span><span>Payments on our provider's <b>secure hosted page</b></span></div></div>
<footer class="main"><div class="wrap">
<div><h4>Shop</h4><div class="redline"></div><ul>${navCats.map((c) => `<li><a href="/?category=${encodeURIComponent(c)}#products">${esc(label(c))}</a></li>`).join('')}</ul></div>
<div><h4>Customer service</h4><div class="redline"></div><ul><li><a href="/cart">Shopping basket</a></li><li>Shipping: free over $75</li><li>Returns within 30 days</li><li>Card numbers never reach this site</li></ul></div>
<div><h4>About Ridgeline</h4><div class="redline"></div><ul><li>Gear for the trail since 2026</li><li>Tested on real ridgelines</li><li>Runs on Microsoft Azure</li></ul></div>
<div><h4>Store status</h4><div class="redline"></div><ul><li>Version ${esc(version)}</li><li>Revision ${esc(revision)}</li><li><a href="/health">Service health</a></li></ul></div>
</div></footer>
<div class="base"><div class="wrap"><span>&#169; 2026 Ridgeline Outfitters</span><span>CPTR 445 capstone store</span><span>version ${esc(version)} &middot; revision ${esc(revision)}</span></div></div>
</body></html>`;
}

function productTile(p) {
  return `<div class="tile"><a href="/product/${p.id}"><img src="/static/${esc(p.image)}" alt="${esc(p.name)}" loading="lazy"></a>
<h3><a href="/product/${p.id}">${esc(p.name)}</a></h3><div class="cat">${esc(label(p.category))}</div><div class="price">${money(p.price_cents)}</div>
<form method="post" action="/cart/add"><input type="hidden" name="productId" value="${p.id}"><button aria-label="Add ${esc(p.name)} to cart" title="Add to cart">&#43;</button></form></div>`;
}

function home({ products, all, categories, cat, q }) {
  const featured = all.find((p) => p.category === 'packs') || all[0];
  const fams = ['packs', 'shelter', 'footwear'].filter((c) => categories.includes(c)).map((c) => all.find((p) => p.category === c)).filter(Boolean);
  const tiles = products.map(productTile).join('');
  const heading = q ? `Results for "${esc(q)}"` : cat ? `${esc(label(cat))}` : 'Top Ridgeline products';
  return `
<section class="hero">${scene(0)}<div class="wrap">
<h1>Ridgeline Trail Series</h1><div class="rule"></div>
<p>Packs, shelter and footwear built for long days above the treeline. Free shipping on orders over $75.</p>
<div class="cta"><a class="btn" href="#products">Shop the collection</a></div></div>
<a class="scroll" href="#products"><i></i>Scroll down</a></section>
<div class="bar" id="products"><div class="wrap"><h2>${heading}</h2>
<nav class="chips" aria-label="Categories"><a href="/#products"${!cat && !q ? ' aria-current="true"' : ''}>All</a>${categories.map((c) => `<a href="/?category=${encodeURIComponent(c)}#products"${c === cat ? ' aria-current="true"' : ''}>${esc(c)}</a>`).join('')}</nav>
<a class="btn" href="/#products">See all products &rsaquo;</a></div></div>
<div class="wrap">
<div class="grid">${tiles || `<div class="empty" style="grid-column:1/-1">No products match "${esc(q)}". <a href="/">See all products</a></div>`}${products.length && products.length % 4 ? `<div class="tile more" style="grid-column:span ${4 - (products.length % 4)}"><div class="redline"></div><h3>Keep trekking</h3><p>New gear lands every season. Browse the full catalogue.</p><a class="btn" href="/#products">Load all</a></div>` : ''}</div>
${featured ? `<div class="promos">
<a class="promo" href="/?category=apparel#products">${PROMO_ART.journal}<strong>Trail journal</strong><small>Fall 2026 collection</small></a>
<a class="promo" href="/?category=apparel#products">${PROMO_ART.storm}<strong>Stormline</strong><small>2.5-layer waterproof shells</small><span class="btn">Read more</span></a>
<div class="deal"><div><div class="eyebrow">Hot deal</div><h3>${esc(featured.name)}</h3><p>${esc(featured.description)}</p><div class="price">${money(featured.price_cents)}</div>
<div class="actions"><a class="btn dark" href="/product/${featured.id}">View</a><form method="post" action="/cart/add"><input type="hidden" name="productId" value="${featured.id}"><button class="btn">Add to cart</button></form></div></div>
<img src="/static/${esc(featured.image)}" alt="${esc(featured.name)}"></div></div>` : ''}
</div>
${fams.length ? `<section class="band">${scene(1)}<div class="wrap"><h2>Shop by adventure</h2>
<nav class="tabs" aria-label="Adventures">${categories.map((c) => `<a href="/?category=${encodeURIComponent(c)}#products"${c === cat ? ' aria-current="true"' : ''}>${esc(c)}</a>`).join('')}</nav>
<div class="fams">${fams.map((p) => `<a class="fam" href="/?category=${encodeURIComponent(p.category)}#products"><img src="/static/${esc(p.image)}" alt=""><span>${esc(label(p.category))} family</span></a>`).join('')}</div></div></section>` : ''}`;
}

function productPage(p, related) {
  return `<div class="wrap page"><div class="crumbs"><a href="/">Catalogue</a> / <a href="/?category=${encodeURIComponent(p.category)}#products">${esc(p.category)}</a> / ${esc(p.name)}</div>
<div class="pdp"><div class="photo"><img src="/static/${esc(p.image)}" alt="${esc(p.name)}"></div>
<div><div class="up" style="font-size:10px;color:var(--red)">${esc(p.category)}</div><h1>${esc(p.name)}</h1><div class="price" style="font-size:26px">${money(p.price_cents)}</div>
<p class="desc">${esc(p.description)}</p><p class="stock${p.stock > 0 ? '' : ' out'}">${p.stock > 0 ? `${p.stock} in stock` : 'Out of stock'}</p>
<form method="post" action="/cart/add"><input type="hidden" name="productId" value="${p.id}"><button class="btn"${p.stock > 0 ? '' : ' disabled'}>Add to cart</button></form>
<p class="note">Free shipping on orders over $75 &middot; 30-day returns</p></div></div>
${related.length ? `<div class="bar" style="margin-top:44px;background:none;border:0"><div class="wrap" style="padding-left:0"><h2>You may also like</h2></div></div><div class="grid" style="margin-top:0">${related.map(productTile).join('')}</div>` : ''}</div>`;
}

function cartPage(lines, total) {
  if (!lines.length) {
    return `<div class="wrap notice"><h1>Your cart</h1><p>Your cart is empty.</p><a class="btn" href="/">Keep shopping</a></div>`;
  }
  const rows = lines.map(({ p, qty }) => `<tr><td><img src="/static/${esc(p.image)}" alt=""></td><td><a href="/product/${p.id}">${esc(p.name)}</a></td><td>${qty}</td><td>${money(p.price_cents)}</td><td class="price" style="font-size:16px">${money(p.price_cents * qty)}</td></tr>`).join('');
  return `<div class="wrap page"><h1 class="title">Your cart</h1>
<table class="cart-table"><thead><tr><th></th><th>Item</th><th>Qty</th><th>Price</th><th>Subtotal</th></tr></thead><tbody>${rows}</tbody>
<tfoot><tr><td colspan="4" style="text-align:right">Total</td><td class="price">${money(total)}</td></tr></tfoot></table>
<div class="checkout"><form method="post" action="/checkout" class="form"><h2 class="up" style="margin-top:0;font-size:16px">Checkout</h2>
<label for="name">Full name<input id="name" name="name" required maxlength="100" autocomplete="name"></label>
<label for="email">Email<input id="email" name="email" type="email" required maxlength="200" autocomplete="email"></label>
<label for="address">Shipping address</label><div class="suggest-wrap"><input id="address" name="address" required maxlength="300" placeholder="Start typing your street address" autocomplete="off" role="combobox" aria-autocomplete="list" aria-controls="address-list" aria-expanded="false"><ul id="address-list" class="suggest" role="listbox" aria-label="Address suggestions" hidden></ul></div>
<button class="btn">Place order</button></form>
<div><p class="note">Payment is taken on our payment provider's hosted page (test mode); card numbers never reach this site.</p><p class="note">Free shipping on orders over $75.</p><a class="btn dark" href="/">Keep shopping</a></div></div></div>
<script src="/assets/checkout.js" defer></script>`;
}

const notice = (heading, html) => `<div class="wrap notice"><h1>${heading}</h1>${html}</div>`;

module.exports = { layout, home, productPage, cartPage, notice, esc, money };
