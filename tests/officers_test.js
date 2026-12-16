// Runs refreshOfficers() from Code.gs on copies of the Master and HR lists, then checks the Officers tab
// and how many revenue offices of a report day get an officer and a district.
// node officers_test.js master.json hr.json sections.json out.json
const fs = require('fs'), makeEnv = require('./gas_mock');
const [master, hr, secs, outp] = process.argv.slice(2);
const M = JSON.parse(fs.readFileSync(master, 'utf8')), H = JSON.parse(fs.readFileSync(hr, 'utf8'));
const env = makeEnv({ '1SEZbKHGZhO8Yc5A-6wvomph_fbmuagYvLcQhSwDhjXU': M, '1exxTr0e4LErCmuRSrRD0_1J25zVHPoK1shOcoPPJCSk': H });
const r = env.refreshOfficers();
console.log(r.message, JSON.stringify(r.seen), 'weekly runs:', env._triggers.length);
env.refreshOfficers();   // second run must not add a second weekly run
console.log('weekly runs after 2nd run:', env._triggers.length);
const off = env.readOfficers_(env._ss, ['SBPDCL', 'NBPDCL']);
fs.writeFileSync(outp, JSON.stringify(off));
const tab = env._ss.getSheetByName('Officers');
console.log('Officers rows:', tab.getLastRow() - 1, 'header:', tab.data[0].join(' | '));
if (process.argv[6]) fs.writeFileSync(process.argv[6], JSON.stringify(tab.data.slice(0, tab.getLastRow())));
