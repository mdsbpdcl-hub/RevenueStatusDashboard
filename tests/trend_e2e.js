const { chromium } = require('playwright'); const O=process.argv[2];
const SB={'2026-11-30':50631.66,'2026-12-01':24.4,'2026-12-02':2017.07,'2026-12-03':4165.37,'2026-12-04':4898.32,'2026-12-07':7305.72,'2026-12-08':8343.12,'2026-12-09':9501.02,'2026-12-10':10965.62,'2026-12-11':12196.09,'2026-12-14':14913.27,'2026-12-15':16814.49};
const NB={'2026-11-30':39103.1,'2026-12-01':40.35,'2026-12-02':1631.13,'2026-12-03':3637.05,'2026-12-04':4299.97,'2026-12-07':6280.13,'2026-12-08':7837.43,'2026-12-09':8554.15,'2026-12-10':9811.03,'2026-12-11':11063.9,'2026-12-14':13213.96,'2026-12-15':14845.48};
(async()=>{const b=await chromium.launch(),p=await b.newPage({viewport:{width:1440,height:1000}});const errs=[];p.on('pageerror',e=>errs.push(String(e)));
await p.goto('http://localhost:8090/');await p.waitForSelector('.tab[data-t="trend"]');
await p.evaluate(([SB,NB])=>{const m=window.__rcd.S.r.meta;m.trend={SBPDCL:Object.keys(SB).map(k=>({p:k,col:SB[k],dem:1})),NBPDCL:Object.keys(NB).map(k=>({p:k,col:NB[k],dem:1}))};},[SB,NB]);
await p.click('.tab[data-t="trend"]');await p.waitForTimeout(600);
const rows=await p.$$eval('.tbl tbody tr',t=>t.map(r=>[...r.children].map(c=>c.innerText.trim())));
// independent: Bihar = SB+NB, daily = today - previous report in same month, first report of month = its own month-to-date
const ks=Object.keys(SB).sort(),exp={};ks.forEach((k,i)=>{const v=SB[k]+NB[k];const pv=i?ks[i-1]:null;exp[k]=pv&&pv.slice(0,7)===k.slice(0,7)?v-(SB[pv]+NB[pv]):v;});
let bad=0;rows.forEach(r=>{const k=r[0].split('-').reverse().join('-');const got=Number(r[1].replace(/,/g,''));if(Math.abs(got-exp[k])>0.006){bad++;console.log('DIFF',r,exp[k]);}});
console.log('rows',rows.length,'differences',bad);console.log(rows.slice(0,5).map(r=>r.join(' | ')).join('\n'));
await p.screenshot({path:O+'/trend.png'});
await p.click('#fDiscom button:has-text("SBPDCL")');await p.waitForTimeout(400);await p.evaluate(([SB,NB])=>{const m=window.__rcd.S.r.meta;m.trend={SBPDCL:Object.keys(SB).map(k=>({p:k,col:SB[k],dem:1})),NBPDCL:Object.keys(NB).map(k=>({p:k,col:NB[k],dem:1}))};window.__rcd.render();},[SB,NB]);
const sb=await p.$$eval('.tbl tbody tr',t=>t.slice(0,2).map(r=>[...r.children].map(c=>c.innerText.trim()).join(' | ')));console.log('SBPDCL:',sb.join(' || '));
await p.setViewportSize({width:390,height:900});await p.waitForTimeout(300);const sw=await p.evaluate(()=>[document.documentElement.scrollWidth,innerWidth]);console.log('phone sideways',sw[0]>sw[1]);
console.log('errors',errs.length?errs:'none');await b.close();})();
