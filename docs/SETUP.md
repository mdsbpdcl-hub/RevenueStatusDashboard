# One-time setup

## 1. Update the dashboard web app to v1.6

1. Open the Apps Script project of the dashboard.
2. Replace the contents of `Code.gs` with `apps_script/Code.gs` from this repository. `Dashboard.html`, `Admin.html` and `appsscript.json` are unchanged.
3. **Deploy > Manage deployments > (pencil) > Version: New version > Deploy.** Keep *Execute as: Me* and *Who has access: Anyone*. The `/exec` link stays the same.

## 2. Create and fill the settings tabs

1. Open the dashboard's data file and reload it. Menu **Revenue Dashboard > Create settings tabs (for the browser upload page)**.
   The page also creates them by itself the first time it reads the settings.
2. `Config_Settings` already holds the same values as the desktop `settings.ini` (2% limit between the two reports, set to WARN). Change a value in the *Value* heading only.
3. `Config_Master`: paste the rows of the desktop `config\master_hierarchy.csv` (DISCOM, Circle, Division, Sub Division, Section) under the headings.
   After each good upload, offices not yet in the list are added on their own and marked `upload dd-mm-yyyy` in the *Added* heading.
4. `Config_Targets`: monthly Division targets, if any (DISCOM, Circle, Division, Month as `2026-10`, Target in Rs Lakh). Like the desktop app, an update replaces the dashboard targets of that month with what is here, so fill this before updating.
5. `Config_Aliases`: the rows of `name_aliases.csv`, if any.

These tabs are read live; there is nothing to redeploy after editing them.

## 3. Switch on GitHub Pages

Repository **Settings > Pages > Build and deployment > Source: Deploy from a branch > Branch: `main`, folder `/ (root)` > Save.**
After a minute the page is at `https://mdsbpdcl-hub.github.io/revenuestatusdashboard/`.

## 4. Check

Open the page. The line under the buttons should say **Settings ready** with the number of offices. Then make a report without update, and one with update.

## Notes

- Browsers: current Chrome, Edge, Firefox or Safari (they read `.xlsx` files without any add-on). Old `.xls` files are refused, as in the desktop app: save them as `.xlsx`.
- If the settings cannot be read (no internet, web app not yet on v1.6), the Excel report can still be made with the built-in settings, but the update button stays off.
- The password and the dashboard access codes are still set from the data file's menu (**Revenue Dashboard > Set upload password**).

## Monthly targets (dashboard v1.7)

The dashboard reads collection targets from the tab **Monthly_Targets** (made by the menu item above if it is missing). One row per target:

| DISCOM | Month (YYYY-MM) | Level | Circle | Division | Sub Division | Section | Target (Rs Lakh) | From file |
|---|---|---|---|---|---|---|---|---|
| SBPDCL | 2026-12 | Division | PESU(W) | NEW CAPITAL | | | 1500 | SB Dec-26 file |
| NBPDCL | 2026-12 | Section | BEGUSARAI | BARAUNI | BACHHWARA | BACHHWARA | 158.72 | NB Nov/Dec-26 file |

- **Level = Section**: the target is used for that section as it is.
- **Level = Division**: the target is shared among the division's sections in proportion to their active consumers in the report being viewed, so every section of the division gets the same target per consumer.
- Sub Division, Division, Circle and DISCOM targets are the sums of their sections. Collected-of-target uses the collection of the sections that carry a target.
- Names must be written the way the dashboard shows them. Uploads never change this tab. Edit it any time; the dashboard reads it on the next refresh.
- The older division targets sent by the desktop app are still used for a month that has no row here.


## Changing one section's target on the dashboard (v1.8)
- Targets tab → Sections → **✎ Change** in the section's row. Enter the new monthly target (Rs lakh) and the **upload password**, then **Save target**.
- The password is checked on the dashboard side exactly like an upload (same lockout after 5 wrong tries, logged in Upload_Log). It is never stored.
- The change is written to `Monthly_Targets` as a *Section* row. Column J **Per consumer (Rs)** keeps the new target per active consumer (target ÷ active consumers of the report day shown). Column I says when it was changed and the first value. `Upload_Log` gets a `TARGET EDITED` entry.
- On later report days a changed section's target = Per consumer × that day's active consumers, so it rises or falls with its consumers.
- Rule: a section row always wins. Every other section of the division keeps its share of the division target, worked out from active consumers on each report day. When a division is given section by section from a file, sections not in that list get no target (the division row is not shared out). Sub division, division and circle targets are sums of their sections, so they change by themselves.
- To undo a change, change it back (the first value is shown in the last column), or delete that row in `Monthly_Targets`.


## Trend: amount collected each day
The Trend tab shows, for the month of the report being viewed, each report's month-to-date collection less the previous report's. When a day had no report (for example a weekend), the figure covers the days since the last report and the table says so.

## Officer names and the district map (v1.9)
Files changed: `apps_script/Code.gs`, `apps_script/Dashboard.html`, `apps_script/appsscript.json` (one new permission: running the weekly update).

- The script reads two sheets the deploying account can open: the HR sheet (`Posts SBPDCL`, `Posts NBPDCL`) and the Master sheet (`Circle`, `Division`, `Subdivision`, `Section`). Their IDs are in `OFF_SOURCES` in Code.gs; Script Properties `OFF_HR_ID` / `OFF_MASTER_ID` override them.
- It writes the `Officers` tab: one row per circle, division, sub division and section with its revenue names, district and current officer (ESE, EEE, AEE (Supply), JEE (Supply)), and the revenue staff: AEE (Revenue) / RO for each division and JEE (Revenue) for each sub division (also shown against its sections). Names come from the HR posts; where no post can be placed, the Master sheet's own name is used ("From" column says which).
- Holder chosen: regular holder first, then executive charge, then additional charge. A post with nobody in it shows "post vacant".
- A section the Master marks "Merged into …" takes the officer and district of the section it was merged into.
- Run it once from the menu **Revenue Dashboard → Update officer names now**. That run also sets up the weekly run (Mondays, about 6 am). After a manual run the dashboard shows the new names at once.
- The district map colours each district by its share of target collected compared with the share due by today. Districts come from the Master sheet's section list; a section not in it takes the usual district of its sub division.
